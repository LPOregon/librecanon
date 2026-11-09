// Blank-line rules for document text (SPEC.md §4, §6 step 2). Port of input_problems and
// merged_problems in tools/check_seed.py; both return [] when the text is sound.

/** A document text does not start with a blank line and has no two blank lines in a row. */
export function inputProblems(lines: string[]): string[] {
  const bad = lines.length && !lines[0]!.trim() ? ["starts with a blank line"] : [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]!.trim() && !lines[i - 1]!.trim()) bad.push(`two blank lines at line ${i + 1}`);
  }
  return bad;
}

/**
 * The same rules for merged text, plus: no paragraph break any input had is lost (a pair of
 * lines that some input separated by one blank line are never adjacent).
 * shortcut: a proposal that deliberately joins two paragraphs would trip the last rule; none does.
 */
export function mergedProblems(lines: string[], inputs: string[][]): string[] {
  const had = new Set<string>();
  for (const t of inputs) {
    for (let i = 0; i + 2 < t.length; i++) {
      if (t[i]!.trim() && !t[i + 1]!.trim() && t[i + 2]!.trim()) had.add(`${t[i]}\n${t[i + 2]}`);
    }
  }
  const bad = inputProblems(lines);
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i]!.trim() && lines[i + 1]!.trim() && had.has(`${lines[i]}\n${lines[i + 1]}`)) {
      bad.push(`lost paragraph break after line ${i + 1}`);
    }
  }
  return bad;
}
