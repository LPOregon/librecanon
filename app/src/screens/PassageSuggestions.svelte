<script lang="ts">
  import { DOT } from "../../core/format";
  import { outdatedBy } from "../../core/chairStep";
  import { sha256Hex } from "../../core/hash";
  import { splitlines } from "../../core/merge/merge";
  import { flowed } from "../../core/edit/split";
  import { tick } from "svelte";
  import { wordDiff } from "../../core/wordDiff";
  import { applySuggestion, inContext, MAX_SUGGESTION_CHARS, suggestionStands } from "../../core/edit/suggestionTarget";
  import { readSuggestionDrafts, storeSuggestionDraft } from "../../core/edit/suggestionDraft";
  import { placesOf, unitWords } from "../../core/edit/sections";
  import { refusalText, saveWrite } from "../../core/client";
  import {
    acceptable,
    acceptWaits,
    onWording,
    type IdeaSelector,
    type PassageRecord,
    type SuggestionRange,
    type WordingSuggestion,
  } from "../../core/passageIdeas";
  import { activityChanged, activityOwner, markActivity, markOwnActivity, readActivity } from "../../core/proposalActivity";
  import { session } from "../../core/session";
  import type { SetSnapshot } from "../../core/snapshot";
  import { checkWriteRecord, writeRecovery } from "../../core/state";
  import Redline from "../Redline.svelte";
  import Sheet from "../Sheet.svelte";
  import PassageFinder from "./PassageFinder.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import { showCard } from "../showCard";

  type Bounds = { start: number; end: number; startColumn?: number; endColumn?: number };
  type Highlight = { query?: string; docId: string; revision: number; source: string; origin: HTMLElement; bounds?: Bounds };
  let {
    set,
    target,
    record,
    read,
    textOf,
    defaultSpan,
    proposalLabel,
    unseen = 0,
    updating = false,
    withdrawn = false,
    returnToRange,
    onOffer,
    onPreview,
  }: {
    set: SetSnapshot;
    target: IdeaSelector;
    record: PassageRecord;
    read: () => Promise<unknown>;
    textOf: (docId: string) => string;
    defaultSpan?: { docId: string; start: number; end: number };
    proposalLabel?: string;
    updating?: boolean;
    /** The proposal these words were left on has been withdrawn: nothing is left to take them up. */
    withdrawn?: boolean;
    returnToRange?: (range: SuggestionRange) => boolean;
    unseen?: number;
    onOffer?: (suggestion: WordingSuggestion, range: SuggestionRange, expectedRev: number) => boolean;
    onPreview?: (suggestion: WordingSuggestion, range: SuggestionRange, expectedRev: number) => boolean;
  } = $props();

  const formId = $props.id();
  let form = $state<null | {
    revision: number;
    docId: string;
    suggestion?: WordingSuggestion;
    offer: boolean;
    preview?: boolean;
    id: string;
  }>(null);
  let opened = $state(false);
  let selected = $state<SuggestionRange>();
  let replacement = $state("");
  let removal = $state(false);
  let message = $state("");
  /** The suggestion whose Accept is waiting for the person to confirm it. */
  let confirmAccept = $state<string | null>(null);
  let confirmWithdraw = $state<string | null>(null);
  let success = $state("");
  let source = $state("");
  let query = $state("");
  let choosing = $state(false);
  let needsReview = $state(false);
  /** The target was moved, so the person is asked to confirm the replacement still fits it; kept after they tick, so the box stays. */
  let reviewAsked = $state(false);
  let earlier = $state("");
  let previousTarget = $state<SuggestionRange>();
  let previousSource = $state("");
  let previousRevision = $state(0);
  let previousStale = $state(false);
  let previousNeedsReview = $state(false);
  let previousReviewAsked = $state(false);
  let restoredStale = $state(false);
  let origin: HTMLElement | undefined;
  let field = $state<HTMLTextAreaElement>();
  let heading = $state<HTMLElement>();
  let draftKey = $state("");
  let restoring = $state(true);
  let retargeting = $state(false);
  let savedId = $state("");
  let focusedSavedId = "";
  let passageOpen = $state(false);
  let shownPassage = $state<{ heading: string; old: string; new: string; phrase: boolean; revision: number }>();
  const excerpt = $derived(selected ? (applySuggestion(source, selected, "")?.excerpt ?? "") : "");
  const location = $derived(
    selected
      ? placesOf(splitlines(source))
          .filter((place) => place.line <= selected!.start)
          .at(-1)?.text
      : undefined,
  );
  // One condition shows the confirmation and puts the other answers away: a reread that ends it gives them back.
  const confirming = (s: WordingSuggestion) => confirmAccept === s.suggestionId && acceptable(record, s);
  /** Declined, then typed into the text by hand: taken after all (SPEC §9, Answering a suggestion). */
  const stands = (s: WordingSuggestion) =>
    s.disposition === "dismissed" && !s.offeredId && suggestionStands(textOf(s.range.docId), s.range, s.excerpt, s.replacement);
  const isDeclined = (s: WordingSuggestion) => s.disposition === "dismissed" && !s.offeredId && !stands(s);
  let owner = $state<string>();
  /** The reader's declined suggestions they chose to leave: a mark in this browser only, as in the proposal's note. */
  const left = $derived.by(() => {
    void $activityChanged;
    return new Set("number" in target && target.number !== undefined ? readActivity(owner, set.id, target.number).left : []);
  });
  const stale = $derived(!!form && (restoredStale || !onWording(record, { sourceRev: form.revision }) || source !== textOf(form.docId)));
  const showSubmit = $derived(!!selected && !choosing && !updating && !stale);
  /** Accepting can wait (`acceptWaits`); offering, previewing and declining do not. */
  const held = $derived(!!acceptWaits(record) && !!form?.suggestion && !form.offer && !form.preview);
  const canSave = $derived(
    showSubmit &&
      !held &&
      !!excerpt.trim() &&
      !needsReview &&
      !$writeRecovery &&
      (!!form?.suggestion || (record.canSuggest && replacement !== excerpt && (replacement !== "" || removal))),
  );
  const draft = $derived(
    !!form && !form.suggestion && (removal || needsReview || restoredStale || replacement !== (selected ? excerpt : earlier)),
  );

  $effect(() => {
    const account = $session;
    const selector = "number" in target ? target.number : target.ideaId;
    draftKey = "";
    owner = undefined;
    restoring = !!account;
    if (!account) return;
    let current = true;
    void activityOwner(account)
      .then(async (who) => {
        if (!who) return;
        const key = JSON.stringify([who, set.id, selector]);
        if (!current || session.get() !== account) return;
        owner = who;
        draftKey = key;
        const stored = readSuggestionDrafts()[key];
        if (
          !stored ||
          !set.documents.some((doc) => doc.id === stored.range?.docId) ||
          typeof stored.excerpt !== "string" ||
          typeof stored.replacement !== "string"
        )
          return;
        const currentSource = textOf(stored.range.docId);
        const hash = await sha256Hex(currentSource);
        if (!current || session.get() !== account || form) return;
        form = { revision: stored.revision, docId: stored.range.docId, offer: false, id: stored.id };
        selected = stored.range;
        source = currentSource;
        restoredStale = hash !== stored.range.sha;
        earlier = restoredStale ? stored.excerpt : "";
        replacement = stored.replacement;
        removal = stored.removal;
        needsReview = stored.needsReview;
        retargeting = stored.needsReview;
        reviewAsked = stored.needsReview;
      })
      .finally(() => {
        if (current && session.get() === account) restoring = false;
      });
    return () => {
      current = false;
    };
  });

  $effect(() => {
    if (form && record.suggestions.some((s) => s.suggestionId === form?.id)) confirmed(form.id);
    else if (
      form?.suggestion &&
      record.suggestions.some(
        (s) => s.suggestionId === form?.suggestion?.suggestionId && s.disposition !== "open" && !(form.offer && isDeclined(s)),
      )
    ) {
      opened = false;
    }
  });
  $effect(() => {
    if (opened && !choosing && !form?.suggestion) void tick().then(() => field?.focus());
  });

  $effect(() => {
    const id = savedId;
    if (!id || id === focusedSavedId || !record.suggestions.some((entry) => entry.suggestionId === id)) return;
    focusedSavedId = id;
    void tick().then(() => document.getElementById(`wording-${id}`)?.focus());
  });

  /** Bring the saved suggestion's card into view, marked until focus leaves it. */
  const showSaved = () => showCard(`wording-${savedId}`);

  export function ready() {
    return !restoring && !updating && !$writeRecovery;
  }

  function persist() {
    if (!draftKey || !form || form.suggestion) return;
    const range = selected ?? previousTarget;
    if (!range) return;
    if (!draft) {
      storeSuggestionDraft(draftKey);
      return;
    }
    storeSuggestionDraft(draftKey, {
      id: form.id,
      revision: form.revision,
      excerpt: restoredStale || !selected ? earlier : excerpt,
      range,
      replacement,
      removal,
      needsReview,
    });
  }

  function close() {
    persist();
    opened = false;
    const range = !stale ? selected : undefined;
    void tick().then(() => {
      if (!origin?.isConnected && range && returnToRange?.(range)) return;
      const destination = origin?.isConnected ? origin : heading;
      destination?.focus({ preventScroll: true });
      destination?.scrollIntoView({ block: "nearest" });
    });
  }

  function confirmed(id: string) {
    if (form?.id !== id) return;
    savedId = id;
    if ("number" in target && target.number !== undefined) void markOwnActivity(set.id, target.number, "suggestions", id);
    success = "Suggested wording saved. Only people on the committee can see it.";
    if (draftKey) storeSuggestionDraft(draftKey);
    form = null;
    selected = undefined;
    opened = false;
    void tick().then(() => heading?.focus({ preventScroll: true }));
  }

  async function viewInPassage(suggestion: WordingSuggestion) {
    const wording = textOf(suggestion.range.docId);
    const lines = splitlines(wording);
    const { start, startColumn } = suggestion.range;
    const heading = placesOf(lines)
      .filter((place) => place.line <= start)
      .at(-1)?.text;
    const doc = set.config.documents.find((entry) => entry.id === suggestion.range.docId);
    const current = onWording(record, suggestion) && (await sha256Hex(wording)) === suggestion.range.sha;
    shownPassage = {
      heading: [doc?.title, current ? heading : undefined].filter(Boolean).join(" · "),
      ...inContext(wording, suggestion.range, suggestion.excerpt, suggestion.replacement, current),
      phrase: startColumn !== undefined,
      revision: suggestion.sourceRev,
    };
    passageOpen = true;
  }

  function discard() {
    close();
    if (draftKey) storeSuggestionDraft(draftKey);
    form = null;
    selected = undefined;
    previousTarget = undefined;
    replacement = "";
  }

  async function choose(bounds: Bounds & { wording?: string }, keep = retargeting) {
    const current = form;
    const wording = source;
    if (!current) return;
    const sha = await sha256Hex(wording);
    if (form?.id !== current.id || source !== wording || form.docId !== current.docId) return;
    const span = { docId: current.docId, sha, start: bounds.start, end: bounds.end };
    const range: SuggestionRange =
      bounds.startColumn !== undefined && bounds.endColumn !== undefined
        ? { ...span, startColumn: bounds.startColumn, endColumn: bounds.endColumn }
        : span;
    const edit = applySuggestion(wording, range, "");
    if (!edit?.excerpt.trim() || edit.excerpt.length > MAX_SUGGESTION_CHARS) {
      message = "Choose a shorter passage containing wording.";
      return;
    }
    selected = range;
    restoredStale = false;
    if (!keep && !current.suggestion) replacement = bounds.wording ?? edit.excerpt;
    removal = keep && removal;
    choosing = false;
    needsReview = keep;
    reviewAsked = keep;
    message = "";
    persist();
  }

  /** The Suggest wording button, here and in the proposal's actions; focus goes back to `from`. */
  export function suggest(from: HTMLElement) {
    if ((!record.canSuggest && !draft) || !ready()) return;
    if (!draft || !origin?.isConnected) origin = from;
    // Suggesting again starts from the person's own open suggestion on this revision, not the original words (a new one is saved).
    const own = draft
      ? undefined
      : record.suggestions.findLast((s) => s.mine && s.disposition === "open" && !s.offeredId && onWording(record, s));
    if (!own) return void open();
    void open(undefined, false, false, own.range.docId, own.range).then(() => {
      if (form && !form.suggestion && selected) replacement = own.replacement;
    });
  }

  export function openHighlight(highlight: Highlight) {
    if (!record.canSuggest || !ready()) return;
    if (draft) {
      opened = true;
      message = "Your existing draft is open. Discard it to suggest different wording.";
      return;
    }
    origin = highlight.origin;
    const exact = onWording(record, { sourceRev: highlight.revision }) && highlight.source === textOf(highlight.docId);
    void open(undefined, false, false, highlight.docId, exact ? highlight.bounds : undefined).then(() => {
      if (!exact || !highlight.bounds) {
        query = highlight.query ?? "";
        message = "Select the wording to change in the current document.";
      }
    });
  }

  async function open(suggestion?: WordingSuggestion, offer = false, preview = false, document?: string, bounds?: Bounds) {
    if (!ready()) return;
    if (draft) {
      opened = true;
      if (suggestion) message = "Return to or discard your draft before reviewing other suggested wording.";
      return;
    }
    const docId = suggestion?.range.docId ?? document ?? defaultSpan?.docId ?? set.documents[0]?.id;
    if (!docId) return;
    form = {
      revision: record.revision,
      docId,
      offer,
      ...(preview && { preview }),
      id: crypto.randomUUID(),
      ...(suggestion && { suggestion }),
    };
    source = textOf(docId);
    selected = undefined;
    previousTarget = undefined;
    previousSource = "";
    replacement = suggestion?.replacement ?? "";
    removal = false;
    restoredStale = false;
    retargeting = !!suggestion;
    needsReview = false;
    reviewAsked = false;
    earlier = "";
    message = "";
    query = "";
    choosing = true;
    opened = true;
    if (bounds ?? (!suggestion && !document ? defaultSpan : undefined)) {
      await choose((bounds ?? defaultSpan)!, false);
    } else if (suggestion && onWording(record, suggestion) && (await sha256Hex(source)) === suggestion.range.sha) {
      await choose(suggestion.range, false);
    }
  }

  function find(differentDoc?: string) {
    if (!form) return;
    retargeting = !!form.suggestion || draft;
    earlier = restoredStale ? earlier : excerpt || earlier;
    if (selected) {
      previousTarget = selected;
      previousSource = source;
      previousRevision = form.revision;
      previousStale = restoredStale;
      previousNeedsReview = needsReview;
      previousReviewAsked = reviewAsked;
    }
    form = { ...form, docId: differentDoc ?? form.docId, revision: record.revision };
    source = textOf(form.docId);
    restoredStale = false;
    selected = undefined;
    choosing = true;
  }

  function returnToTarget() {
    if (!form || !previousTarget) return;
    form = { ...form, docId: previousTarget.docId, revision: previousRevision };
    source = previousSource;
    restoredStale = previousStale;
    needsReview = previousNeedsReview;
    reviewAsked = previousReviewAsked;
    selected = previousTarget;
    choosing = false;
  }

  async function refreshTarget() {
    try {
      await read();
    } catch {
      message = "Couldn’t read current wording. Try again.";
      return;
    }
    if (updating) {
      message = "The proposal is updating. Try again when current wording is available.";
      return;
    }
    const before = selected;
    const original = restoredStale ? "" : excerpt;
    find();
    if (before && original && applySuggestion(source, before, "")?.excerpt === original && previousSource === source)
      await choose(before, true);
  }

  /** The author takes back their own open suggestion (SPEC §9): closed, text kept, marked withdrawn. */
  async function withdraw(suggestion: WordingSuggestion) {
    const result = await saveWrite(
      (post) => post(`/api/wording-suggestions/${suggestion.suggestionId}/withdraw`, { set: set.id }),
      undefined,
      read,
    );
    message =
      result.kind === "refused"
        ? refusalText(result.refusal)
        : result.kind === "uncertain"
          ? "Check the record before trying again."
          : result.kind === "saved-refresh-failed"
            ? "Withdrawn, but the page could not refresh. Reload to see it."
            : result.kind === "preflight-failed"
              ? result.message
              : "Suggested wording withdrawn.";
  }

  const outdates = (range: SuggestionRange, replacement: string) => {
    const p = "number" in target ? set.proposals.find((q) => q.number === target.number) : undefined;
    const next = p && applySuggestion(textOf(range.docId), range, replacement);
    return p && next ? outdatedBy(set, p, range.docId, next.nextText) : [];
  };

  async function review(suggestion: WordingSuggestion, action: "accept" | "dismiss", revision: number, range?: SuggestionRange) {
    const result = await saveWrite(
      (post) =>
        post(`/api/wording-suggestions/${suggestion.suggestionId}/review`, {
          set: set.id,
          expectedRev: revision,
          action,
          ...(range && { reviewedRange: range }),
        }),
      (data) => {
        if (action === "accept" && "number" in target && typeof data["revision"] === "number") {
          void markOwnActivity(set.id, target.number, "wording", data["revision"]);
        }
        opened = false;
      },
      read,
    );
    if (result.kind === "refused" && (result.refusal.error === "stale-suggestion" || result.refusal.error === "conflict") && opened)
      await refreshTarget();
    else
      message =
        result.kind === "refused"
          ? refusalText(result.refusal)
          : result.kind === "uncertain"
            ? "Check the record before trying again."
            : result.kind === "saved-refresh-failed"
              ? "Saved, but the page could not refresh. Reload to see it."
              : result.kind === "preflight-failed"
                ? result.message
                : "";
  }

  async function saveSuggestion() {
    const submission = form;
    const range = selected;
    if (!submission || !range || !canSave) return;
    if (submission.suggestion && (submission.preview || submission.offer)) {
      const success = (submission.preview ? onPreview : onOffer)?.(submission.suggestion, range, record.revision);
      if (success) opened = false;
      else await refreshTarget();
    } else if (submission.suggestion) {
      await review(submission.suggestion, "accept", submission.revision, range);
    } else {
      const text = replacement;
      const result = await saveWrite(
        (post) =>
          post("/api/wording-suggestions", {
            set: set.id,
            target,
            suggestionId: submission.id,
            sourceRev: submission.revision,
            range,
            replacement: text,
          }),
        () => confirmed(submission.id),
        read,
      );
      if (result.kind === "refused" && (result.refusal.error === "stale-suggestion" || result.refusal.error === "conflict")) {
        message = "The wording changed. Choose the current target and review your draft.";
        await refreshTarget();
      } else {
        message =
          result.kind === "refused"
            ? refusalText(result.refusal)
            : result.kind === "uncertain"
              ? "Check the record before trying again."
              : result.kind === "saved-refresh-failed"
                ? "Saved, but the page could not refresh. Reload to see it."
                : result.kind === "preflight-failed"
                  ? result.message
                  : "";
      }
    }
  }
</script>

{#snippet difference(before: string, after: string)}
  {@const base = splitlines(flowed(before))}
  <!-- Flowed on both sides: the words as typed and as stored (a sentence a line) break into the same paragraphs. -->
  <Redline
    {base}
    segments={[{ kind: "edit", base: [0, base.length], lines: splitlines(flowed(after)), from: [] }]}
    mode="redline"
    blanks={{}}
    picks={{}}
    onPick={() => {}}
    titles={{}}
  />
{/snippet}

<section class="no-print" aria-label="Suggested wording (committee only)">
  <h2 id="proposal-suggestions" tabindex="-1" bind:this={heading}>
    {"ideaId" in target && record.idea?.draft.changes.length ? "Other suggested wording" : "Suggested wording"}{record.suggestions.length
      ? ` (${record.suggestions.length})`
      : ""}{unseen ? ` · ${unseen} new` : ""}
  </h2>
  {#if success}<p role="status">{success}</p>{/if}
  <!-- Decided, with nothing suggested and nothing to press: the heading alone says so. -->
  {#if !record.canSuggest && !draft && record.suggestions.length === 0}<p class="meta">None.</p>{/if}
  <div class="toolbar head-actions">
    {#if savedId && record.suggestions.some((entry) => entry.suggestionId === savedId)}
      <button type="button" class="btn is-plain" onclick={showSaved}> View saved wording </button>
    {/if}
    <!-- Words already typed stay reachable, to copy or discard, when none can be sent. -->
    {#if record.canSuggest || draft}
      <button type="button" class="btn" disabled={!ready()} onclick={(event) => suggest(event.currentTarget)}>
        {draft ? "Resume your draft" : "Suggest wording"}
      </button>
    {/if}
  </div>
  {#if draft && !record.canSuggest}{@render closedReason()}{/if}
  {#if message && !opened}<p class="notice" role="status">{message}</p>{/if}
  {#each record.suggestions as suggestion (suggestion.suggestionId)}
    <article class="comment" id={`wording-${suggestion.suggestionId}`} tabindex="-1">
      <p class="meta">
        {suggestion.author} · Revision {suggestion.sourceRev}{#if suggestion.offeredId}
          {#if suggestion.disposition === "dismissed"}{DOT}Declined by {suggestion.reviewedBy}{/if}{DOT}Offered as
          <a href={`#/${set.id}/p/${suggestion.offeredId}`}>#{suggestion.offeredId}</a>
        {:else if suggestion.disposition === "recorded"}
          {DOT}Used in the wording {suggestion.reviewedBy} recorded as revision {suggestion.appliedRev}
        {:else if suggestion.disposition === "accepted"}
          {DOT}Accepted by {suggestion.reviewedBy} in revision {suggestion.appliedRev}{#if suggestion.rewordedRev}{DOT}Reworded since, in
            revision {suggestion.rewordedRev}{/if}
        {:else if stands(suggestion)}
          {DOT}Accepted
        {:else if suggestion.disposition === "dismissed"}
          {DOT}Declined by {suggestion.reviewedBy}
        {:else if suggestion.disposition === "withdrawn"}
          {DOT}Withdrawn by author
        {:else if withdrawn}
          {DOT}Proposal withdrawn
        {:else}
          {DOT}Not yet taken up by a member or the chair
        {/if}
      </p>
      {#if suggestion.range.startColumn !== undefined}{@render phraseDifference(suggestion.excerpt, suggestion.replacement)}
      {:else}{@render difference(suggestion.excerpt, suggestion.replacement)}{/if}
      <button type="button" class="btn is-plain" onclick={() => void viewInPassage(suggestion)}>View in passage</button>
      {#if suggestion.mine && suggestion.disposition === "open" && !suggestion.offeredId}
        {#if confirmWithdraw === suggestion.suggestionId}
          <div role="alert">
            <p>Withdraw this suggested wording? It stays in the record, marked withdrawn by author, and can no longer be accepted.</p>
            <div class="toolbar">
              <button
                type="button"
                class="btn"
                disabled={!!$writeRecovery}
                onclick={() => {
                  confirmWithdraw = null;
                  void withdraw(suggestion);
                }}
              >
                Withdraw
              </button>
              <button type="button" class="btn is-plain" onclick={() => (confirmWithdraw = null)}>Cancel</button>
            </div>
          </div>
        {:else}
          <button
            type="button"
            class="btn is-plain"
            disabled={!!$writeRecovery}
            onclick={() => (confirmWithdraw = suggestion.suggestionId)}
          >
            Withdraw
          </button>
        {/if}
      {/if}
      {#if suggestion.disposition === "open" && !suggestion.offeredId}
        {#if record.canEdit && acceptWaits(record)}
          {@render heldReason()}
        {:else if record.canEdit}
          {#if onWording(record, suggestion)}
            {#if confirming(suggestion)}
              <!-- There is no undo: a later revision is the way back, so the change is confirmed first. -->
              <div role="alert">
                <p>
                  Change the proposal's wording to this suggested wording now? The proposal gets a new revision with this wording. To go
                  back, edit it again.
                </p>
                {@render outdated(suggestion.range, suggestion.replacement)}
                <div class="toolbar">
                  <button
                    type="button"
                    class="btn"
                    disabled={!!$writeRecovery}
                    onclick={() => {
                      confirmAccept = null;
                      void review(suggestion, "accept", record.revision);
                    }}
                  >
                    Accept and change the wording
                  </button>
                  <button type="button" class="btn is-plain" onclick={() => (confirmAccept = null)}>Cancel</button>
                </div>
              </div>
            {:else}
              <button type="button" class="btn" disabled={!!$writeRecovery} onclick={() => (confirmAccept = suggestion.suggestionId)}>
                Accept this wording
              </button>
            {/if}
          {/if}
          {#if !confirming(suggestion)}
            <button
              type="button"
              class="btn is-plain"
              disabled={!ready()}
              onclick={(event) => {
                origin = event.currentTarget;
                void open(suggestion);
              }}
            >
              {onWording(record, suggestion) ? "Review" : "Review against current wording"}
            </button>
          {/if}
        {:else if onOffer && record.canSuggest && record.lock === "considering"}
          {@render offerButton(suggestion)}
        {/if}
        {#if !confirming(suggestion)}
          {#if record.canDismiss && !suggestion.mine}
            <button
              type="button"
              class="btn is-plain"
              disabled={!!$writeRecovery}
              onclick={() => void review(suggestion, "dismiss", record.revision)}
            >
              Decline
            </button>
          {/if}
          {#if onPreview}
            <button
              type="button"
              class="btn is-plain"
              disabled={!ready()}
              onclick={(event) => {
                origin = event.currentTarget;
                void open(suggestion, false, true);
              }}
            >
              Open in preview
            </button>
          {/if}
        {/if}
      {:else if isDeclined(suggestion)}
        <!-- The suggester's own to put to the committee (SPEC §9, Answering a suggestion). -->
        {#if suggestion.mine && onOffer && record.canSuggest}{@render offerButton(suggestion)}{/if}
        {#if suggestion.mine && owner && "number" in target && target.number !== undefined && !left.has(suggestion.suggestionId)}
          <button
            type="button"
            class="btn is-plain"
            onclick={() => {
              if ("number" in target && target.number !== undefined)
                markActivity(owner, set.id, target.number, "left", [suggestion.suggestionId]);
              document.getElementById(`wording-${suggestion.suggestionId}`)?.focus({ preventScroll: true });
            }}
          >
            Leave it
          </button>
        {/if}
      {/if}
    </article>
  {/each}
</section>

{#snippet closedReason()}
  <p class="meta">
    {record.behind
      ? refusalText({ status: 409, error: "number" in target ? "target-behind" : "idea-behind" })
      : "Wording can no longer be suggested here. Copy your words or discard the draft."}
  </p>
{/snippet}

{#snippet heldReason()}
  <p class="meta">{acceptWaits(record)}</p>
{/snippet}

{#snippet offerButton(suggestion: WordingSuggestion)}
  <button
    type="button"
    class="btn"
    disabled={!ready()}
    onclick={(event) => {
      origin = event.currentTarget;
      void open(suggestion, true);
    }}
  >
    Offer as amendment
  </button>
{/snippet}

{#snippet outdated(range: SuggestionRange, replacement: string)}
  {#each outdates(range, replacement) as c (c.id)}<p class="notice">
      This puts amendment #{c.id} out of date. It will need to be updated.
    </p>{/each}
{/snippet}

{#snippet phraseDifference(before: string, after: string)}
  {@const parts = wordDiff(before, after)}
  <div class="doc">
    <p>
      {#each parts as part, i (i)}
        {#if part.added}<ins>{part.value}</ins>
        {:else if part.removed}<del>{part.value}</del>{#if parts[i + 1]?.added}{" "}{/if}
        {:else}{part.value}{/if}
      {/each}
    </p>
  </div>
{/snippet}

{#snippet footer()}
  {#if form && showSubmit}
    <button
      type="submit"
      form={formId}
      class="btn is-primary"
      title={form.preview || form.offer || form.suggestion
        ? undefined
        : proposalLabel
          ? "Save a suggestion only. The proposal does not change, and no amendment is filed."
          : "Save a suggestion only. No proposal or amendment is filed."}
      disabled={!canSave}
    >
      {form.preview
        ? "Open chair preview"
        : form.offer
          ? "Prepare amendment"
          : form.suggestion
            ? "Accept reviewed wording"
            : "Save suggested wording"}
    </button>
  {/if}
{/snippet}

<Sheet
  bind:open={opened}
  title={form?.preview
    ? "Review suggested wording"
    : form?.offer
      ? "Review amendment wording"
      : form?.suggestion
        ? "Review against current wording"
        : "Suggest wording"}
  wide
  footer={showSubmit ? footer : undefined}
  beforeClose={() => {
    if ($writeRecovery !== "pending") close();
    return false;
  }}
>
  {#if form}
    {#if proposalLabel && !form.suggestion}<p class="meta">Proposal {proposalLabel}</p>{/if}
    <p class="help">Only people on the committee can see this.</p>
    {#if form.suggestion}
      <h3>As suggested · revision {form.suggestion.sourceRev}</h3>
      {@render phraseDifference(form.suggestion.excerpt, form.suggestion.replacement)}
    {:else if earlier && draft}
      <h3>Previous target · revision {previousRevision || form.revision}</h3>
      <blockquote>{earlier}</blockquote>
    {/if}
    {#if held}{@render heldReason()}{:else if !form.suggestion && !record.canSuggest}{@render closedReason()}{/if}
    {#if updating || stale}
      <p class="notice" role="status">
        {updating
          ? "Loading the current proposal wording."
          : onWording(record, { sourceRev: form.revision })
            ? "The text of this document has changed since you started."
            : `The wording moved from revision ${form.revision} to ${record.revision}.`} Your replacement is still here.
      </p>
      <button type="button" class="btn" disabled={!!$writeRecovery} onclick={() => void refreshTarget()}>Review current wording</button>
      {#if replacement && !form.suggestion}<blockquote>{replacement}</blockquote>{/if}
    {:else if choosing}
      {#if set.documents.length > 1 && !form.suggestion}
        <ChoicePicker
          label="Document"
          searchLabel="Find a document"
          value={form.docId}
          options={set.config.documents.map((doc) => ({ value: doc.id, label: doc.title }))}
          nativeForShortList
          onChoose={find}
        />
      {/if}
      <PassageFinder
        {source}
        top={unitWords(set.config.documents.find((doc) => doc.id === form?.docId)?.structure).top}
        adopted={set.documents.find((doc) => doc.id === form?.docId)?.base.text}
        bind:query
        onChoose={(bounds) => void choose(bounds)}
        onBack={previousTarget ? returnToTarget : undefined}
      />
    {:else if selected}
      <p class="meta">
        {set.config.documents.find((doc) => doc.id === selected?.docId)?.title}{location ? ` · ${location}` : ""} · Revision {form.revision}
      </p>
      {#if form.suggestion || record.canSuggest}
        <p><button type="button" class="btn is-plain" disabled={!!$writeRecovery} onclick={() => find()}>Change target</button></p>
      {/if}
      {#if form.suggestion && !form.offer && !form.preview}{@render outdated(selected, form.suggestion.replacement)}{/if}
      <form
        id={formId}
        onsubmit={(event) => {
          event.preventDefault();
          void saveSuggestion();
        }}
      >
        {#if !form.suggestion}
          <label class="field">
            Replacement wording<textarea
              class="is-long"
              maxlength={MAX_SUGGESTION_CHARS}
              rows={4}
              disabled={!!$writeRecovery}
              bind:this={field}
              value={replacement}
              oninput={(event) => {
                replacement = event.currentTarget.value;
                removal = false;
                persist();
              }}></textarea>
          </label>
          {#if replacement === ""}
            <label>
              <input
                type="checkbox"
                disabled={!!$writeRecovery}
                checked={removal}
                onchange={(event) => {
                  removal = event.currentTarget.checked;
                  persist();
                }}
              /> Remove the selected wording
            </label>
          {:else}
            <button
              type="button"
              class="btn is-plain"
              disabled={!!$writeRecovery}
              onclick={() => {
                replacement = "";
                removal = true;
                persist();
              }}
            >
              Remove selected wording
            </button>
          {/if}
        {/if}
        <h3>{form.suggestion ? `On revision ${form.revision}` : "Preview of your suggested wording"}</h3>
        {#if selected.startColumn !== undefined}
          {@const context = splitlines(source).slice(selected.start, selected.end)}
          {@const prefix = context[0]?.slice(0, selected.startColumn)}
          {@const suffix = context.at(-1)?.slice(selected.endColumn)}
          {@const parts = wordDiff(excerpt, replacement)}
          <div class="doc">
            <p>
              {prefix}{#each parts as part, i (i)}
                {#if part.added}<ins>{part.value}</ins>
                {:else if part.removed}<del>{part.value}</del>{#if parts[i + 1]?.added}{" "}{/if}
                {:else}{part.value}{/if}
              {/each}{suffix}
            </p>
          </div>
        {:else}{@render difference(excerpt, replacement)}{/if}
        {#if retargeting && reviewAsked}
          <label>
            <input
              type="checkbox"
              disabled={!!$writeRecovery}
              checked={!needsReview}
              onchange={(event) => {
                needsReview = !event.currentTarget.checked;
                persist();
              }}
            /> I reviewed this replacement against the current target.
          </label>
        {/if}
      </form>
    {/if}
    <button type="button" class="btn" disabled={$writeRecovery === "pending"} onclick={close}>Return to passage</button>
    {#if draft}<button type="button" class="btn is-plain" onclick={discard} disabled={!!$writeRecovery}>Discard draft</button>{/if}
  {/if}
  {#if message}<p role="status" class="notice">{message}</p>{/if}
  {#if $writeRecovery === "uncertain" || $writeRecovery === "refresh"}
    <button
      type="button"
      class="btn"
      onclick={() =>
        void checkWriteRecord().catch(() => {
          message = "Couldn’t read the record. Try again.";
        })}
    >
      Check the record
    </button>
  {/if}
</Sheet>

<Sheet bind:open={passageOpen} title="Suggested wording in passage" wide>
  {#if shownPassage}
    <p class="meta">{shownPassage.heading} · Revision {shownPassage.revision}</p>
    <!-- Marked where the words differ, among their neighbouring lines: the sheet shows the suggestion where it would sit. -->
    {#if shownPassage.phrase}{@render phraseDifference(shownPassage.old, shownPassage.new)}
    {:else}{@render difference(shownPassage.old, shownPassage.new)}{/if}
    <button
      type="button"
      class="btn"
      onclick={() => {
        passageOpen = false;
      }}
    >
      Return to suggested wording
    </button>
  {/if}
</Sheet>

<style>
  /* The heading's buttons stand clear of the heading above and of the first suggestion's author line below. */
  .head-actions:has(> *) {
    margin-block: var(--s-2) var(--s-4);
  }
  /* A saved card is focused or marked with an outline: its words stand clear of it, and stay in line with the heading. */
  article.comment {
    max-width: calc(60ch + 2 * var(--s-3));
    margin-inline: calc(-1 * var(--s-3));
    padding-inline: var(--s-3);
  }
  .comment:focus {
    outline: 2px solid var(--focus);
    outline-offset: var(--s-1);
  }
</style>
