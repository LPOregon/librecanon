// The number a section a proposal adds would take, where the Text draws it: the one its own page shows (SPEC §9). Pure.
import { HEADING } from "./outline";
import { mergeEdits, type Edit, type Segment } from "./merge/merge";
import { headingPrefix, projectNumbering } from "./structuralNumbering";
import type { DocDef } from "./snapshot";

/** A heading line as the proposal writes it → the same with its number, for the headings it adds without one. */
type Numbers = ReadonlyMap<string, string>;

export function newHeadings(base: string[], structure: DocDef["structure"], edits: Edit[]): Numbers {
  const out = new Map<string, string>();
  if (!edits.some(([, , lines]) => lines.some((l) => HEADING.test(l)))) return out;
  const merged = mergeEdits(base, [["", edits]]);
  const { cleanLines, replacements } = projectNumbering(base, structure, merged);
  if (!cleanLines) return out;
  const twice = new Set<string>();
  let line = 0;
  for (const s of merged.segments) {
    if (s.kind === "conflict") return new Map();
    if (s.kind === "base") line += s.base[1] - s.base[0];
    else
      for (const raw of s.lines) {
        const shown = replacements.get(line++)?.line;
        const marks = HEADING.exec(raw)?.[1];
        if (shown === undefined || !marks || headingPrefix(raw, structure) !== `${marks} `) continue;
        // Two new sections of one name cannot be told apart by their words: neither is numbered.
        if (out.has(raw) && out.get(raw) !== shown) twice.add(raw);
        out.set(raw, shown);
      }
  }
  for (const raw of twice) out.delete(raw);
  return out;
}

/** The segments with those headings numbered, for drawing only: nothing is measured or merged on them. */
export function withNumbers(segments: Segment[], numbersOf: (id: string) => Numbers | undefined): Segment[] {
  const numbered = (lines: string[], id: string | undefined) => {
    const numbers = id === undefined ? undefined : numbersOf(id);
    return numbers?.size ? lines.map((l) => numbers.get(l) ?? l) : lines;
  };
  return segments.map((s) => {
    if (s.kind === "edit") return { ...s, lines: numbered(s.lines, s.from[0]) };
    if (s.kind === "conflict") return { ...s, sides: s.sides.map((side) => ({ ...side, lines: numbered(side.lines, side.id) })) };
    return s;
  });
}
