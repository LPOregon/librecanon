<script lang="ts">
  import type { StatusDef, StatusEntry } from "./core/snapshot";
  import { snapshot } from "./core/state";

  let { def, id, entry = null, withdrawn = false }: { def: StatusDef | null; id: string; entry?: StatusEntry | null; withdrawn?: boolean } = $props();

  const vote = $derived(entry?.tally ? `${entry.tally.yes}–${entry.tally.no}–${entry.tally.abstain}` : null);
  const cls = $derived(
    withdrawn ? "chip is-off" : !def || $snapshot?.v !== 2 || !def.decided ? "chip" : def.in_package || def.enables_fold ? "chip is-gold" : "chip is-decided",
  );
  const label = $derived(withdrawn ? "Withdrawn" : (def?.label ?? id));
  // Counts and the manner only, never names (DESIGN §3).
  const manner = $derived(withdrawn || !entry ? "" : entry.consensus ? " · by consensus" : entry.withoutObjection ? " · without objection" : "");
  const amended = $derived(!withdrawn && entry?.asAmended ? " as amended" : "");
  const title = $derived(`${label}${vote ? ` ${vote}` : ""}${manner}${amended}`);
</script>

<span class={cls} {title}>
  {label}{#if vote} <span class="vote">{vote}</span>{/if}{manner}{amended}
</span>
