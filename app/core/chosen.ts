// What the committee chose for a blank (SPEC §18): read from the wording an agreed one replaced and the wording that stands now. Pure.
import type { SnapProposal, Wording } from "./snapshot";

const TOKEN = /\[\[[^\]]+\]\]/;
const linesOf = (p: SnapProposal, w: Wording): string[] =>
  (w.edits === "current" ? Object.values(p.edits).flat() : Object.values(w.edits ?? {}).flatMap((d) => d.edits)).flatMap((e) => e[2]);

/** Whether `line` is `parts` in their order with anything between them: it starts with the first and ends with the last. */
function reads(line: string, parts: string[]): boolean {
  const [first, ...rest] = parts as [string, ...string[]];
  if (!rest.length) return line === first;
  const last = rest.pop()!;
  if (!line.startsWith(first)) return false;
  let at = first.length;
  for (const part of rest) {
    const next = line.indexOf(part, at);
    if (next < 0) return false;
    at = next + part.length;
  }
  return line.length - last.length >= at && line.endsWith(last);
}

/**
 * "The committee chose 21 of: 14, 21, 30.", for each blank an agreed wording filled and whose value, one of the options it had, still stands
 * in the proposal's wording: reasons written before the meeting still ask for the choice. Named by the blank's label where there are several.
 */
export function chosenLine(p: SnapProposal): string | undefined {
  const now = Object.values(p.edits)
    .flat()
    .flatMap((e) => e[2]);
  const chosen = new Map<string, string>();
  const options = new Map<string, { label: string; candidates: string[] }>();
  for (const e of p.considerationHistory ?? []) {
    if (e.action !== "agree" || !e.fromWording) continue;
    for (const [name, { label, candidates }] of Object.entries(e.fromWording.blanks)) {
      const token = `[[${name}]]`;
      const held = linesOf(p, e.fromWording).filter((line) => line.includes(token));
      const offered = [...new Set(candidates)];
      // Other blanks of the same line may have been filled at the same time: anything may stand at those.
      const fits = offered.filter((value) =>
        held.some((line) => {
          const parts = line.split(token).join(value).split(TOKEN);
          return now.some((l) => reads(l, parts));
        }),
      );
      chosen.delete(name);
      if (offered.length > 1 && fits.length === 1) {
        chosen.set(name, fits[0]!);
        options.set(name, { label, candidates: offered });
      }
    }
  }
  if (!chosen.size) return undefined;
  return [...chosen]
    .map(([name, value]) => {
      const { label, candidates } = options.get(name)!;
      return `${chosen.size > 1 ? `${label}: the` : "The"} committee chose ${value} of: ${candidates.join(", ")}.`;
    })
    .join(" ");
}
