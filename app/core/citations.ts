// The one reader of written citations ("Article V, Section 2", "Sections 3 and 4 of Article II"): what a line cites, and which adopted
// heading that is. `structuralCitations.ts` asks where a cited heading moves; `citedElsewhere` asks who cites a changed one (SPEC §15).
import { SPELLED, wordNumber } from "./numberWords";
import { HEADING } from "./outline";
import { hitContext } from "./edit/split";
import { bodyStart, plainBlanks } from "./redline";
import { splitlines, type Edit } from "./merge/merge";
import { adoptedHeadings, labelNumber, type AdoptedHeading } from "./structuralNumbering";
import type { SetSnapshot, SnapProposal } from "./snapshot";

export type Ref = {
  text: string;
  start: number;
  end: number;
  kind?: string;
  article?: string;
  section?: string;
  plank?: string;
  /** The first of a "through"/"to" pair in a list: the other end. */
  through?: Ref;
};

// A number word in small letters ("rule one way or the other") is no number. The patterns below take any case, so it is blanked first.
const SMALL_WORD = /(?<![\w-])[a-z]{3,}(?:-[a-z]+)?(?!\w)/g;
const token = `[0-9]+(?:\\.[0-9]+)*|[IVXLCDM]+|${SPELLED}`;
const section = `(?:\\bSec(?:tion)?\\.? +|§ *)(${token})`;
const article = `\\b(Art(?:icle)?\\.?|Rule) +(${token})`;
// "Section 2 of Article VII", "Section 2(a) of Article VII": the article belongs to the section's citation, it is not one of its own.
const subsections = "(?:\\([\\dA-Za-z]+\\))*";
const ofArticle = `,? +of +(Art(?:icle)?\\.?|Rule) +(${token})\\b`;
const reference = new RegExp(
  `(${article})(?:,? +${section}${subsections})?|${section}${subsections}(?:${ofArticle})?|\\bPlank +(${token})`,
  "gi",
);

/** What reads the document named right after a citation (" of the Bylaws"), among these titles. */
export function documentNamed(titles: string[]): RegExp | undefined {
  const pattern = [...titles]
    .sort((a, b) => b.length - a.length)
    .map((title) => title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  return pattern ? new RegExp(`^[ \t]+(?:of|in)[ \t]+(?:the[ \t]+)?(${pattern})(?=[.,;:)\\s]|$)`, "i") : undefined;
}

// "Articles II, III, and V": each listed number is one citation. A "through"/"to" range yields its endpoints, the first naming the other.
const plural = new RegExp(
  `(?<![\\w§])(Articles|Arts\\.|Rules|Sections|Secs\\.?|Planks|§§) *(${token})\\b((?:(?:,? +(?:and|or) +|, *| +(?:through|to) +)(?:${token})\\b)*)`,
  "gi",
);
const item = new RegExp(`(,? +(?:and|or) +|, *| +(?:through|to) +)(${token})\\b`, "gi");
const owning = new RegExp(`(?:\\b(Art(?:icle)?\\.?|Rule) +(${token}),? +$)`, "i");
// "Section 2 of Article II, Sections 3 and 4 of Article III": Article II is Section 2's, not the list's.
const taken = new RegExp(`(?<![\\w.])(?:${token})${subsections}${ofArticle},? +$`, "i");
const trailing = new RegExp(`^${subsections}`);
const owned = new RegExp(`^${subsections}(?:${ofArticle})?`, "i");
// One spelling for every form, so a citation kept in other words ("Art. II, § 2", "Section 2 of Article II") is the same citation.
type Parts = Pick<Ref, "kind" | "article" | "section" | "plank">;
const textOf = ({ kind, article, section, plank }: Parts): string =>
  plank
    ? `Plank ${plank}`
    : [article && `${/^rule/i.test(kind!) ? "Rule" : "Article"} ${article}`, section && `Section ${section}`].filter(Boolean).join(", ");
const ref = (start: number, end: number, parts: Parts): Ref => ({ text: textOf(parts), start, end, ...parts });
export const refsIn = (line: string): Ref[] => {
  const text = line.replace(SMALL_WORD, (word) => (wordNumber(word) ? "\0".repeat(word.length) : word));
  const read: Array<[number, number]> = [];
  const out: Ref[] = [...text.matchAll(plural)].flatMap((m) => {
    if (!m[3]) return [];
    const word = m[1]!.toLowerCase();
    let start = m.index;
    let end = start + m[0].length;
    // What a list cites is read here, with the article its sections sit under; the single references are read from the rest.
    const consume = () => read.push([start, end]);
    // A lowercase Roman-looking item ("i.e.", "md") is a word, not a number.
    const items = [{ n: m[2]!, ranged: false }, ...[...m[3]!.matchAll(item)].map((x) => ({ n: x[2]!, ranged: /through|to/i.test(x[1]!) }))];
    const numbers = items.map((x) => x.n).filter((n) => !/^[a-z]+$/.test(n));
    const listed = (parts: (n: string) => Parts): Ref[] => {
      const refs = items.map(({ n }) => (/^[a-z]+$/.test(n) ? null : ref(start, end, parts(n))));
      items.forEach(({ ranged }, i) => {
        const [from, to] = [refs[i - 1], refs[i]];
        if (ranged && from && to) from.through = to;
      });
      return refs.filter((x) => x !== null);
    };
    if (word.startsWith("art") || word === "rules") {
      consume();
      const kind = word.startsWith("art") ? "Article" : "Rule";
      return listed((n) => ({ kind, article: n }));
    }
    if (word === "planks") {
      consume();
      return listed((n) => ({ plank: n }));
    }
    // Sections listed under an article ("Article II, Sections 3 and 4", "Sections 3 and 4 of Article II") belong to it.
    // Only the words right before the list: a citation is short, and a line of many lists would otherwise be read once for each.
    const from = Math.max(0, m.index - 200);
    const ahead = text.slice(from, m.index);
    const before = taken.test(ahead) ? null : owning.exec(ahead);
    const after = owned.exec(text.slice(end))!;
    const [, kind, article] = before ?? after;
    // A list with no number in it cites nothing, and leaves the article named beside it to be read.
    if (numbers.length) {
      if (before) start = from + before.index;
      end += (before ? trailing.exec(text.slice(end))! : after)[0].length;
    }
    consume();
    return listed((n) => ({ section: n, ...(article && { kind, article }) }));
  });
  let rest = "";
  for (const [start, end] of read) rest += text.slice(rest.length, start) + "\0".repeat(end - Math.max(start, rest.length));
  rest += text.slice(rest.length);
  for (const m of rest.matchAll(reference)) {
    const [, , kind, article, section, bare, ofKind, ofNumber, plank] = m;
    out.push(ref(m.index, m.index + m[0].length, { kind: kind ?? ofKind, article: article ?? ofNumber, section: section ?? bare, plank }));
  }
  return out.sort((a, b) => a.end - b.end);
};

const depthAt = (lines: readonly string[], line: number): string => /^#*/.exec(lines[line] ?? "")![0];
const crossesArticle = (lines: readonly string[], from: number, to: number): boolean =>
  lines.slice(from + 1, to).some((l) => l.startsWith("## "));

/**
 * The adopted heading a reference names, and the article it was looked up in when the reference gives one. `local` is the line of the
 * article the citing line sits in, for a section cited without one; null when the citation is of another document. Nothing when no
 * heading, or more than one, answers to it.
 */
export function targetOf<H extends AdoptedHeading>(
  { kind, article, section, plank }: Ref,
  lines: readonly string[],
  headings: readonly H[],
  local: number | null,
): { heading: H; article?: H } | undefined {
  // "Article 2" is how some cite ARTICLE TWO.
  const value = (n: string) => String(wordNumber(n) || n.toUpperCase());
  const equalNumber = (label: string, n: string) => value(labelNumber(label)) === value(n);
  const articles =
    article &&
    headings.filter(
      (h) =>
        lines[h.line]?.startsWith("## ") &&
        h.label.toLowerCase().startsWith(/^rule/i.test(kind!) ? "rule " : "article ") &&
        equalNumber(h.label, article),
    );
  if (articles && articles.length !== 1) return;
  const parent = articles ? articles[0]!.line : local;
  const found =
    section || plank
      ? headings.filter((h) => {
          if (!equalNumber(h.label, section ?? plank!)) return false;
          if (plank) return /^plank /i.test(h.label);
          return lines[h.line]?.startsWith("### ") && (parent === null || (h.line > parent && !crossesArticle(lines, parent, h.line)));
        })
      : articles || [];
  const [heading] = found;
  return heading && found.length === 1 ? { heading, ...(section && articles && { article: articles[0] }) } : undefined;
}

/** One changed place: the heading unit the change is in (null for a section it adds), and the headings whose citations it bears on. */
type Unit = { doc: string; unit: number | null; hits: number[] };
type DocEdits = { doc: string; edits: readonly Edit[] };
export type CitationQuery = { units: Unit[]; edited: Array<{ doc: string; ranges: Array<[number, number]> }> };

/**
 * The heading units these edits change, by the rules of `articlesTouched` (compute.ts), as lines. A change to a section bears on its
 * article too; an article's own text does not bear on its sections; a new section changes its article, and a new article nothing.
 */
export function unitsTouched(lines: readonly string[], edits: readonly Edit[]): Array<Omit<Unit, "doc">> {
  const out = new Map<string, Omit<Unit, "doc">>();
  const add = (unit: number | null, hits: number[]) => {
    const on = hits.filter((n) => n >= 0);
    if (on.length) out.set(`${unit}|${on}`, { unit, hits: on });
  };
  for (const [i1, i2, replacement] of edits) {
    let start = Math.max(0, Math.min(i1, lines.length));
    const end = Math.max(start, Math.min(i2, lines.length));
    while (start < end && !lines[start]!.trim()) start++;
    let article = lines.slice(0, start).findLastIndex((l) => l.startsWith("## "));
    const section = lines.slice(0, start).findLastIndex((l) => l.startsWith("### "));
    const first = replacement.find((line) => line.trim()) ?? "";
    if (i1 === i2 && /^#{2,3} /.test(first)) {
      if (first.startsWith("### ")) add(null, [article]);
      continue;
    }
    if (!(start < end && /^#{2,3} /.test(lines[start]!))) {
      if (section > article) add(section, [section, article]);
      else add(article, [article]);
    }
    for (let n = start; n < end; n++) {
      if (lines[n]!.startsWith("## ")) add((article = n), [n]);
      else if (lines[n]!.startsWith("### ")) add(n, [n, article]);
    }
  }
  return [...out.values()];
}

/** `targets`: each heading the line cites, as "doc:line", with the citation as `refsIn` words it. */
type Citing = { doc: string; line: number; article: number; unit: number; targets: Map<string, string> };
const indexes = new WeakMap<SetSnapshot["documents"], Citing[]>();

/** Every line of the adopted texts that cites a heading of the set, once per snapshot: nothing in it depends on a proposal. */
function citingLines(set: SetSnapshot): Citing[] {
  const cached = indexes.get(set.documents);
  if (cached) return cached;
  const defs = set.config.documents ?? [];
  const named = documentNamed(defs.map((d) => d.title));
  const docs = new Map(
    set.documents.map((d) => {
      const lines = splitlines(d.base.text);
      return [d.id, { lines, headings: adoptedHeadings(lines, defs.find((c) => c.id === d.id)?.structure) }];
    }),
  );
  const out: Citing[] = [];
  for (const [doc, { lines }] of docs) {
    let [article, unit] = [-1, -1];
    for (let line = bodyStart(lines); line < lines.length; line++) {
      const text = lines[line]!;
      if (HEADING.test(text)) unit = line;
      if (text.startsWith("## ")) article = line;
      if (text.startsWith("#")) continue;
      const targets = new Map<string, string>();
      for (const ref of refsIn(text)) {
        const next = text.slice(ref.end);
        if (/^[A-Za-z\d]/.test(next)) continue;
        const title = named?.exec(next)?.[1]?.toLowerCase();
        const to = defs.find((d) => d.title.toLowerCase() === title)?.id ?? doc;
        const target = docs.get(to);
        if (!target) continue;
        const find = (r: Ref) => targetOf(r, target.lines, target.headings, to === doc ? article : null)?.heading.line;
        const from = find(ref);
        if (from === undefined) continue;
        const cite = (at: number) => targets.has(`${to}:${at}`) || targets.set(`${to}:${at}`, ref.text);
        cite(from);
        const last = ref.through && find(ref.through);
        const depth = depthAt(target.lines, from);
        // A range is every heading of its level between its ends; sections only within one article.
        if (last === undefined || depth !== depthAt(target.lines, last)) continue;
        if (depth === "###" && crossesArticle(target.lines, from, last)) continue;
        for (const h of target.headings) if (h.line > from && h.line < last && depthAt(target.lines, h.line) === depth) cite(h.line);
      }
      if (targets.size) out.push({ doc, line, article, unit, targets });
    }
  }
  indexes.set(set.documents, out);
  return out;
}

/** What `changes` ask of the adopted text, small and comparable, so a screen looks again only when it differs. */
export const citationQuery = (set: SetSnapshot, changes: readonly DocEdits[], edited: readonly DocEdits[]): CitationQuery => ({
  units: changes.flatMap(({ doc, edits }) =>
    unitsTouched(splitlines(set.documents.find((d) => d.id === doc)?.base.text ?? ""), edits).map((u) => ({ doc, ...u })),
  ),
  edited: edited.map(({ doc, edits }) => ({ doc, ranges: edits.flatMap(([i, j]): Array<[number, number]> => (i < j ? [[i, j]] : [])) })),
});

/** `cites`: the citation on that line, as `refsIn` words it. */
export type CitedAt = { doc: string; line: number; cites: string };

export const citedBy = (set: SetSnapshot, { units, edited }: CitationQuery): CitedAt[] =>
  units.length === 0
    ? []
    : citingLines(set).flatMap(({ doc, line, unit, targets }) => {
        if (edited.some((e) => e.doc === doc && e.ranges.some(([i, j]) => i <= line && line < j))) return [];
        const keys = units.flatMap((u) => (u.doc === doc && u.unit === unit ? [] : u.hits.map((n) => `${u.doc}:${n}`)));
        const cites = keys.map((k) => targets.get(k)).find(Boolean);
        return cites ? [{ doc, line, cites }] : [];
      });

/**
 * The adopted lines elsewhere that cite what `changes` change (SPEC §9 In this proposal), in document order. `edited` is every change in
 * effect: a citing line it replaces is left out, and so is one inside the changed unit itself.
 */
export const citedElsewhere = (set: SetSnapshot, changes: readonly DocEdits[], edited: readonly DocEdits[]): CitedAt[] =>
  citedBy(set, citationQuery(set, changes, edited));

/**
 * The adopted lines that cite each heading itself, by "doc:line" of the heading (SPEC §8 Text): citing a section is not citing its article,
 * nor the other way round, and a line inside the heading's own unit is not counted.
 */
export function citesOf(set: SetSnapshot): Map<string, CitedAt[]> {
  const out = new Map<string, CitedAt[]>();
  for (const { doc, line, article, unit, targets } of citingLines(set)) {
    for (const [target, cites] of targets) {
      if (target === `${doc}:${unit}` || target === `${doc}:${article}`) continue;
      out.set(target, [...(out.get(target) ?? []), { doc, line, cites }]);
    }
  }
  return out;
}

/**
 * What a proposal's page and its note on Text list (SPEC §8): the provisions elsewhere that cite what it changes, an amendment's own
 * changes only. `docs` are the documents it changes.
 */
export function citedByProposal(set: SetSnapshot, p: SnapProposal, parent?: SnapProposal): { rows: CitedAt[]; docs: string[] } {
  const edited = Object.entries(p.edits).map(([doc, edits]) => ({ doc, edits: edits as unknown as Edit[] }));
  const changes = edited
    .map(({ doc, edits }) => {
      const base = splitlines(set.documents.find((d) => d.id === doc)?.base.text ?? "");
      return { doc, edits: ownEdits(base, edits, parent?.edits[doc] as unknown as Edit[] | undefined) };
    })
    .filter((c) => c.edits.length > 0);
  return { rows: citedElsewhere(set, changes, edited), docs: changes.map((c) => c.doc) };
}

/** An edit where the diff may place it in more than one spot (beside a repeated line), moved down as far as it goes. */
const settled = (base: readonly string[], [i1, i2, rep]: Edit): string => {
  let [i, j] = [i1, i2];
  const lines = [...rep];
  if (i === j) for (; i < base.length && base[i] === lines[0]; j = ++i) lines.push(lines.shift()!);
  else if (!lines.length) for (; j < base.length && base[i] === base[j]; i++) j++;
  return JSON.stringify([i, j, lines]);
};

/**
 * The edits an amendment makes itself: those its parent does not make too. Known limit: a change that shares a hunk with one of the
 * parent's counts with the whole hunk.
 */
export function ownEdits(base: readonly string[], edits: readonly Edit[], parentEdits: readonly Edit[] = []): Edit[] {
  const theirs = new Set(parentEdits.map((e) => settled(base, e)));
  return edits.filter((e) => !theirs.has(settled(base, e)));
}

/** A citing line in plain words: no Markdown marks, a blank named in words, and a long one cut to what is around the citation. */
export function citingWords(set: SetSnapshot, { doc, line, cites }: CitedAt): string {
  const raw = splitlines(set.documents.find((d) => d.id === doc)?.base.text ?? "")[line] ?? "";
  const unmarked = raw
    .replace(/^\s*(?:[-*+•◦▪‣]|>)\s+/u, "")
    .replace(/!?\[([^[\]]*)\]\([^()\s]*\)/g, "$1")
    .replace(/\*{1,3}|`+|(?<!\w)_{1,3}|_{1,3}(?!\w)/g, "");
  const text = plainBlanks(unmarked, () => undefined).trim();
  if (text.length <= 280) return text;
  const at = refsIn(text).find((r) => r.text === cites);
  const { lead, tail } = hitContext(text, at?.start ?? 0, at ? at.end - at.start : 0, 90, 150);
  return `${lead > 0 ? "…" : ""}${text.slice(lead, tail).trim()}${tail < text.length ? "…" : ""}`;
}
