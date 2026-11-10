// Sentence splitting + branch naming for the editor (Task 4).
// splitSentences ports tools/bylaws2md.py split_sentences: abbreviations whose
// trailing period never ends a sentence.
import { splitlines } from "../merge/merge";
const ABBREV =
  /(?:\b(?:Sec|Art|Arts|No|Nos|St|Mr|Mrs|Ms|Dr|Inc|Co|Comm|vs|v|etc|e\.g|i\.e)|\b[A-Z]\.[A-Z])\.$/;

const BOUNDARY = /[.?!]["”]?\s+(?=[A-Z"“(])/g;
/** ITEM lines (bylaws2md.py:19): short ones pass through unsplit (bylaws2md.py:106). */
export const ITEM = /^(\([a-z0-9]{1,4}\)|[a-z]\)|\d+\.)\s+/;

/** True for short list-item lines, which the importer and the editor both keep on one line. */
export function isShortItem(line: string): boolean {
  return ITEM.test(line) && line.length < 200;
}

/** Split a paragraph into one-sentence-per-line lines (SPEC.md §4). */
export function splitSentences(par: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const m of par.matchAll(BOUNDARY)) {
    const idx = m.index ?? 0;
    if (ABBREV.test(par.slice(start, idx + 1))) continue;
    out.push(par.slice(start, idx + m[0].length).trimEnd());
    start = idx + m[0].length;
  }
  out.push(par.slice(start));
  return out.filter((s) => s.length > 0);
}

/** Collapse blank runs to one and drop leading/trailing blanks. */
export function normalizeBody(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (l.trim() === "") {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
    } else {
      out.push(l);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out;
}

/** SPEC.md §5 branch name: `<prefix>p/<id>-<slug>`. */
export function newBranchFor(_setId: string, prefix: string, id: string, slug: string): string {
  return `${prefix}p/${id}-${slug}`;
}

/** Whole-paragraph edit rebuilt to one-sentence-per-line lines. */
export function editedDocLines(baseText: string, quote: string, paraText: string): { lines: string[]; range: [number, number] } {
  const base = splitlines(baseText);
  const qi = quote.trim() ? base.findIndex((l) => l.includes(quote.trim().split("\n")[0]!)) : -1;
  const body = normalizeBody(
    paraText.split("\n").flatMap((p) => {
      if (p.trim() === "") return [""];
      if (isShortItem(p.trim())) return [p.trim()];
      return splitSentences(p.trim());
    }),
  );
  if (qi < 0) return { lines: [...normalizeBody(base), "", ...body], range: [base.length, base.length] };
  let end = qi + 1;
  const qRest = quote.trim().split("\n").slice(1);
  for (const q of qRest) {
    if (q.trim() && end < base.length && base[end]!.includes(q.trim())) end++;
    else break;
  }
  return { lines: [...base.slice(0, qi), ...body, ...base.slice(end)], range: [qi, end] };
}
