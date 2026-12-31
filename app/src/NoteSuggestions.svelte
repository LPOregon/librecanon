<script lang="ts">
  // Suggested wording inside a proposal's note on the Text screen (SPEC §9): its reviewer answers, its suggester sees the answer.
  import { tick, untrack } from "svelte";
  import { autoTitle } from "../core/autoTitle";
  import { askable, outdatedBy } from "../core/chairStep";
  import { loadCommittee, refusalText, saveWrite, type CommitteePerson } from "../core/client";
  import { isDecided } from "../core/decision";
  import { effectiveText, newChanges } from "../core/edit/draft";
  import { suggestTo, titled } from "../core/edit/inline";
  import { linesOfWording } from "../core/edit/split";
  import { splitlines } from "../core/merge/merge";
  import { applySuggestion, suggestionLines, suggestionStands } from "../core/edit/suggestionTarget";
  import { loadPassages, type SuggestionActivity } from "../core/passageClient";
  import { acceptWaits, onWording, type PassageRecord, type WordingSuggestion } from "../core/passageIdeas";
  import { activityChanged, markActivity, markOwnActivity, readActivity } from "../core/proposalActivity";
  import { besideOf, blankWords, markedDiff, paragraphsOf, separated, type BlankPart, type DiffPart } from "../core/redline";
  import { hashFor } from "../core/route";
  import { loadSession, mayComment, mayPropose, session } from "../core/session";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { snapshot, writeRecovery } from "../core/state";
  import RecoveryBar from "./RecoveryBar.svelte";

  let {
    set,
    p,
    rows,
    owner,
    onWritten,
    toast,
  }: {
    set: SetSnapshot;
    p: SnapProposal;
    /** What the activity read says of this proposal; the record is read again when it changes. */
    rows: readonly SuggestionActivity[];
    /** Whose "seen" marks these are. */
    owner: string | undefined;
    /** The activity read is out of date. */
    onWritten: () => void;
    toast: (text: string) => void;
  } = $props();

  type Loaded = { record: PassageRecord; people: readonly CommitteePerson[] };
  let loaded = $state.raw<Loaded | null>(null);
  let failed = $state(false);
  let section = $state<HTMLElement>();
  let busy = $state(false);
  let error = $state<string | null>(null);
  /** A write here has no answer: the check stands beside it. */
  let unsure = $state(false);
  let asking = $state<string | null>(null);
  /** The suggestion whose Accept puts an amendment out of date, so it is confirmed first. */
  let accepting = $state<string | null>(null);

  let live = true;
  let issued = 0;
  let latest: Promise<void> | undefined;
  /** Rejects unless a record was read, by this read or a newer one that overtook it: a write is not settled by seeing nothing. */
  const read = (inSet = set.id, number = p.number): Promise<void> => (latest = readNow(inSet, number));
  async function readNow(inSet: string, number: number) {
    const [request, who] = [++issued, session.get()];
    // Read even when the note has been closed: a lost answer may be checked from elsewhere on the page.
    const current = () => request === issued && session.get() === who;
    const [record, people] = await Promise.all([loadPassages(inSet, { number }, current), loadCommittee(inSet)]);
    if (request !== issued) return latest;
    if (!current()) throw new Error("The account changed.");
    if (live) {
      loaded = record && { record, people: people ?? [] };
      // Without the roster, wording a member could put forward for someone else would be missing unsaid.
      failed = !record || !people;
    }
    if (record) return;
    // Someone who lost their role here can never read the record again: that settles it, or every write in the app would stay off.
    // With nobody signed in there is no role to have lost, and asking could sign the reader back in under them.
    if (who) await loadSession();
    const now = session.get();
    if (!who || !now || now.activityOwner !== who.activityOwner || mayComment(now, inSet))
      throw new Error("Couldn’t read the suggested wording.");
  }
  const load = () =>
    void read().catch(() => {
      if (live) failed = true;
    });
  // Once the record is checked, a later write elsewhere is not this note's.
  $effect(() => {
    if ($writeRecovery !== null || !untrack(() => unsure)) return;
    unsure = false;
    // The check's own button went with it.
    void tick().then(() => {
      if (document.activeElement === document.body) keepFocus();
    });
  });
  // A row names its suggester only to whoever answers it, so a change in who that is rereads the note too.
  const version = $derived(
    `${p.number}:${p.revision}:${rows.map((r) => `${r.id}=${r.disposition}${r.open}${r.offered}${r.author !== undefined}`).join()}`,
  );
  $effect(() => {
    void [version, $session];
    untrack(load);
  });
  $effect(() => () => (live = false));

  const record = $derived(loaded?.record);
  // Shown here in full, so they are read.
  $effect(() => {
    if (record)
      markActivity(
        owner,
        set.id,
        p.number,
        "suggestions",
        record.suggestions.map((s) => s.suggestionId),
      );
  });
  const left = $derived.by(() => {
    void $activityChanged;
    return new Set(readActivity(owner, set.id, p.number).left);
  });

  const redacted = $derived($snapshot?.visibility === "redacted");
  const proposes = $derived(mayPropose($session, set.id));
  const blocked = $derived(busy || $writeRecovery !== null || record?.revision !== p.revision);
  const to = $derived(
    loaded
      ? suggestTo(
          p,
          { canSuggest: loaded.record.canSuggest, reviews: loaded.record.canDismiss, proposer: loaded.record.proposer },
          redacted,
        )
      : "",
  );
  const full = $derived(hashFor({ kind: "proposal", set: set.id, id: p.id, activity: "suggestions" }));

  const isOpen = (s: WordingSuggestion) => s.disposition === "open" && !s.offeredId;
  // Declined, then typed into the text by hand, is taken after all and leaves the note like an accepted one.
  const isDeclined = (s: WordingSuggestion) =>
    s.disposition === "dismissed" &&
    !s.offeredId &&
    !suggestionStands(effectiveText(set, p, s.range.docId), s.range, s.excerpt, s.replacement);
  /** The words it was written on still stand where it was written. */
  const fits = (s: WordingSuggestion) => !!record && onWording(record, s) && (!!p.behind || applied(s)?.excerpt === s.excerpt);
  /** Someone who may not propose cannot ask the committee, so whoever may can do it for them. */
  const forOther = (s: WordingSuggestion) =>
    proposes && !s.mine && loaded!.people.some((x) => x.name === s.author && (x.role === "nonvoting" || x.role === "alternate"));
  const shown = $derived(
    (record?.suggestions ?? []).filter((s) => {
      if (isOpen(s)) return record!.canDismiss || s.mine || forOther(s);
      if (isDeclined(s)) return s.mine ? !left.has(s.suggestionId) : !record!.canDismiss && forOther(s);
      return !!s.mine && !!s.offeredId;
    }),
  );
  const credited = $derived([
    ...new Set((record?.suggestions ?? []).filter((s) => (s.appliedRev ?? -1) >= record!.wordingFrom).map((s) => s.author)),
  ]);
  const applied = (s: WordingSuggestion) => applySuggestion(effectiveText(set, p, s.range.docId), s.range, s.replacement);
  /** Its words in their whole sentence; only the words it names once that sentence has changed. */
  const drawn = (s: WordingSuggestion): DiffPart[][] => {
    const source = effectiveText(set, p, s.range.docId);
    const inPlace = fits(s) && suggestionLines(source, s.range, s.replacement);
    const { before, after } = inPlace || { before: s.excerpt, after: s.replacement };
    // Beside the sentences that run on into it, a paragraph it splits or joins shows its "¶".
    const beside = inPlace ? besideOf(splitlines(source), [s.range.start, s.range.end]) : undefined;
    return paragraphsOf(separated(markedDiff(linesOfWording(before), linesOfWording(after), beside))).map((b) => b.parts);
  };
  const canAsk = (s: WordingSuggestion) => askable(set, p) && fits(s);

  const keepFocus = () => section?.focus({ preventScroll: true });

  async function send(
    s: WordingSuggestion,
    request: Parameters<typeof saveWrite>[0],
    done: string | ((data: Record<string, unknown>) => string),
    confirmed?: (data: Record<string, unknown>) => void,
  ) {
    const [inSet, number] = [set.id, p.number];
    busy = true;
    error = null;
    unsure = false;
    asking = null;
    accepting = null;
    let said = typeof done === "string" ? done : "";
    try {
      const out = await saveWrite(
        request,
        (data) => {
          if (typeof done !== "string") said = done(data);
          confirmed?.(data);
        },
        () => read(inSet, number),
      );
      if (out.kind === "saved") toast(said);
      else if (out.kind === "saved-refresh-failed") error = "Saved, but the page could not refresh. Reload to see it.";
      else if (out.kind === "preflight-failed") error = out.message;
      else if (out.kind === "refused") {
        const why = out.refusal.error;
        if (why === "signed-out") session.set(null);
        error =
          why === "stale-suggestion" || why === "stale-revision" || why === "suggestion-wording-changed"
            ? `#${p.id} changed since this was suggested. Open the proposal to compare.`
            : refusalText(out.refusal);
        const seen = await read().then(
          () => true,
          () => false,
        );
        // `conflict` also says the proposal moved or closed: the record tells which.
        if (seen && record && ["suggestion-reviewed", "conflict", "not-found"].includes(why)) {
          const now = record?.suggestions.find((x) => x.suggestionId === s.suggestionId);
          error =
            now && !now.offeredId && now.disposition === s.disposition
              ? `#${p.id} changed or closed meanwhile, so nothing was done. This suggestion still stands.`
              : "This suggestion was already answered or withdrawn. This is how it stands now.";
        }
      } else unsure = true;
      if (out.kind !== "preflight-failed") onWritten();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      // The button that was pressed may be gone; someone who went on to another field stays there.
      const at = document.activeElement;
      if (!at || at === document.body || section?.contains(at)) keepFocus();
    }
  }

  const review = (s: WordingSuggestion, action: "accept" | "dismiss") =>
    send(
      s,
      (post) => post(`/api/wording-suggestions/${s.suggestionId}/review`, { set: set.id, expectedRev: record!.revision, action }),
      action === "accept" ? `#${p.id} now has ${s.author}’s wording.` : "Suggestion declined.",
      (data) => {
        if (action === "accept" && typeof data["revision"] === "number")
          void markOwnActivity(set.id, p.number, "wording", data["revision"]);
      },
    );
  const withdraw = (s: WordingSuggestion) =>
    send(s, (post) => post(`/api/wording-suggestions/${s.suggestionId}/withdraw`, { set: set.id }), "Suggestion withdrawn.");

  const outdates = (s: WordingSuggestion) => {
    const next = applied(s);
    return next ? outdatedBy(set, p, s.range.docId, next.nextText) : [];
  };

  // Nothing is kept in the browser for this: sent again, the same offer by the same person answers with the amendment it made.
  function ask(s: WordingSuggestion) {
    const next = applied(s);
    if (!next) return;
    const { docId } = s.range;
    const source = effectiveText(set, p, docId);
    const expectedRev = record!.revision;
    const seen = snapshot.get()?.visibility;
    const body = async () => ({
      set: set.id,
      parent: p.number,
      expectedVisibility: seen,
      suggestionOffer: { suggestionId: s.suggestionId, expectedRev, range: s.range },
      title: autoTitle(titled(set, docId, source, next.nextText)),
      // The Worker credits the suggester in the amendment's origin, which a redacted instance drops.
      sections: [],
      changes: await newChanges(set, p, [{ doc: docId, text: next.nextText }], () => source),
    });
    return send(
      s,
      async (post) => post("/api/propose", await body()),
      (data) => `Proposed as amendment #${String(data["id"])}.`,
    );
  }
</script>

{#snippet askButton(s: WordingSuggestion, words: string)}
  {#if canAsk(s)}<button type="button" class="btn is-plain is-wrap" disabled={blocked} onclick={() => void ask(s)}>{words}</button>{/if}
{/snippet}

{#snippet words(tokens: BlankPart[])}{#each tokens as t, i (i)}{#if "blank" in t}<span class="blank is-empty">
        {blankWords(t.blank, p.blanks[t.blank])}
      </span>{:else}{t.text}{/if}{/each}{/snippet}

<section class="suggestions" aria-label={`Suggested wording for #${p.id}`} tabindex="-1" bind:this={section}>
  {#each credited as name (name)}<p class="meta">This wording was suggested by {name}.</p>{/each}
  {#each shown as s (s.suggestionId)}
    <article class="comment" data-suggestion={s.suggestionId}>
      {#if s.mine}
        <p class="meta">
          {#if s.offeredId}
            {#if s.disposition === "dismissed"}Declined by {s.reviewedBy}.{/if}
            Your suggestion went to the committee as
            <a class="id" href={hashFor({ kind: "proposal", set: set.id, id: s.offeredId })}>#{s.offeredId}</a>.
          {:else if isDeclined(s)}Declined by {s.reviewedBy}
          {:else if isDecided(set, p)}Your suggestion was not answered before the committee decided #{p.id}.
          {:else if p.locked}Your suggestion to {to} waits until the committee has decided #{p.id}.
          {:else if record?.canDismiss}You suggested this change, and it is now yours to answer.
          {:else}Your suggestion to {to} is waiting.{/if}
        </p>
      {:else}
        <p class="meta">{s.author} suggested a change{isDeclined(s) ? ` · Declined by ${s.reviewedBy}` : ""}</p>
      {/if}
      {#each drawn(s) as parts, n (n)}<p>
          {#each parts as part, i (i)}{#if part.change === "del"}<del>
                {@render words(part.tokens)}
              </del>{:else if part.change === "ins"}<ins>{@render words(part.tokens)}</ins>{:else}{@render words(part.tokens)}{/if}{/each}
        </p>{/each}
      {#if !s.offeredId}
        {#if !fits(s)}
          <p class="meta">#{p.id} changed since this was suggested. <a href={full}>Open it to compare</a></p>
        {:else if record?.canEdit && isOpen(s) && acceptWaits(record)}
          <p class="meta">{acceptWaits(record)}</p>
        {:else if record?.canEdit && isOpen(s)}
          <p class="meta">Accepting makes this the wording of {record.proposer === "self" ? "your " : ""}#{p.id}.</p>
        {/if}
        {#if s.mine && !proposes && canAsk(s) && isDeclined(s)}
          <p class="meta">
            A voting member or the chair can still ask the committee to decide. Ask a voting member in a comment: they can choose “Propose
            as an amendment” under your suggestion.
          </p>
        {/if}
        {#if asking === s.suggestionId}
          <p role="alert">Withdraw this suggestion? It cannot be restored.</p>
          <div class="toolbar">
            <button type="button" class="btn" disabled={blocked} onclick={() => void withdraw(s)}>Withdraw suggestion</button>
            <button
              type="button"
              class="btn is-plain"
              onclick={() => {
                asking = null;
                keepFocus();
              }}
            >
              Cancel
            </button>
          </div>
        {:else if accepting === s.suggestionId && record?.canEdit && !acceptWaits(record) && fits(s) && outdates(s).length}
          {#each outdates(s) as c (c.id)}<p class="notice" role="alert">
              This puts amendment #{c.id} out of date. It will need to be updated.
            </p>{/each}
          <div class="toolbar">
            <button type="button" class="btn" disabled={blocked} onclick={() => void review(s, "accept")}>Accept</button>
            <button
              type="button"
              class="btn is-plain"
              onclick={() => {
                accepting = null;
                keepFocus();
              }}
            >
              Cancel
            </button>
          </div>
        {:else}
          <div class="toolbar">
            {#if isOpen(s) && record?.canDismiss}
              {#if record.canEdit && !acceptWaits(record) && fits(s)}
                <button
                  type="button"
                  class="btn"
                  disabled={blocked}
                  onclick={() => {
                    if (!outdates(s).length) return void review(s, "accept");
                    accepting = s.suggestionId;
                    keepFocus();
                  }}
                >
                  Accept
                </button>
              {/if}
              <!-- One's own is withdrawn, not declined. -->
              {#if !s.mine}
                <button type="button" class="btn is-plain" disabled={blocked} onclick={() => void review(s, "dismiss")}>Decline</button>
              {/if}
            {/if}
            {#if s.mine && proposes}{@render askButton(s, "Ask the committee to decide")}
            {:else if forOther(s)}{@render askButton(s, "Propose as an amendment")}{/if}
            {#if s.mine && isOpen(s)}
              <button
                type="button"
                class="btn is-plain"
                disabled={blocked}
                onclick={() => {
                  asking = s.suggestionId;
                  keepFocus();
                }}
              >
                Withdraw
              </button>
            {:else if s.mine}
              <button
                type="button"
                class="btn is-plain"
                onclick={() => {
                  markActivity(owner, set.id, p.number, "left", [s.suggestionId]);
                  keepFocus();
                }}
              >
                Leave it
              </button>
            {/if}
          </div>
        {/if}
      {/if}
    </article>
  {/each}
  {#if failed}
    <p class="notice" role="status">Couldn’t read the suggested wording.</p>
    <div class="toolbar"><button type="button" class="btn is-plain" onclick={load}>Try again</button></div>
  {/if}
  {#if unsure}<RecoveryBar />{/if}
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
</section>
