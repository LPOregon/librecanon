// A proposal's `condition` line (SPEC §5 Relationships): printed, and the proposals it names linked. Nothing evaluates it.
import { isWithdrawn } from "./select";
import type { SnapProposal } from "./snapshot";

/** Whether `line` names proposal `id`. */
const namesId = (line: string, id: string): boolean => dependsParts(line, new Set([id])).some((p) => p.id);

/**
 * The proposals whose line names `p`, for its page: none withdrawn, and a closed one only beside a closed one of its own cycle
 * (a carried proposal would otherwise be listed with its copy).
 */
export const dependentsOf = (proposals: readonly SnapProposal[], p: SnapProposal): SnapProposal[] =>
  proposals.filter(
    (q) =>
      q.id !== p.id &&
      q.condition !== undefined &&
      !isWithdrawn(q) &&
      (q.state !== "closed" || (p.state === "closed" && q.cycle === p.cycle)) &&
      namesId(q.condition, p.id),
  );

export type DependsPart = { text: string; id?: string };

/**
 * `line` as a new term carries it (SPEC §19): each `#<id>` of a proposal carried with it names the copy, the rest stays as typed.
 * It is cut on every filed id (`known`), as the screens cut it, so `#5-Alt` is never read as a carried `#5`.
 */
export const renumbered = (line: string, known: ReadonlySet<string>, carriedAs: ReadonlyMap<string, string>): string =>
  dependsParts(line, known)
    .map((p) => (p.id !== undefined && carriedAs.has(p.id) ? `#${carriedAs.get(p.id)}` : p.text))
    .join("");

/**
 * `line` cut at every `#<id>` that is in `ids`: those parts carry `id`, the rest is text as typed. Punctuation after an id stays
 * text, and an id is never matched as the start of a longer one.
 */
export function dependsParts(line: string, ids: ReadonlySet<string>): DependsPart[] {
  const parts: DependsPart[] = [];
  let from = 0;
  for (const m of line.matchAll(/#([A-Za-z0-9][A-Za-z0-9.-]*)/g)) {
    let id = m[1]!.slice(0, 200); // no id is longer, and the loop below is quadratic
    // Trailing punctuation, and a sentence that starts with no space after its full stop.
    while (!ids.has(id) && /[.-](?:[A-Z][a-z]+)?$/.test(id)) id = id.replace(/[.-](?:[A-Z][a-z]+)?$/, "");
    if (!ids.has(id)) continue;
    if (m.index > from) parts.push({ text: line.slice(from, m.index) });
    parts.push({ text: `#${id}`, id });
    from = m.index + id.length + 1;
  }
  if (from < line.length) parts.push({ text: line.slice(from) });
  return parts;
}
