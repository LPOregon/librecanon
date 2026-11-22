<script lang="ts">
  import { sha256Hex } from "../core/hash";
  import { splitlines } from "../core/merge/merge";
  import { textBlocks } from "../core/outline";
  import { savePassage } from "../core/passageClient";
  import type { IdeaSelector, PassageRange, PassageRecord, WordingSuggestion } from "../core/passageIdeas";
  import type { SetSnapshot } from "../core/snapshot";
  import { checkWriteRecord, writeRecovery } from "../core/state";
  import Redline from "../Redline.svelte";
  import Sheet from "../Sheet.svelte";

  type Span = { docId: string; start: number; end: number };
  let { set, target, record, read, textOf, defaultSpan, onOffer, onPreview }: {
    set: SetSnapshot;
    target: IdeaSelector;
    record: PassageRecord;
    read: () => Promise<unknown>;
    textOf: (docId: string) => string;
    defaultSpan?: Span;
    onOffer?: (suggestion: WordingSuggestion, range: PassageRange, expectedRev: number) => void;
    /** The chair opens a suggestion in the wording preview, to record it as agreed or not (SPEC §9). */
    onPreview?: (suggestion: WordingSuggestion, range: PassageRange, expectedRev: number) => void;
  } = $props();

  let form = $state<null | { revision: number; docId: string; suggestion?: WordingSuggestion; offer: boolean; preview?: boolean; id: string }>(null);
  let opened = $state(false);
  let pick = $state("");
  let replacement = $state("");
  let message = $state("");
  let source = $state("");
  const available = $derived(form ? textBlocks(splitlines(source)).flatMap((block) => block.kind === "para"
    ? [{ start: block.start, end: block.start + block.lines.length, label: block.lines.join(" ").slice(0, 110) }]
    : [{ start: block.line, end: block.line + 1, label: block.text }]) : []);
  $effect(() => {
    if (form && (record.suggestions.some((s) => s.suggestionId === form?.id)
      || (form.suggestion && record.suggestions.some((s) => s.suggestionId === form?.suggestion?.suggestionId && s.disposition !== "open")))) {
      opened = false;
    }
  });
  const selected = $derived(pick ? pick.split(":").map(Number) as [number, number] : null);
  const excerpt = $derived(selected ? splitlines(source).slice(...selected).join("\n") : "");

  function open(suggestion?: WordingSuggestion, offer = false, preview = false) {
    const docId = suggestion?.range.docId ?? defaultSpan?.docId ?? set.documents[0]?.id;
    if (!docId) return;
    form = { revision: record.revision, docId, offer, ...(preview && { preview }), id: crypto.randomUUID(), ...(suggestion && { suggestion }) };
    source = textOf(docId);
    // A preview starts on the passage the suggestion was made on while the wording there has not moved; the fresh comparison shows below either way.
    pick = !suggestion && defaultSpan?.docId === docId ? `${defaultSpan.start}:${defaultSpan.end}` : preview && suggestion && suggestion.sourceRev === record.revision ? `${suggestion.range.start}:${suggestion.range.end}` : "";
    replacement = suggestion?.replacement ?? "";
    message = "";
    opened = true;
  }

  async function stamp(): Promise<PassageRange | undefined> {
    if (!form || !selected) return undefined;
    const { docId } = form;
    const [start, end] = selected;
    return { docId, start, end, sha: await sha256Hex(source) };
  }

  async function review(suggestion: WordingSuggestion, action: "accept" | "dismiss", revision: number, range?: PassageRange) {
    message = await savePassage(`/api/wording-suggestions/${suggestion.suggestionId}/review`, {
      set: set.id, expectedRev: revision, action, ...(range && { reviewedRange: range }),
    }, read, () => { opened = false; });
  }

  async function saveSuggestion() {
    const submission = form;
    const range = await stamp();
    if (!submission || !range) return;
    if (submission.revision !== record.revision || source !== textOf(range.docId)) {
      message = "The wording changed while this was open. Reopen the review against the current wording.";
      return;
    }
    if (submission.preview && submission.suggestion) {
      onPreview?.(submission.suggestion, range, submission.revision);
      opened = false;
    } else if (submission.offer && submission.suggestion) {
      onOffer?.(submission.suggestion, range, submission.revision);
      opened = false;
    } else if (submission.suggestion) {
      await review(submission.suggestion, "accept", submission.revision, range);
    } else {
      message = await savePassage("/api/wording-suggestions", {
        set: set.id, target, suggestionId: submission.id, sourceRev: submission.revision, range, replacement,
      }, read, () => { opened = false; });
    }
  }
</script>

{#snippet difference(before: string, after: string)}
  {@const base = splitlines(before)}
  <Redline {base} segments={[{ kind: "edit", base: [0, base.length], lines: splitlines(after), from: [] }]} mode="redline" blanks={{}} picks={{}} onPick={() => {}} titles={{}} />
{/snippet}

<section class="no-print" aria-label="Committee wording suggestions">
  <h2>Wording suggestions</h2>
  {#if record.canSuggest}
    <button type="button" class="btn" disabled={!!$writeRecovery} onclick={() => open()}>Suggest wording</button>
  {/if}
  {#if message && !opened}<p class="notice" role="status">{message}</p>{/if}
  {#each record.suggestions as suggestion (suggestion.suggestionId)}
    <article class="comment">
      <p class="meta">{suggestion.author} · Revision {suggestion.sourceRev}
        {#if suggestion.offeredId}
          · Offered as <a href={`#/${set.id}/p/${suggestion.offeredId}`}>#{suggestion.offeredId}</a>
        {:else if suggestion.disposition === "recorded"} · Used in the wording {suggestion.reviewedBy} recorded as revision {suggestion.appliedRev}
        {:else if suggestion.disposition === "accepted"} · Accepted by {suggestion.reviewedBy} in revision {suggestion.appliedRev}
        {:else if suggestion.disposition === "dismissed"} · Dismissed by {suggestion.reviewedBy}
        {/if}
      </p>
      {@render difference(suggestion.excerpt, suggestion.replacement)}
      {#if suggestion.disposition === "open" && !suggestion.offeredId}
        {#if record.canEdit}
          {#if suggestion.sourceRev === record.revision}
            <button type="button" class="btn" disabled={!!$writeRecovery} onclick={() => void review(suggestion, "accept", record.revision)}>Accept suggestion</button>
          {/if}
          <button type="button" class="btn is-plain" disabled={!!$writeRecovery} onclick={() => open(suggestion)}>Review against current wording</button>
          <button type="button" class="btn is-plain" disabled={!!$writeRecovery} onclick={() => void review(suggestion, "dismiss", record.revision)}>Dismiss suggestion</button>
        {:else if onOffer && record.lock === "considering"}
          <button type="button" class="btn" disabled={!!$writeRecovery} onclick={() => open(suggestion, true)}>Offer as amendment</button>
        {/if}
        {#if onPreview}
          <button type="button" class="btn is-plain" disabled={!!$writeRecovery} onclick={() => open(suggestion, false, true)}>Open in preview</button>
        {/if}
      {/if}
    </article>
  {/each}
</section>

<Sheet bind:open={opened} title={form?.preview ? "Review suggested wording" : form?.offer ? "Review amendment wording" : form?.suggestion ? "Review against current wording" : "Suggest wording"}>
  {#if form}
    <p class="help">Visible to members of {set.config.name}.</p>
    {#if form.suggestion}
      <h3>Original suggestion · revision {form.suggestion.sourceRev}</h3>
      {@render difference(form.suggestion.excerpt, form.suggestion.replacement)}
    {/if}
    <form onsubmit={(event) => { event.preventDefault(); void saveSuggestion(); }}>
      {#if !form.suggestion && set.documents.length > 1}
        <label class="field">Document
          <select value={form.docId} onchange={(event) => {
            if (!form) return;
            form.docId = event.currentTarget.value;
            source = textOf(form.docId);
            pick = "";
          }}>
            {#each set.config.documents as doc (doc.id)}<option value={doc.id}>{doc.title}</option>{/each}
          </select>
        </label>
      {/if}
      <label class="field">Passage
        <select bind:value={pick} required>
          <option value="" disabled>Choose a passage</option>
          {#if selected && !available.some((span) => span.start === selected?.[0] && span.end === selected?.[1])}
            <option value={pick}>{excerpt.slice(0, 110)}</option>
          {/if}
          {#each available as span (span.start)}
            <option value={`${span.start}:${span.end}`}>{span.label}</option>
          {/each}
        </select>
      </label>
      {#if form.suggestion && selected}
        <h3>On revision {form.revision}</h3>
        {@render difference(excerpt, replacement)}
      {:else if !form.suggestion}
        {#if excerpt}<blockquote>{excerpt}</blockquote>{/if}
        <label class="field">Replacement wording<textarea bind:value={replacement} maxlength={20000} rows={4}></textarea></label>
        <p class="help">Leave the replacement empty to suggest removing the selected wording.</p>
      {/if}
      {#if message}<p role="status" class="notice">{message}</p>{/if}
      <button type="submit" class="btn is-primary" disabled={!!$writeRecovery || !selected}>{form.preview ? "Open preview" : form.offer ? "Preview amendment" : form.suggestion ? "Accept reviewed wording" : "Save suggestion"}</button>
      {#if $writeRecovery === "uncertain" || $writeRecovery === "refresh"}
        <button type="button" class="btn" onclick={() => void checkWriteRecord().catch(() => { message = "Couldn’t read the record. Try again."; })}>Check the record</button>
      {/if}
    </form>
  {/if}
</Sheet>
