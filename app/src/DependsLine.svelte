<script lang="ts">
  // A proposal's condition as printed wherever it is listed (SPEC §5): text and links, never Markdown, and after each proposal it names,
  // where that one stands.
  import { isDecided } from "../core/decision";
  import { dependsStanding, standingWords } from "../core/passageMates";
  import { hashFor } from "../core/route";
  import type { SetSnapshot } from "../core/snapshot";

  let {
    set,
    line,
    label = "Depends on",
    from,
  }: {
    set: SetSnapshot;
    line: string;
    label?: string;
    /** On the page of a proposal the line names: whose line it is. */
    from?: string;
  } = $props();

  // Only a proposal this reader can see is linked.
  const parts = $derived(dependsStanding(set, line));
  // Whose line it is says where it stands only once that is settled: "still to decide" is what a reader takes it for.
  const settled = $derived.by(() => {
    const q = set.proposals.find((p) => p.id === from);
    return q && (isDecided(set, q) || q.state !== "open") ? standingWords(set, q) : "";
  });
  const hrefOf = (id: string) => hashFor({ kind: "proposal", set: set.id, id });
</script>

<span class="depends">
  {#if from}Named in <a href={hrefOf(from)}>#{from}</a>’s Depends on line{#if settled}{" "}(#{from} is {settled}){/if}:{:else}<b>
      {label}:
    </b>{/if}
  {#each parts as part, i (i)}{#if part.id}<a href={hrefOf(part.id)}>
        {part.text}
      </a>{" "}({part.standing}){:else}{part.text}{/if}{/each}
</span>
