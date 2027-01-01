// What the review of a PDF holds: what was read, and what the admin chose and typed (SPEC.md §15 "Set up from a PDF").
import { type Choices, type Fields, firstFields } from "./build";
import { detect, type Part, type Printed, printedOn } from "./detect";
import { type RawPage, type Read, readPages } from "./lines";

/** `printed`: what was taken out of every page when the file was first read, so what is put back can be taken out again. */
export type Review = { pages: RawPage[]; read: Read; parts: Part[]; printed: Printed[]; choices: Choices; fields: Fields };

export function startReview(pages: RawPage[], org: { name?: string; short?: string } | undefined, year: string): Review {
  const read = readPages(pages);
  const parts = detect(read);
  return {
    pages,
    read,
    parts,
    printed: printedOn(read),
    choices: { roles: {}, out: {}, hyphens: {}, kept: [], joined: [] },
    fields: firstFields(parts, org, year),
  };
}

/** Where a part is known to be when the file is read again: at its title, or else at its first heading. */
const placeOf = ({ blocks }: Part): number =>
  (blocks.find((b) => b.role === "title") ?? blocks.find((b) => b.role !== "text") ?? blocks[0])?.id ?? 0;

/** For each place, the index of the nearest in `others`. */
const nearest = (places: number[], others: number[]): number[] =>
  places.map((at) => others.reduce((best, other, i) => (Math.abs(other - at) < Math.abs(others[best]! - at) ? i : best), 0));

/** For each part, the one it was before, or -1. A line put back may move a part's title by a line, so each is paired with the nearest. */
function before(parts: Part[], old: Part[]): number[] {
  const [now, then] = [parts.map(placeOf), old.map(placeOf)];
  const back = nearest(then, now);
  return nearest(now, then).map((was, i) => (back[was] === i ? was : -1));
}

/**
 * The file read again with one pattern of printed lines put back, or taken out again. The choices stay with their blocks, and what was
 * typed for a part with that part, though there may now be another before it.
 */
export function putBack(review: Review, pattern: string, back: boolean): Review {
  const kept = [...review.choices.kept.filter((k) => k !== pattern), ...(back ? [pattern] : [])];
  const read = readPages(review.pages, kept);
  const parts = detect(read);
  const was = before(parts, review.parts);
  const first = firstFields(parts, undefined, "").documents;
  // A block that the line put back cuts in two: the part that is new has what was chosen for the whole.
  const old = review.parts.flatMap((p) => p.blocks);
  const known = new Set(old.map((b) => b.id));
  const roles = { ...review.choices.roles };
  const out = { ...review.choices.out };
  const removed = new Set(review.read.removed.map((r) => r.span[0]));
  for (const { id, spans } of parts.flatMap((p) => p.blocks)) {
    if (known.has(id)) continue;
    if (removed.has(id)) {
      // The line put back goes on with a paragraph that was left out: that stays out, where the list shows it.
      const joins = old.find((b) => out[b.id] && b.spans.some((was) => spans.some((now) => was[0] < now[1] && now[0] < was[1])));
      if (joins) out[id] = true;
      continue;
    }
    const from = old.find((b) => b.spans.some(([start, end]) => start <= id && id < end));
    if (!from) continue;
    if (roles[from.id] !== undefined) roles[id] = roles[from.id]!;
    if (out[from.id] !== undefined) out[id] = out[from.id]!;
  }
  return {
    ...review,
    read,
    parts,
    choices: {
      ...review.choices,
      roles,
      out,
      kept,
      joined: was.flatMap((old, i) => (i > 0 && review.choices.joined.includes(old) ? [i] : [])),
    },
    fields: { ...review.fields, documents: was.map((old, i) => review.fields.documents[old] ?? first[i]!) },
  };
}

/** Everything printed on the pages, as first read, and which of it is put back. */
export function printedLines({ printed, read, choices }: Review): Array<Printed & { back: boolean }> {
  const now = printedOn(read).filter((p) => !printed.some((first) => first.pattern === p.pattern));
  return [...printed, ...now].map((p) => ({ ...p, back: choices.kept.includes(p.pattern) }));
}
