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

/** Words of a redline: struck, inserted (underlined) or kept. */
export type DocxRun = { text: string; change: "del" | "ins" | "same" };

const MARKS = { del: "<w:rPr><w:strike/></w:rPr>", ins: `<w:rPr><w:u w:val="single"/></w:rPr>`, same: "" };
const redline = (runs: DocxRun[]): string =>
  `<w:p><w:pPr><w:pStyle w:val="Passage"/></w:pPr>${runs
    .map(
      ({ text, change }) =>
        `<w:r>${MARKS[change]}${text
          .split("\n")
          .map((line) => `<w:t xml:space="preserve">${xml(line)}</w:t>`)
          .join("<w:br/>")}</w:r>`,
    )
    .join("")}</w:p>`;

const run = (text: string): string => `<w:r><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const para = (text: string, style?: string): string =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${run(text)}</w:p>`;

// A Word table of contents field, filled in so a reader that never updates fields (a viewer, an import) still shows the headings.
// Word recomputes the page numbers when the file opens (`w:dirty`), and may ask to update fields first.
const TOC_FIELD = ` TOC \\o "2-3" \\h \\z \\u `;
function contents(entries: Array<[number, string]>): string[] {
  const mark = (type: string, attrs = "") => `<w:r><w:fldChar w:fldCharType="${type}"${attrs}/></w:r>`;
  const start = `${mark("begin", ' w:dirty="true"')}<w:r><w:instrText xml:space="preserve">${TOC_FIELD}</w:instrText></w:r>${mark("separate")}`;
  const last = entries.length - 1;
  return [
    para("Contents", "TOCHeading"),
    ...entries.map(
      ([level, text], i) =>
        `<w:p><w:pPr><w:pStyle w:val="TOC${level - 1}"/></w:pPr>${i === 0 ? start : ""}${run(text)}${i === last ? mark("end") : ""}</w:p>`,
    ),
  ];
}

function paragraphs(blocks: Array<string | DocxRun[]>): string[] {
  const out: string[] = [];
  const toc: Array<[number, string]> = [];
  let tocAt = -1;
  for (const chunk of blocks.flatMap((block): Array<string | DocxRun[]> =>
    typeof block === "string" ? block.trimEnd().split("\n\n") : [block],
  )) {
    if (typeof chunk !== "string") {
      out.push(redline(chunk));
      continue;
    }
    const lines = chunk.split("\n");
    const heading = /^(#{1,5}) (.*)$/.exec(chunk);
    if (heading) {
      const level = heading[1]!.length;
      const text = unescape(heading[2]!);
      if (level === 2 || level === 3) {
        if (tocAt < 0) tocAt = out.length;
        toc.push([level, text]);
      }
      out.push(para(text, `Heading${level}`));
    } else if (lines.every((line) => line.startsWith("    "))) for (const line of lines) out.push(para(line.slice(4), "Passage"));
    else
      // A bulleted line opens a block of its own, so a list stays a list under a line of prose, with whichever bullet was pasted.
      for (const block of chunk.split(/\n(?=- |[•◦▪‣])/u)) {
        const text = block.split("\n").join(" ");
        const item = /^(?:- |[•◦▪‣] ?)/u.exec(text);
        out.push(item ? para("•\t" + unescape(text.slice(item[0].length)), "Bullet") : para(unescape(text)));
      }
  }
  if (toc.length) out.splice(tocAt, 0, ...contents(toc));
  return out;
}

const NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const NS_R = `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const heading = (n: number, size: number) =>
  `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
const STYLES =
  `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  [32, 28, 26, 24, 22].map((size, i) => heading(i + 1, size)).join("") +
  `<w:style w:type="paragraph" w:styleId="Passage"><w:name w:val="Passage"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0"/><w:ind w:left="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="20"/></w:rPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="Bullet"><w:name w:val="Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40"/><w:ind w:left="720" w:hanging="360"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="TOCHeading"><w:name w:val="TOC Heading"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="40"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:spacing w:after="40"/><w:ind w:left="240"/></w:pPr></w:style></w:styles>`;

const small = `<w:rPr><w:sz w:val="18"/></w:rPr>`;
const smallRun = (text: string) => `<w:r>${small}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const field = (instruction: string) => `<w:fldSimple w:instr=" ${instruction} "><w:r>${small}<w:t>1</w:t></w:r></w:fldSimple>`;
const part = (tag: "hdr" | "ftr", paragraph: string) => `${HEAD}<w:${tag} ${NS}><w:p>${paragraph}</w:p></w:${tag}>`;

/**
 * A .docx (stored zip of WordprocessingML) from a report's Markdown, or from its blocks where some are redlines. Every page carries `header` at the top and `footer` with
 * "Page x of y" at the bottom; a Word table of contents lists the level 2 and 3 headings.
 */
export function markdownToDocx(
  markdown: string | Array<string | DocxRun[]>,
  { header = "", footer = "", at }: { header?: string; footer?: string; at?: Date } = {},
): Uint8Array<ArrayBuffer> {
  const rel = (type: string, target: string, id: string) =>
    `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
  const relationships = (...items: string[]) =>
    `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
  return storeZip(
    {
      "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`,
      "_rels/.rels": relationships(rel("officeDocument", "word/document.xml", "rId1")),
      "word/_rels/document.xml.rels": relationships(
        rel("styles", "styles.xml", "rId1"),
        rel("header", "header1.xml", "rId2"),
        rel("footer", "footer1.xml", "rId3"),
      ),
      "word/styles.xml": STYLES,
      "word/header1.xml": part("hdr", header && smallRun(header)),
      "word/footer1.xml": part(
        "ftr",
        `<w:pPr><w:tabs><w:tab w:val="right" w:pos="9360"/></w:tabs></w:pPr>${footer && smallRun(footer)}<w:r>${small}<w:tab/></w:r>${smallRun("Page ")}${field("PAGE")}${smallRun(" of ")}${field("NUMPAGES")}`,
      ),
      "word/document.xml": `${HEAD}<w:document ${NS} ${NS_R}><w:body>${paragraphs(typeof markdown === "string" ? [markdown] : markdown).join("")}<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/></w:sectPr></w:body></w:document>`,
    },
    at,
  );
}
