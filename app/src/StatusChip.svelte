<script lang="ts">
  import { amendedWords, countOf, tallyWords } from "../core/decision";
  import type { Placement, StatusDef, StatusEntry } from "../core/snapshot";

  let {
    def,
    id,
    entry = null,
    withdrawn = false,
    placement = null,
    short = false,
  }: {
    def: StatusDef | null;
    id: string;
    entry?: StatusEntry | null;
    withdrawn?: boolean;
    placement?: Placement | null;
    /** A list row: the status alone. The tally and the manner stay in the `title`, and in full on the proposal's page. */
    short?: boolean;
  } = $props();

  const counted = $derived(entry ? countOf(entry) : null);
  const vote = $derived(counted?.tally ? `${tallyWords(counted.tally)}${counted.corrected ? " · count corrected" : ""}` : null);
  // Gold means in the committee's report (DESIGN §3): a recommendation removed from the report by a placement vote is decided but quiet.
  const cls = $derived(
    withdrawn
      ? "chip is-off"
      : !def || !def.decided
        ? "chip"
        : def.enables_fold || (def.in_package && placement !== "cut")
          ? "chip is-gold"
          : "chip is-decided",
  );
  const label = $derived(withdrawn ? "Withdrawn" : (def?.label ?? id));
  // Counts and the manner only, never names (DESIGN §3).
  const manner = $derived(
    withdrawn || !entry ? "" : entry.consensus ? " · by consensus" : entry.withoutObjection ? " · without objection" : "",
  );
  const amended = $derived(!withdrawn && entry?.asAmended ? amendedWords(def ?? undefined) : "");
  // The placement is words, so colour is never the only signal of where the item sits.
  const placed = $derived(
    withdrawn ? "" : placement === "reserve" ? " · if time permits" : placement === "cut" ? " · removed from report" : "",
  );
  const title = $derived(`${label}${amended}${vote ? ` ${vote}` : ""}${manner}${placed}`);
</script>

<span class={cls} {title}>
  {label}{amended}{#if vote && !short}
    <span class="vote">{vote}</span>{/if}{short ? "" : manner}{placed}
</span>
