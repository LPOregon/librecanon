import { HEADING } from "./outline";
import { bodyStart } from "./redline";
import { splitlines, type MergeResult, type Segment } from "./merge/merge";
import { labelNumber, locationLabel, projectNumbering, type Projection } from "./structuralNumbering";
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
  const titlePattern = titles
    .map((d) => d.title)
    .sort((a, b) => b.length - a.length)
    .map((title) => title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  const token = "[0-9]+(?:\\.[0-9]+)*|[IVXLCDM]+";
  const section = `(?:\\bSec(?:tion)?\\.? +|§ *)(${token})`;
  const article = `\\b(Art(?:icle)?\\.?|Rule) +(${token})`;
  const reference = new RegExp(`(${article})(?:,? +${section})?|${section}|\\bPlank +(${token})`, "gi");
  const named = titlePattern ? new RegExp(`^[ \t]+(?:of|in)[ \t]+(?:the[ \t]+)?(${titlePattern})(?=[.,;:)\\s]|$)`, "i") : undefined;

  // "Articles II, III, and V": each listed number is one citation. shortcut: a "through"/"to" range yields its endpoints only.
  const plural = new RegExp(
    `(?<![\\w§])(Articles|Arts\\.|Rules|Sections|Secs\\.?|Planks|§§) *(${token})\\b((?:(?:,? +(?:and|or) +|, *| +(?:through|to) +)(?:${token})\\b)*)`,
    "gi",
  );
  type Ref = { text: string; end: number; kind?: string; article?: string; section?: string; plank?: string };
  const owning = new RegExp(`(?:\\b(Art(?:icle)?\\.?|Rule) +(${token}),? +$)`, "i");
  const owned = new RegExp(`^,? +of +(Art(?:icle)?\\.?|Rule) +(${token})\\b`, "i");
  const refsIn = (text: string): Ref[] => {
    const lists = [...text.matchAll(plural)].filter((m) => m[3]);
    const out: Ref[] = lists.flatMap((m) => {
      const word = m[1]!.toLowerCase();
      let end = m.index + m[0].length;
      // A lowercase Roman-looking item ("i.e.", "md") is a word, not a number.
      const numbers = [m[2]!, ...[...m[3]!.matchAll(new RegExp(token, "gi"))].map((x) => x[0])].filter((n) => !/^[a-z]+$/.test(n));
      if (word.startsWith("art") || word === "rules") {
        const kind = word.startsWith("art") ? "Article" : "Rule";
        return numbers.map((n): Ref => ({ text: `${kind} ${n}`, end, kind, article: n }));
      }
      if (word === "planks") return numbers.map((n): Ref => ({ text: `Plank ${n}`, end, plank: n }));
      // Sections listed under an article ("Article II, Sections 3 and 4", "Sections 3 and 4 of Article II") belong to it.
      const before = owning.exec(text.slice(0, m.index));
      const after = before ? null : owned.exec(text.slice(end));
      const up = before ?? after;
      if (after) end += after[0].length;
      const [, kind, article] = up ?? [];
      const label = up ? `${/^rule/i.test(kind!) ? "Rule" : "Article"} ${article}, ` : "";
      return numbers.map((n): Ref => ({ text: `${label}Section ${n}`, end, section: n, ...(up ? { kind, article } : {}) }));
    });
    const inList = (i: number) => lists.some((m) => i >= m.index && i < m.index + m[0].length);
    for (const m of text.matchAll(reference)) {
      if (!inList(m.index))
        out.push({ text: m[0], end: m.index + m[0].length, kind: m[2], article: m[3], section: m[4] ?? m[5], plank: m[6] });
    }
    return out.sort((a, b) => a.end - b.end);
  };
  const referencesIn = (text: string) => refsIn(text).map((r) => r.text + (named?.exec(text.slice(r.end))?.[0] ?? ""));
  for (const [sourceDoc, lines] of sources) {
    const possible = new Map<number, string>();
    for (const s of merges[sourceDoc]?.segments ?? []) {
      if (s.kind === "base") for (let i = s.base[0]; i < s.base[1]; i++) possible.set(i, lines[i]!);
      if (s.kind === "edit") {
        const [start, end] = s.base;
        const kept = new Set(s.lines.flatMap(referencesIn));
        const literals = new Set(s.lines);
        const counts = new Map<string, number>();
        for (const ref of lines.slice(start, end).flatMap(referencesIn)) counts.set(ref, (counts.get(ref) ?? 0) + 1);
        for (let i = start; i < end; i++) {
          const line = lines[i]!;
          // A changed line retains a citation only when that occurrence can be attributed to its adopted line.
          possible.set(
            i,
            literals.has(line)
              ? line
              : referencesIn(line)
                  .filter((ref) => kept.has(ref) && counts.get(ref) === 1)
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
        const { kind: articleKind, article: articleNo, section: sec, plank } = match;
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
        const equalNumber = (label: string, n: string) => labelNumber(label).toUpperCase() === n.toUpperCase();
        const articles =
          articleNo &&
          target.provisions.filter(
            (h) =>
              h.adoptedLine !== null &&
              h.adoptedLabel &&
              targetLines[h.adoptedLine]?.startsWith("## ") &&
              h.adoptedLabel.toLowerCase().startsWith(/^rule/i.test(articleKind!) ? "rule " : "article ") &&
              equalNumber(h.adoptedLabel, articleNo!),
          );
        const parent = articles ? (articles.length === 1 ? articles[0]!.adoptedLine : null) : targetDoc === sourceDoc ? localArticle : null;
        if (articles && parent === null) continue;
        const candidates =
          sec || plank
            ? target.provisions.filter((h) => {
                if (h.adoptedLine === null || !h.adoptedLabel || !equalNumber(h.adoptedLabel, sec ?? plank!)) return false;
                if (plank) return /^plank /i.test(h.adoptedLabel);
                if (!targetLines[h.adoptedLine]?.startsWith("### ")) return false;
                return (
                  parent === null ||
                  (h.adoptedLine > parent && !targetLines.slice(parent + 1, h.adoptedLine).some((l) => l.startsWith("## ")))
                );
              })
            : articles || [];
        const h = candidates.length === 1 ? candidates[0] : undefined;
        if (h?.adoptedLine == null || !h.adoptedLabel) continue;
        const qualifier = sec && articles ? articles[0] : undefined;
        const label = (part: string, article: string | null | undefined) => [article, locationLabel(part)].filter(Boolean).join(" ");
        const from = label(h.adoptedLabel, qualifier?.adoptedLabel);
        const to = h.resultLabel && label(h.resultLabel, qualifier?.resultLabel);
        if (from === to || (to !== null && paused.has(targetDoc))) continue;
        const warning = { sourceDoc, sourceLine, targetDoc, targetLine: h.adoptedLine, from, to };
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
