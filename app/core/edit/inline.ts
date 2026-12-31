// The Text screen's rules for changing a sentence in place: what is drawn and counted, what competes, the title a typed
// change gets, the one-line reason, and who may type on whose wording. Pure; no Svelte.
import { votedBelow } from "../chairStep";
import { recordable } from "../proposalActions";
import { retitled, autoTitle, type Titled } from "../autoTitle";
import { isDecided, placedInPackage } from "../decision";
import { mergeEdits, splitlines, type Edit } from "../merge/merge";
import { HEADING, startsBlock, textBlocks, tocOf, touchedHeadings } from "../outline";
import { heldNow } from "../proposalView";
import type { PassageRecord } from "../passageIdeas";
import type { TextDraft } from "../state";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { touchesHunk } from "./selection";
import { spliceRange, wordingOf } from "./split";
import { editsOf } from "../merge/difflib";
import { changedSentences, lineParts, paragraphsOf, type DiffPart } from "../redline";
import { baseTextFor, buildFileText, effectiveText, ownParent, retypable } from "./draft";
import { targetRange } from "./workbench";

export type Typist = { name?: string; mayPropose: boolean; mayComment: boolean; chair: boolean; redacted: boolean };
/** From the record read: `canSuggest`, `canDismiss` and `proposer`. */
export type Standing = { canSuggest: boolean; reviews: boolean; proposer: PassageRecord["proposer"] };

const baseLines = (set: SetSnapshot, docId: string): string[] => splitlines(set.documents.find((d) => d.id === docId)!.base.text);

/** The proposals with a note beside the text: open, changing this document, not amendments. One decided against keeps its note (Reopen is there) and is not drawn. */
export function notedProposals(set: SetSnapshot, docId: string): SnapProposal[] {
  return set.proposals.filter((p) => p.state === "open" && p.parentId === undefined && !!p.edits[docId]?.length);
}

/** Where Text shows a proposal's note: its top proposal's, on the first document that draws one; none for a change to no text. */
export function noteOf(set: SetSnapshot, id: string): { doc: string; note: string } | undefined {
  let p = set.proposals.find((x) => x.id === id);
  while (p?.parentId !== undefined) p = ownParent(set, p);
  const doc = p && set.documents.find((d) => notedProposals(set, d.id).includes(p))?.id;
  return p && doc !== undefined ? { doc, note: p.id } : undefined;
}

/** The proposals the text shows: the noted ones not decided against. */
export function drawnProposals(set: SetSnapshot, docId: string): SnapProposal[] {
  return notedProposals(set, docId).filter((p) => !isDecided(set, p) || placedInPackage(set, p));
}

/** Those the text would draw here if they still fitted it: in conflict with the adopted text since it moved, so their edits are empty. */
export function unfittedProposals(set: SetSnapshot, docId: string): SnapProposal[] {
  return set.proposals.filter(
    (p) =>
      p.state === "open" &&
      p.parentId === undefined &&
      p.behind?.result === "conflict" &&
      !p.edits[docId]?.length &&
      !!p.behind.written?.[docId]?.edits.length &&
      (!isDecided(set, p) || placedInPackage(set, p)),
  );
}

/** Article heading line → proposals still open on it: neither decided nor held over. */
export function openCounts(set: SetSnapshot, docId: string): Map<number, number> {
  return articleCounts(
    set,
    docId,
    drawnProposals(set, docId).filter((p) => !isDecided(set, p) && !heldNow(set, p)),
  );
}

/** Article heading line → how many of these drawn proposals change something under it. */
export function articleCounts(set: SetSnapshot, docId: string, proposals: readonly SnapProposal[]): Map<number, number> {
  const lines = baseLines(set, docId);
  const touched = touchedHeadings(
    lines,
    proposals.map((p) => [p.id, p.edits[docId]!]),
  );
  const out = new Map<number, number>();
  for (const article of tocOf(textBlocks(lines))) {
    const ids = new Set([article, ...article.sections].flatMap((h) => touched.get(h.line) ?? []));
    if (ids.size) out.set(article.line, ids.size);
  }
  return out;
}

const collide = (base: string[], a: [string, Edit[]], b: [string, Edit[]]): boolean =>
  mergeEdits(base, [a, b]).segments.some((s) => s.kind === "conflict");

/** The others whose changes cannot pass with mine. Merged in pairs: a three-way `clash` list cannot say who collides with whom. */
export function competing(base: string[], mine: Edit[], others: ReadonlyArray<[id: string, edits: Edit[]]>): string[] {
  // "" is no proposal's id, so mine never shares an owner with another side.
  return others.filter((other) => collide(base, ["", mine], other)).map(([id]) => id);
}

/**
 * The proposals that `mine`, a change to the adopted text `base`, competes with; `p` is the proposal it is the wording of, never its own
 * rival. None for an amendment: it is read against its parent.
 */
export function rivalsOf(set: SetSnapshot, docId: string, p: SnapProposal | undefined, base: string[], mine: Edit[]): string[] {
  if (p?.parentId !== undefined) return [];
  return competing(
    base,
    mine,
    drawnProposals(set, docId)
      .filter((o) => o.id !== p?.id)
      .map((o): [string, Edit[]] => [o.id, o.edits[docId]!]),
  );
}

/** Proposals drawn now, not on the record `known` was read from, that change or add beside a sentence `mine` changes (SPEC §9). */
export function filedOnSince(set: SetSnapshot, docId: string, mine: Edit[], known: ReadonlySet<string>): string[] {
  return drawnProposals(set, docId)
    .filter((p) => !known.has(p.id) && p.edits[docId]!.some((f) => mine.some((e) => touchesHunk(f, { start: e[0], end: e[1] }))))
    .map((p) => p.id);
}

export const listed = (ids: string[]): string => {
  const labels = ids.map((id) => `#${id}`);
  return labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
};

/** The lines under a stack of versions: which of them compete, and which can pass beside those. */
export function versionsText(base: string[], sides: ReadonlyArray<[id: string, edits: Edit[]]>): string[] {
  const hits = sides.map((a) => sides.filter((b) => a !== b && collide(base, a, b)).length);
  const clashing = sides.filter((_, i) => hits[i]! > 0).map(([id]) => id);
  if (!clashing.length) return [];
  const rest = sides.filter((_, i) => hits[i] === 0).map(([id]) => id);
  const everyPair = hits.every((n) => n === 0 || n === clashing.length - 1);
  const out = [
    everyPair
      ? `${listed(clashing)} compete: ${clashing.length === 2 ? "both" : "they"} change the same place in the text.`
      : `${listed(clashing)} compete: they change some of the same words.`,
  ];
  if (rest.length)
    out.push(
      `${listed(rest)} ${rest.length === 1 ? "changes" : "change"} other words and can pass with ${clashing.length === 2 ? "either" : "any of them"}.`,
    );
  return out;
}

/** The body section the one-line reason goes under: the first required one, else the first. */
export function reasonHeading(set: SetSnapshot): string | null {
  return (set.config.template.find((t) => t.required) ?? set.config.template[0])?.heading ?? null;
}

/** What a form calls a template field: the reason is asked as "Why?"; reports and exports keep the heading. */
export const reasonLabel = (set: SetSnapshot, heading: string): string => (heading === reasonHeading(set) ? "Why?" : heading);

/** `body` with the reason filed under `reasonHeading`, in place of what was written there; an empty reason changes nothing. */
export function reasonInto(set: SetSnapshot, body: SnapProposal["body"], reason: string): SnapProposal["body"] {
  const heading = reasonHeading(set);
  const text = reason.trim();
  if (heading === null || !text) return body;
  const at = body.findIndex((s) => s.heading === heading);
  if (at >= 0) return body.with(at, { ...body[at]!, text });
  return [{ heading, text }, ...body.filter((s) => s.heading !== heading)];
}

export function missingReason(set: SetSnapshot, p: SnapProposal): boolean {
  const heading = reasonHeading(set);
  return p.parentId === undefined && heading !== null && !p.body.some((s) => s.heading === heading && s.text.trim());
}

export function isOwn(p: SnapProposal, who: Typist): boolean {
  return !who.redacted && who.mayPropose && p.author === who.name;
}

/** What `who` may do by typing on `p` at the adopted lines `range`, and whether the field can open in place; null when nothing.
 *  Without `standing`, someone else's unlocked proposal can answer with every send false: who a suggestion goes to is not yet known. */
export function typeOn(
  set: SetSnapshot,
  p: SnapProposal,
  docId: string,
  range: [number, number],
  who: Typist,
  standing?: Standing,
): { save: boolean; agree: boolean; suggest: boolean; amend: boolean; reopens: boolean; inPlace: boolean } | null {
  // Wording a convention passed, or a minority report's signers signed, stays as it is (SPEC §5).
  if (p.state !== "open" || p.passedFirst !== undefined || p.minorityReport) return null;
  const decided = isDecided(set, p);
  // Where names are hidden only the record knows whose it is.
  const own = isOwn(p, who) || (who.mayPropose && standing?.proposer === "self");
  const voting = p.locked || decided;
  const waits = !!votedBelow(set, p); // an amendment under a vote is written on this wording
  // Save refuses a proposal in conflict, but for its own Update (SPEC §5).
  const conflict = p.behind?.result === "conflict";
  const inPlace = () => {
    if (p.parentId !== undefined || Object.keys(p.blanks).length || conflict) return false;
    const [s, e] = targetRange(p.edits[docId] ?? [], range);
    return (
      s < e &&
      !splitlines(effectiveText(set, p, docId))
        .slice(s, e)
        .some((l) => HEADING.test(l))
    );
  };
  // Under a parent that is behind Save refuses every send, and on a proposal behind itself an amendment.
  const stuck = !!ownParent(set, p)?.behind;
  const save = own && !p.locked && !waits && !stuck && (!conflict || retypable(p));
  // One in conflict is recorded from its page, where the earlier wording is shown.
  const agree = who.chair && !decided && !conflict && recordable(set, p);
  const amend = who.mayPropose && !save && !p.behind && (own || voting || !!standing?.reviews);
  const others = !own && !voting && who.mayComment;
  const suggest = others && !!standing?.canSuggest && !standing.reviews;
  if (!save && !agree && !amend && !suggest && !(others && !standing)) return null;
  return { save, agree, suggest, amend, reopens: amend && decided, inPlace: inPlace() };
}

/** Who a suggestion goes to. A redacted instance shows no names. */
export function suggestTo(p: SnapProposal, standing: Standing, redacted: boolean): string {
  if (standing.reviews || standing.proposer !== "other") return "the chair";
  return redacted ? "the author" : p.author;
}

/** The whole document with the typed paragraph in place. */
export const typedText = (d: TextDraft): string =>
  buildFileText(d.writtenOn, spliceRange(splitlines(d.writtenOn), d.span[0], d.span[1], d.text));

/** `base` as the text a change is written on, and `text` as it makes it, for `autoTitle`. */
export const titled = (set: SetSnapshot, docId: string, base: string, text: string): Titled[] => [
  { structure: set.config.documents.find((d) => d.id === docId)?.structure, base, text },
];

/**
 * What typing over `before` changes, one redline a paragraph or list item: the sentences that differ, and where a change makes or unmakes a
 * list, its old lines struck and its new ones added, each on a line of its own as the page draws them.
 */
export function changePreview(before: string[], after: string[]): DiffPart[][] {
  const whole = (lines: string[], change: "del" | "ins"): DiffPart[][] =>
    wordingOf(lines, 0, lines.length)
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => [{ change, tokens: lineParts(l) }]);
  return editsOf(before, after).flatMap(([start, end, added]) => {
    const old = before.slice(start, end);
    if (old.length !== added.length && [...old, ...added].some((l) => startsBlock(l)))
      return [...whole(old, "del"), ...whole(added, "ins")];
    // Read in the whole paragraph, where a break is seen between the sentences it parts.
    return changedSentences(before, [...before.slice(0, start), ...added, ...before.slice(end)]).flatMap((parts) =>
      paragraphsOf(parts).map((b) => b.parts),
    );
  });
}

/** The title sent: the typed one; else, for a proposal, its own unless that was automatic; else one from the change. */
export function typedTitle(set: SetSnapshot, d: TextDraft, p?: SnapProposal): string {
  if (d.title?.trim()) return d.title.trim();
  // An amendment's title says what it changes in its parent's wording, not in the adopted text.
  const base = p?.parentId === undefined ? d.adopted : baseTextFor(set, p, d.doc);
  const of = (text: string) => titled(set, d.doc, base, text);
  return p ? retitled(p.title, of(d.writtenOn), of(typedText(d))) : autoTitle(of(typedText(d)));
}

/** `typedTitle` is one the app wrote, not a person: its box is selected whole when entered, so typing replaces it. */
export function titleIsOurs(set: SetSnapshot, d: TextDraft, p?: SnapProposal): boolean {
  if (d.title?.trim()) return false;
  const base = !p || p.parentId === undefined ? d.adopted : baseTextFor(set, p, d.doc);
  return !p || p.title === autoTitle(titled(set, d.doc, base, d.writtenOn));
}

/** What a wrapping title box holds: a pasted line break becomes a space, or nothing where it ends the text. */
export const oneLine = (text: string) => text.replace(/\s*[\r\n]\s*$/, "").replace(/\s*[\r\n]+\s*/g, " ");
