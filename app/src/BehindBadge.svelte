<script lang="ts">
  let {
    onto,
    result,
    short = false,
    next = "Its author, the chair or an admin can update it.",
  }: { onto: string; result: "rebased" | "conflict" | "empty"; short?: boolean; next?: string } = $props();
  const where = $derived(onto === "adopted" ? "the adopted text" : `#${onto}`);
  const text = $derived(
    result === "rebased"
      ? `${where[0]!.toUpperCase()}${where.slice(1)} has changed since. This is how the change reads on it now. ${next}`
      : "The same passage was changed. It must be edited onto the new text.",
  );
</script>

<!-- Rows pass `short`: one chip, the sentence as its title. Warn only when attention is needed (DESIGN §3). -->
{#if result === "empty"}
  <span class="chip">{onto === "adopted" ? `Already in ${where}` : `${where} already has this wording`}</span>
{:else if short}
  <span
    class="chip"
    class:is-warn={result === "conflict"}
    title={result === "conflict"
      ? `${where[0]!.toUpperCase()}${where.slice(1)} was changed in the same place, so the wording must be fitted by hand.`
      : `${where[0]!.toUpperCase()}${where.slice(1)} has changed since, and this change still fits. ${next}`}
  >
    {result === "conflict" ? "No longer fits" : "Earlier text"}
  </span>
{:else}
  <span class="behind">
    <span class="chip" class:is-warn={result === "conflict"}>
      {result === "conflict" ? `No longer fits ${where}` : "Earlier text"}
    </span>
    <span>{text}</span>
  </span>
{/if}

<style>
  /* The words run on from the chip: as a flex item of its own a long sentence left the chip alone on its line. */
  .behind > .chip {
    margin-inline-end: var(--s-2);
  }
</style>
