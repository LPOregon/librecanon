<script lang="ts">
  // One proposal's note beside the words it changes: a line when folded, what the committee needs when open.
  import { reasonHeading } from "../core/edit/inline";
  import { wordChanges } from "../core/edit/changes";
  import { effectiveText } from "../core/edit/draft";
  import { fmtDate } from "../core/format";
  import { foldState } from "../core/proposalView";
  import { hashFor } from "../core/route";
  import type { SuggestionActivity } from "../core/passageClient";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import Markdown from "./Markdown.svelte";
  import NoteComments from "./NoteComments.svelte";
  import NoteSuggestions from "./NoteSuggestions.svelte";

  let {
    set,
    p,
    docId,
    open,
    hidden,
    competes,
    onToggle,
    onHide,
    onShowOnly,
    onWithdraw,
    onChange,
    barred,
    owner,
    writing,
    quiet,
    updated,
    suggested,
    onSuggestions,
    onWrite,
    toast,
    busy = false,
    problem,
  }: {
    set: SetSnapshot;
    p: SnapProposal;
    docId: string;
    open: boolean;
    hidden: boolean;
    competes: string[];
    onToggle: () => void;
    onHide: () => void;
    onShowOnly: () => void;
    /** Present for the person's own open proposal. */
    onWithdraw?: () => void;
    /** Present for whoever may type on this wording. */
    onChange?: () => void;
    /** Under vote or decided, and the reader has no vote: only a voting member or the chair can take it further. */
    barred: boolean;
    /** Whose "seen" marks these are. */
    owner: string | undefined;
    /** The comment field is open in this note. */
    writing: boolean;
    /** Something is being written in the text, and its button is the gold one. */
    quiet: boolean;
    /** Changed since this browser last opened it. */
    updated: boolean;
    /** The suggestions made on it, for people with a role here. */
    suggested: readonly SuggestionActivity[];
    onSuggestions: () => void;
    onWrite: () => void;
    toast: (text: string) => void;
    /** A write is under way, so Withdraw waits. */
    busy?: boolean;
    /** What became of a Withdraw that did not simply succeed. */
    problem?: string;
  } = $props();

  const href = (id: string) => hashFor({ kind: "proposal", set: set.id, id });
  const reason = $derived(p.body.find((s) => s.heading === reasonHeading(set))?.text.trim());
  const agreed = $derived(p.considerationHistory.findLast((e) => e.action === "agree" && e.boundRev === p.revision));
  const amendments = $derived(
    foldState(
      set,
      set.proposals.filter((c) => c.parentId === p.id),
    ),
  );
  const changes = (child: SnapProposal) => wordChanges(effectiveText(set, p, docId), effectiveText(set, child, docId));
</script>

<div class="margin-card" data-proposal-id={p.id}>
  <button type="button" class="note-head" aria-expanded={open} onclick={onToggle}>
    <span class="meta">{p.author}</span> <span class="id">#{p.id}</span> <span class="note-title">{p.title}</span>
    {#if hidden}<span class="meta">· Hidden</span>{/if}
    {#if updated}<span class="chip">Updated</span>{/if}
  </button>
  {#if !open && !p.locked && suggested.some((s) => s.mine && s.open)}<p class="meta">Your suggestion is waiting.</p>{/if}
  {#if open}
    {#if reason}<Markdown text={reason} />{:else}<p class="meta">No reason yet.</p>{/if}
    {#if competes.length}
      <p class="meta">
        Competes with {#each competes as id, i (id)}{#if i > 0},
          {/if}<a class="id" href={href(id)}>#{id}</a>{/each}.
      </p>
    {/if}
    {#each p.alternatives as id (id)}<p class="meta">Offered as an alternative to <a class="id" href={href(id)}>#{id}</a></p>{/each}
    {#if agreed}<p class="meta">The committee agreed this wording on {fmtDate(agreed.date)}.</p>{/if}
    {#if suggested.length}<NoteSuggestions {set} {p} rows={suggested} {owner} onWritten={onSuggestions} {toast} />{/if}
    <NoteComments setId={set.id} {p} {owner} {writing} {quiet} {onWrite} {toast} />
    {#if onChange || onWithdraw}
      <div class="toolbar">
        {#if onChange}<button type="button" class="btn" onclick={onChange}>Change the wording</button>{/if}
        {#if onWithdraw}
          {#if amendments.undecided.length}<a class="btn is-plain" href={href(p.id)}>Withdraw on the full record</a>
          {:else}<button type="button" class="btn is-plain" disabled={busy} onclick={onWithdraw}>Withdraw</button>{/if}
        {/if}
      </div>
    {/if}
    {#if barred}<p class="meta">A voting member or the chair can ask the committee to change this.</p>{/if}
    {#if problem}<p class="notice" role="alert">{problem}</p>{/if}
    <div class="toolbar">
      {#if !hidden}<button type="button" class="btn is-plain" onclick={onShowOnly}>Show only this</button>{/if}
      <button type="button" class="btn is-plain" onclick={onHide}>{hidden ? "Show in the text" : "Hide"}</button>
      <a class="btn is-plain" href={href(p.id)}>Full record</a>
    </div>
  {/if}
  {#if amendments.undecided.length}
    <div class="note-amendments">
      <p class="meta">
        {amendments.undecided.length}
        {amendments.undecided.length === 1 ? "amendment" : "amendments"} to decide
      </p>
      {#if open}
        {#each amendments.undecided as child (child.id)}
          <p>
            <a class="id" href={href(child.id)}>#{child.id}</a>
            {#each changes(child) as c (c.key)}
              {#if c.before.trim()}<del>{c.before.trim()}</del>{/if}
              {#if c.after.trim()}<ins>{c.after.trim()}</ins>{/if}{" "}
            {/each}
          </p>
        {/each}
        <p class="meta">Not shown in the text until the committee adopts {amendments.undecided.length === 1 ? "it" : "them"}.</p>
      {/if}
    </div>
  {/if}
  {#each amendments.unfolded as child (child.id)}
    <p class="meta"><a href={href(child.id)}>#{child.id} adopted, not yet folded</a></p>
  {/each}
</div>
