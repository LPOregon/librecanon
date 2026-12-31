<script lang="ts">
  // "Add a comment" on a proposal. The draft and an unconfirmed send live in core/state.ts (keyed by proposal number; the text also lives in this tab's sessionStorage, so a reload keeps it) so
  // they survive this screen's remount on every proposal navigation and never leak onto another proposal. The effect below copies the
  // stored text in on navigation and when a send confirmed on an earlier mount clears it; typing writes the store from oninput, never
  // from rendering. The screen shares its `busy` and `error` with the other writes, and asks this form whether it is being typed in.
  import { tick, untrack } from "svelte";
  import { markActivity, markOwnActivity } from "../../core/proposalActivity";
  import { readersLine, withdrawLine } from "../../core/proposalView";
  import { loadCommittee, mentionNotice, refusalText, saveWrite } from "../../core/client";
  import type { Person } from "../../core/mentions";
  import { sessionEpoch, session } from "../../core/session";
  import {
    commentRev,
    getCommentForm,
    patchCommentForm,
    restoreCommentDraft,
    setCommentDraft,
    setCommentQuote,
    snapshot,
  } from "../../core/state";
  import type { SnapComment, SnapProposal } from "../../core/snapshot";
  import Markdown from "../Markdown.svelte";
  import MentionOffer from "../MentionOffer.svelte";

  let {
    setId,
    proposal,
    redacted,
    dialogOpen,
    blocked,
    busy = $bindable(),
    error = $bindable(),
    toast,
  }: {
    setId: string;
    proposal: SnapProposal;
    redacted: boolean;
    /** A dialog is open: it owns the gold button, so Post comment is not gold (DESIGN §3). */
    dialogOpen: boolean;
    blocked: boolean;
    busy: boolean;
    error: string | null;
    /** Says who will find a comment that names them. */
    toast?: ((text: string) => void) | undefined;
  } = $props();

  let body = $state("");
  let field: HTMLTextAreaElement | undefined = $state();
  let button: HTMLButtonElement | undefined = $state();
  /** The public comment this one answers (SPEC §9), set by a comment's Reply button. */
  let replying = $state<SnapComment | null>(null);

  // Mode and pending-refresh are read from the store on every change, so a screen mounted after a send began still sees its outcome.
  const mode = $derived.by(() => {
    void $commentRev;
    return getCommentForm(setId, proposal.number).mode;
  });
  const refreshPending = $derived.by(() => {
    void $commentRev;
    return getCommentForm(setId, proposal.number).refreshPending;
  });
  const quote = $derived.by(() => {
    void $commentRev;
    return getCommentForm(setId, proposal.number).quote;
  });
  $effect(() => {
    void $commentRev;
    restoreCommentDraft($session?.activityOwner, setId, proposal.number);
    const stored = getCommentForm(setId, proposal.number).body;
    // Untracked: typing must not re-run this before oninput has stored the new text.
    untrack(() => {
      if (body !== stored) body = stored;
    });
  });

  // Read only once an `@` is there to need it.
  let people = $state.raw<Person[]>([]);
  const naming = $derived(body.includes("@"));
  $effect(() => {
    if (!naming || !$session) return;
    let live = true;
    void loadCommittee(setId).then((list) => {
      if (live) people = list ?? [];
    });
    return () => (live = false);
  });

  /** The person has text in the field, so Post comment is the page's gold button. */
  export const typing = () => body.trim() !== "";
  /** A send is unconfirmed, or was saved but could not be read back: the record check returns focus to the field. */
  export const awaitingRecord = () => mode === "uncertain" || refreshPending;
  export const focus = () => field?.focus();
  /** A comment's Reply: answer it from this field. */
  export const replyTo = (c: SnapComment) => {
    replying = c;
    reveal();
  };
  /** The Comment action: bring the field to the middle of the page and focus it. */
  export const reveal = () => {
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  };

  /** The disabled button dropped focus: give it back, unless the person has since put it somewhere else. */
  async function refocus(number: number, saved: boolean) {
    await tick();
    const at = document.activeElement;
    if (proposal.number !== number || (at && at !== document.body && at !== button)) return;
    const to = saved ? field : button;
    if (to && !(to as HTMLButtonElement).disabled) to.focus({ preventScroll: true }); // they may have scrolled on
  }

  async function submit() {
    const number = proposal.number;
    const epoch = sessionEpoch();
    // The account at the click: a failed session read while the post is in flight must not make the clear miss this draft's key.
    const owner = $session?.activityOwner;
    error = null;
    busy = true;
    let saved = false;
    patchCommentForm(setId, number, { mode: "sending", refreshPending: false });
    // What was posted is fixed at the click; text typed while it is in flight is kept, not wiped or sent.
    const posted = body.trim();
    const seen = $snapshot?.visibility;
    const answering = replying?.id;
    const about = replying ? undefined : quote;
    const [known, self] = [people, $session?.name];
    // A redacted site does not say who wrote a comment, so the record cannot show that this one answers the mentions above it: mark them Done here.
    const answered = redacted ? proposal.comments.flatMap((c) => (c.id !== undefined && c.body.includes("@") ? [c.id] : [])) : [];
    try {
      const out = await saveWrite(
        (post) =>
          post("/api/comment", {
            set: setId,
            number,
            expectedVisibility: seen,
            body: posted,
            ...(about && { quote: about }),
            ...(answering !== undefined && { replyTo: answering }),
          }),
        (data) => {
          saved = true;
          if (replying?.id === answering) replying = null;
          if (typeof data["id"] === "number") void markOwnActivity(setId, number, "comments", data["id"], answering);
          if (answered.length) markActivity(owner, setId, number, "mentions", answered);
          const form = getCommentForm(setId, number);
          if (form.body.trim() === posted) {
            setCommentDraft(owner, setId, number, "");
            body = "";
          }
          if (about && form.quote === about) setCommentQuote(owner, setId, number, undefined);
          void mentionNotice(setId, posted, known, self).then((named) => named && toast?.(named));
        },
      );
      if (epoch !== sessionEpoch()) return;
      // An unconfirmed send may have landed: a reload must not bring the text back with Post enabled, so only memory keeps it.
      if (out.kind === "uncertain") {
        const form = getCommentForm(setId, number);
        setCommentDraft(owner, setId, number, form.body, false);
        setCommentQuote(owner, setId, number, form.quote, false);
      }
      patchCommentForm(setId, number, {
        mode: out.kind === "uncertain" ? "uncertain" : "idle",
        refreshPending: out.kind === "saved-refresh-failed",
      });
      if (out.kind === "preflight-failed") error = out.message;
      else if (out.kind === "refused") {
        error = refusalText(out.refusal);
        if (out.refusal.error === "signed-out") session.set(null);
      }
    } catch (e) {
      if (epoch !== sessionEpoch()) return;
      patchCommentForm(setId, number, { mode: "idle" });
      error = e instanceof Error ? e.message : "Comment failed.";
    } finally {
      busy = false;
      if (epoch === sessionEpoch()) void refocus(number, saved);
    }
  }
</script>

<div class="comment-form">
  {#if replying}
    <p class="meta">
      Replying to {replying.by}
      <button type="button" class="btn is-plain" onclick={() => (replying = null)}>Cancel reply</button>
    </p>
  {/if}
  {#if quote && !replying}
    <blockquote><Markdown text={quote} /></blockquote>
    <button
      type="button"
      class="btn is-plain"
      disabled={busy || mode !== "idle"}
      onclick={() => setCommentQuote($session?.activityOwner, setId, proposal.number, undefined)}
    >
      Leave these words out
    </button>
  {/if}
  <label class="field">
    {replying ? "Your reply" : "Add a comment"}
    <textarea
      id="comment-field"
      aria-describedby="comment-support"
      bind:this={field}
      bind:value={body}
      oninput={(e) => {
        setCommentDraft($session?.activityOwner, setId, proposal.number, e.currentTarget.value, !replying && mode !== "uncertain");
      }}
      rows={3}></textarea>
  </label>
  <!-- A comment on a proposal is public: where the site hides names from the public, none is offered. -->
  <MentionOffer
    {field}
    readonly={busy || blocked}
    people={redacted ? [] : people.filter((p) => p.name !== $session?.name)}
    onPick={(text) => {
      body = text;
      setCommentDraft($session?.activityOwner, setId, proposal.number, text, !replying && mode !== "uncertain");
    }}
  />
  <p class="help" id="comment-support">
    {readersLine($snapshot?.visibility)}
    {withdrawLine($snapshot?.visibility)}{#if redacted}
      A name or email address you type here stays visible.{/if}
  </p>
  <button
    bind:this={button}
    type="button"
    class="btn"
    class:is-primary={!dialogOpen && typing()}
    disabled={busy || blocked || mode !== "idle" || !body.trim()}
    onclick={submit}
  >
    {replying ? "Post reply" : "Post comment"}
  </button>
  {#if mode === "uncertain"}
    <p class="notice" role="alert">The result could not be confirmed. Check the record above before trying again.</p>
  {/if}
  {#if refreshPending}
    <p class="notice" role="status">Your comment was saved, but the page could not refresh.</p>
  {/if}
</div>

<style>
  /* One column the width of a comment: the privacy line sits clear of the box and no wider than it. */
  .comment-form {
    display: grid;
    justify-items: start;
    gap: var(--s-3);
    max-width: 60ch;
  }
  .comment-form > .field {
    justify-self: stretch;
  }
  .comment-form > :global(*) {
    margin-block: 0;
  }
  /* On a phone three rows are few words: the box starts at three and grows, so the first line is not scrolled out of it. */
  @media (width < 48rem) {
    .comment-form textarea {
      field-sizing: content;
      min-height: calc(3lh + 2 * var(--s-2) + var(--s-1));
      max-height: 50dvh;
    }
  }
</style>
