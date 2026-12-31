import { documentNamed, refsIn, targetOf } from "./citations";
import { HEADING } from "./outline";
import { bodyStart } from "./redline";
import { splitlines, type MergeResult, type Segment } from "./merge/merge";
import { locationLabel, projectNumbering, type Projection } from "./structuralNumbering";
import type { SetSnapshot } from "./snapshot";

export type CitationWarning = {
  sourceDoc: string;
  sourceLine: number;
  targetDoc: string;
  targetLine: number;
  from: string;
  to: string | null;
};

// Adopted coordinates resolve the original reference, including one whose literal number is now occupied.
export function structuralCitations(
  set: SetSnapshot,
  projections: Record<string, Projection>,
  merges: Record<string, MergeResult>,
): CitationWarning[] {
  const out: CitationWarning[] = [];
  const sources = new Map(set.documents.map((doc) => [doc.id, splitlines(doc.base.text)]));
  // A conflict hides what the clashing changes do to the numbering, so its document is projected with the conflicts left unapplied:
  // that still shows which headings the other edits delete, but not what renumbers, so only deletions are reported from it.
  const paused = new Set<string>();
  const view: Record<string, Projection> = {};
  for (const [id, projection] of Object.entries(projections)) {
    const merge = merges[id];
    if (!merge?.segments.some((s) => s.kind === "conflict")) {
      view[id] = projection;
      continue;
    }
    paused.add(id);
    const segments = merge.segments.map((s): Segment => {
      if (s.kind !== "conflict") return s;
      // Sides that all drop a heading without writing another one delete it whichever side wins.
      const headingless = !s.sides.some((x) => x.lines.some((l) => HEADING.test(l)));
      const lines = (sources.get(id) ?? []).slice(...s.base);
      const kept = lines.filter((l) => !headingless || !HEADING.test(l));
      return kept.length === lines.length
        ? { kind: "base", base: s.base }
        : { kind: "edit", base: s.base, lines: kept, from: s.sides.map((x) => x.id) };
    });
    view[id] = projectNumbering(sources.get(id) ?? [], set.config.documents?.find((d) => d.id === id)?.structure, { ...merge, segments });
  }
  if (!Object.values(view).some((p) => p.cleanLines && p.provisions.some((h) => h.adoptedLabel && h.adoptedLabel !== h.resultLabel)))
    return out;

  const titles = set.config.documents ?? [];
  const named = documentNamed(titles.map((d) => d.title));
  const referencesIn = (text: string) => refsIn(text).map((r) => r.text + (named?.exec(text.slice(r.end))?.[0] ?? ""));
  const headings = Object.fromEntries(
    Object.entries(view).map(([id, { provisions }]) => [
      id,
      provisions.flatMap((h) => (h.adoptedLine !== null && h.adoptedLabel ? [{ ...h, line: h.adoptedLine, label: h.adoptedLabel }] : [])),
    ]),
  );
  for (const [sourceDoc, lines] of sources) {
    const possible = new Map<number, string>();
    for (const s of merges[sourceDoc]?.segments ?? []) {
      if (s.kind === "base") for (let i = s.base[0]; i < s.base[1]; i++) possible.set(i, lines[i]!);
      if (s.kind === "edit") {
        const [start, end] = s.base;
        const tally = (refs: string[]) => refs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
        const kept = tally(s.lines.flatMap(referencesIn));
        const literals = new Set(s.lines);
        const counts = tally(lines.slice(start, end).flatMap(referencesIn));
        for (let i = start; i < end; i++) {
          const line = lines[i]!;
          // A changed line retains a citation only when that occurrence can be attributed to its adopted line: when none like it went.
          possible.set(
            i,
            literals.has(line)
              ? line
              : referencesIn(line)
                  .filter((ref) => (kept.get(ref) ?? 0) >= counts.get(ref)!)
                  .join("\n"),
          );
        }
      }
    }
    let localArticle = -1;
    for (let sourceLine = bodyStart(lines); sourceLine < lines.length; sourceLine++) {
      const line = lines[sourceLine]!;
      if (line.startsWith("## ")) localArticle = sourceLine;
      const survivingText = possible.get(sourceLine);
      if (line.startsWith("#") || survivingText === undefined) continue;
      for (const match of refsIn(line)) {
        const next = line.slice(match.end);
        if (/^[A-Za-z\d]/.test(next)) continue;
        const name = named?.exec(next)?.[1];
        if (
          line !== survivingText &&
          !refsIn(survivingText).some((found) => found.text === match.text && named?.exec(survivingText.slice(found.end))?.[1] === name)
        )
          continue;
        const targetDoc = titles.find((d) => d.title.toLowerCase() === name?.toLowerCase())?.id ?? sourceDoc;
        const target = view[targetDoc];
        const targetLines = sources.get(targetDoc);
        if (!target?.cleanLines || !targetLines) continue;
        const found = targetOf(match, targetLines, headings[targetDoc]!, targetDoc === sourceDoc ? localArticle : null);
        if (!found) continue;
        const { heading: h, article: qualifier } = found;
        const label = (part: string, article: string | null | undefined) => [article, locationLabel(part)].filter(Boolean).join(" ");
        const from = label(h.label, qualifier?.adoptedLabel);
        const to = h.resultLabel && label(h.resultLabel, qualifier?.resultLabel);
        if (from === to || (to !== null && paused.has(targetDoc))) continue;
        const warning = { sourceDoc, sourceLine, targetDoc, targetLine: h.line, from, to };
        if (
          !out.some(
            (w) =>
              w.sourceDoc === sourceDoc && w.sourceLine === sourceLine && w.targetDoc === targetDoc && w.targetLine === warning.targetLine,
          )
        )
          out.push(warning);
      }
    }
  }
  return out;
}
