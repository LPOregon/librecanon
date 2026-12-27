<script lang="ts">
  let { onto, result, short = false }: { onto: string; result: "rebased" | "conflict" | "empty"; short?: boolean } = $props();
  const where = $derived(onto === "adopted" ? "the adopted text" : `#${onto}`);
  const text = $derived(
    result === "rebased"
      ? `Shown as it would read on ${where} as it is now. Update to make this permanent.`
      : `Conflicts with later changes to ${where}. Update needed.`,
  );
</script>

<!-- Rows pass `short`: one chip, the sentence as its title. Warn only when attention is needed (DESIGN §3). -->
{#if result === "empty"}
  <span class="chip">{onto === "adopted" ? `Already in ${where}` : `${where} already has this wording`}</span>
{:else if short}
  <span class="chip is-warn" title={text}>{result === "conflict" ? "Out of date: conflict" : "Out of date"}</span>
{:else}
  <span class="behind">
    <span class="chip is-warn">Out of date: based on older wording</span>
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
