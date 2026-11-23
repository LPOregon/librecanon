<script lang="ts">
  // Where a change starts when no text is selected: a document, a section of it, and whether to change that section's wording or add
  // a new section after it (SPEC §9 Start a proposal). Used on its own in a sheet and, inline, by the Editor's "Add another change".
  import { untrack } from "svelte";
  import { splitlines } from "../core/merge/merge";
  import { afterLine, bodyRange, placesOf } from "../core/edit/sections";
  import type { Seed } from "../core/edit/selection";
  import type { SetSnapshot } from "../core/snapshot";
  import Sheet from "../Sheet.svelte";

  let {
    set,
    textOf,
    docId,
    onChoose,
    onCancel,
    sheet = false,
    title = "New proposal",
  }: {
    set: SetSnapshot;
    /** The text of a document the new change is written on: the adopted text, or the text of the proposal being amended or edited. */
    textOf: (docId: string) => string;
    /** The document offered first. */
    docId?: string;
    onChoose: (seed: Seed) => void;
    onCancel: () => void;
    /** True: wrap in a sheet (open on mount; closing cancels). False: the fields only, for use inside another sheet. */
    sheet?: boolean;
    title?: string;
  } = $props();

  const titleOf = (id: string): string => set.config.documents.find((d) => d.id === id)?.title ?? id;
  let doc = $state(untrack(() => (set.documents.some((d) => d.id === docId) ? docId! : set.documents[0]!.id)));
  const lines = $derived(splitlines(textOf(doc)));
  const places = $derived(placesOf(lines));
  // The line of the chosen heading, or -2 / -1 for the start / the end of the document.
  let at = $state<number | null>(null);
  const chosen = $derived(at === null ? undefined : places.find((p) => p.line === at) ?? null);
  const sha = $derived(set.documents.find((d) => d.id === doc)?.base.sha);
  const body = $derived(chosen ? bodyRange(lines, chosen) : null);
  const uid = $props.id();
  let isOpen = $state(true);
  $effect(() => {
    if (sheet && !isOpen) onCancel();
  });
  // A different document has different headings: the old choice no longer names anything.
  $effect(() => {
    void doc;
    at = null;
  });

  const change = () => {
    if (body) onChoose({ docId: doc, start: body[0], end: body[1], ...(sha && { baseSha: sha }) });
  };
  const addLabel = $derived(chosen ? "Add a new section after it" : "Add a new section here");
  const canAddArticle = $derived(at === -2 || at === -1 || chosen?.level === 2);
  const addHeading = (article = false) => {
    if (at === null || (article && !canAddArticle)) return;
    const line = at === -2 ? (places[0]?.line ?? lines.length) : afterLine(lines, chosen ?? null);
    onChoose({ docId: doc, start: line, end: line, section: article ? "article" : true, ...(sha && { baseSha: sha }) });
  };
</script>

{#snippet fields()}
  <div class="chooser">
    {#if set.documents.length > 1}
      <label class="field" for={`${uid}-doc`}>Document
        <select id={`${uid}-doc`} aria-label="Document" bind:value={doc}>
          {#each set.documents as d (d.id)}<option value={d.id}>{titleOf(d.id)}</option>{/each}
        </select>
      </label>
    {/if}
    <label class="field" for={`${uid}-at`}>Section
      <select id={`${uid}-at`} aria-label="Section" value={at ?? ""} onchange={(e) => (at = e.currentTarget.value === "" ? null : Number(e.currentTarget.value))}>
        <option value="" disabled>Choose a section</option>
        <option value={-2}>Start of the document</option>
        {#each places as p (p.line)}<option value={p.line}>{p.level === 3 ? "– " : ""}{p.text}</option>{/each}
        <option value={-1}>End of the document</option>
      </select>
    </label>
    <div class="editor-actions">
      <button type="button" class="btn" disabled={!body} onclick={change}>Change this section</button>
      <button type="button" class="btn" disabled={at === null} onclick={() => addHeading()}>{addLabel}</button>
      <button type="button" class="btn" disabled={!canAddArticle} onclick={() => addHeading(true)}>{chosen ? "Add a new article after it" : "Add a new article here"}</button>
      {#if !sheet}<button type="button" class="btn is-plain" onclick={onCancel}>Cancel</button>{/if}
    </div>
    {#if chosen && !body}<p class="help">This heading has no wording of its own. Choose one of its sections to change wording, or add a new {chosen.level === 2 ? "section or article" : "section"}.</p>{/if}
  </div>
{/snippet}

{#if sheet}
  <Sheet bind:open={isOpen} {title}>{@render fields()}</Sheet>
{:else}
  {@render fields()}
{/if}
