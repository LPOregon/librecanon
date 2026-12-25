<script lang="ts">
  // The card beside the paragraph being typed on (SPEC §9): what will change, what it competes with, and the only buttons that send it.
  import { readFiling, refusalText, saveWrite } from "../core/client";
  import { competing, drawnProposals, listed, reasonHeading, typedText, typedTitle } from "../core/edit/inline";
  import { touchesHunk } from "../core/edit/selection";
  import { linesOfWording, wordingOf } from "../core/edit/split";
  import { inputProblems } from "../core/merge/blank-lines";
  import { editsOf } from "../core/merge/difflib";
  import { splitlines, type Edit } from "../core/merge/merge";
  import { lineParts, separated, sentenceDiff, type BlankPart } from "../core/redline";
  import { ensureWorkerSession, session, sessionEpoch } from "../core/session";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { refreshSnapshot, textDraft, writeRecovery, type TextDraft } from "../core/state";
  import { filing, forget, keyOf } from "./textDraft";

  let {
    set,
    d,
    p,
    save,
    agree,
    stale,
    onType,
    onSent,
    onDiscard,
    onFull,
  }: {
    set: SetSnapshot;
    d: TextDraft;
    /** The proposal typed on; absent for the adopted text. */
    p?: SnapProposal;
    save: boolean;
    agree: boolean;
    /** The text or the proposal changed under the field. */
    stale: boolean;
    onType: (patch: Partial<TextDraft>) => void;
    onSent: (how: "new" | "save" | "agree", id: string, rivals: string[], key: string) => void;
    onDiscard: () => void;
    onFull: () => void;
  } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);
  let refusedStale = $state(false);
  let unconfirmed = $state(false);
  let retitling = $state(false);

  const before = $derived(wordingOf(splitlines(d.adopted), d.start, d.end));
  const diff = $derived(separated(sentenceDiff(linesOfWording(before), linesOfWording(d.text))));
  const rivals = $derived.by(() => {
    const base = splitlines(d.adopted);
    const here = editsOf(base, splitlines(typedText(d))).filter((e) => touchesHunk(e, { start: d.start, end: d.end }));
    const others = drawnProposals(set, d.doc)
      .filter((o) => o.id !== p?.id)
      .map((o) => [o.id, o.edits[d.doc]!] as [string, Edit[]]);
    return competing(base, here, others);
  });
  const blanks = (text: string) => text.split("[[").length;
  const newBlank = $derived(blanks(d.text) > blanks(d.initial));
  const problems = $derived(inputProblems(splitlines(typedText(d))));
  const unchanged = $derived(d.text === d.initial);
  // The Worker would accept a revision that changes nothing from the adopted text; withdrawing is how that is said.
  const adoptedAgain = $derived(
    !!p &&
      splitlines(typedText(d)).join("") === splitlines(d.adopted).join("") &&
      Object.entries(p.edits).every(([doc, edits]) => doc === d.doc || edits.length === 0),
  );
  // Not while sending: the write refreshes the record before it returns, and that change is this card's own.
  const isStale = $derived((stale && !busy) || refusedStale);
  // Words are sent only as the person who typed them: with no session, or another one, nothing leaves (SPEC §20).
  const signedOut = $derived($session?.activityOwner !== d.owner);
  const closed = $derived(!!d.target && !save && !agree);
  const unanswered = $derived(!!d.filingKey && !busy);
  // A send with no answer stops being news once the record has been checked.
  $effect(() => {
    if ($writeRecovery === null) unconfirmed = false;
  });
  const problem = $derived(unconfirmed ? "The result could not be confirmed. Check the record before trying again." : error);
  const off = $derived(
    busy ||
      signedOut ||
      isStale ||
      unchanged ||
      adoptedAgain ||
      newBlank ||
      problems.length > 0 ||
      ["pending", "uncertain"].includes($writeRecovery ?? ""),
  );
  const askReason = $derived(
    !(agree && !save) && reasonHeading(set) !== null && !p?.body.some((s) => s.heading === reasonHeading(set) && s.text.trim()),
  );

  /** A refused filing: its key is dropped unless an earlier try with it may have landed and cannot be ruled out. */
  async function settleKey(fresh: boolean, sent: TextDraft, patch: (p: Partial<TextDraft>) => void) {
    if (fresh) return patch({ filingKey: undefined });
    let landed;
    try {
      landed = await readFiling(set.id, sent.filingKey!, sent.owner);
    } catch {
      return;
    }
    patch({ filingKey: undefined });
    if (!landed) return;
    await refreshSnapshot().catch(() => {});
    error = `Your earlier try reached the record as #${landed.id}. Press Propose again only to file these words as a second proposal.`;
  }

  async function send(how: "new" | "save" | "agree") {
    if (off) return;
    // A new proposal carries a key, so pressing again after a lost answer cannot file it twice.
    const fresh = how === "new" && !d.filingKey;
    const draft = fresh ? { ...d, filingKey: crypto.randomUUID() } : d;
    const [competes, done, key] = [rivals, onSent, keyOf(draft)];
    // The answer may come after another paragraph or document was opened: it changes only the draft that was sent.
    const patch = (change: Partial<TextDraft>) => {
      const now = textDraft.get();
      if (now && keyOf(now) === key) onType(change);
    };
    if (fresh) onType({ filingKey: draft.filingKey });
    busy = true;
    error = null;
    unconfirmed = false;
    let id = p?.id ?? "";
    const epoch = sessionEpoch();
    try {
      const out = await saveWrite(filing(set, draft, how, p), (data) => {
        if (how === "new" && typeof data["id"] === "string") id = data["id"];
        forget(draft);
      });
      if (out.kind === "saved" || out.kind === "saved-refresh-failed") done(how, id, competes, key);
      else if (out.kind === "uncertain") unconfirmed = true;
      else if (out.kind === "preflight-failed") {
        error = out.message;
        // Nothing was filed, so the key made for this try is dropped; one from an unanswered try is kept. So is one whose
        // sign-in changed on the way: that send may have landed.
        if (fresh && sessionEpoch() === epoch) patch({ filingKey: undefined });
      } else {
        refusedStale = out.refusal.error === "stale-base" || out.refusal.error === "stale-revision";
        // Signed out has its own line below, with the way back in.
        if (out.refusal.error === "signed-out") session.set(null);
        else error = `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
        if (how === "new") await settleKey(fresh, draft, patch);
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      // Thrown before anything left: the key made for this try names nothing.
      if (fresh) patch({ filingKey: undefined });
    } finally {
      busy = false;
    }
  }
</script>

{#snippet words(tokens: BlankPart[])}{#each tokens as t, i (i)}{#if "blank" in t}<span class="blank is-empty">
        {t.blank}
      </span>{:else}{t.text}{/if}{/each}{/snippet}

<section class="margin-card change-card" aria-label="Your change">
  <p class="change-preview">
    {#if unchanged}{@render words(lineParts(d.text))}{:else}{#each diff as part, i (i)}{#if part.change === "del"}<del>
            {@render words(part.tokens)}
          </del>{:else if part.change === "ins"}<ins>{@render words(part.tokens)}</ins>{:else}{@render words(part.tokens)}{/if}{/each}{/if}
  </p>
  <p class="meta">Nothing is sent until you press the button.</p>
  {#if rivals.length}<p class="notice">This competes with {listed(rivals)}.</p>{/if}
  {#if !(agree && !save)}
    {#if retitling}
      <div class="field">
        <label for="change-title">Title</label>
        <input
          id="change-title"
          maxlength="120"
          value={d.title ?? typedTitle(set, d, p)}
          readonly={busy}
          placeholder={typedTitle(set, d, p)}
          oninput={(e) => onType({ title: e.currentTarget.value })}
        />
      </div>
    {:else}
      <p>
        Title: {typedTitle(set, d, p)}
        <button type="button" class="btn is-plain" onclick={() => (retitling = true)}>Change</button>
      </p>
    {/if}
  {/if}
  {#if askReason}
    <div class="field">
      <label for="change-why">Why? (one line; the report needs it, but it can wait)</label>
      <input id="change-why" value={d.reason} readonly={busy} oninput={(e) => onType({ reason: e.currentTarget.value })} />
    </div>
  {/if}
  {#if unchanged}<p class="meta">The wording is not changed yet.</p>
  {:else if adoptedAgain}<p class="meta">This is the adopted wording. Withdraw the proposal instead.</p>
  {:else if d.text.trim() === ""}<p class="notice">This strikes the whole paragraph.</p>{/if}
  {#if newBlank}<p class="notice">To add a blank, open the full editor.</p>{/if}
  {#each problems as problem (problem)}<p class="notice">Check the blank lines: {problem}.</p>{/each}
  {#if stale && !busy && !problem}<p class="notice" role="alert">
      The text this was written on has changed, so this cannot be sent. Copy your words: after a reload they are listed above the text.
    </p>{/if}
  {#if closed && !isStale && !busy}<p class="notice">#{p?.id} can no longer be changed here.</p>{/if}
  {#if problem}<p class="notice" role="alert">{problem}</p>{/if}
  {#if unanswered && !problem}<p class="meta">
      These words have been sent once already. Pressing Propose again cannot file them twice.
    </p>{/if}
  {#if signedOut && !busy}<p class="notice" role="alert">
      You are signed out. Your words are kept: sign in again to send them.
      <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
    </p>{/if}
  <div class="toolbar">
    {#if !d.target}
      <button type="button" class="btn is-primary" disabled={off} aria-busy={busy} onclick={() => void send("new")}>Propose</button>
    {:else}
      {#if save}
        <button type="button" class="btn is-primary" disabled={off} aria-busy={busy} onclick={() => void send("save")}>Save</button>
      {/if}
      {#if agree}
        <button type="button" class="btn" class:is-primary={!save} disabled={off} onclick={() => void send("agree")}>
          Record as agreed wording
        </button>
      {/if}
    {/if}
    <button type="button" class="btn is-plain" disabled={busy} onclick={onDiscard}>Discard</button>
    <button type="button" class="btn is-plain" disabled={busy || signedOut || isStale} onclick={onFull}> Open in the full editor </button>
  </div>
  {#if !d.target}
    <p class="meta">Everyone who can read this document will see it. You can withdraw it later.</p>
  {:else if agree}
    <p class="meta">This replaces the wording of #{p?.id} and records that the committee agreed it.</p>
  {/if}
</section>
