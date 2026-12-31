<script lang="ts">
  // A comment on the adopted text, or wording saved with one, beside its passage: a line when folded, the thread when open (SPEC §9).
  import type { Snippet } from "svelte";
  import { DOT, fmtDateTime, fmtRelative } from "../core/format";
  import { loadPassages, savePassage } from "../core/passageClient";
  import { foldedTitle, type IdeaSummary, type PassageRecord } from "../core/passageIdeas";
  import { markIdeasRead } from "../core/proposalActivity";
  import { hashFor } from "../core/route";
  import { session } from "../core/session";
  import { snapshot, writeRecovery } from "../core/state";
  import Markdown from "./Markdown.svelte";
  import RecoveryBar from "./RecoveryBar.svelte";

  let {
    setId,
    idea,
    open,
    onToggle,
    onChanged,
    unfit = false,
    onAgain,
    children,
  }: {
    setId: string;
    idea: IdeaSummary;
    open: boolean;
    onToggle: () => void;
    onChanged: () => void;
    /** Its wording is not on today's text and cannot be placed there, so there is nothing to file. */
    unfit?: boolean;
    /** Opens the box on today's paragraph with the reader's own words typed; absent where there is no such paragraph. */
    onAgain?: (() => void) | undefined;
    children?: Snippet;
  } = $props();

  let record = $state.raw<PassageRecord | null>(null);
  let failed = $state(false);
  let message = $state("");
  /** The last Resolve has no answer: the check stands beside it. */
  let unsure = $state(false);

  // Plain values: every read of the list or the snapshot brings new objects, and only a thread that moved on is read again.
  const inSet = $derived(setId);
  const ideaId = $derived(idea.ideaId);
  const replyCount = $derived(idea.replyCount);
  const resolvedAt = $derived(idea.resolvedAt);
  $effect(() => {
    void [replyCount, resolvedAt, $session];
    if (!open) return;
    let live = true;
    failed = false;
    loadPassages(inSet, { ideaId }, () => live)
      .then((next) => {
        if (!live) return;
        record = next;
        failed = !next;
        // Read: no news any more, answered or not (SPEC §9).
        if (next) markIdeasRead(session.get()?.activityOwner, inSet, idea.anchor.docId, idea.at, ideaId);
      })
      .catch(() => {
        if (live) failed = true;
      });
    return () => (live = false);
  });

  const wording = $derived((!!idea.changes?.length || !!idea.worded) && !idea.filed);
  const own = $derived(!!record?.mine);
  const set = $derived($snapshot?.sets.find((s) => s.id === setId));
  /** A comment's title is its first line: open, the whole comment says it once. */
  const repeats = $derived(open && !!record?.idea?.question.replace(/\s+/g, " ").trim().startsWith(idea.title));

  async function resolve() {
    message = await savePassage(`/api/passage-ideas/${idea.ideaId}/resolve`, { set: setId, resolved: !idea.resolvedAt }, async () => {
      onChanged();
    });
    unsure = $writeRecovery === "uncertain" || $writeRecovery === "refresh";
    if (unsure) message = "";
  }
</script>

<div class="margin-card" data-proposal-id={idea.ideaId}>
  <button type="button" class="note-head" aria-expanded={open} onclick={onToggle}>
    <span class="meta">
      {idea.author}{DOT}{wording ? "Suggested wording" : "Comment"}{"\u00a0·"}
      <time datetime={idea.at} title={fmtDateTime(idea.at)}>{fmtRelative(idea.at)}</time>
    </span>
    {#if !repeats}<span class="note-title">{foldedTitle(idea.title)}</span>{/if}<span class="meta">
      {idea.replyCount ? `${DOT}${idea.replyCount} ${idea.replyCount === 1 ? "reply" : "replies"}` : ""}{idea.resolvedAt
        ? wording && record?.idea?.resolvedBy === idea.author
          ? `${DOT}Taken back`
          : `${DOT}Resolved`
        : ""}
    </span>
    <!-- Inside the head: under it the line read as the first words of the comment, and a tap on it did nothing. -->
    <span class="meta note-audience">Only people on the committee</span>
  </button>
  {@render children?.()}
  {#if open}
    {#if record}
      {#if record.idea?.quote}<blockquote>{record.idea.quote}</blockquote>{/if}
      {#if record.idea?.question}<Markdown text={record.idea.question} comment={set} />{/if}
      {#each record.idea?.draft.sections.filter((s) => s.text.trim()) ?? [] as part}
        <p class="label">{part.heading}</p>
        <Markdown text={part.text} />
      {/each}
      {#each record.replies as r (r.replyId)}
        <article class="comment">
          <header><span class="name">{r.author}</span> <time datetime={r.at} title={fmtDateTime(r.at)}>{fmtRelative(r.at)}</time></header>
          <Markdown text={r.body} comment={set} />
        </article>
      {/each}
    {:else if failed}<p class="notice" role="alert">Couldn’t load this comment. Close it and open it again.</p>
    {:else}<span class="skeleton is-row" role="status" aria-label="Loading"></span>{/if}
    <div class="toolbar">
      {#if record?.canFile && !idea.resolvedAt && !unfit && record.idea?.draft.changes.length}
        <a class="btn" href={hashFor({ kind: "idea", set: setId, ideaId: idea.ideaId })}>File as a proposal</a>
      {/if}
      {#if onAgain && !idea.resolvedAt}
        <button type="button" class="btn" onclick={onAgain}>Suggest again on the current text</button>
      {/if}
      {#if record?.canResolve}
        <button type="button" class="btn is-plain" disabled={$writeRecovery !== null} onclick={() => void resolve()}>
          {idea.resolvedAt ? "Reopen" : own && wording ? "Take back" : "Mark resolved"}
        </button>
      {/if}
      <a class="btn is-plain" href={hashFor({ kind: "idea", set: setId, ideaId: idea.ideaId })}>Reply on the full record</a>
    </div>
    {#if unsure}<RecoveryBar />{/if}
    {#if message}<p class="notice" role="alert">{message}</p>{/if}
  {/if}
</div>
