<script module lang="ts">
  import type { WordChange } from "../../core/edit/changes";

  /** `filedAs` is the proposal a change was filed in; "" for one sent to the chair as suggested wording. */
  export type ReviewChange = WordChange & { included: boolean; filedAs?: string };
  /** One line of the list and its tick box. `words` says in words a change nobody can read from the marks, and `keys` what it ticks. */
  export type ReviewRow = ReviewChange & { keys: string[]; words?: string };

  const straightened = (s: string) => s.replace(/[“”„‟]/g, '"').replace(/[‘’‚‛]/g, "'");
  const curls = (s: string) => s.match(/[“”„‟‘’‚‛]/g)?.length ?? 0;
  /** Which way a change of quote marks alone goes, and at how many places; undefined for any other change. */
  const quoteMarks = ({ before, after }: WordChange): { way: string; places: number } | undefined => {
    if (before === after || !before.trim() || straightened(before) !== straightened(after)) return;
    const turn = curls(after) - curls(before);
    return {
      way: turn > 0 ? "straight" : turn < 0 ? "curly" : "changed",
      places: [...before].filter((c, i) => c !== [...after][i]).length,
    };
  };
  const quoteWords = (way: string, n: number): string => {
    const marks = n === 1 ? "quote" : "quotes";
    const said =
      way === "changed"
        ? `quote marks changed`
        : way === "straight"
          ? `straight ${marks} to curly ${marks}`
          : `curly ${marks} to straight ${marks}`;
    return `${said}, ${n} ${n === 1 ? "place" : "places"}`;
  };
  /** The changes a reader can see, those of quote marks alone brought together into one line for each way they go. */
  export function reviewRows(changes: readonly ReviewChange[]): ReviewRow[] {
    const rows: ReviewRow[] = [];
    const quotes = new Map<string, { row: ReviewRow; places: number }>();
    for (const c of changes) {
      if (c.spacing === "none") continue;
      const q = quoteMarks(c);
      if (!q) {
        rows.push({ ...c, keys: [c.key] });
        continue;
      }
      const group = `${q.way}\u0000${c.included}\u0000${c.filedAs}`;
      const had = quotes.get(group);
      if (had) {
        had.row.keys.push(c.key);
        had.row.words = quoteWords(q.way, (had.places += q.places));
      } else {
        const row = { ...c, keys: [c.key], words: quoteWords(q.way, q.places) };
        quotes.set(group, { row, places: q.places });
        rows.push(row);
      }
    }
    return rows;
  }
</script>

<script lang="ts">
  // What this proposal contains: the target it is written against, and (when there is a choice to make) each change from the target's
  // wording to the member's, to include or leave for another motion (SPEC §9 Working passage). Local: it makes no request.
  let {
    target,
    passages,
    canChoose = true,
    showChanges = false,
    noun = "proposal",
    choiceLabel = `Include in this ${noun}`,
    onToggle,
  }: {
    target: string;
    canChoose?: boolean;
    passages: Array<{ key: number; label: string; changes: ReviewChange[] }>;
    showChanges?: boolean;
    /** What is being written: suggested wording files nothing, so it is not called a proposal. */
    noun?: "proposal" | "wording";
    choiceLabel?: string;
    onToggle?: (passage: number, change: string, included: boolean) => void;
  } = $props();

  // Spacing a reader cannot see goes with the motion and is not listed.
  const shown = $derived(passages.map((p) => ({ ...p, changes: reviewRows(p.changes) })));
  const quote = (s: string) => `“${s.trim()}”`;
  const moved = (c: WordChange): string | undefined =>
    c.spacing === "break"
      ? `Start a new paragraph after “…${c.lead}”`
      : c.spacing === "join"
        ? `Join this paragraph to the one before: “${c.tail}…”`
        : undefined;
  const describe = (c: ReviewRow): string =>
    c.words ??
    moved(c) ??
    (c.before.trim() && c.after.trim()
      ? `change ${quote(c.before)} to ${quote(c.after)}`
      : c.after.trim()
        ? `add ${quote(c.after)}`
        : `remove ${quote(c.before)}`);
  // A choice exists once there are two changes to tell apart, or one has already been filed.
  const total = $derived(shown.reduce((n, p) => n + p.changes.reduce((m, c) => m + c.keys.length, 0), 0));
  // Editing a proposal replaces its whole revision: there is no other motion to leave a change for, so nothing is left out.
  const choice = $derived(canChoose && (total > 1 || shown.some((p) => p.changes.some((c) => c.filedAs !== undefined))));
</script>

<div class="editor-review" role="group" aria-label={`In this ${noun}`}>
  <p>{target}</p>
  {#if choice || showChanges}
    {#each shown as p (p.key)}
      {#if p.changes.length > 0}
        {#if choice}<p class="label">{p.label}</p>{/if}
        <ul class="editor-changes" aria-label={p.label}>
          {#each p.changes as c (c.key)}
            <li>
              {#snippet wording()}<span>
                  {#if c.words}{c.words.charAt(0).toUpperCase() + c.words.slice(1)}
                  {:else if moved(c)}{moved(c)}
                  {:else}
                    {c.lead}
                    {#if c.before.trim()}<del>{c.before.trim()}</del>{/if}
                    {#if c.after.trim()}<ins>{c.after.trim()}</ins>{/if}
                    {c.tail}
                  {/if}
                </span>{/snippet}
              {#if choice}
                <label>
                  <input
                    class="check"
                    type="checkbox"
                    aria-label={`${choiceLabel}: ${describe(c)}`}
                    title={`Untick to leave this change out of the ${noun}.`}
                    checked={c.included}
                    disabled={c.filedAs !== undefined}
                    onchange={(e) => {
                      const on = e.currentTarget.checked;
                      for (const key of c.keys) onToggle?.(p.key, key, on);
                    }}
                  />
                  {@render wording()}
                </label>
              {:else}
                {@render wording()}
              {/if}
              {#if c.filedAs !== undefined}<span class="meta">{c.filedAs ? `Filed as #${c.filedAs}` : "Sent to the chair"}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
    {/each}
  {/if}
</div>
