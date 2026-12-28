<script lang="ts">
  import { boundWording } from "../../core/decision";
  import { mergeEdits } from "../../core/merge/merge";
  import { isNoChange, NO_CHANGE_ASK } from "../../core/minority";
  import { docTitle } from "../../core/proposalView";
  import type { SetSnapshot, SnapProposal, StatusEntry } from "../../core/snapshot";
  import Redline from "../Redline.svelte";

  // The wording a decision was taken on, recomputed from the snapshot so it follows a refresh (SPEC §5).
  let { set, proposal, entry }: { set: SetSnapshot; proposal: SnapProposal; entry: Pick<StatusEntry, "boundRev" | "wording"> } = $props();
  const v = $derived(boundWording(set, proposal, entry));
</script>

{#if v.kind === "unrecorded"}
  <p>Exact wording not recorded</p>
{:else if v.kind === "unavailable"}
  <p>Exact wording unavailable</p>
{:else}
  {#if v.docs.length === 0}<p>{isNoChange(proposal) ? NO_CHANGE_ASK : "No changes to the text"}</p>{/if}
  {#each v.docs as d (d.docId)}
    {@const result = mergeEdits(d.base, [[proposal.id, [...d.edits]]])}
    <section data-doc-id={d.docId}>
      <h3>{v.docs.length > 1 ? `Changes: ${docTitle(set, d.docId)}` : "Changes"}</h3>
      <Redline
        base={d.base}
        structure={set.config.documents.find((c) => c.id === d.docId)?.structure}
        segments={result.segments}
        mode="changes-only"
        blanks={v.blanks}
        titles={{ [proposal.id]: proposal.title }}
      />
    </section>
  {/each}
  {#if Object.keys(v.blanks).length > 0}
    <section>
      <h3>Blanks</h3>
      <ul>
        {#each Object.values(v.blanks) as b (b.label)}<li>{b.label}: {b.candidates.join(", ")}</li>{/each}
      </ul>
    </section>
  {/if}
{/if}
