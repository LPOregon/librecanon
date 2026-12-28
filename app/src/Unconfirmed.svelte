<script lang="ts">
  // The words for a write with no answer (SPEC §7): what it was and on which proposal, with the way there from anywhere else.
  import { hashFor } from "../core/route";
  import { snapshot, unconfirmedWrite } from "../core/state";

  /** The link of the proposal page this is shown on, so that it does not link to itself. */
  let { here }: { here?: string } = $props();
  const write = $derived($unconfirmedWrite);
  const id = $derived($snapshot?.sets.find((s) => s.id === write?.set)?.proposals.find((p) => p.number === write?.number)?.id);
  const href = $derived(write && id ? hashFor({ kind: "proposal", set: write.set, id }) : undefined);
</script>

{#if write && href}
  {write.doing} #{id} could not be confirmed, so it may not have been saved.
  {#if href !== here}<a {href}>Go to #{id}</a>{/if}
{:else}
  The last change may or may not have been saved.
{/if}
