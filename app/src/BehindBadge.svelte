<script lang="ts">
  let { onto, result, short = false }: { onto: string; result: "rebased" | "conflict" | "empty"; short?: boolean } = $props();
  const where = $derived(onto === "adopted" ? "the adopted text" : `#${onto}`);
  const text = $derived(
    result === "rebased"
      ? `${where[0]!.toUpperCase()}${where.slice(1)} has changed since. This is how the change reads on it now; Update records that.`
      : "The same passage was changed. It must be edited onto the new text.",
  );
</script>

<!-- Rows pass `short`: one chip, the sentence as its title. Warn only when attention is needed (DESIGN §3). -->
{#if result === "empty"}
  <span class="chip">{onto === "adopted" ? `Already in ${where}` : `${where} already has this wording`}</span>
{:else if short}
  <span class="chip" class:is-warn={result === "conflict"} title={text}>{result === "conflict" ? "Conflict" : "Earlier text"}</span>
{:else}
  <span class="behind">
    <span class="chip" class:is-warn={result === "conflict"}>
      {result === "conflict" ? `No longer fits ${where}` : "Written on an earlier text"}
    </span>
    <span>{text}</span>
  </span>
{/if}

<style>
  .behind {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-1) var(--s-2);
  }
</style>
