<script lang="ts">
  import type { StatusDef, StatusEntry } from "./core/snapshot";

  let { def, id, entry = null, withdrawn = false }: { def: StatusDef | null; id: string; entry?: StatusEntry | null; withdrawn?: boolean } = $props();

  const vote = $derived(entry?.tally ? `${entry.tally.yes}–${entry.tally.no}–${entry.tally.abstain}` : null);
  const cls = $derived(
    withdrawn ? "chip is-off" : !def ? "chip" : def.in_package || def.enables_fold ? "chip is-gold" : def.roles?.length ? "chip is-decided" : "chip",
  );
  const label = $derived(withdrawn ? "Withdrawn" : (def?.label ?? id));
</script>

<span class={cls} title={vote ? `${label} ${vote}` : label}>
  {label}{#if vote} <span class="vote">{vote}</span>{/if}
</span>
