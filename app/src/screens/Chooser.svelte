<script lang="ts">
  // Where a change starts when no text is selected: a document, a section of it, and whether to change that section's wording or add
  // a new section after it (SPEC §9 Start a proposal). Used on its own in a sheet and, inline, by the Editor's "Add another change".
  import { untrack } from "svelte";
  import { splitlines } from "../../core/merge/merge";
  import { afterLine, articleGroupsOf, bodyRange, capitalize, placesOf, unitWords } from "../../core/edit/sections";
  import type { Seed } from "../../core/edit/selection";
  import type { SetSnapshot } from "../../core/snapshot";
  import ChoicePicker from "../ChoicePicker.svelte";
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
  // The document's own words for its heading levels, never a hardcoded one: `top` is a `## ` heading, `sub` a `### ` one.
  const words = $derived(unitWords(set.config.documents.find((d) => d.id === doc)?.structure));
  const groups = $derived(
    [...articleGroupsOf(places)].map(([article, headings]) => ({
      key: article?.line ?? -1,
      label: article?.text ?? `Before the first ${words.top}`,
      options: headings.map((heading) => ({ value: heading.line, label: heading.text })),
    })),
  );
  const edges = [
    { value: -2, label: "Start of the document", pinned: true },
    { value: -1, label: "End of the document", pinned: true },
  ];
  // The line of the chosen heading, or -2 / -1 for the start / the end of the document.
  let at = $state<number | null>(null);
  const chosen = $derived(at === null ? undefined : (places.find((p) => p.line === at) ?? null));
  const sha = $derived(set.documents.find((d) => d.id === doc)?.base.sha);
  const body = $derived(chosen ? bodyRange(lines, chosen) : null);
  let isOpen = $state(true);
  $effect(() => {
    if (sheet && !isOpen) onCancel();
  });
  function chooseDocument(id: string) {
    if (id === doc) return;
    doc = id;
    at = null;
  }

  const change = () => {
    if (body) onChoose({ docId: doc, start: body[0], end: body[1], ...(sha && { baseSha: sha }) });
  };
  const strike = () => {
    if (!chosen || chosen.level === 2) return;
    // The range runs to the next heading of the same or a higher rank, so a section's own subheadings go with it.
    const rank = /^#+/.exec(lines[chosen.line] ?? "")?.[0]?.length ?? 6;
    const next = lines.findIndex((l, i) => i > chosen.line && (/^(#{1,6})\s/.exec(l)?.[1]?.length ?? 7) <= rank);
    onChoose({ docId: doc, start: chosen.line, end: next === -1 ? lines.length : next, strike: true, ...(sha && { baseSha: sha }) });
  };
  const rename = () => {
    if (chosen) onChoose({ docId: doc, start: chosen.line, end: chosen.line + 1, rename: true, ...(sha && { baseSha: sha }) });
  };
  const addLabel = $derived(chosen ? `Add a new ${words.sub} after it` : `Add a new ${words.sub} here`);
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
      <ChoicePicker
        label="Document"
        searchLabel="Find a document"
        value={doc}
        options={set.documents.map((d) => ({ value: d.id, label: titleOf(d.id) }))}
        nativeForShortList
        onChoose={chooseDocument}
      />
    {/if}
    {#key doc}
      <ChoicePicker
        label={capitalize(words.sub)}
        searchLabel={`Find a ${words.sub}`}
        value={at}
        options={edges}
        {groups}
        placeholder={`Choose a ${words.sub}`}
        onChoose={(line) => (at = line)}
      />
    {/key}
    <div class="editor-actions">
      {#if !chosen || body}
        <button type="button" class="btn" disabled={!body} onclick={change}>
          Change this {chosen?.level === 2 ? words.top : words.sub}
        </button>
      {/if}
      {#if chosen}<button type="button" class="btn" onclick={rename}>Rename this heading</button>{/if}
      <button type="button" class="btn" disabled={!chosen || chosen.level === 2} onclick={strike}>Strike this {words.sub}</button>
      <button type="button" class="btn" disabled={at === null} onclick={() => addHeading()}>{addLabel}</button>
      <button type="button" class="btn" disabled={!canAddArticle} onclick={() => addHeading(true)}>
        {chosen ? `Add a new ${words.top} after it` : `Add a new ${words.top} here`}
      </button>
      {#if !sheet}<button type="button" class="btn is-plain" onclick={onCancel}>Cancel</button>{/if}
    </div>
  </div>
{/snippet}

{#if sheet}
  <Sheet bind:open={isOpen} {title}>{@render fields()}</Sheet>
{:else}
  {@render fields()}
{/if}
