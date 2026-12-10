<script lang="ts">
  import type { CitationWarning } from "../../core/structuralCitations";
  import { hashFor } from "../../core/route";
  import { docTitle } from "../../core/report";
  import type { SetSnapshot } from "../../core/snapshot";
  import { articlesTouched, shortCite, subUnitOf } from "../../core/compute";
  import { splitlines } from "../../core/merge/merge";

  let { set, warnings }: { set: SetSnapshot; warnings: CitationWarning[] } = $props();
  /** Where the citation sits, so the notice names the article, not just the document: "Art. IV §3 of The Birthday Party Bylaws". */
  const where = (w: CitationWarning): string => {
    const doc = set.documents.find((d) => d.id === w.sourceDoc);
    const [place] = doc
      ? articlesTouched(
          splitlines(doc.base.text),
          [[w.sourceLine, w.sourceLine + 1, []]],
          subUnitOf(set.config.documents.find((c) => c.id === doc.id)?.structure),
        )
      : [];
    return place ? `${shortCite(place)} of ${docTitle(set, w.sourceDoc)}` : docTitle(set, w.sourceDoc);
  };
  const textHref = (doc: string, line: number) => hashFor({ kind: "text", set: set.id, doc, line });
</script>

{#if warnings.length}
  <section aria-label="Citations to review">
    <ul>
      {#each warnings as w (`${w.sourceDoc}:${w.sourceLine}:${w.targetDoc}:${w.targetLine}`)}
        <li>
          <a href={textHref(w.sourceDoc, w.sourceLine)}>Citation in {where(w)}</a> refers to
          <a href={textHref(w.targetDoc, w.targetLine)}>
            adopted {w.from}{w.targetDoc !== w.sourceDoc ? ` in ${docTitle(set, w.targetDoc)}` : ""}
          </a>.
          {w.to ? `Its target becomes ${w.to}.` : "Its target is deleted."} Review the citation.
        </li>
      {/each}
    </ul>
  </section>
{/if}
