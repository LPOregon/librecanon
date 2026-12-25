// The Text screen's rules for changing a sentence in place: what is drawn and counted, what competes, the title a typed
// change gets, the one-line reason, and who may type on whose wording. Pure; no Svelte.
import { votedBelow } from "../chairStep";
import { articlesTouched, citeParts } from "../compute";
import { isDecided, placedInPackage } from "../decision";
import { cutText } from "../format";
import { mergeEdits, splitlines, type Edit } from "../merge/merge";
import { HEADING, textBlocks, tocOf, touchedHeadings } from "../outline";
import { heldNow } from "../proposalView";
import type { PassageRecord } from "../passageIdeas";
import type { TextDraft } from "../state";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { wordChanges } from "./changes";
import { spliceRange, wordingOf } from "./split";
import { buildFileText, effectiveText } from "./draft";
import { targetRange } from "./workbench";

export type Typist = { name?: string; mayPropose: boolean; mayComment: boolean; chair: boolean; redacted: boolean };
/** From the record read: `canSuggest`, `canDismiss` and `proposer`. */
export type Standing = { canSuggest: boolean; reviews: boolean; proposer: PassageRecord["proposer"] };

const baseLines = (set: SetSnapshot, docId: string): string[] => splitlines(set.documents.find((d) => d.id === docId)!.base.text);

/** The proposals with a note beside the text: open, changing this document, not amendments. One decided against keeps its note (Reopen is there) and is not drawn. */
export function notedProposals(set: SetSnapshot, docId: string): SnapProposal[] {
  return set.proposals.filter((p) => p.state === "open" && p.parentId === undefined && !!p.edits[docId]?.length);
}

/** The proposals the text shows: the noted ones not decided against. */
export function drawnProposals(set: SetSnapshot, docId: string): SnapProposal[] {
  return notedProposals(set, docId).filter((p) => !isDecided(set, p) || placedInPackage(set, p));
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
      ? `${listed(clashing)} compete: the committee can pass only one of them.`
      : `${listed(clashing)} change some of the same words: they cannot all pass.`,
  ];
  if (rest.length)
    out.push(
      `${listed(rest)} ${rest.length === 1 ? "changes" : "change"} other words and can pass with ${clashing.length === 2 ? "either" : "any of them"}.`,
    );
  return out;
}

const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);
/** A tail word that was written against the change, with no space: punctuation, "'s", "-tenth". */
const GLUED = /^([.,;:!?)\]”]|-\w|['’]s\b)/;

/** One side of a title: at most five words, without end punctuation. */
const quoted = (text: string): string => {
  const words = wordsOf(text);
  const cut = words.slice(0, 5).join(" ");
  return `“${cut.replace(/[.,;:!?]+$/, "") || cut}${words.length > 5 ? "…" : ""}”`;
};

/** `start` is the base line the changed paragraph starts on; `before` and `after` are its wording as the field holds it. */
export function changeTitle(set: SetSnapshot, docId: string, start: number, before: string, after: string): string {
  const touched = articlesTouched(baseLines(set, docId), [[start, start + 1, []]])[0]!;
  const place = [citeParts(touched).art, touched.section].filter(Boolean).join(", ");
  const changes = wordChanges(before, after).filter((c) => c.before.trim() !== c.after.trim());
  const first = changes[0];
  if (!first) return place;
  // Half a hyphenated word changed ("one-fourth" to "one-half"): the title quotes the whole word.
  const glued = first.before.trim() && first.after.trim() && /\w-$/.test(first.lead) ? first.lead.split(/\s+/).at(-1)! : "";
  const [was, now] = [glued + first.before.trim(), glued + first.after.trim()];
  // A short replacement borrows the words that follow, so "one" reads as "one thousand dollars".
  const padded = (side: string) =>
    wordsOf(side).length < 3
      ? wordsOf(first.tail)
          .slice(0, 2)
          .reduce((s, w) => `${s}${GLUED.test(w) ? "" : " "}${w}`, side)
      : side;
  const what = !was ? `add ${quoted(now)}` : !now ? `strike ${quoted(was)}` : `${quoted(padded(was))} to ${quoted(padded(now))}`;
  const title = `${place ? `${place}: ` : ""}${what}${changes.length > 1 ? ` and ${changes.length - 1} more` : ""}`;
  return title.length > 120 ? `${cutText(title, 119)}…` : title;
}

/** The body section the one-line reason goes under: the first required one, else the first. */
export function reasonHeading(set: SetSnapshot): string | null {
  return (set.config.template.find((t) => t.required) ?? set.config.template[0])?.heading ?? null;
}

/** `body` with the reason filed under `reasonHeading`, unless something is already written there. */
export function reasonInto(set: SetSnapshot, body: SnapProposal["body"], reason: string): SnapProposal["body"] {
  const heading = reasonHeading(set);
  const text = reason.trim();
  if (heading === null || !text || body.some((s) => s.heading === heading && s.text.trim())) return body;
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
  const save = own && !p.locked && !waits;
  const agree = who.chair && !decided && !waits;
  const amend = who.mayPropose && !save && (own || voting || !!standing?.reviews);
  const others = !own && !voting && who.mayComment;
  const suggest = others && !!standing?.canSuggest && !standing.reviews;
  if (!save && !agree && !amend && !suggest && !(others && !standing)) return null;
  const inPlace = () => {
    if (p.parentId !== undefined || Object.keys(p.blanks).length || p.behind?.result === "conflict") return false;
    const [s, e] = targetRange(p.edits[docId] ?? [], range);
    return (
      s < e &&
      !splitlines(effectiveText(set, p, docId))
        .slice(s, e)
        .some((l) => HEADING.test(l))
    );
  };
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

/** The title sent: the typed one; else the proposal's own unless it was written from the old wording; else one from the change. */
export function typedTitle(set: SetSnapshot, d: TextDraft, p?: SnapProposal): string {
  if (d.title?.trim()) return d.title.trim();
  const before = wordingOf(splitlines(d.adopted), d.start, d.end);
  const auto = (after: string) => changeTitle(set, d.doc, d.start, before, after);
  return !p || p.title === auto(d.initial) ? auto(d.text) : p.title;
}
