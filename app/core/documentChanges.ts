// What the latest import of a document changed (SPEC §19): its passages, old wording against new, and what the committee had on each.
import type { DrawnBlock, OwnedPart } from "./drawn";
import { touchesRange } from "./edit/workbench";
import { body, linesAfter, passageAfter, placeChange, sketchOf, type EarlierTexts } from "./ideaPlace";
import { editsOf } from "./merge/difflib";
import { splitlines, type Edit } from "./merge/merge";
import { passageLines, type IdeaSummary } from "./passageIdeas";
import { BREAK, bodyStart, headingContext } from "./redline";
import type { SetSnapshot } from "./snapshot";

/** The answer of `GET /api/document-changes`: the text the latest import replaced, and the hash of the one it put there. */
export type DocumentChanges = { sha: string; previousSha: string; previous: string };

/**
 * `was` and `now` are the passage's lines in the whole earlier and current text; `headings` those above it that neither it nor the
 * passage before it draws.
 */
export type ChangedPassage = { headings: string[]; blocks: DrawnBlock[]; was: [number, number]; now: [number, number] };
export type ChangedText = { base: string[]; edits: ReadonlyMap<string, Edit[]>; passages: ChangedPassage[] };

/** The owner the import's own changes are drawn under. */
const IMPORT = "import";
/** Blank lines alone, a paragraph break put in or taken out, are no change of wording. */
const rewords = ({ change, tokens }: OwnedPart): boolean =>
  change !== "same" && tokens.some((t) => "blank" in t || t.text.replaceAll(BREAK, "").trim() !== "");
const shift = ([a, b]: readonly [number, number], by: number): [number, number] => [a + by, b + by];
const frontOf = (text: string): number => bodyStart(splitlines(text));

export function changedText(previous: string, current: string): ChangedText {
  const { base, parts } = sketchOf(IMPORT, previous, current);
  const after = body(current);
  const edits = parts[0]?.edits ?? new Map<string, Edit[]>();
  const own = edits.get(IMPORT) ?? [];
  let above: string[] = [];
  const passages = parts
    .filter(({ blocks }) => blocks.some((b) => b.pieces.some((p) => p.kind === "parts" && p.parts.some(rewords))))
    .map(({ lo, hi, blocks }): ChangedPassage => {
      // A passage that opens with an article heading stands under no other article.
      const level = blocks[0]?.level;
      const heads = level === 2 ? [] : headingContext(base, lo).filter((h) => level === 0 || h.startsWith("## "));
      const fresh = heads.findIndex((h, i) => h !== above[i]);
      above = headingContext(base, hi);
      return {
        headings: fresh < 0 ? [] : heads.slice(fresh),
        blocks,
        was: shift([lo, hi], frontOf(previous)),
        now: shift(passageAfter(own, after, [lo, hi]) ?? linesAfter(own, [lo, hi]), frontOf(current)),
      };
    });
  return { base, edits, passages };
}

/**
 * The front matter's `adopted:` value (SPEC §4), as composeDocument (core/admin.ts) writes it: a JSON string, or YAML's plain or
 * single-quoted one.
 */
export const adoptedNote = (text: string) => {
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return undefined;
  const end = lines.indexOf("---", 1);
  const raw = lines
    .slice(1, Math.max(end, 1))
    .map((l) => /^["']?adopted["']?\s*:\s*(.+)$/.exec(l)?.[1]?.trim())
    .find(Boolean);
  if (!raw?.startsWith('"')) return raw?.replace(/^'(.*)'$/, "$1").replaceAll("''", "'");
  try {
    return String(JSON.parse(raw));
  } catch {
    return raw;
  }
};

export type TouchedProposal = { id: string; how: "unfit" | "earlier" | "restated" | "current" };
type TouchedSuggestion = { ideaId: string; author: string; fits: boolean };
export type Touched = { proposals: TouchedProposal[]; suggestions: TouchedSuggestion[]; comments: number };

const overlap = ([a, b]: readonly [number, number], [c, d]: readonly [number, number]): boolean => a < d && c < b;
/** Lines of one whole text as those of another. */
const across = (from: string, to: string, range: readonly [number, number]): [number, number] =>
  from === to ? [...range] : shift(linesAfter(editsOf(body(from), body(to)), shift(range, -frontOf(from))), frontOf(to));

/** The open proposals whose own change is on this passage. One that no longer fits is placed by the text it was written on. */
export function proposalsOn(set: SetSnapshot, docId: string, previous: string, passage: ChangedPassage): TouchedProposal[] {
  return set.proposals.flatMap((p): TouchedProposal[] => {
    if (p.state !== "open") return [];
    if (p.behind?.result === "conflict") {
      const written = p.behind.written?.[docId];
      if (!written) return [];
      const at = across(previous, written.base, passage.was);
      return written.edits.some((e) => touchesRange(e, at)) ? [{ id: p.id, how: "unfit" }] : [];
    }
    // An amendment's edits include its parent's, which the parent is listed for.
    const parents = new Set((set.proposals.find((o) => o.id === p.parentId)?.edits[docId] ?? []).map((e) => JSON.stringify(e)));
    const own = (p.edits[docId] ?? []).filter((e) => !parents.has(JSON.stringify(e)));
    if (!own.some((e) => touchesRange(e, passage.now))) return [];
    return [{ id: p.id, how: p.behind?.result === "rebased" ? "earlier" : p.restatedAt !== undefined ? "restated" : "current" }];
  });
}

/** What the committee had on this passage, from the list only people with a role in the set are sent (SPEC §20). */
export function ideasOn(
  ideas: readonly IdeaSummary[],
  docId: string,
  changes: DocumentChanges,
  current: string,
  passage: ChangedPassage,
  earlier: EarlierTexts = {},
): Pick<Touched, "suggestions" | "comments"> {
  const now = { sha: changes.sha, text: current };
  const texts: EarlierTexts = { ...earlier, [changes.previousSha]: changes.previous };
  const suggestions: TouchedSuggestion[] = [];
  let comments = 0;
  for (const idea of ideas) {
    if (idea.filed || idea.resolvedAt || idea.anchor.docId !== docId) continue;
    const change = idea.changes?.find((c) => c.docId === docId);
    if (change) {
      const placed = placeChange(change, now, texts);
      if (placed.state !== "fits" && placed.state !== "changed") continue;
      const at = placed.state === "fits" ? passage.now : across(changes.previous, placed.base, passage.was);
      if (editsOf(splitlines(placed.base), splitlines(placed.text)).some((e) => touchesRange(e, at)))
        suggestions.push({ ideaId: idea.ideaId, author: idea.author, fits: placed.state === "fits" });
    } else if (idea.anchor.sha !== changes.sha && idea.earlierExcerpt !== undefined) {
      if (passageLines(current, idea.anchor.start, idea.earlierExcerpt)) continue; // it still reads the same
      const at = passageLines(changes.previous, idea.anchor.start, idea.earlierExcerpt);
      if (at && overlap(at, passage.was)) comments++;
    }
  }
  return { suggestions, comments };
}
