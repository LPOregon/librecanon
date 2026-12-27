// Sentence splitting and range splicing for the editor (SPEC §4, §9).
// Keep the abbreviation and lowercase list-marker rules aligned with tools/bylaws2md.py.
const ABBREV = /(?:\b(?:Sec|Art|Arts|No|Nos|St|Mr|Mrs|Ms|Dr|Inc|Co|Comm|vs|v|etc|e\.g|i\.e)|\b[A-Z]\.[A-Z])\.$|^[a-z]\.$/;

const BOUNDARY = /[.?!]["”]?\s+(?=[A-Z"“(])/g;
/** ITEM lines (bylaws2md.py:19): short ones pass through unsplit (bylaws2md.py:106). */
export const ITEM = /^(\([a-z0-9]{1,4}\)|[a-z]\)|\d+\.)\s+/;
const HEADING_LINE = /^#{1,6} /;

/** True for short list-item lines, which the importer and the editor both keep on one line. */
export function isShortItem(line: string): boolean {
  return ITEM.test(line) && line.length < 200;
}

/** Markdown block lines that stand alone in a Markdown source: list bullets (typographic ones as pasted too), table rows, quotes (the importer keeps each whole). */
export const MD_BLOCK = /^([-*+•◦▪‣] |\||> ?)/u;

/** Lines that are never joined into a flowing paragraph nor re-split: headings, Markdown block lines and short list items. */
const isStandalone = (line: string): boolean => HEADING_LINE.test(line) || MD_BLOCK.test(line) || isShortItem(line);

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

/**
 * The wording field's text for source lines `[start, end)`: consecutive sentence lines flow into one paragraph; blank lines separate
 * paragraphs; headings, Markdown block lines and short list items keep their own line. The inverse of what `spliceRange` rebuilds.
 */
export function wordingOf(lines: readonly string[], start: number, end: number): string {
  const out: string[] = [];
  let open = false;
  for (const l of lines.slice(start, end)) {
    if (l.trim() === "") {
      out.push("");
      open = false;
    } else if (HEADING_LINE.test(l) || MD_BLOCK.test(l)) {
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
  // The blank line that sets the range off from its neighbours is not wording: `spliceRange` puts it back.
  while (out[0] === "") out.shift();
  while (out.at(-1) === "") out.pop();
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

/** Wording as a reader gets it, typed or stored: one line a paragraph, so a preview and the saved lines break in the same places. */
export function flowed(wording: string): string {
  const lines = linesOfWording(wording);
  return wordingOf(lines, 0, lines.length);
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
  // A range that carried the blank line setting it off (an inserted section's own leading blank) keeps it: the wording has none of its own.
  if (s < e && body.length > 0) {
    if (base[s]!.trim() === "" && s > 0 && base[s - 1]!.trim() !== "") body.unshift("");
    if (base[e - 1]!.trim() === "" && e < base.length && base[e]!.trim() !== "") body.push("");
  }
  const before = base.slice(0, s);
  const after = base.slice(e);
  // Striking the lines (empty wording) must not leave the two blank lines that surrounded them side by side, or a blank first line.
  if (body.length === 0 && s < e) {
    if (after.length === 0) while (before.length > 0 && before[before.length - 1]!.trim() === "") before.pop();
    while (after.length > 0 && after[0]!.trim() === "" && (before.length === 0 || before[before.length - 1]!.trim() === "")) after.shift();
  }
  return [...before, ...body, ...after];
}

/** Where the words around a hit start and stop: up to `before` and `after` characters either side, cut at a word boundary so neither end splits a word. */
export function hitContext(text: string, at: number, length: number, before = 36, after = 92): { lead: number; tail: number } {
  let lead = Math.max(0, at - before);
  while (lead > 0 && lead < at && /\S/.test(text[lead - 1]!)) lead++;
  const from = at + length;
  let tail = Math.min(text.length, from + after);
  while (tail < text.length && tail > from && /\S/.test(text[tail]!)) tail--;
  return { lead, tail };
}
