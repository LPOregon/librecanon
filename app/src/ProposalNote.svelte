<script lang="ts">
  // One proposal's note beside the words it changes: a line when folded, what the committee needs when open.
  import { tick } from "svelte";
  import { recordLines } from "../core/chairStep";
  import { isDecided, placementOf } from "../core/decision";
  import { reasonHeading } from "../core/edit/inline";
  import { baseTextFor, effectiveText } from "../core/edit/draft";
  import { fmtDate } from "../core/format";
  import { passageMates } from "../core/passageMates";
  import {
    amendmentsLine,
    amendmentsToDecide,
    foldState,
    inParent,
    inParentChip,
    inParentLine,
    openAmendments,
  } from "../core/proposalView";
  import { editsOf } from "../core/merge/difflib";
  import { splitlines } from "../core/merge/merge";
  import { besideOf, blankWords, markedDiff, separated, type BlankDef, type BlankPart } from "../core/redline";
  import { docTitle } from "../core/report";
  import { hashFor } from "../core/route";
  import type { SuggestionActivity } from "../core/passageClient";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import DependsLine from "./DependsLine.svelte";
  import Markdown from "./Markdown.svelte";
  import NoteChair from "./NoteChair.svelte";
  import NoteComments from "./NoteComments.svelte";
  import NoteSuggestions from "./NoteSuggestions.svelte";
  import StatusChip from "./StatusChip.svelte";

  let {
    set,
    p,
    role,
    docId,
    open,
    hidden,
    off = false,
    competes,
    onToggle,
    onHide,
    onShowOnly,
    onShowAll,
    onWithdraw,
    byPage = false,
    onChange,
    barred,
    waits,
    owner,
    writing,
    quiet,
    updated,
    suggested,
    ownComments,
    onSuggestions,
    onWrite,
    toast,
    own = false,
    busy = false,
    problem,
    inBar,
  }: {
    set: SetSnapshot;
    p: SnapProposal;
    /** The reader's role in this set: whoever records decisions gets the step. */
    role: string | undefined;
    docId: string;
    open: boolean;
    hidden: boolean;
    /** Decided against: the text does not draw it, so the note has nothing to show or hide. */
    off?: boolean;
    competes: string[];
    onToggle: () => void;
    onHide: () => void;
    /** Absent when no other change is drawn in the document. */
    onShowOnly?: () => void;
    /** Set while this is the only change shown: puts the others back. */
    onShowAll?: () => void;
    /** Present for the person's own open proposal. */
    onWithdraw?: () => void;
    /** Withdraw is done on the proposal's page: something goes with it, or that is not yet known. */
    byPage?: boolean;
    /** Present for whoever may type on this wording. */
    onChange?: () => void;
    /** Under vote or decided, and the reader has no vote: only a voting member or the chair can take it further. */
    barred: boolean;
    /** Why Edit or Amend is missing on a proposal or an amendment of this note, or "". */
    waits: (q: SnapProposal) => string;
    /** Whose "seen" marks these are. */
    owner: string | undefined;
    /** The comment field is open in this note. */
    writing: boolean;
    /** Something is being written in the text, and its button is the gold one. */
    quiet: boolean;
    /** Changed since this browser last saw it. */
    updated: boolean;
    /** The suggestions made on it, for people with a role here. */
    suggested: readonly SuggestionActivity[];
    /** Ids of the reader's own comments, which only they are told. */
    ownComments: ReadonlySet<number> | undefined;
    onSuggestions: () => void;
    onWrite: () => void;
    toast: (text: string) => void;
    /** The reader's own proposal. */
    own?: boolean;
    /** A write is under way, so Withdraw waits. */
    busy?: boolean;
    /** What became of a Withdraw that did not simply succeed. */
    problem?: string;
    /** The meeting's current item: its step is in the bar, and only there. */
    inBar?: string;
  } = $props();

  const href = (id: string) => hashFor({ kind: "proposal", set: set.id, id });
  const reason = $derived(p.body.find((s) => s.heading === reasonHeading(set))?.text.trim());
  const agreed = $derived(p.considerationHistory.findLast((e) => e.action === "agree" && e.boundRev === p.revision));
  const record = $derived(recordLines(set, p, p.id === inBar));
  const amendments = $derived(openAmendments(set, p));
  const pending = $derived(foldState(set, amendments));
  const undecided = $derived(amendmentsToDecide(set, p));
  /** Who else changes this section: those that compete with it are named by their own lines. */
  const beside = $derived.by(() => {
    if (!open) return null;
    const { unit, mates } = passageMates(set, p);
    const others = mates.filter((m) => !competes.includes(m.p.id) && !p.alternatives.includes(m.p.id));
    return others.length ? { unit, others } : null;
  });
  /** Each run of lines an amendment changes, whole, so its words are read in their sentence. */
  const changes = (child: SnapProposal, id = docId) => {
    const before = splitlines(baseTextFor(set, child, id));
    return editsOf(before, splitlines(effectiveText(set, child, id)))
      .map(([from, to, lines]) => separated(markedDiff(before.slice(from, to), lines, besideOf(before, [from, to]))))
      .filter((parts) => parts.some((part) => part.change !== "same"));
  };

  // The person's own long reason is cut short, so the note's buttons stay in view.
  let whole = $state(false);
  let long = $state(false);
  const measure = (el: HTMLElement) => {
    const sized = new ResizeObserver(() => {
      if (!whole) long = el.scrollHeight > el.clientHeight;
    });
    sized.observe(el);
    return { destroy: () => sized.disconnect() };
  };
  let card = $state<HTMLElement>();
  /** What had focus when the note opened, to be handed it back. */
  let opener: Element | null = null;
  $effect.pre(() => {
    if (!open) return;
    const at = document.activeElement;
    opener = card?.contains(at) || at === document.body ? null : at;
  });
  /** Escape closes the note, unless an inner menu takes the key or something is typed in it. */
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Escape" || !open || e.defaultPrevented || e.isComposing || (e.target as Element).closest("details[open]")) return;
    const typed = card!.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input[type='text'], input:not([type])");
    if ([...typed].some((f) => f.value.trim())) return;
    e.preventDefault();
    onToggle();
    ((opener?.isConnected ? opener : card!.querySelector(".note-head")) as HTMLElement).focus();
  }

  /** Opens this note at the amendment's row. */
  async function toAmendment(e: MouseEvent, id: string) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (!open) onToggle();
    await tick();
    card?.querySelector<HTMLElement>(`[data-amendment="${CSS.escape(id)}"]`)?.focus();
  }
</script>

{#snippet chipOf(q: SnapProposal, chip: string | null)}
  {#if isDecided(set, q)}
    <StatusChip
      def={set.config.statuses.find((s) => s.id === q.status) ?? null}
      id={q.status}
      placement={placementOf(set, q)?.placement ?? null}
    />
  {:else if chip}<span class="chip">{chip}</span>{/if}
{/snippet}

{#snippet words(tokens: BlankPart[], blanks: Record<string, BlankDef>)}{#each tokens as t, i (i)}{#if "blank" in t}<span
        class="blank is-empty"
      >
        {blankWords(t.blank, blanks[t.blank])}
      </span>{:else}{t.text}{/if}{/each}{/snippet}

{#snippet amendment(child: SnapProposal)}
  {@const said = recordLines(set, child)}
  {@const here = changes(child)}
  {@const within = inParent(set, child)}
  {@const elsewhere = set.documents.filter((d) => d.id !== docId && changes(child, d.id).length).map((d) => docTitle(set, d.id))}
  <div class="amendment" role="group" aria-label="Amendment #{child.id}" tabindex="-1" data-amendment={child.id}>
    <p>
      <a class="id" href={href(child.id)}>#{child.id}</a>
      {#if within}<span class="chip">{inParentChip(within)}</span>{:else}{@render chipOf(child, said.chip)}{/if}
      {#each here as parts, h (h)}
        {#each parts as part, i (i)}{#if part.change === "del"}<del>
              {@render words(part.tokens, child.blanks)}
            </del>{:else if part.change === "ins"}<ins>
              {@render words(part.tokens, child.blanks)}
            </ins>{:else}{@render words(part.tokens, child.blanks)}{/if}{/each}{" "}
      {:else}{child.title}.
      {/each}
      <!-- Words in another document are named, so nobody decides having seen half of them. -->
      {#if elsewhere.length}{here.length ? "Also changes" : "Changes"} {elsewhere.join(", ")}.{/if}
    </p>
    {#if within}<p class="meta">{inParentLine(within)}</p>{/if}
    {#each [...said.lines, ...said.earlier] as line, i (i)}<p class="meta">{line}</p>{/each}
    {#if foldState(set, [child]).unfolded.length}
      <p class="meta">Not yet folded into #{child.parentId}, so the text does not show it.</p>
    {/if}
    {#if waits(child) !== waits(p)}<p class="meta">{waits(child)}</p>{/if}
    {#if child.id !== inBar}<NoteChair {set} p={child} {role} {toast} otherItem={inBar !== undefined} />{/if}
    {#each openAmendments(set, child) as c (c.id)}{@render amendment(c)}{/each}
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the key is caught from the controls inside) -->
<div class="margin-card" data-proposal-id={p.id} bind:this={card} {onkeydown}>
  <button type="button" class="note-head" aria-expanded={open} onclick={onToggle}>
    <span class="meta">{p.author}</span> <span class="id">#{p.id}</span> <span class="note-title">{p.title}</span>
    {#if hidden}<span class="meta">· Hidden</span>{/if}
    {@render chipOf(p, record.chip)}
    {#if updated}<span class="chip">Updated</span>{/if}
  </button>
  {#if !open && !p.locked && suggested.some((s) => s.mine && s.open)}<p class="meta">Your suggestion is waiting.</p>{/if}
  {#if open}
    {#if p.condition}<p class="meta"><DependsLine {set} line={p.condition} /></p>{/if}
    {#if off}
      <p class="meta">
        Not shown in the text: {placementOf(set, p)?.placement === "cut"
          ? "the committee removed it from the report."
          : "the committee decided against it."}
      </p>
    {/if}
    {#if !reason}<p class="meta">No reason yet.</p>
    {:else if !own}<Markdown text={reason} />
    {:else}
      <div class="note-reason" class:is-clamped={!whole} use:measure onfocusin={() => (whole = true)}><Markdown text={reason} /></div>
      {#if long}
        <div class="toolbar">
          <button
            type="button"
            class="btn is-plain"
            aria-label={`${whole ? "Less" : "More"} of the reason`}
            aria-expanded={whole}
            onclick={() => (whole = !whole)}
          >
            {whole ? "Less" : "More"}
          </button>
        </div>
      {/if}
    {/if}
    {#if competes.length}
      <p class="meta">
        Competes with {#each competes as id, i (id)}{#if i > 0},
          {/if}<a class="id" href={href(id)}>#{id}</a>{/each}: {competes.length === 1 ? "both" : "they"} change the same place in the text.
      </p>
    {/if}
    {#if beside}
      <p class="meta">
        {#each beside.others as { p: other, words: stands }, i (other.id)}{#if i > 0}{i === beside.others.length - 1
              ? " and "
              : ", "}{/if}<a class="id" href={href(other.id)}>#{other.id}</a> ({stands}){/each} also {beside.others.length === 1
          ? "changes"
          : "change"} this {beside.unit}.
        <a
          href={hashFor({
            kind: "combine",
            set: set.id,
            sel: { ids: [p.id, ...beside.others.map((m) => m.p.id)], blanks: {} },
            glance: true,
          })}
        >
          Read them together
        </a>
      </p>
    {/if}
    {#each p.alternatives as id (id)}<p class="meta">Offered as a competing version of <a class="id" href={href(id)}>#{id}</a></p>{/each}
    {#if agreed}<p class="meta">The committee agreed this wording on {fmtDate(agreed.date)}.</p>{/if}
    {#each [...record.lines, ...record.earlier] as line, i (i)}<p class="meta">{line}</p>{/each}
    {#if suggested.length}<NoteSuggestions {set} {p} rows={suggested} {owner} onWritten={onSuggestions} {toast} />{/if}
    <NoteComments {set} {p} {ownComments} {owner} {writing} {quiet} {onWrite} {toast} />
    {#if p.id !== inBar}<NoteChair {set} {p} {role} {toast} otherItem={inBar !== undefined} />{/if}
    {#if waits(p)}<p class="meta">{waits(p)}</p>{/if}
    {#if onChange || onWithdraw}
      <div class="toolbar">
        {#if onChange}<button type="button" class="btn" onclick={onChange}>Change the wording</button>{/if}
        {#if onWithdraw}
          <!-- What goes with it is named on its page before anything is sent. -->
          {#if byPage}<a class="btn is-plain" href={href(p.id)}> Withdraw on its page </a>
          {:else}<button type="button" class="btn is-plain" disabled={busy} onclick={onWithdraw}>Withdraw proposal</button>{/if}
        {/if}
      </div>
    {/if}
    {#if barred && !off}<p class="meta">A voting member or the chair can ask the committee to change this.</p>{/if}
    {#if problem}<p class="notice" role="alert">{problem}</p>{/if}
    <div class="toolbar">
      {#if !off}
        {#if !hidden && (onShowAll || onShowOnly)}
          <!-- One button, so focus stays on it: hiding what is off screen changes nothing else here. -->
          <button type="button" class="btn is-plain" onclick={onShowAll ?? onShowOnly}>{onShowAll ? "Show all" : "Show only this"}</button>
        {/if}
        <button type="button" class="btn is-plain" onclick={onHide}>{hidden ? "Show in the text" : "Hide"}</button>
      {/if}
      <a class="btn is-plain" href={href(p.id)}>Open proposal</a>
    </div>
  {/if}
  {#if undecided.length || (open && amendments.length)}
    <div class="note-amendments">
      {#if undecided.length}
        <p class="meta">
          <!-- To its row here, where it can be read beside the words it changes; a new tab gets the page. -->
          <a
            href={undecided.length === 1
              ? href(undecided[0]!.id)
              : hashFor({ kind: "proposal", set: set.id, id: p.id, activity: "amendments" })}
            onclick={(e) => void toAmendment(e, undecided[0]!.id)}
          >
            {amendmentsLine(set, p)}
          </a>
        </p>
        {#if open}
          <p class="meta">Not shown in the text until the committee adopts {undecided.length === 1 ? "it" : "them"}.</p>
        {/if}
      {/if}
      {#if open}
        <!-- One list, decided or not: a row that moved between two would lose its step, and any problem it is reporting, mid-write. -->
        {#each amendments as child (child.id)}{@render amendment(child)}{/each}
      {/if}
    </div>
  {/if}
  {#if !open}
    {#each pending.unfolded as child (child.id)}
      <p class="meta"><a href={href(child.id)} onclick={(e) => void toAmendment(e, child.id)}>#{child.id} adopted, not yet folded</a></p>
    {/each}
  {/if}
</div>

<style>
  .amendment {
    display: grid;
    gap: var(--s-2);
    padding-block: var(--s-2);
  }
  .amendment .amendment {
    padding-inline-start: var(--s-3);
    border-inline-start: 1px solid var(--line);
  }
</style>
