<script lang="ts">
  import type { CitationWarning } from "../../core/structuralCitations";
  import { hashFor } from "../../core/route";
  import { docTitle } from "../../core/report";
  import type { SetSnapshot } from "../../core/snapshot";
  import { placeOf } from "../../core/compute";

  let { set, warnings }: { set: SetSnapshot; warnings: CitationWarning[] } = $props();
  const textHref = (doc: string, line: number) => hashFor({ kind: "text", set: set.id, doc, line });
</script>

{#if warnings.length}
  <section aria-label="Citations to review">
    <ul>
      {#each warnings as w (`${w.sourceDoc}:${w.sourceLine}:${w.targetDoc}:${w.targetLine}`)}
        <li>
          <a href={textHref(w.sourceDoc, w.sourceLine)}>Citation in {placeOf(set, w.sourceDoc, w.sourceLine)}</a> refers to
          <a href={textHref(w.targetDoc, w.targetLine)}>
            adopted {w.from}{w.targetDoc !== w.sourceDoc ? ` in ${docTitle(set, w.targetDoc)}` : ""}
          </a>.
          {w.to ? `Its target becomes ${w.to}.` : "Its target is deleted."} Review the citation.
        </li>
      {/each}
    </ul>
  </section>
{/if}
