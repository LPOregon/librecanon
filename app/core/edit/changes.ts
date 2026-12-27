// The changes between the target's wording of a passage and the member's wording, word by word, so the member can file some of them
// and keep the rest for another motion (SPEC §9 Working passage). Pure. The merge itself stays sentence-level (SPEC §6).
import { wordDiff } from "../wordDiff";

export type WordChange = {
  /** Stable while the change itself is: its two texts and which of the identical pairs it is. */
  key: string;
  before: string;
  after: string;
  /** The pieces that were folded into this change (words separated only by whitespace): what a filed motion is matched against. `n` is which of the identical pieces in the passage it is. */
  parts: Array<{ before: string; after: string; n: number }>;
  /** Up to three unchanged words either side, for showing the change in place. */
  lead: string;
  tail: string;
  /** Set where only white space changes: a paragraph break made ("break") or removed ("join"), or nothing a reader can see ("none"). */
  spacing?: "break" | "join" | "none";
};

type Unit = { same: string } | { before: string; after: string; parts: Array<{ before: string; after: string }> };

const units = (current: string, working: string): Unit[] => {
  const out: Unit[] = [];
  for (const p of wordDiff(current, working)) {
    const last = out.at(-1);
    if (!p.added && !p.removed) {
      out.push({ same: p.value });
      continue;
    }
    if (last && "before" in last) {
      if (p.added) last.after += p.value;
      else last.before += p.value;
      last.parts = [{ before: last.before, after: last.after }];
    } else
      out.push(
        p.added
          ? { before: "", after: p.value, parts: [{ before: "", after: p.value }] }
          : { before: p.value, after: "", parts: [{ before: p.value, after: "" }] },
      );
  }
  // Fold a whitespace-only unchanged run between two changes into one change.
  for (let i = 1; i < out.length - 1; i++) {
    const [a, mid, b] = [out[i - 1]!, out[i]!, out[i + 1]!];
    if ("same" in mid && /^\s+$/.test(mid.same) && "before" in a && "before" in b) {
      out.splice(i - 1, 3, {
        before: a.before + mid.same + b.before,
        after: a.after + mid.same + b.after,
        parts: [...a.parts, ...b.parts],
      });
      i--;
    }
  }
  return out;
};

const words = (text: string, n: number, end: "start" | "end"): string => {
  const w = text.trim().split(/\s+/).filter(Boolean);
  return (end === "start" ? w.slice(0, n) : w.slice(-n)).join(" ");
};

/** What a change of white space alone does, read with the white space left standing on either side of it. */
const spacingOf = (before: string, after: string, prev?: string, next?: string): NonNullable<WordChange["spacing"]> => {
  if (prev === undefined || next === undefined) return "none";
  const breaks = (gap: string) => /\n\s*\n/.test(/\s*$/.exec(prev)![0] + gap + /^\s*/.exec(next)![0]);
  return breaks(before) === breaks(after) ? "none" : breaks(after) ? "break" : "join";
};

export function wordChanges(current: string, working: string): WordChange[] {
  const all = units(current, working);
  const seen = new Map<string, number>();
  const seenParts = new Map<string, number>();
  const out: WordChange[] = [];
  all.forEach((u, i) => {
    if (!("before" in u)) return;
    const pair = `${u.before}\u0000${u.after}`;
    const n = seen.get(pair) ?? 0;
    seen.set(pair, n + 1);
    const parts = u.parts.map((x) => {
      const k = `${x.before}\u0000${x.after}`;
      const m = seenParts.get(k) ?? 0;
      seenParts.set(k, m + 1);
      return { ...x, n: m };
    });
    const [prev, next] = [all[i - 1], all[i + 1]].map((x) => (x && "same" in x ? x.same : undefined));
    out.push({
      key: `${pair}\u0000${n}`,
      before: u.before,
      after: u.after,
      parts,
      lead: words(prev ?? "", 3, "end"),
      tail: words(next ?? "", 3, "start"),
      ...(!`${u.before}${u.after}`.trim() && { spacing: spacingOf(u.before, u.after, prev, next) }),
    });
  });
  return out;
}

/** The working wording with only the changes `include` accepts made: every other change keeps the current wording. Spacing nobody can see is no choice, and is made. */
export function applyChanges(current: string, working: string, include: (c: WordChange) => boolean): string {
  const all = units(current, working);
  const changes = wordChanges(current, working);
  let k = 0;
  return all
    .map((u) => {
      if ("same" in u) return u.same;
      const change = changes[k++]!;
      return change.spacing === "none" || include(change) ? u.after : u.before;
    })
    .join("");
}

/**
 * True when a change contains something already filed in an earlier motion. A later edit right beside a filed change folds the two into
 * one change with a new key; matching the pieces (and which identical one, `n`) keeps the filed part from going into the next motion.
 * shortcut: `n` counts identical pieces in text order, so a new identical edit placed before a filed one, or the removal of an earlier unfiled identical one, shifts it; upgrade to anchoring on context if that bites.
 */
export const filedEntry = <F extends { before: string; after: string; n: number }>(c: WordChange, filed: ReadonlyArray<F>): F | undefined =>
  filed.find((f) => c.parts.some((part) => f.before === part.before && f.after === part.after && f.n === part.n));
export const filedBy = (c: WordChange, filed: ReadonlyArray<{ before: string; after: string; n: number }>): boolean =>
  filedEntry(c, filed) !== undefined;
