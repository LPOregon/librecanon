// Which other proposals change the same provision (SPEC §5, §18): said beside each of them, and nothing is selected or decided because of it. Pure.
import { articlesTouched, shortCite, subUnitOf, type Touched } from "./compute";
import { placedInPackage } from "./decision";
import { setUnitWords, unitWords } from "./edit/sections";
import { toDecide } from "./meeting";
import { splitlines } from "./merge/merge";
import { placeCite } from "./proposalView";
import { competingIds, isAncestor } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

type Place = { docId: string; at: Touched };
/** One key for a provision, whatever the documents call their headings. */
const keyOf = ({ docId, at }: Place) => `${docId}|${at.article}|${at.section}`;
/** Worked out once for each proposal of a snapshot, which never changes: a report asks for every pair. */
const known = new WeakMap<SnapProposal, { set: SetSnapshot; places: Place[] }>();
function placesOf(set: SetSnapshot, p: SnapProposal): Place[] {
  const kept = known.get(p);
  if (kept?.set === set) return kept.places;
  const places = set.documents.flatMap((d) => {
    const edits = p.edits[d.id] ?? [];
    if (!edits.length) return [];
    const unit = subUnitOf(set.config.documents.find((c) => c.id === d.id)?.structure);
    return articlesTouched(splitlines(d.base.text), edits, unit).map((at) => ({ docId: d.id, at }));
  });
  known.set(p, { set, places });
  return places;
}

/** Whether `p` changes more than one place, so that "this" alone would not say which. */
export const changesSeveral = (set: SetSnapshot, p: SnapProposal): boolean => placesOf(set, p).length > 1;

/** The provisions `p` changes, cited; each with its document's title when the set has several. An edition freezes these as `locations`. */
export const locationsOf = (set: SetSnapshot, p: SnapProposal): string[] => [
  ...new Set(
    placesOf(set, p).flatMap(({ docId, at }) => {
      const cite = shortCite(at);
      if (!cite) return [];
      const title = set.config.documents.find((d) => d.id === docId)?.title ?? docId;
      return [set.documents.length > 1 ? `${title} · ${cite}` : cite];
    }),
  ),
];

/** The document's word for a provision every one of `ps` changes ("section", "rule"), or null where no one place is common to all. */
export function commonUnit(set: SetSnapshot, ps: readonly SnapProposal[]): string | null {
  const [first, ...rest] = ps.map((p) => new Map(placesOf(set, p).map((x) => [keyOf(x), x])));
  for (const [key, { docId, at }] of first ?? []) {
    if (!rest.every((places) => places.has(key))) continue;
    const { top, sub } = unitWords(set.config.documents.find((d) => d.id === docId)?.structure);
    return at.section ? sub : top;
  }
  return null;
}

export type AlsoHere = {
  p: SnapProposal;
  /** Recommended, or still for the committee to decide. */
  standing: "recommended" | "undecided";
  /** Declared as competing with this one: choose one of them. */
  competes: boolean;
  /** The places shared, cited ("Art. III §2, Policy 2.2"): only where `p` changes more than one. */
  at?: string;
};

/**
 * The open proposals, recommended or still to decide, that change a provision `p` changes, by number, and the document's own word for what
 * they share ("section", "rule"). Not listed: what `p` amends or what amends it, a minority report beside the decision it answers, one
 * withdrawn, closed or decided against, and one whose wording is already in the text it changes.
 */
export function alsoHere(set: SetSnapshot, p: SnapProposal): { unit: string; others: AlsoHere[] } {
  const mine = new Map(placesOf(set, p).map((x) => [keyOf(x), x]));
  if (p.state !== "open" || !mine.size) return { unit: setUnitWords(set.config.documents).sub, others: [] };
  const byId = new Map(set.proposals.map((x) => [x.id, x]));
  const rivals = new Set(competingIds(set.proposals, p));
  const shared = new Map<string, Place>();
  const places = new Map<string, string>();
  const others = set.proposals
    .filter((q) => {
      if (q.id === p.id || q.state !== "open" || q.behind?.result === "empty") return false;
      if (isAncestor(byId, p.id, q.id) || isAncestor(byId, q.id, p.id)) return false;
      if (q.minorityReport?.for === p.id || p.minorityReport?.for === q.id) return false;
      const common = placesOf(set, q).filter((x) => mine.has(keyOf(x)));
      if (!common.length || (!placedInPackage(set, q, byId) && !toDecide(set, q))) return false;
      for (const x of common) shared.set(keyOf(x), x);
      // Cited as `p` has them, in its own order.
      const keys = new Set(common.map(keyOf));
      const cites = [...mine].flatMap(([key, x]) => (keys.has(key) ? [placeCite(x.at)] : []));
      places.set(q.id, [...new Set(cites.filter(Boolean))].join(", "));
      return true;
    })
    .sort((a, b) => a.number - b.number)
    .map((q): AlsoHere => {
      const at = mine.size > 1 && places.get(q.id);
      return { p: q, standing: placedInPackage(set, q, byId) ? "recommended" : "undecided", competes: rivals.has(q.id), ...(at && { at }) };
    });
  const words = new Set(
    [...shared.values()].map(({ docId, at }) => {
      const { top, sub } = unitWords(set.config.documents.find((d) => d.id === docId)?.structure);
      return at.section ? sub : top;
    }),
  );
  return { unit: words.size === 1 ? [...words][0]! : setUnitWords(set.config.documents).sub, others };
}
