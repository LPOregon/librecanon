// Admin pure logic: the configuration check the Admin screen shows beside a set (SPEC.md §§11/15). The Worker validates every upload itself. No Svelte.
import { INVISIBLE, ODD_SPACE } from "./edit/paste";
import { ITEM, MD_BLOCK, splitSentences } from "./edit/split";
import { inputProblems } from "./merge/blank-lines";
import { editsOf } from "./merge/difflib";
import { bodyStart, headingContext } from "./redline";
import { COUNTED, SPELLED } from "./numberWords";
import type { DocDef } from "./snapshot";
import { headingPrefix } from "./structuralNumbering";

export const VISIBILITY = ["private", "redacted", "public"] as const;
/** How open a visibility is: a save or a restore to a higher rank opens the record, which needs the admin's explicit word (SPEC §15). */
export const visibilityRank = (v: string) => VISIBILITY.indexOf(v as (typeof VISIBILITY)[number]);

/** What the tick that opens the site says, by what it is now: a private one has shown nothing yet, a redacted one everything but the names. */
export const OPENING = {
  private:
    "Everything already written here becomes readable by anyone: proposals, comments on them, decision notes. This cannot be taken back: copies and caches may keep it. Comments on the adopted text stay with the committee.",
  redacted:
    "The names on everything already written here become readable by anyone. This cannot be taken back: copies and caches may keep them.",
} as const;

/** SPEC.md §11: lowercase, any run of other characters becomes `-`, none at either end (an edition's slug starts with it, §18). */
export function cycleSlug(cycle: string): string {
  return cycle
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export type StatusSpec = { id: string; applies_to: string[]; default?: boolean };

/** Status-config validation: id charset, unique ids, one default per kind. */
export function validateStatuses(statuses: StatusSpec[]): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const s of statuses) {
    if (!/^[a-z0-9-]+$/.test(s.id)) errors.push(`status id has invalid characters: ${JSON.stringify(s.id)}`);
    if (seen.has(s.id)) errors.push(`duplicate status id: ${JSON.stringify(s.id)}`);
    seen.add(s.id);
  }
  for (const kind of ["proposal", "amendment"]) {
    const defaults = statuses.filter((s) => s.applies_to.includes(kind) && s.default);
    if (defaults.length > 1) errors.push(`more than one default for ${kind}: ${defaults.map((s) => s.id).join(", ")}`);
    if (statuses.filter((s) => s.applies_to.includes(kind)).length === 0) warnings.push(`no status applies to ${kind}`);
  }
  return { errors, warnings };
}

/** The committee rules left blank. A blank rule is valid (New term then shows the Robert's Rules default, SPEC §5), but the check says so. */
export function missingRules(rules: { quorum?: { label?: string }; recommendation?: { label?: string } } | undefined): string[] {
  return (["quorum", "recommendation"] as const).filter((k) => !rules?.[k]?.label);
}

export const missingRuleMessages = (rules: Parameters<typeof missingRules>[0]): string[] =>
  missingRules(rules).map(
    (k) => `${k === "quorum" ? "Note" : "Warning"}: No committee ${k} rule is set: New term shows the Robert's Rules default.`,
  );

/** Unknown config keys are warnings so typos get noticed (SPEC.md §15). */
export function unknownKeys(obj: Record<string, unknown>, known: string[]): string[] {
  return Object.keys(obj).filter((k) => !known.includes(k));
}

// Markup the import adds (heading marks, the dash between an article's number and name) is not a word of the text.
const MARKUP = /^(#{1,6}|[–—-])$/;

/** Whitespace-separated word count, not counting heading marks or a lone dash. */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter((w) => w.length > 0 && !MARKUP.test(w)).length;
}

/** The import's word-count check: null when the built text carries every counted source word. */
export function countProblem(sourceWords: number, builtWords: number): string | null {
  return sourceWords === builtWords ? null : `word count mismatch: pasted ${sourceWords}, built ${builtWords}`;
}

// The rules of tools/bylaws2md.py (keep them aligned). A numeral must end where the word does, so "Article Information" is not Article I.
const PAGE_NUMBER = /^\s*\d{1,3}\s*$/;
const END_MARK = /^\s*#{3}\s*$/;
const SECTION = /^(?:S(?:ec|EC)\.?|[Ss]ection|SECTION)\s+(\d+[A-Za-z]?)(?:[.:]|\s+[–—-](?=\s|$))?(?:\s+(.*))?$/;
const PROVISOS = /^Provisos?:?$/;
// Lettered items as the LP special rules write them ("a. For each office…"); ITEM covers "(a)", "a)" and "1.".
const LETTER_ITEM = /^[a-z]\.\s+[A-Z“"(]/;
const NUMBER_ITEM = /^\d+\.\s/;
const SENTENCE_END = /[.:;?!”"]$/;
const MD_HEADING = /^#{1,6} /;
// "1. Living Here" (##) or "1.1 Quiet Hours" (###): a heading only where the stored text's headings are decimal.
const DECIMAL = /^(?:(\d+)\.|(\d+\.\d+)\.?)\s+([A-Z“"(].*)$/;
// Ends in punctuation, a broken word or a joining word: the wrapped start of a sentence, not a title.
const UNFINISHED = /(?:[.:;,?!”"\-\uE000]|(?:^|\s)(?:the|a|an|of|to|in|by|for|and|or|with|on|at|from|that|which|as))$/;
// A soft hyphen at a line end marks a word the PDF broke there; it stays as this private mark until the lines are joined.
const SOFT_BREAK = "\uE000";
// What follows a heading's number: nothing, a separator, or a name or title. Lowercase ("shall not be amended", "of Article IV") is a sentence.
const HEADING_REST = /^($|[A-Z0-9“"(])/;
const isItem = (t: string) => ITEM.test(t) || LETTER_ITEM.test(t);
/** A short list item stays on one line, however many sentences it has. */
export const keepWhole = (t: string): boolean => isItem(t) && t.length < 200;

/**
 * A section heading's rest that is a title alone ("Resignation from Membership"): at most six words, no period, its first and
 * last words capitalised. A wrapped first line of a sentence ("The Executive Committee shall") ends in a lowercase word.
 */
const titleOnly = (rest: string): boolean => {
  const words = rest.split(" ");
  const cap = (w: string | undefined) => /^[A-Z“"(]/.test(w ?? "");
  return rest !== "" && words.length <= 6 && !rest.includes(".") && cap(words[0]) && cap(words[words.length - 1]);
};
/** A short line with no closing punctuation whose last word is capitalised or a number: a title or cover line, after which a heading may start. */
const titleLike = (t: string): boolean => t.length < 60 && !/[.:;,?!”")\]]$/.test(t) && /(^|\s)[A-Z0-9(]\S*$/.test(t);

/** bylaws2md.py section_title: "Classes of Membership. There shall…" → [title, body]; a title alone → [title, ""]. */
export function sectionTitle(rest: string): [string | null, string] {
  if (titleOnly(rest)) return [rest, ""];
  const m = /^([A-Z][^.]{0,60}?)\.\s+(.*)$/.exec(rest);
  return m && m[1]!.split(" ").length <= 6 ? [m[1]!, m[2]!] : [null, rest];
}

type Line = { text: string; line: number };

const HEADING_WORD = new RegExp(`^${COUNTED}$`);
const ARTICLE_NUMBER = `[IVXLC]+|\\d+|${SPELLED}`;
/** How a level's headings are written: the word, and what stands between the number and the name ("." or ":" or " –"). */
type Form = { word: string; gap: string };

/** The form of the stored headings with these marks, a word like `word` and a number like `number`: that of the word most of them have. */
function formOf(stored: string, marks: "##" | "###", word: string, number: string): (Form & { number: string }) | undefined {
  const found = [...stored.matchAll(new RegExp(`^${marks} (${word}) (${number})\\b(.*)$`, "gm"))];
  // Of words that come as often, one that starts at 1 or is known to count: "Article I" and not "The Ten Principles".
  const weight = (w: string) => {
    const own = found.filter((m) => m[1] === w);
    return own.length * 3 + Number(own.some((m) => /^(?:1|I|one)$/i.test(m[2]!))) + Number(HEADING_WORD.test(w));
  };
  const words = [...new Set(found.map((m) => m[1]!))].map((w) => [w, weight(w)] as const);
  const most = words.sort((a, b) => b[1] - a[1])[0]?.[0];
  const first = found.find((m) => m[1] === most);
  if (!first) return;
  // One without a name does not show what would stand before it.
  const gaps = found.flatMap((m) => (m[1] === first[1] ? (/^([.:–—-]?(?: [–—-])?) \S/.exec(m[3]!)?.[1] ?? []) : []));
  return { word: first[1]!, gap: gaps[0] ?? (/^sec\b/i.test(first[1]!) ? "." : " –"), number: first[2]! };
}
const written = (marks: string, { word, gap }: Form, number: string, name: string): string =>
  `${marks} ${word} ${number}${name ? `${gap} ${name}` : gap.replace(/ .*/, "")}`;

/**
 * The stored text's heading forms, so an import writes headings the way the document already does: its `##` form ("Article I –",
 * "RULE 1.") and its sections' ("Sec. 3." or "Section 3"), whose `level` is `##` where the document has nothing above its sections.
 * Without a stored text: bylaws2md.py's "Article I –" and "Sec. N.".
 */
function headingStyle(stored: string): { top: Form; sub: Form; level: "##" | "###"; decimal: boolean } {
  const top = formOf(stored, "##", "[A-Z][A-Za-z-]*\\.?", ARTICLE_NUMBER);
  const sub = formOf(stored, "###", "S(?:ec|EC)\\.?|Section|SECTION", "\\d+[A-Za-z]?");
  const only = !sub && !!top && /^(?:SECTION|S(?:ec|EC)\.?)$/.test(top.word) && /^\d/.test(top.number);
  return {
    top: top ?? { word: "Article", gap: " –" },
    sub: sub ?? (only ? top : { word: "Sec.", gap: "." }),
    level: only ? "##" : "###",
    decimal: stored.split("\n").some((l) => DECIMAL_HEADING.test(l)),
  };
}

/** A line that starts with `top` and a number: the word as it is, in capitals or capitalised, unless the sections under it are written so. */
const articleLine = ({ top, sub }: { top: Form; sub: Form }): RegExp => {
  const { word } = top;
  const forms = [word.toUpperCase(), word.charAt(0) + word.slice(1).toLowerCase()].filter((w) => w !== sub.word);
  return new RegExp(
    `^(?:${[word, ...forms].map((w) => w.replace(".", "\\.")).join("|")})\\s+(${ARTICLE_NUMBER})(?=\\s|[–—:.-]|$)\\s*[–—:.-]?\\s*(.*)$`,
  );
};

const DECIMAL_HEADING = /^(?:## \d+\.|### \d+\.\d+) /;

/**
 * Whether the stored body has prose before its first `##` heading (its first numbered one, where headings are decimal: unnumbered
 * headings there are part of the preamble). If not, a PDF's cover and contents lines are left out.
 */
function storedPreamble(stored: string, decimal: boolean): boolean {
  const lines = stored.split("\n");
  const body = lines.slice(bodyStart(lines));
  const first = body.findIndex((l) => (decimal ? DECIMAL_HEADING.test(l) : l.startsWith("## ")));
  return first < 0 || body.slice(0, first).some((l) => l.trim() !== "" && !MD_HEADING.test(l));
}

/** A decimal document's headings before its first number, its `# ` title among them, by their words: a plain paste has no marks. */
function unnumberedHeadings(stored: string): Map<string, string> {
  const lines = stored.split("\n");
  const found = new Map<string, string>();
  for (const l of lines.slice(bodyStart(lines))) {
    if (DECIMAL_HEADING.test(l)) break;
    if (MD_HEADING.test(l)) found.set(l.replace(MD_HEADING, "").trim(), l.trim());
  }
  return found;
}

/** What the import did that the admin should look at: lines left out, words joined across a line end, lines that repeat (running headers), Markdown lines that look wrapped. */
export type ImportedDocument = {
  /** The pasted file's own leading `---` front-matter block, kept as it is and not counted. */
  front: string[];
  /** The built body, one sentence per line. */
  text: string;
  sourceWords: number;
  builtWords: number;
  dropped: Array<{ line: number; text: string }>;
  hyphenated: Array<{ line: number; text: string }>;
  repeated: string[];
  wrapped: Array<{ line: number; text: string }>;
  errors: string[];
};

/**
 * The browser import of a published text (SPEC.md §4, §15), on the rules of tools/bylaws2md.py. Invisible characters go, odd spaces
 * and runs of spaces become one space, and page-number lines are dropped and listed, and the import stops at the `###` end mark (what follows is listed). A Markdown source (a
 * leading `# ` title, or two or more `##`/`###` headings) keeps its lines, each split one sentence per line. Plain text, as copied
 * from a PDF, is joined into blocks first: a block ends at a heading or list-item line, after a heading line, and at a blank line
 * that follows the end of a sentence, so a sentence broken by a page break is joined again. A heading or numbered item counts only
 * where one can start, and a heading only when what follows its number is a name, never a lowercase continuation. Articles and
 * sections become headings in the stored text's own words (`headingStyle`); lines before the first article are left out (and
 * listed) unless the stored text has a preamble. Source words are counted after joining, so the check catches words lost or
 * doubled by splitting; `compareWarning` compares the result with the stored text.
 * shortcut: footers such as "Page 3 of 12" are not recognised and stay in the text (listed when they repeat); widen PAGE_NUMBER when a real PDF needs it.
 */
export function importDocument(source: string, stored = ""): ImportedDocument {
  const style = headingStyle(stored);
  const ARTICLE = articleLine(style);
  const normal = source
    .replace(/\r\n?|[\u2028\u2029\u0085]/g, "\n")
    .replace(/\u00AD[ \t]*(?=\n)/g, SOFT_BREAK)
    .replace(/\f/g, "")
    .replace(INVISIBLE, "")
    .replace(ODD_SPACE, " ");
  const all = normal.split("\n");
  const start = bodyStart(all);
  const front = all.slice(0, start);
  const errors: string[] = [];
  if (normal.includes("\uFFFD"))
    errors.push(
      "contains \uFFFD (a character that could not be read): the file is probably not UTF-8; save it as UTF-8 and choose it again",
    );
  if (/[\u0000-\u0008\u000B-\u001F\u007F-\u0084\u0086-\u009F]/.test(normal)) errors.push("contains a control character");
  const dropped: ImportedDocument["dropped"] = [];
  const lines: Line[] = [];
  const body = all.slice(start);
  // bylaws2md.py stops at the `###` end mark: what follows it (a published PDF's signature block) is not bylaws text.
  const end = body.findIndex((l) => END_MARK.test(l));
  const after = end < 0 ? 0 : body.slice(end + 1).filter((l) => l.trim() !== "").length;
  if (end >= 0)
    dropped.push({ line: start + end + 1, text: after ? `### and the ${after} line${after === 1 ? "" : "s"} after it` : "###" });
  body.slice(0, end < 0 ? undefined : end).forEach((raw, i) => {
    const text = raw.trim().replace(/ {2,}/g, " ");
    const line = start + i + 1;
    if (text !== "" && PAGE_NUMBER.test(text)) dropped.push({ line, text });
    else lines.push({ text, line });
  });
  const unmark = (t: string) => t.replaceAll(SOFT_BREAK, "");
  const head = (t: string): "article" | "section" | "provisos" | "text" => {
    const a = style.level === "###" ? ARTICLE.exec(t) : null;
    if (a && HEADING_REST.test(a[2]!)) return "article";
    const s = SECTION.exec(t);
    if (s && HEADING_REST.test(s[2] ?? "")) return "section";
    return PROVISOS.test(t) ? "provisos" : "text";
  };
  const counts = new Map<string, number>();
  for (const { text } of lines)
    if (text && head(text) === "text" && !isItem(text) && !MD_HEADING.test(text))
      counts.set(unmark(text), (counts.get(unmark(text)) ?? 0) + 1);
  const repeated = [...counts].filter(([, n]) => n >= 3).map(([t]) => t);
  const hyphenated: ImportedDocument["hyphenated"] = [];
  const wrapped: ImportedDocument["wrapped"] = [];
  const out: string[] = [];
  let sourceWords = 0;
  const blank = () => {
    if (out.length > 0 && out[out.length - 1] !== "") out.push("");
  };
  const firstText = lines.find((l) => l.text !== "")?.text ?? "";
  const markdown = /^# /.test(firstText) || lines.filter((l) => /^#{2,3} /.test(l.text)).length >= 2;

  if (markdown) {
    const plain = (t: string) => t !== "" && !MD_HEADING.test(t) && !MD_BLOCK.test(t) && !isItem(t);
    lines.forEach(({ text: marked, line }, k) => {
      const text = unmark(marked);
      if (text === "") return blank();
      if (plain(text) && !SENTENCE_END.test(text) && plain(lines[k + 1]?.text ?? "")) wrapped.push({ line, text });
      sourceWords += wordCount(text);
      out.push(...(MD_HEADING.test(text) || MD_BLOCK.test(text) || keepWhole(text) ? [text] : splitSentences(text)));
    });
  } else {
    type Kind = "article" | "section" | "decimal" | "stored" | "provisos" | "text";
    // `lone`: a section line that is a paragraph by itself, so all that follows its number is its title, however long.
    const blocks: Array<{ text: string; kind: Kind; line: number; lone: boolean }> = [];
    let cur: Line[] = [];
    // Each is taken back once, so the title is not added twice by composeDocument and a repeat of it stays text.
    const kept = style.decimal ? unnumberedHeadings(stored) : new Map<string, string>();
    let kind: Kind = "text";
    let lone = false;
    let prevBlank = false;
    // Where the decimal numbering stands, and the number of the "N." line just above that was refused as a heading (else 0).
    let article = 0;
    let section = 0;
    let refused = 0;
    let colon = false;
    // A new block can start (a numbered or lettered item, or a heading) first, after a blank line, after the end of a sentence,
    // or after a heading or list-item line. A heading may also follow a title or cover line ("BYLAWS OF THE PARTY").
    let strong = true;
    let titled = false;
    const join = () => {
      let joined = cur[0]!.text;
      for (let k = 1; k < cur.length; k++) {
        const next = cur[k]!.text;
        if (joined.endsWith(SOFT_BREAK)) {
          joined = joined.slice(0, -SOFT_BREAK.length);
          hyphenated.push({ line: cur[k - 1]!.line, text: `${/\S*$/.exec(joined)![0]}${/^\S*/.exec(next)![0]}` });
          joined += next;
        } else if (joined.endsWith("-") && !joined.endsWith(" -")) {
          hyphenated.push({ line: cur[k - 1]!.line, text: `${/\S*$/.exec(joined)![0]}${/^\S*/.exec(next)![0]}` });
          joined += next;
        } else joined += " " + next;
      }
      blocks.push({ text: unmark(joined), kind, line: cur[0]!.line, lone });
      cur = [];
      kind = "text";
      lone = false;
    };
    for (const [i, l] of lines.entries()) {
      if (l.text === "") {
        prevBlank = true;
        continue;
      }
      const may: boolean = strong || prevBlank;
      const alone = !lines[i + 1]?.text;
      const d = style.decimal && alone && !lines[i - 1]?.text ? DECIMAL.exec(l.text) : null;
      // A decimal heading's number follows on, and it does not continue a list: after a colon, or counting on from a refused line.
      let numbered = false;
      if (d && !/[.:;,?!]$/.test(d[3]!)) {
        const [n, m] = (d[1] ?? d[2]!).split(".").map(Number) as [number, number?];
        const next = m === undefined ? n === article + 1 : !article || (n === article && m === section + 1);
        numbered = next && !colon && !(m === undefined && refused && n === refused + 1);
        if (numbered) [article, section] = m === undefined ? [n, 0] : [article, m];
        refused = !numbered && m === undefined ? n : 0;
      } else refused = 0;
      colon = l.text.endsWith(":");
      const own = alone && !lines[i - 1]?.text && kept.has(l.text);
      const h: Kind = numbered ? "decimal" : own ? "stored" : may || titled ? head(l.text) : "text";
      const item = ITEM.test(l.text) && !NUMBER_ITEM.test(l.text) ? true : (NUMBER_ITEM.test(l.text) || LETTER_ITEM.test(l.text)) && may;
      // A heading line alone is a block: an article, Provisos, or a section line holding only its number or its title.
      const rest = kind === "section" ? (SECTION.exec(cur[0]!.text)?.[2] ?? "") : null;
      const headingDone =
        cur.length === 1 &&
        (kind === "stored" ||
          kind === "article" ||
          kind === "decimal" ||
          kind === "provisos" ||
          (rest !== null && (lone || rest === "" || titleOnly(rest))));
      if (cur.length && (h !== "text" || item || headingDone || (prevBlank && SENTENCE_END.test(unmark(cur[cur.length - 1]!.text)))))
        join();
      if (!cur.length) {
        kind = h;
        // A lowercase next line means this one is only the wrapped start of a sentence (a page break, a double-spaced paste).
        const title = h === "section" && alone ? (SECTION.exec(l.text)?.[2] ?? "") : "";
        lone = title !== "" && !UNFINISHED.test(title) && !/^[a-z]/.test(lines.slice(i + 1).find((n) => n.text)?.text ?? "");
      }
      cur.push(l);
      prevBlank = false;
      const t = unmark(l.text);
      strong = SENTENCE_END.test(t) || (cur.length === 1 && (h !== "text" || isItem(t)));
      titled = titleLike(t);
    }
    if (cur.length) join();
    // A PDF's cover, title and contents lines come before Article I; the stored text has none there unless it has a preamble.
    const first = style.level === "##" ? "section" : "article";
    const firstArticle = blocks.findIndex((b) => b.kind === first || b.kind === "decimal");
    const skip = firstArticle > 0 && !storedPreamble(stored, style.decimal) ? firstArticle : 0;
    for (const b of blocks.slice(0, skip)) dropped.push({ line: b.line, text: b.text });
    for (const [at, b] of blocks.entries()) {
      if (at < skip) continue;
      sourceWords += wordCount(b.text);
      const a = b.kind === "article" ? ARTICLE.exec(b.text) : null;
      const sec = b.kind === "section" ? SECTION.exec(b.text) : null;
      const d = b.kind === "decimal" ? DECIMAL.exec(b.text) : null;
      // The stored headings kept are those before the first number: a matching line further down is the meeting's own words.
      const heading = b.kind === "stored" && (firstArticle < 0 || at < firstArticle) ? kept.get(b.text) : undefined;
      if (heading) {
        kept.delete(b.text);
        out.push(heading);
      } else if (d) out.push(d[1] ? `## ${d[1]}. ${d[3]}` : `### ${d[2]} ${d[3]}`);
      else if (a) out.push(written("##", style.top, a[1]!, a[2]!.trim()));
      else if (b.kind === "provisos") out.push("## Provisos");
      else if (sec) {
        const [title, body] = b.lone ? [sec[2]!, ""] : sectionTitle(sec[2] ?? "");
        out.push(written(style.level, style.sub, sec[1]!, title ?? ""));
        if (body) out.push("", ...splitSentences(body));
      } else out.push(...(keepWhole(b.text) ? [b.text] : splitSentences(b.text)));
      out.push("");
    }
  }
  dropped.sort((x, y) => x.line - y.line);
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  const builtWords = wordCount(out.join("\n"));
  if (out.length === 0) errors.push("is empty");
  errors.push(...inputProblems(out));
  const count = countProblem(sourceWords, builtWords);
  if (count) errors.push(count);
  return { front, text: out.join("\n") + "\n", sourceWords, builtWords, dropped, hyphenated, repeated, wrapped, errors };
}

/** The body's words, headings and paragraphs (runs of non-heading lines), for comparing a published text with the stored one. */
export function bodyStats(text: string): { words: number; headings: number; paragraphs: number } {
  const lines = text.split("\n");
  const body = lines.slice(bodyStart(lines));
  const prose = (l: string | undefined) => !!l && l.trim() !== "" && !MD_HEADING.test(l);
  return {
    words: wordCount(body.join("\n")),
    headings: body.filter((l) => MD_HEADING.test(l)).length,
    paragraphs: body.filter((l, i) => prose(l) && !prose(body[i - 1])).length,
  };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * Why the text to store needs a second look against the stored one, or null: any change in the number of headings (a heading lost
 * into a paragraph, or a contents page kept), or fewer than 90% of its words or paragraphs (a paste that stopped early, lost breaks).
 */
export function compareWarning(stored: string, next: string): string | null {
  const was = bodyStats(stored);
  const now = bodyStats(next);
  const short = (n: number, of: number) => of > 0 && n < of * 0.9;
  // Section titles repeat from article to article; a top heading that comes twice is a contents page or a doubled paste.
  const tops = next.split("\n").flatMap((l) => /^## (.+)$/.exec(l)?.[1] ?? []);
  const twice = tops.find((t, i) => tops.indexOf(t) < i);
  const notes = [
    ...(twice ? [`the heading “${twice}” twice`] : []),
    ...(now.headings !== was.headings ? [`${plural(now.headings, "heading")} where the stored text has ${was.headings}`] : []),
    ...(short(now.words, was.words) ? [`${plural(now.words, "word")} where the stored text has ${was.words}`] : []),
    ...(short(now.paragraphs, was.paragraphs)
      ? [`${plural(now.paragraphs, "paragraph")} where the stored text has ${was.paragraphs}`]
      : []),
  ];
  return notes.length
    ? `Check before importing: this text has ${notes.join("; ")}. ${
        notes.length === 1 && now.headings !== was.headings
          ? `That is right if the adopting meeting added or removed ${Math.abs(now.headings - was.headings) === 1 ? "one" : "some"}.`
          : "Check that the whole document was pasted and that nothing was lost."
      }`
    : null;
}

/**
 * The document to store: the pasted file's front matter, or else the stored text's (title, source), with its `adopted:` entry
 * (and any indented lines continuing it) replaced by `adopted` (on one line; dropped when blank); then the stored `# Title` line when
 * the built body has none (a PDF paste has no Markdown title); then the built body. Values are written as JSON strings, which YAML reads as quoted text.
 */
export function composeDocument(built: Pick<ImportedDocument, "front" | "text">, stored: string, adopted: string): string {
  const storedLines = stored.split("\n");
  const storedStart = bodyStart(storedLines);
  const block = built.front.length ? built.front : storedLines.slice(0, storedStart);
  const fields: string[] = [];
  let skipping = false;
  for (const l of block.slice(1, -1)) {
    if (/^["']?adopted["']?\s*:/.test(l)) skipping = true;
    else if (!(skipping && /^\s/.test(l))) {
      skipping = false;
      fields.push(l);
    }
  }
  const when = adopted
    .replace(/\r\n?|[\n\u2028\u2029\u0085]/g, " ")
    .replace(INVISIBLE, "")
    .replace(ODD_SPACE, " ")
    .replace(/ {2,}/g, " ")
    .trim();
  if (when) fields.push(`adopted: ${JSON.stringify(when)}`);
  const title = storedLines.slice(storedStart).find((l) => l.trim() !== "");
  const body = !/^# /m.test(built.text) && title?.startsWith("# ") ? `${title}\n\n${built.text}` : built.text;
  return fields.length ? ["---", ...fields, "---", "", body].join("\n") : body;
}

/** A text to store in its two parts: the front-matter lines without their `---` marks, and the body. */
export function importParts(text: string): { front: string[]; body: string } {
  const lines = text.split("\n");
  const start = bodyStart(lines);
  return { front: lines.slice(1, Math.max(1, start - 1)), body: lines.slice(start).join("\n").replace(/^\n+/, "") };
}

/** The headings of a document file as a reader of the site will find them, before the set is imported. */
export function headingsOf(text: string): Array<{ level: number; text: string }> {
  const lines = text.split(/\r\n?|\n/);
  return lines
    .slice(bodyStart(lines))
    .flatMap((l) => (MD_HEADING.test(l) ? [{ level: l.indexOf(" "), text: l.replace(MD_HEADING, "").trim() }] : []));
}

/** The headings the stored line at `at` (counted as `importChanges` does) stands under: "Article VII – Executive Committee, Sec. 5. Meetings", or "". */
export function importPlace(stored: string, at: number, struck = true): string {
  const lines = stored.split("\n");
  // A heading that is itself changed names its own place.
  return headingContext(lines, bodyStart(lines) + at, struck)
    .map((line) => line.replace(MD_HEADING, "").trim())
    .join(", ");
}

/**
 * What importing `next` over `stored` would change, body against body (the front matter always differs by its adopted line).
 * `passages`: the wording taken out and put in, without heading marks; blank lines alone are no change. `headings`: lines whose words
 * stay, and what becomes of them: a line that is now a heading or no longer one, or a heading that only gains or loses its number.
 */
export function importChanges(
  stored: string,
  next: string,
  structure: DocDef["structure"],
): { passages: Array<{ at: number; gone: string[]; come: string[] }>; headings: Array<{ at: number; text: string; said: string }> } {
  const body = (text: string) => {
    const lines = text.split("\n");
    return lines.slice(bodyStart(lines));
  };
  const read = (line: string) => {
    const level = MD_HEADING.test(line) ? line.indexOf(" ") : 0;
    const words = line.replace(MD_HEADING, "").trim();
    const title = level ? line.slice(headingPrefix(line, structure).length).trim() || words : words;
    return { level, words, title, indent: line.length - line.trimStart().length };
  };
  type Read = ReturnType<typeof read>;
  /** What to say of two lines that differ in their heading marks, number or indent alone, "" for spacing nobody sees; undefined when their words differ. */
  const said = (was: Read, now: Read): string | undefined => {
    if (was.words === now.words && was.level === now.level) return was.indent === now.indent ? "" : "only its indent is new";
    if (was.words === now.words)
      return !was.level ? "now a heading" : !now.level ? "no longer a heading" : "now a heading of another level";
    if (!was.level || was.level !== now.level || was.title !== now.title) return undefined;
    return was.words === was.title ? "only its number is new" : now.words === now.title ? "only its number is gone" : undefined;
  };
  const from = body(stored);
  const passages: ReturnType<typeof importChanges>["passages"] = [];
  const headings: ReturnType<typeof importChanges>["headings"] = [];
  for (const [start, end, lines] of editsOf(from, body(next))) {
    const gone = from
      .slice(start, end)
      .filter((l) => l.trim())
      .map(read);
    const come: Read[] = [];
    let after = 0; // the pairs keep their order: a line is matched only below the one matched before it
    for (const line of lines.filter((l) => l.trim()).map(read)) {
      const i = gone.findIndex((was, k) => k >= after && said(was, line) !== undefined);
      if (i < 0) {
        come.push(line);
        continue;
      }
      const what = said(gone[i]!, line)!;
      if (what) headings.push({ at: start, text: line.words, said: what });
      gone.splice(i, 1);
      after = i;
    }
    if (gone.length + come.length) passages.push({ at: start, gone: gone.map((l) => l.words), come: come.map((l) => l.words) });
  }
  return { passages, headings };
}
