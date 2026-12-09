import { storeZip } from "./zip";

// shortcut: understands only the Markdown subset interim.ts emits (# headings, "- " bullets, 4-space code
// blocks, backslash escapes); upgrade to a real Markdown AST if the report gains tables or emphasis.

// Characters XML 1.0 forbids would make Word reject the file, so they are dropped.
const xml = (text: string): string =>
  text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
const unescape = (text: string): string => text.replace(/\\([\\`*_\[\]<>#&~|\-+.)(])/g, "$1");

const run = (text: string): string => `<w:r><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const para = (text: string, style?: string): string =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${run(text)}</w:p>`;

function paragraphs(markdown: string): string[] {
  const out: string[] = [];
  for (const chunk of markdown.trimEnd().split("\n\n")) {
    const lines = chunk.split("\n");
    const heading = /^(#{1,5}) (.*)$/.exec(chunk);
    if (heading) out.push(para(unescape(heading[2]!), `Heading${heading[1]!.length}`));
    else if (lines.every((line) => line.startsWith("    "))) for (const line of lines) out.push(para(line.slice(4), "Passage"));
    else if (lines.every((line) => line.startsWith("- ")))
      for (const line of lines) out.push(para("•\t" + unescape(line.slice(2)), "Bullet"));
    else out.push(para(unescape(lines.join(" "))));
  }
  return out;
}

const NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const heading = (n: number, size: number) =>
  `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
const STYLES =
  `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  [32, 28, 26, 24, 22].map((size, i) => heading(i + 1, size)).join("") +
  `<w:style w:type="paragraph" w:styleId="Passage"><w:name w:val="Passage"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/><w:ind w:left="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="20"/></w:rPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40"/><w:ind w:left="720" w:hanging="360"/></w:pPr></w:style></w:styles>`;

/** A .docx (stored zip of WordprocessingML) from the interim report's Markdown. */
export function markdownToDocx(markdown: string): Uint8Array<ArrayBuffer> {
  const rel = (type: string, target: string, id: string) =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const relationships = (...items: string[]) =>
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
  return storeZip({
    "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    "_rels/.rels": relationships(rel("officeDocument", "word/document.xml", "rId1")),
    "word/_rels/document.xml.rels": relationships(rel("styles", "styles.xml", "rId1")),
    "word/styles.xml": STYLES,
    "word/document.xml": `${HEAD}<w:document ${NS}><w:body>${paragraphs(markdown).join("")}</w:body></w:document>`,
  });
}
