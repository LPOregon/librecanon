// Sentence splitting and range splicing for the editor (SPEC §4, §9).
// splitSentences ports tools/bylaws2md.py split_sentences: abbreviations whose
// trailing period never ends a sentence. One deliberate divergence: a lone lowercase list marker ("a.") never ends a sentence here,
// because hand-written texts carry "a. Each delegate..." lines that the editor must not split; the importer never produces them.
// The last alternative is a lettered list marker ("a. Each delegate...") that opens a sentence: it never ends one.
const ABBREV =
  /(?:\b(?:Sec|Art|Arts|No|Nos|St|Mr|Mrs|Ms|Dr|Inc|Co|Comm|vs|v|etc|e\.g|i\.e)|\b[A-Z]\.[A-Z])\.$|^[a-z]\.$/;

const BOUNDARY = /[.?!]["”]?\s+(?=[A-Z"“(])/g;
/** ITEM lines (bylaws2md.py:19): short ones pass through unsplit (bylaws2md.py:106). */
export const ITEM = /^(\([a-z0-9]{1,4}\)|[a-z]\)|\d+\.)\s+/;
const HEADING_LINE = /^#{1,6} /;

/** True for short list-item lines, which the importer and the editor both keep on one line. */
export function isShortItem(line: string): boolean {
  return ITEM.test(line) && line.length < 200;
}

/** Lines that are never joined into a flowing paragraph nor re-split: headings and short list items. */
export const isStandalone = (line: string): boolean => HEADING_LINE.test(line) || isShortItem(line);

/** Split a paragraph into one-sentence-per-line lines (SPEC §4). */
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

/** SPEC §5 branch name: `<prefix>p/<id>-<slug>`. */
export function newBranchFor(_setId: string, prefix: string, id: string, slug: string): string {
  return `${prefix}p/${id}-${slug}`;
}

/**
 * The wording field's text for source lines `[start, end)`: consecutive sentence lines flow into one paragraph; blank lines separate
 * paragraphs; headings and short list items keep their own line. The inverse of what `spliceRange` rebuilds.
 */
export function wordingOf(lines: readonly string[], start: number, end: number): string {
  const out: string[] = [];
  let open = false;
  for (const l of lines.slice(start, end)) {
    if (l.trim() === "") {
      out.push("");
      open = false;
    } else if (HEADING_LINE.test(l)) {
      out.push(l);
      open = false;
    } else if (ITEM.test(l)) {
      // A list item starts its own line; the sentences split off a long one flow on after it.
      out.push(l);
      open = true;
    } else if (open) {
      out[out.length - 1] += ` ${l}`;
    } else {
      out.push(l);
      open = true;
    }
  }
  return out.join("\n");
}

/** Wording back to one-sentence-per-line lines, blank runs normalised. */
export function linesOfWording(wording: string): string[] {
  return normalizeBody(
    wording.split("\n").flatMap((p) => {
      const t = p.trim();
      if (t === "") return [""];
      if (isStandalone(t)) return [t];
      return splitSentences(t);
    }),
  );
}

/**
 * Replace source lines `[start, end)` with `wording`, rebuilt to one sentence per line. `start === end` inserts, set off from its
 * neighbours by a blank line so a new section never runs into the paragraph or heading around it.
 */
export function spliceRange(base: readonly string[], start: number, end: number, wording: string): string[] {
  const body = linesOfWording(wording);
  const s = Math.max(0, Math.min(start, base.length));
  const e = Math.max(s, Math.min(end, base.length));
  if (s === e && body.length > 0) {
    if (s > 0 && base[s - 1]!.trim() !== "") body.unshift("");
    if (e < base.length && base[e]!.trim() !== "") body.push("");
  }
  return [...base.slice(0, s), ...body, ...base.slice(e)];
}

