// A member's own ranking of the package and the committee's grid (SPEC §5 Report order). Pure: advisory input for the chair, never a decision.
export type Ranking = { name: string; order: string[]; out: string[] };
export type RankRow = { id: string; ranks: (number | null)[]; median: number; mean: number; out: number };
/** `items`: the live package's top-level ids in report order. Ids not in it are skipped, so positions close up; a missing or left-out item scores last. Sorted by median, then mean, then `items` order. */
export function rankGrid(items: string[], rankings: Ranking[]): RankRow[] {
  const live = new Set(items);
  const votes = rankings.map(({ order, out }) => ({
    positions: new Map(order.filter((id) => live.has(id)).map((id, i) => [id, i + 1])),
    out: new Set(out),
  }));
  return items
    .map((id) => {
      const ranks = votes.map((v) => v.positions.get(id) ?? null);
      const scores = ranks.map((rank) => rank ?? items.length).sort((a, b) => a - b);
      const n = scores.length;
      return {
        id,
        ranks,
        median: n ? (scores[Math.floor((n - 1) / 2)]! + scores[Math.floor(n / 2)]!) / 2 : NaN,
        mean: scores.reduce((sum, x) => sum + x, 0) / n,
        out: votes.filter((v) => v.out.has(id)).length,
      };
    })
    .sort((a, b) => a.median - b.median || a.mean - b.mean);
}

/** A member's ranking as one list, and back: the empty string divides ranked items from explicit omissions. */
export const rankingList = (mine: Omit<Ranking, "name"> | null | undefined): string[] => [...(mine?.order ?? []), "", ...(mine?.out ?? [])];
export const rankingVote = (list: string[]): Omit<Ranking, "name"> => ({
  order: list.slice(0, list.indexOf("")),
  out: list.slice(list.indexOf("") + 1),
});

/** The empty string divides ranked items from explicit omissions. */
export function rankingDraft(items: string[], draft: string[]) {
  const live = new Set(items);
  const seen = new Set(draft);
  const cut = draft.includes("") ? draft.indexOf("") : draft.length;
  return [
    ...draft.slice(0, cut).filter((id) => live.has(id)),
    ...items.filter((id) => !seen.has(id)),
    "",
    ...draft.slice(cut + 1).filter((id) => live.has(id)),
  ];
}
