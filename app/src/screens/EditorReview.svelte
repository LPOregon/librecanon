<script lang="ts">
  // What this proposal contains: the target it is written against, and (when there is a choice to make) each change from the target's
  // wording to the member's, to include or leave for another motion (SPEC §9 Working passage). Local: it makes no request.
  import type { WordChange } from "../../core/edit/changes";

  /** `filedAs` is the proposal a change was filed in; "" for one sent to the chair as suggested wording. */
  export type ReviewChange = WordChange & { included: boolean; filedAs?: string };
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
  const shown = $derived(passages.map((p) => ({ ...p, changes: p.changes.filter((c) => c.spacing !== "none") })));
  const quote = (s: string) => `“${s.trim()}”`;
  const moved = (c: WordChange): string | undefined =>
    c.spacing === "break"
      ? `Start a new paragraph after “…${c.lead}”`
      : c.spacing === "join"
        ? `Join this paragraph to the one before: “${c.tail}…”`
        : undefined;
  const describe = (c: WordChange): string =>
    moved(c) ??
    (c.before.trim() && c.after.trim()
      ? `change ${quote(c.before)} to ${quote(c.after)}`
      : c.after.trim()
        ? `add ${quote(c.after)}`
        : `remove ${quote(c.before)}`);
  // A choice exists once there are two changes to tell apart, or one has already been filed.
  const total = $derived(shown.reduce((n, p) => n + p.changes.length, 0));
  // Editing a proposal replaces its whole revision: there is no other motion to leave a change for, so nothing is left out.
  const choice = $derived(canChoose && (total > 1 || shown.some((p) => p.changes.some((c) => c.filedAs !== undefined))));
</script>

<div class="editor-review" role="group" aria-label={`In this ${noun}`}>
  <p>{target}</p>
  {#if choice || showChanges}
    {#if choice}<p class="help">Untick a change to leave it out of this {noun}.</p>{/if}
    {#each shown as p (p.key)}
      {#if p.changes.length > 0}
        {#if choice}<p class="label">{p.label}</p>{/if}
        <ul class="editor-changes" aria-label={p.label}>
          {#each p.changes as c (c.key)}
            <li>
              {#snippet wording()}<span>
                  {#if moved(c)}{moved(c)}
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
                    checked={c.included}
                    disabled={c.filedAs !== undefined}
                    onchange={(e) => onToggle?.(p.key, c.key, e.currentTarget.checked)}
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
