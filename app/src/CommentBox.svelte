<script lang="ts">
  // Writing a comment on the adopted text, under the words it is about (SPEC §9). `textComment` holds what is typed; nothing leaves until Post.
  import { onDestroy, tick } from "svelte";
  import { loadCommittee, mentionNotice, refusalText, saveWrite } from "../core/client";
  import type { Person } from "../core/mentions";
  import { onRecord } from "../core/passageClient";
  import { ensureWorkerSession, notOnList, session, sessionEpoch } from "../core/session";
  import { checkWriteRecord, commentPosted, textComment, writeRecovery, type TextComment } from "../core/state";
  import MentionOffer from "./MentionOffer.svelte";
  import { forgetComment, patchComment, posting } from "./textComment";

  let {
    c,
    stale,
    quiet,
  }: {
    c: TextComment;
    /** The adopted text has changed since the box was opened. */
    stale: boolean;
    /** A change is being typed on this page, and its button is the gold one. */
    quiet: boolean;
  } = $props();

  let field = $state<HTMLTextAreaElement>();
  let busy = $state(false);
  let error = $state<string | null>(null);
  let people = $state.raw<Person[]>([]);

  const signedOut = $derived($session?.activityOwner !== c.owner);
  /** Sent, and never answered: the words stay as they went, so sending them again is the same comment. */
  const fixed = $derived(busy || !!c.sent);
  /** Still on its way, also when this box was drawn again since the send. */
  const flying = $derived(busy || (!!c.sent && $writeRecovery === "pending"));
  /** The text moved on under words not sent yet. A sent comment may be on the record already: posting it again gets the Worker's answer. */
  const outdated = $derived(stale && !c.sent);
  const off = $derived(flying || signedOut || outdated || !c.body.trim() || $writeRecovery !== null);
  /** The record could not say whether the comment landed: the next Discard goes ahead. */
  let unsure = $state(false);

  let here = true;
  onDestroy(() => (here = false));

  const naming = $derived(c.body.includes("@"));
  $effect(() => {
    if (!naming || signedOut) return;
    let live = true;
    void loadCommittee(c.set).then((list) => {
      if (live) people = list ?? [];
    });
    return () => (live = false);
  });

  async function post() {
    if (off) return;
    const sent = c;
    const resend = !!c.sent;
    const [known, self] = [people, $session?.name];
    let landed = false;
    const settle = () => {
      if (landed) return;
      landed = true;
      forgetComment(sent);
      const toast = mentionNotice(sent.set, sent.body, known, self).then((named) => named ?? "Comment posted.");
      commentPosted.set({ comment: sent, toast, here });
    };
    busy = true;
    error = null;
    patchComment(sent.ideaId, { sent: true });
    const epoch = sessionEpoch();
    // Not after a sign-out on the way: that send may have landed.
    const unsend = () => {
      if (sessionEpoch() === epoch) patchComment(sent.ideaId, { sent: false });
    };
    /** Other words are on the record under this id (posted from a copy of this tab, say): these become a comment of their own. */
    const apart = async () => {
      // The new id draws a new box, so this one is gone after it.
      const wasHere = here;
      patchComment(sent.ideaId, { ideaId: crypto.randomUUID(), sent: false, again: true });
      await tick();
      if (wasHere) document.querySelector<HTMLElement>(".comment-box textarea")?.focus();
    };
    try {
      const send = () =>
        saveWrite(posting(sent), settle, async () => {
          // Also what "Check the record" runs after a lost answer.
          if (landed) return;
          const there = await onRecord(sent.set, sent.ideaId, sent.body);
          if (there === "other") await apart();
          else if (there) settle();
          else if (there === false) unsend();
        });
      let out = await send();
      // A copy of this tab posting the same words at the same moment also answers "conflict". Asked again, the Worker compares the words.
      if (out.kind === "refused" && out.refusal.error === "conflict" && session.get()?.activityOwner === sent.owner) out = await send();
      if (out.kind === "preflight-failed") {
        error = out.message;
        if (!resend) unsend();
      } else if (out.kind === "refused") {
        if (out.refusal.error === "conflict") {
          const there = await onRecord(sent.set, sent.ideaId, sent.body).catch(() => null);
          if (there === "other") return await apart();
          if (there) return settle();
        }
        if (out.refusal.error === "signed-out") session.set(null);
        else error = refusalText(out.refusal);
        // An earlier try with no answer may have landed; only a stale-base refusal says it did not (the Worker looks for the id first).
        if (!resend || out.refusal.error === "stale-base") unsend();
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      if (!resend) unsend();
    } finally {
      busy = false;
    }
  }

  /** Words that went out may be on the record, so that is read before they are let go. */
  async function discard() {
    const gone = c;
    if (!gone.sent || unsure) return forgetComment(gone);
    busy = true;
    error = null;
    let there: Awaited<ReturnType<typeof onRecord>> = null;
    try {
      // Settles the lost send too, which lets the page write again.
      if ($writeRecovery === "uncertain") await checkWriteRecord();
      if (textComment.get()?.ideaId !== gone.ideaId) return;
      there = await onRecord(gone.set, gone.ideaId, gone.body);
    } catch {
      /* could not tell */
    } finally {
      busy = false;
    }
    if (textComment.get()?.ideaId !== gone.ideaId) return;
    if (there !== null) forgetComment(gone);
    if (there === true)
      commentPosted.set({ comment: gone, toast: Promise.resolve("Your comment was already posted. It is on the record."), here });
    if (there === null) {
      unsure = true;
      error = "Couldn’t check the record. This comment may already be on it. Press Discard again to clear it here.";
    }
  }
</script>

<section class="margin-card comment-box no-print" aria-label="Your comment">
  {#if c.quote}<blockquote>{c.quote}</blockquote>{/if}
  <label class="field">
    Comment
    <textarea
      bind:this={field}
      value={c.body}
      rows={3}
      maxlength={20000}
      readonly={fixed}
      oninput={(e) => patchComment(c.ideaId, { body: e.currentTarget.value })}></textarea>
  </label>
  <MentionOffer
    {field}
    readonly={fixed}
    people={people.filter((p) => p.name !== $session?.name)}
    onPick={(body) => patchComment(c.ideaId, { body })}
  />
  <p class="help">Only people on the committee will see this, with your name. You can take it back, but it stays readable.</p>
  {#if c.again}<p class="notice" role="status">
      An earlier version of this comment is already on the record. Post adds these words as another comment.
    </p>{/if}
  {#if outdated}<p class="notice" role="alert">The text has changed since you started, so this cannot be posted. Copy your words.</p>{/if}
  {#if $writeRecovery === "uncertain" && c.sent && !flying}
    <p class="notice" role="alert">
      The result could not be confirmed.
      <button
        type="button"
        class="btn is-plain"
        onclick={() => void checkWriteRecord().catch(() => (error = "Couldn’t read the record. Try again."))}
      >
        Check the record
      </button>
    </p>
  {:else if c.sent && !flying}<p class="notice" role="alert">Not confirmed. Post again: it cannot be saved twice.</p>{/if}
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  {#if signedOut && !busy && !$notOnList}<p class="notice" role="alert">
      You are signed out. Your words are kept: sign in again to post them.
      <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
    </p>{/if}
  <div class="toolbar">
    <button type="button" class="btn" class:is-primary={!quiet} disabled={off} aria-busy={flying} onclick={() => void post()}>Post</button>
    <button type="button" class="btn is-plain" disabled={flying} onclick={() => void discard()}>Discard</button>
  </div>
</section>
