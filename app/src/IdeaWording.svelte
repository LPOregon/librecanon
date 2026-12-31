<script lang="ts">
  // Wording suggested on the adopted text, as its card and its page draw it (SPEC §9): the changed passages against today's text, or, once
  // the passage has changed, as it was written with today's passage under it.
  import { sketchOf, todaysPassages, type Placement } from "../core/ideaPlace";
  import DrawnText from "./DrawnText.svelte";

  let { id, placed, now }: { id: string; placed: Placement; now: string } = $props();
  const sketch = $derived(placed.state === "unknown" ? null : sketchOf(id, placed.base, placed.text));
  const today = $derived(placed.state === "changed" ? todaysPassages(placed, now) : null);
  const authorOf = () => "";
</script>

{#if placed.state === "changed"}<p class="help is-state">The passage was changed after this was written.</p>
{:else if placed.state === "included"}<p class="help is-state">The adopted text already says this.</p>
{:else if placed.state === "unknown"}<p class="help is-state">The adopted text changed after this was written.</p>{/if}
{#if sketch && placed.state !== "included"}
  {#each sketch.parts as part, k (k)}
    {#if today}<p class="label">Suggested on the earlier text</p>{/if}
    <DrawnText blocks={part.blocks} base={sketch.base} edits={part.edits} {authorOf} idPrefix={id} />
    {#if today}
      <p class="label">The text today</p>
      {#if today.passages[k]?.length}
        <DrawnText blocks={today.passages[k]} base={today.base} edits={new Map()} {authorOf} idPrefix={id} />
      {:else}<p>This passage is no longer in the text.</p>{/if}
    {/if}
  {/each}
{/if}
