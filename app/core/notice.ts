// The amendment stated formally, for the Notice (RONR 57:14; forms of Amend 12:8-9, 12:26, 12:46-47, 12:56). Pure: no Svelte, no app state.
// shortcut: no paragraph forms (12:8 1(b), 2(b), 3(b) substitute); a whole paragraph or section is quoted as sentences, which is exact but not RONR's terminology, and a passage that spans headings is quoted flat. Upgrade if a committee wants "substitute" in its Notice.
import { labelNumber, type Provision } from "./structuralNumbering";
import { articlesTouched, citeParts, formalCite, type Touched } from "./compute";
import { pluralWord } from "./edit/sections";
import type { Edit } from "./merge/merge";
import { diffWithBlanks, type DiffPart } from "./redline";

const HEADING = /^#{1,3} /;
const q = (s: string) => `“${s}”`;
const partText = (p: DiffPart) => p.tokens.map((t) => ("text" in t ? t.text : `[[${t.blank}]]`)).join("");
// Whole-word occurrences, overlapping ones too: "on" does not count inside "Section", "a a" is twice in "a a a", and "," counts beside a word.
const count = (hay: string, needle: string) =>
  needle
    ? (
        hay.match(
          new RegExp(
            `(?=${/^\w/.test(needle) ? "(?<!\\w)" : ""}${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${/\w$/.test(needle) ? "(?!\\w)" : ""})`,
            "g",
          ),
        ) ?? []
      ).length
    : 0;
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
export const nth = (n: number) =>
  ORDINALS[n - 1] ?? `${n}${(n % 100) - (n % 10) === 10 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
// How often a run of whole sentences occurs among a section's sentences (one per line, SPEC §4).
const repeats = (sentences: string[], run: string[]) => sentences.filter((_, i) => run.every((l, j) => sentences[i + j] === l)).length;

/** `the sentence “…”`, or just the quoted text when a heading is among the lines (markers removed).
 * `first` numbers the sentences (`the third sentence “…”`) when the same run also occurs elsewhere in the section. */
function quoted(lines: string[], first?: number): string {
  const text = q(lines.map((l) => l.replace(/^#{1,6} /, "")).join(" "));
  if (lines.some((l) => HEADING.test(l))) return text;
  if (first === undefined) return `${lines.length === 1 ? "the sentence" : "the sentences"} ${text}`;
  const last = first + lines.length - 1;
  return lines.length === 1
    ? `the ${nth(first)} sentence ${text}`
    : `the ${nth(first)} ${lines.length === 2 ? "and" : "through"} ${nth(last)} sentences ${text}`;
}

/** The shortest run of at least 3 whole words next to the change that occurs once in `hay`; null when even the whole side repeats. */
function unique(words: string[], hay: string, fromEnd: boolean): string | null {
  for (let n = Math.min(3, words.length); n <= words.length; n++) {
    const run = (fromEnd ? words.slice(-n) : words.slice(0, n)).join(" ");
    if (count(hay, run) === 1) return run;
  }
  return null;
}

export function formalStatement(base: string[], edit: Edit, docTitle: string | null, unit?: string): string {
  const [i1, i2] = edit;
  const old = base.slice(i1, i2).filter((l) => l.trim() !== "");
  const next = edit[2].filter((l) => l.trim() !== "");

  // Where: each article or section the edit reaches. An article-only entry is dropped when a section of it is also named.
  // An edit that consumes a heading names that heading's place, not the section it started in.
  const all = articlesTouched(base, [edit], unit);
  const own = i1 < i2 && base[i1]?.startsWith("#") && all.length > 1 ? all.slice(1) : all;
  const touched = own.filter((t) => t.article);
  const kept: Touched[] = touched.filter((t) => t.section || !touched.some((o) => o.article === t.article && o.section));
  const where = citeAll(kept) || docTitle || "the text";
  const cite = kept.length > 0 && docTitle ? `${docTitle}, ${where}` : where;
  const lead = `To amend ${cite}${kept.some((t) => t.section) ? "," : ""} by `;
  if (old.length === 0 && next.length === 0) {
    const delta = edit[2].length - (i2 - i1);
    const count = Math.abs(delta);
    const blanks = count === 1 ? "a blank line" : `${count} blank lines`;
    return lead + (delta > 0 ? `inserting ${blanks}.` : delta < 0 ? `striking out ${blanks}.` : "changing blank lines.");
  }

  // The section the change sits in, for telling whether a quoted word is ambiguous.
  let start = i1 - 1;
  while (start > 0 && !HEADING.test(base[start]!)) start--;
  let end = i2;
  while (end < base.length && !HEADING.test(base[end]!)) end++;
  const section = base.slice(Math.max(start, 0), end).join(" ");
  const isSentence = (l: string) => l.trim() !== "" && !/^#{1,6} /.test(l);
  const sentences = base.slice(Math.max(start, 0), end).filter(isSentence);
  const preceding = base.slice(Math.max(start, 0), i1).filter(isSentence).length;

  const body = wordForm(old, next, section, preceding + 1) ?? wholeForm(base, i1, old, next, sentences, preceding);
  const last = (lead + body).at(-2);
  return `${lead}${body}${(lead + body).endsWith("”") && last && ".?!".includes(last) ? "" : "."}`;
}

/** "Article IV, Section 2"; sections of one article join as "Article IV, Sections 2 and 3" (Planks for a plank document); other places join with " and ". */
function citeAll(entries: Touched[]): string {
  const groups = new Map<string, { unit: string; nums: string[] }>();
  for (const t of entries) {
    const { art, unit, num } = citeParts(t);
    if (num === undefined) {
      groups.set(formalCite(t), { unit: "", nums: [] });
      continue;
    }
    const key = `${art}, ${unit}`;
    groups.set(key, { unit, nums: [...(groups.get(key)?.nums ?? []), num] });
  }
  return [...groups]
    .map(([key, { unit, nums }]) => {
      if (nums.length === 0) return key;
      const list = nums.length === 1 ? nums[0]! : `${nums.slice(0, -1).join(", ")}${nums.length > 2 ? "," : ""} and ${nums.at(-1)}`;
      return `${key.slice(0, -unit.length)}${nums.length > 1 ? pluralWord(unit) : unit} ${list}`;
    })
    .join(" and ");
}

/** `ordinal` is the changed sentence's place in its section, named only when no words locate the change within the section. */
function wordForm(old: string[], next: string[], section: string, ordinal: number): string | null {
  if (old.length !== 1 || next.length !== 1 || [...old, ...next].some((l) => HEADING.test(l))) return null;
  const parts = diffWithBlanks(old, next);
  const first = parts.findIndex((p) => p.change !== "same");
  if (first < 0) return null; // nothing changed
  let last = parts.length - 1;
  while (parts[last]!.change === "same") last--;
  const clause = parts.slice(first, last + 1);
  if (clause.some((p) => p.change === "same")) return null; // changes in more than one place: strike out the sentence (12:47)
  const before = parts.slice(0, first).map(partText).join("");
  const after = parts
    .slice(last + 1)
    .map(partText)
    .join("");
  const D = clause
    .filter((p) => p.change === "del")
    .map(partText)
    .join("")
    .trim();
  const I = clause
    .filter((p) => p.change === "ins")
    .map(partText)
    .join("")
    .trim();
  if (!D && !I) return null; // spacing only
  const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
  // Where in `hay` the change sits: nothing when the struck words occur there once, else a unique run beside them; null when nothing locates it.
  const place = (hay: string): string | null => {
    if (D && count(hay, D) === 1) return "";
    const b = unique(words(before), hay, true);
    if (b !== null) return ` after the words ${q(b)}`;
    const a = unique(words(after), hay, false);
    return a !== null ? ` before the words ${q(a)}` : null;
  };
  const inSentence = place(old[0]!);
  const where = place(section) ?? (inSentence === null ? null : `${inSentence} in the ${nth(ordinal)} sentence`);
  if (where === null) return null; // repeated within its own sentence too: strike out the sentence and insert the new one
  if (D && I) return `striking out ${q(D)} and inserting ${q(I)}${where}`;
  if (D) return `striking out ${q(D)}${where}`;
  // Words placed at the end of the sentence are added (12:8 1(a)).
  return `${/^[\s.,;:!?)”"]*$/.test(after) && words(before).length > 0 ? "adding" : "inserting"} ${q(I)}${where}`;
}

/** `sentences` are the section's; `preceding` of them come before the edit. A quoted run that repeats there is numbered. */
function wholeForm(base: string[], i1: number, old: string[], next: string[], sentences: string[], preceding: number): string {
  if (old.length === 0) {
    const prev = base
      .slice(0, i1)
      .filter((l) => l.trim() !== "")
      .at(-1);
    if (prev === undefined || HEADING.test(prev)) return `inserting at its beginning ${quoted(next)}`;
    return `inserting ${quoted(next)} after ${quoted([prev], repeats(sentences, [prev]) > 1 ? preceding : undefined)}`;
  }
  const struck = quoted(old, repeats(sentences, old) > 1 ? preceding + 1 : undefined);
  return next.length === 0 ? `striking out ${struck}` : `striking out ${struck} and inserting ${quoted(next)}`;
}

/** Consequential changes within one sibling run, named by the caller's adopted parent. */
export function renumberingStatement(provisions: readonly Provision[], noun = "Section"): string {
  const shifts = provisions.filter((p) => p.adoptedLabel && p.resultLabel && p.adoptedLabel !== p.resultLabel);
  if (!shifts.length) return "";
  const list = (labels: string[]) => (labels.length < 2 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);
  const what = shifts.length === 1 ? noun : pluralWord(noun);
  return `Renumber ${what} ${list(shifts.map((p) => labelNumber(p.adoptedLabel!)))} as ${what} ${list(shifts.map((p) => labelNumber(p.resultLabel!)))}${shifts.length === 1 ? "" : ", respectively"}.`;
}
