// What the editor knows about one passage it is changing, apart from the screen: the saved-draft reader, the section's wording, the
// titles it proposes, and the checks on a blank. Pure functions over their arguments (no runes, no stores), so each is tested alone.
import { articlesTouched, shortCite, subUnitOf } from "../compute";
import { cutText } from "../format";
import { FILING_KEY } from "../ids";
import { splitlines } from "../merge/merge";
import type { DocDef, SetSnapshot } from "../snapshot";
import { nth } from "../notice";
import { projectNumbering, provisionAt } from "../structuralNumbering";
import { placesOf, unitWords } from "./sections";
import type { Seed } from "./selection";
import { spliceRange, wordingOf } from "./split";
import { readMotions, type Motion } from "./motions";
import { LOCAL, type Comparison } from "./workbench";

/** A word-level piece of a passage already filed in an earlier motion from this editor, and the proposal it went into. */
export type Filed = { before: string; after: string; n: number; id: string };

/**
 * One passage being changed: wording for `[start, end)` of a document, or a new section inserted at `start`. A wording passage's
 * field follows the selected changes until the person types; then `text` is theirs, `from` is the wording it began from and `span`
 * the lines of the text it was written on that it replaces (fixed when typing begins).
 */
export type Passage = {
  key: number;
  seed: Seed;
  kind: "wording" | "section";
  text: string | null;
  from: string;
  span: [number, number] | null;
  filed: Filed[];
  heading: string;
  initial: string;
  draft: string;
};

export type SavedDraft = {
  heading?: string;
  text: string;
  span?: [number, number];
  filed: Filed[];
  /** The proposal's Title and written sections (Justification and the like) beside the wording, so a reload gives back the whole draft. */
  title?: string;
  /** `title` was made from the change, not typed. */
  autoTitle?: true;
  body?: Array<{ heading: string; text: string }>;
  /** What the proposal depends on (SPEC §5 `condition`); "" is a line the person emptied. */
  condition?: string;
  motions?: Motion[];
  motionTarget?: string;
  motionsInvalid?: true;
  filingKey?: string;
  /** The words the passage stood on (`groundOf`): it opens again only while they still read the same (`standsOn`). */
  ground?: string;
  /** The key of the first passage the editor had opened on. Unfiled proposals on one text are told apart by it. */
  with?: string;
  /** What the passage was: a strike, or a renamed heading. */
  strike?: true;
  rename?: true;
  /** `Seed.over`. */
  over?: string[];
  /** "Remove this change" was pressed on this passage of an edit: it is not opened again, and the proposal's change there stays out. */
  removed?: true;
};

/** The draft stored under `key`, or null when there is none or it is not one. `lines` is the length of the text it was written on. */
export const readDraft = (key: string, lines: number, storage: Pick<Storage, "getItem">): SavedDraft | null => {
  try {
    const raw = storage.getItem(key);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    const span = (v as { span?: unknown }).span;
    const filed = (v as { filed?: unknown }).filed;
    const title = (v as { title?: unknown }).title;
    const body = (v as { body?: unknown }).body;
    const motionRows = (v as { motions?: unknown }).motions;
    const motionTarget = (v as { motionTarget?: unknown }).motionTarget;
    const filingKey = (v as { filingKey?: unknown }).filingKey;
    const autoTitle = (v as { autoTitle?: unknown }).autoTitle;
    const condition = (v as { condition?: unknown }).condition;
    const over = (v as { over?: unknown }).over;
    const validSpan =
      Array.isArray(span) &&
      span.length === 2 &&
      span.every((n) => Number.isInteger(n) && n >= 0) &&
      span[0] <= span[1] &&
      span[1] <= lines;
    const motions = validSpan && typeof (v as { text?: unknown }).text === "string" ? readMotions(motionRows) : null;
    return {
      ...(motions
        ? { motions, ...(typeof motionTarget === "string" && { motionTarget }) }
        : motionRows !== undefined
          ? { motionsInvalid: true }
          : {}),
      ...(typeof title === "string" && { title }),
      ...(autoTitle === true && { autoTitle }),
      ...(typeof condition === "string" && { condition }),
      ...((v as { removed?: unknown }).removed === true && { removed: true as const }),
      ...(typeof (v as { ground?: unknown }).ground === "string" && { ground: (v as { ground: string }).ground }),
      ...(typeof (v as { with?: unknown }).with === "string" && { with: (v as { with: string }).with }),
      ...((v as { strike?: unknown }).strike === true && { strike: true as const }),
      ...((v as { rename?: unknown }).rename === true && { rename: true as const }),
      ...(Array.isArray(over) && over.every((x): x is string => typeof x === "string") && { over }),
      ...(typeof filingKey === "string" && FILING_KEY.test(filingKey) && { filingKey }),
      ...(Array.isArray(body) && {
        body: body.flatMap((b) =>
          b && typeof b.heading === "string" && typeof b.text === "string" ? [{ heading: b.heading, text: b.text }] : [],
        ),
      }),
      heading: String((v as { heading?: unknown }).heading ?? ""),
      text: String((v as { text?: unknown }).text ?? ""),
      // A span that does not fit the text it was written on is not trusted: the passage falls back to its own lines.
      ...(validSpan && { span: [span[0], span[1]] as [number, number] }),
      filed: Array.isArray(filed)
        ? filed.flatMap((f): Filed[] =>
            f &&
            typeof f.before === "string" &&
            typeof f.after === "string" &&
            Number.isInteger(f.n) &&
            f.n >= 0 &&
            typeof f.id === "string"
              ? [{ before: f.before, after: f.after, n: f.n, id: f.id }]
              : [],
          )
        : [],
    };
  } catch {
    return null;
  }
};

/** Two seeds name the same place: the same document and overlapping lines, or the same insertion point. */
export const touches = (a: Seed, b: Seed): boolean =>
  a.docId === b.docId && (a.start === a.end && b.start === b.end ? a.start === b.start : a.start < b.end && b.start < a.end);

/**
 * One passage for `seed` and the wording passages it touches: the union of their lines, each old passage's typed text in its place.
 * `text` is null when none had typed text. An old passage that already holds the seed is given back as it is.
 */
export function widened(
  lines: readonly string[],
  olds: ReadonlyArray<{ start: number; end: number; text: string | null }>,
  seed: { start: number; end: number },
): { start: number; end: number; text: string | null } {
  const start = Math.min(seed.start, ...olds.map((o) => o.start));
  const end = Math.max(seed.end, ...olds.map((o) => o.end));
  const holds = olds.find((o) => o.start === start && o.end === end);
  if (holds) return { start, end, text: holds.text };
  if (olds.every((o) => o.text === null)) return { start, end, text: null };
  let built = [...lines];
  // Bottom up, so the lines above keep their numbers.
  for (const o of [...olds].sort((a, b) => b.start - a.start)) if (o.text !== null) built = spliceRange(built, o.start, o.end, o.text);
  return { start, end, text: wordingOf(built, start, built.length - (lines.length - end)) };
}

/** The words a passage stands on: its own lines, or for a new section the lines around the place it goes in at. */
export const groundOf = (lines: readonly string[], { start, end }: { start: number; end: number }): string =>
  start < end ? wordingOf(lines, start, end) : wordingOf(lines, Math.max(0, start - 2), Math.min(lines.length, start + 2));

/**
 * Whether a stored passage may open at `at`: the lines it was typed on still read the same. A parent's text can move under an amendment
 * whose draft key stays.
 */
export const standsOn = ({ ground }: Pick<SavedDraft, "ground">, lines: readonly string[], at: { start: number; end: number }): boolean =>
  ground === undefined || (at.end <= lines.length && groundOf(lines, at) === ground);

/**
 * The passages to open: the `asked` ones and the `kept` ones. A kept one takes the place of the asked ones it touches when it holds them
 * all and may replace each: not a strike, new section or rename, and words asked for only where it was made over them (`over`).
 * `aside`: kept ones that touch what is open and may not replace it, so they cannot stand beside it.
 */
export function withKept(asked: readonly Seed[], kept: readonly Seed[]): { open: Seed[]; aside: Seed[] } {
  const replaces = (k: Seed, s: Seed) =>
    asked.includes(s) &&
    !(k.section || s.section || s.strike || s.rename) &&
    k.start <= s.start &&
    s.end <= k.end &&
    (s.text === undefined || !!k.over?.includes(s.text));
  let open = [...asked];
  const aside: Seed[] = [];
  for (const k of kept) {
    const under = open.filter((o) => touches(o, k));
    if (!under.every((s) => replaces(k, s))) aside.push(k);
    // In the place of the first one it takes in: Title and sections are kept with the first passage.
    else open = under.length ? open.flatMap((o) => (o === under[0] ? [k] : under.includes(o) ? [] : [o])) : [...open, k];
  }
  return { open, aside };
}

/** The person has typed something that differs from the wording it replaces (`current`). */
export const typedDirty = (p: Passage, current: string): boolean =>
  p.kind === "section" ? p.heading !== "" || p.text !== "" : p.text !== null && p.text !== current;

export const headingText = (heading: string): string =>
  heading
    .trim()
    .replace(/^#+\s*/, "")
    .replace(/\s+/g, " ");

/**
 * A new section's heading and text. A heading line of its own level typed at the top of the wording is its heading while the heading's
 * own box is empty; one of another level (a new article's first section) stays in the wording.
 */
export const sectionParts = (p: Pick<Passage, "heading" | "text" | "seed">): { heading: string; text: string } => {
  const text = (p.text ?? "").trim();
  const heading = headingText(p.heading);
  const typed = heading ? null : (p.seed.section === "article" ? /^##? +(\S.*)(?:\n|$)/ : /^### +(\S.*)(?:\n|$)/).exec(text);
  return typed ? { heading: headingText(typed[1]!), text: text.slice(typed[0].length).trim() } : { heading, text };
};

/** A new section as Markdown: its heading at the level its seed asks for, then its text. Empty until it has a heading. */
export const sectionWording = (p: Passage): string => {
  const { heading: h, text: t } = sectionParts(p);
  return h ? `${p.seed.section === "article" ? "##" : "###"} ${h}${t ? `\n\n${t}` : ""}` : "";
};

/** A new proposal's starting title, "Change to Art. V §2" ("Strike …", "Add a new section after …"), from where its first passage sits in the adopted text. */
export function defaultTitle(set: Pick<SetSnapshot, "documents" | "config">, seed: Seed | undefined): string {
  const doc = seed && set.documents.find((d) => d.id === seed.docId);
  if (!seed || !doc) return "";
  const structure = set.config.documents.find((c) => c.id === doc.id)?.structure;
  const lines = splitlines(doc.base.text);
  const at = (start: number, end: number) => articlesTouched(lines, [[start, end, []]], subUnitOf(structure))[0];
  const first = at(seed.start, seed.end);
  if (!first) return "";
  if (seed.strike) return `Strike ${shortCite(first)}`;
  if (seed.section) {
    const word = unitWords(structure)[seed.section === "article" ? "top" : "sub"];
    // A whole article goes after the one above it, not after that one's last section.
    const above = shortCite(seed.section === "article" ? { ...first, section: "" } : first);
    if (above) return `Add a new ${word} after ${above}`;
    const next = placesOf(lines).find((p) => p.line >= seed.start);
    const below = next && at(next.line, next.line + 1);
    return `Add a new ${word}${below ? ` before ${shortCite(below)}` : ""}`;
  }
  return `Change to ${shortCite(first)}`;
}

/** "3.9 Libraries: second paragraph": the heading the adopted lines `[start, end)` sit under, and which of its paragraphs
 *  where they touch just one and there is more than one to tell apart. Null before the first heading. */
export function placeLabel(lines: readonly string[], [start, end]: readonly [number, number]): string | null {
  // A range that opens on the blank line or the heading setting it off belongs to what follows.
  while (start < end - 1 && (!lines[start]!.trim() || /^##/.test(lines[start]!))) start++;
  const places = placesOf(lines);
  // Wording only added at a section's end sits on the next heading's line, and belongs to the section before it.
  const at = places.findLastIndex((p) => p.line < start || (p.line === start && end > start));
  if (at < 0) return null;
  const paragraphs: [number, number][] = [];
  for (let i = places[at]!.line + 1; i < (places[at + 1]?.line ?? lines.length); i++) {
    if (!lines[i]!.trim()) continue;
    if (paragraphs.at(-1)?.[1] === i) paragraphs.at(-1)![1] = i + 1;
    else paragraphs.push([i, i + 1]);
  }
  const touched = paragraphs.flatMap(([a, b], i) => (a < Math.max(end, start + 1) && b > start ? [i] : []));
  return paragraphs.length > 1 && touched.length === 1 ? `${places[at]!.text}: ${nth(touched[0]! + 1)} paragraph` : places[at]!.text;
}

/** "Amendment to #id: <where>": the provision the passage starts in, the heading above it, or the document's title. */
export function amendmentTitle(
  id: string,
  lines: readonly string[],
  structure: DocDef["structure"],
  at: number | undefined,
  docTitle: string,
): string {
  const title = `Amendment to #${id}`;
  if (at === undefined) return title;
  // A passage that opens on the blank line setting it off is named for what follows, not for the provision the blank line closes.
  while (at < lines.length - 1 && !lines[at]!.trim()) at++;
  const numbering = projectNumbering([...lines], structure, { segments: [{ kind: "base", base: [0, lines.length] }], soft: [] });
  const label =
    provisionAt(numbering, at)?.adoptedLabel?.replace(/[.:]$/, "") ||
    placesOf(lines).findLast((place) => place.line <= at)?.text ||
    docTitle;
  return `${title}: ${cutText(label, 80).trimEnd()}`;
}

/** Who a comparison's wording came from, for the line under it. `againstId` is the proposal the editor is written against. */
export const credit = (c: Pick<Comparison, "contributors">, againstId: string | undefined): string =>
  c.contributors
    .filter((id) => id !== againstId)
    .map((id) => (id === LOCAL ? "your wording" : `#${id}`))
    .join(", ") || "the wording you started from";

/** What is left to do in a comparison that still has conflicts: a conflict among the proposals is settled under Selected changes, one with the member's own wording by them. */
export const openAdvice = (c: Comparison, againstId: string | undefined): string => {
  const mine = c.view.conflicts.filter((x) => x.sides.some((y) => y.id === LOCAL));
  const others = [...new Set(mine.flatMap((x) => x.sides.map((y) => y.id).filter((id) => id !== LOCAL && id !== againstId)))];
  const theirs = c.view.conflicts.length - mine.length;
  return [
    mine.length === 0
      ? ""
      : others.length > 0
        ? `Your wording and ${others.map((id) => `#${id}`).join(", ")} change the same text: untick ${others.length === 1 ? "it" : "them"}, or reword yours.`
        : "Your wording conflicts with the text here: reword yours.",
    theirs > 0 ? "Choose a version under Selected changes, or reword it." : "",
  ]
    .filter(Boolean)
    .join(" ");
};

/** A blank's option or label is one line; the Worker refuses anything longer than its limits (`propose.ts`). */
export const tidy = (v: string): string => v.replace(/\s+/g, " ").trim();
export const MAX_LABEL = 200;
export const MAX_OPTION = 100;
export const MAX_OPTIONS = 20;

/** The label and options a blank card holds, tidied, or the sentence that says what is wrong with them. */
export function checkBlank(card: { label: string; options: readonly string[] }): { label: string; options: string[] } | { error: string } {
  const label = tidy(card.label);
  const options = card.options.map(tidy).filter(Boolean);
  if (!label) return { error: "Say what is being chosen." };
  if (label.length > MAX_LABEL) return { error: `Keep what is being chosen under ${MAX_LABEL} characters.` };
  if (options.length === 0) return { error: "Give at least one option." };
  if (options.length > MAX_OPTIONS || options.some((o) => o.length > MAX_OPTION))
    return { error: `Give at most ${MAX_OPTIONS} options of ${MAX_OPTION} characters each.` };
  return { label, options };
}

/** The `[[names]]` a text already uses. */
export const blankNamesIn = (text: string): string[] => [...text.matchAll(/\[\[([^[\]]+)\]\]/g)].map((m) => m[1]!);

/** `text` with `value` in every `[[name]]`; other blanks stay. */
export const fillBlank = (text: string, name: string, value: string): string => text.split(`[[${name}]]`).join(value);

/** What is wrong with a value for a blank: double brackets would be read as another blank, which nobody could fill. */
export const fillProblem = (value: string): string | null => (/\[\[|\]\]/.test(value) ? "Write the value without double brackets." : null);

/** Those of `names` whose marker is still in one of `texts`. */
export const stillMarked = (texts: readonly string[], names: readonly string[]): string[] =>
  names.filter((name) => texts.some((t) => t.includes(`[[${name}]]`)));

/** The lines that use `[[name]]` outside the `open` ranges, sentences side by side as one range. */
export function usesOutside(
  lines: readonly string[],
  name: string,
  open: ReadonlyArray<readonly [number, number]>,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  lines.forEach((line, i) => {
    if (!line.includes(`[[${name}]]`) || open.some(([a, b]) => a <= i && i < b)) return;
    const last = out.at(-1);
    if (last?.[1] === i) last[1] = i + 1;
    else out.push([i, i + 1]);
  });
  return out;
}

/** The first `B1`, `B2`, … that none of `used` has taken. */
export const nextBlankName = (used: ReadonlySet<string>): string => {
  let n = 1;
  while (used.has(`B${n}`)) n++;
  return `B${n}`;
};
