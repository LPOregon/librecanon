<script lang="ts">
  // A proposal's condition as printed wherever it is listed (SPEC §5): text and links, never Markdown.
  import { dependsParts } from "../core/dependsOn";
  import { hashFor } from "../core/route";
  import type { SetSnapshot } from "../core/snapshot";

  let {
    set,
    line,
    label = "Depends on",
    from,
  }: {
    set: Pick<SetSnapshot, "id" | "proposals">;
    line: string;
    label?: string;
    /** On the page of a proposal the line names: whose line it is. */
    from?: string;
  } = $props();

  // Only a proposal this reader can see is linked.
  const parts = $derived(dependsParts(line, new Set(set.proposals.map((p) => p.id))));
  const hrefOf = (id: string) => hashFor({ kind: "proposal", set: set.id, id });
</script>

<span class="depends">
  {#if from}<a href={hrefOf(from)}>#{from}</a> depends on this{:else}{label}{/if}: {#each parts as part, i (i)}{#if part.id}<a
        href={hrefOf(part.id)}
      >
        {part.text}
      </a>{:else}{part.text}{/if}{/each}
</span>
