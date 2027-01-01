<script lang="ts">
  // A proposal's comments inside its note on the Text screen (SPEC §9): read, write and withdraw where the words are.
  import { withdrawAsk } from "../core/proposalView";
  import { refusalText, saveWrite } from "../core/client";
  import { fmtDateTime, fmtRelative } from "../core/format";
  import { markSeen } from "../core/news";
  import { markActivity, markOwnActivity } from "../core/proposalActivity";
  import { plainBlanks } from "../core/redline";
  import { mayComment, session } from "../core/session";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { snapshot, writeRecovery } from "../core/state";
  import { isOwnComment } from "../core/waiting";
  import CommentForm from "./screens/CommentForm.svelte";
  import { handOnInComment } from "./handOn";
  import Markdown from "./Markdown.svelte";
  import RecoveryBar from "./RecoveryBar.svelte";

  let {
    set,
    p,
    ownComments,
    owner,
    writing,
    quiet,
    toast,
  }: {
    set: SetSnapshot;
    p: SnapProposal;
    /** Ids of the reader's own comments, which only they are told; undefined until they are read. */
    ownComments: ReadonlySet<number> | undefined;
    /** Whose "seen" marks these are. */
    owner: string | undefined;
    /** The comment field is open here; one note at a time has it. */
    writing: boolean;
    /** Something is being written in the text, and its button is the gold one. */
    quiet: boolean;
    toast: (text: string) => void;
  } = $props();

  const setId = $derived(set.id);
  /** The words a comment is about, a blank by its label as the text draws it, never by its code. */
  const quoted = (quote: string) => plainBlanks(quote, () => undefined, p.blanks);
  const redacted = $derived($snapshot?.visibility === "redacted");
  const may = $derived(mayComment($session, setId));
  let busy = $state(false);
  let error = $state<string | null>(null);
  /** A withdrawal here has no answer: the check stands beside it. */
  let unsure = $state(false);
  let asking = $state<number | null>(null);
  const blocked = $derived(busy || $writeRecovery !== null);

  // Shown here in full, so they are read.
  $effect(() => {
    const ids = p.comments.flatMap((c) => c.id ?? []);
    markActivity(owner, setId, p.number, "comments", ids);
    markSeen(owner, set, p);
  });

  async function withdraw(id: number) {
    asking = null;
    busy = true;
    error = null;
    unsure = false;
    try {
      const out = await saveWrite(
        (post) => post("/api/comment/withdraw", { set: setId, id }),
        () => void markOwnActivity(setId, p.number, "withdrawn", id),
      );
      if (out.kind === "saved") toast("Comment withdrawn.");
      else if (out.kind === "preflight-failed") error = out.message;
      else if (out.kind === "refused") {
        if (out.refusal.error === "signed-out") session.set(null);
        // Names are not unique: not-found means it is someone else's.
        error =
          out.refusal.error === "not-found"
            ? "Only the person who wrote a comment can withdraw it, and this one is not yours (or it was already withdrawn)."
            : refusalText(out.refusal);
      } else unsure = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

{#each p.comments as c, i (c.id ?? `n${i}`)}
  <article class="comment" data-comment={c.id} tabindex="-1">
    <header>
      <span class="name">{c.by}</span>
      <time datetime={c.createdAt} title={fmtDateTime(c.createdAt)}>{fmtRelative(c.createdAt)}</time>
    </header>
    {#if c.withdrawnAt && !c.body}
      <p class="meta">Withdrawn by author · {fmtRelative(c.withdrawnAt)}</p>
    {:else if c.withdrawnAt}
      <details>
        <summary class="meta">Withdrawn by author · {fmtRelative(c.withdrawnAt)}</summary>
        {#if c.quote}<blockquote><Markdown text={quoted(c.quote)} /></blockquote>{/if}
        <Markdown text={c.body} comment={set} />
      </details>
    {:else}
      {#if c.quote}<blockquote><Markdown text={quoted(c.quote)} /></blockquote>{/if}
      <Markdown text={c.body} comment={set} />
      {#if may && c.id !== undefined && isOwnComment(c, $session?.name, ownComments)}
        {@const id = c.id}
        {#if asking === id}
          <p role="alert" tabindex="-1" data-ask>{withdrawAsk($snapshot?.visibility)}</p>
          <div class="toolbar">
            <button
              type="button"
              class="btn"
              disabled={blocked}
              onclick={(e) => {
                void handOnInComment(e.currentTarget);
                void withdraw(id);
              }}
            >
              Yes, withdraw it
            </button>
            <button
              type="button"
              class="btn is-plain"
              onclick={(e) => {
                asking = null;
                void handOnInComment(e.currentTarget, "[data-withdraw]:enabled");
              }}
            >
              Cancel
            </button>
          </div>
        {:else}
          <div class="toolbar">
            <button
              type="button"
              class="btn is-plain"
              disabled={blocked}
              data-withdraw
              onclick={(e) => {
                asking = id;
                void handOnInComment(e.currentTarget, "[data-ask]");
              }}
            >
              Withdraw comment
            </button>
          </div>
        {/if}
      {/if}
    {/if}
  </article>
{/each}
{#if unsure || writing}<RecoveryBar />{/if}
{#if may && writing}
  <CommentForm {setId} proposal={p} {redacted} dialogOpen={quiet} blocked={$writeRecovery !== null} bind:busy bind:error {toast} />
{/if}
{#if error}<p class="notice" role="alert">{error}</p>{/if}
