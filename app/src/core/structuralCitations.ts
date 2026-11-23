import { bodyStart } from "./redline";
import { splitlines, type MergeResult } from "./merge/merge";
import { labelNumber, locationLabel, type Projection } from "./structuralNumbering";
import type { SetSnapshot } from "./snapshot";

export type CitationWarning = { sourceDoc: string; sourceLine: number; targetDoc: string; targetLine: number; from: string; to: string | null };

// Adopted coordinates resolve the original reference, including one whose literal number is now occupied.
export function structuralCitations(
  set: SetSnapshot, projections: Record<string, Projection>, merges: Record<string, MergeResult>,
): CitationWarning[] {
  const out: CitationWarning[] = [];
  if (!Object.values(projections).some(p => p.cleanLines && p.provisions.some(h => h.adoptedLabel && h.adoptedLabel !== h.resultLabel))) return out;

  const sources = new Map(set.documents.map(doc => [doc.id, splitlines(doc.base.text)]));
  const titles = set.config.documents ?? [];
  const titlePattern = titles.map(d => d.title).sort((a, b) => b.length - a.length).map(title => title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const token = "[0-9]+(?:\\.[0-9]+)*|[IVXLCDM]+";
  const section = `(?:\\bSec(?:tion)?\\.? +|§ *)(${token})`;
  const article = `\\b(Art(?:icle)?\\.?|Rule) +(${token})`;
  const reference = new RegExp(`(${article})(?:,? +${section})?|${section}|\\bPlank +(${token})`, "gi");
  const named = titlePattern ? new RegExp(`^[ \t]+(?:of|in)[ \t]+(?:the[ \t]+)?(${titlePattern})(?=[.,;:)\\s]|$)`, "i") : undefined;

  const referencesIn = (text: string) => [...text.matchAll(reference)].map(m =>
    m[0] + (named?.exec(text.slice(m.index + m[0].length))?.[0] ?? ""));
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
          possible.set(i, literals.has(line) ? line : referencesIn(line).filter(ref => kept.has(ref) && counts.get(ref) === 1).join("\n"));
        }
      }
    }
    let localArticle = -1;
    for (let sourceLine = bodyStart(lines); sourceLine < lines.length; sourceLine++) {
      const line = lines[sourceLine]!;
      if (line.startsWith("## ")) localArticle = sourceLine;
      const survivingText = possible.get(sourceLine);
      if (line.startsWith("#") || survivingText === undefined) continue;
      for (const match of line.matchAll(reference)) {
        const [, articleText, articleKind, articleNo, qualifiedSection, localSection, plank] = match;
        const next = line.slice(match.index + match[0].length);
        if (/^[A-Za-z\d]/.test(next)) continue;
        const name = named?.exec(next)?.[1];
        if (line !== survivingText && ![...survivingText.matchAll(reference)].some(found =>
          found[0] === match[0] && named?.exec(survivingText.slice(found.index + found[0].length))?.[1] === name)) continue;
        const targetDoc = titles.find(d => d.title.toLowerCase() === name?.toLowerCase())?.id ?? sourceDoc;
        const target = projections[targetDoc];
        const targetLines = sources.get(targetDoc);
        if (!target?.cleanLines || !targetLines) continue;
        const equalNumber = (label: string, n: string) => labelNumber(label).toUpperCase() === n.toUpperCase();
        const sec = qualifiedSection ?? localSection;
        const articles = articleText && target.provisions.filter(h => h.adoptedLine !== null && h.adoptedLabel &&
          targetLines[h.adoptedLine]?.startsWith("## ") && h.adoptedLabel.toLowerCase().startsWith(/^rule/i.test(articleKind!) ? "rule " : "article ") &&
          equalNumber(h.adoptedLabel, articleNo!));
        const parent = articles ? (articles.length === 1 ? articles[0]!.adoptedLine : null) : targetDoc === sourceDoc ? localArticle : null;
        if (articles && parent === null) continue;
        const candidates = sec || plank ? target.provisions.filter(h => {
          if (h.adoptedLine === null || !h.adoptedLabel || !equalNumber(h.adoptedLabel, sec ?? plank!)) return false;
          if (plank) return /^plank /i.test(h.adoptedLabel);
          if (!targetLines[h.adoptedLine]?.startsWith("### ")) return false;
          return parent === null || (h.adoptedLine > parent && !targetLines.slice(parent + 1, h.adoptedLine).some(l => l.startsWith("## ")));
        }) : articles || [];
        const h = candidates.length === 1 ? candidates[0] : undefined;
        if (h?.adoptedLine == null || !h.adoptedLabel) continue;
        const qualifier = sec && articles ? articles[0] : undefined;
        const label = (part: string, article: string | null | undefined) =>
          [article, locationLabel(part)].filter(Boolean).join(" ");
        const from = label(h.adoptedLabel, qualifier?.adoptedLabel);
        const to = h.resultLabel && label(h.resultLabel, qualifier?.resultLabel);
        if (from === to) continue;
        const warning = { sourceDoc, sourceLine, targetDoc, targetLine: h.adoptedLine, from, to };
        if (!out.some(w => w.sourceDoc === sourceDoc && w.sourceLine === sourceLine && w.targetDoc === targetDoc && w.targetLine === warning.targetLine)) out.push(warning);
      }
    }
  }
  return out;
}
