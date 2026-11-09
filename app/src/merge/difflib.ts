// Port of Python's difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes(), reduced to
// the non-equal edits. SPEC.md §6 requires the same edit ranges as the reference merge, and
// Ratcliff-Obershelp (longest block, then recurse) can differ from Myers, so this is a port, not
// a substitute. With no junk function the "extend with junk" steps of CPython's
// find_longest_match are no-ops and are omitted.

/** A base range [i1, i2) replaced by `rep` lines. */
export type Edit = [i1: number, i2: number, rep: string[]];

type Block = [i: number, j: number, size: number];

function longestMatch(a: string[], b2j: Map<string, number[]>, alo: number, ahi: number, blo: number, bhi: number): Block {
  let besti = alo;
  let bestj = blo;
  let bestsize = 0;
  let j2len = new Map<number, number>();
  for (let i = alo; i < ahi; i++) {
    const newj2len = new Map<number, number>();
    for (const j of b2j.get(a[i]!) ?? []) {
      if (j < blo) continue;
      if (j >= bhi) break;
      const k = (j2len.get(j - 1) ?? 0) + 1;
      newj2len.set(j, k);
      if (k > bestsize) {
        besti = i - k + 1;
        bestj = j - k + 1;
        bestsize = k;
      }
    }
    j2len = newj2len;
  }
  return [besti, bestj, bestsize];
}

function matchingBlocks(a: string[], b: string[]): Block[] {
  const b2j = new Map<string, number[]>();
  b.forEach((line, j) => {
    const js = b2j.get(line);
    if (js) js.push(j);
    else b2j.set(line, [j]);
  });

  const found: Block[] = [];
  const queue: Array<[number, number, number, number]> = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const [i, j, k] = longestMatch(a, b2j, alo, ahi, blo, bhi);
    if (!k) continue;
    found.push([i, j, k]);
    if (alo < i && blo < j) queue.push([alo, i, blo, j]);
    if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
  }
  found.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);

  // Collapse adjacent blocks, then add the sentinel, as CPython does.
  const out: Block[] = [];
  let [i1, j1, k1] = [0, 0, 0];
  for (const [i2, j2, k2] of found) {
    if (i1 + k1 === i2 && j1 + k1 === j2) k1 += k2;
    else {
      if (k1) out.push([i1, j1, k1]);
      [i1, j1, k1] = [i2, j2, k2];
    }
  }
  if (k1) out.push([i1, j1, k1]);
  out.push([a.length, b.length, 0]);
  return out;
}

/** Python: [(i1, i2, side[j1:j2]) for op, i1, i2, j1, j2 in opcodes if op != "equal"] */
export function editsOf(base: string[], side: string[]): Edit[] {
  const edits: Edit[] = [];
  let i = 0;
  let j = 0;
  for (const [ai, bj, size] of matchingBlocks(base, side)) {
    if (i < ai || j < bj) edits.push([i, ai, side.slice(j, bj)]);
    i = ai + size;
    j = bj + size;
  }
  return edits;
}
