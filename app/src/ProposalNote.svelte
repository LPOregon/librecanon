<script lang="ts">
  // One proposal's note beside the words it changes: a line when folded, what the committee needs when open.
  import { tick } from "svelte";
  import { changesSeveral } from "../core/alsoHere";
  import { citedByProposal } from "../core/citations";
  import { recordLines } from "../core/chairStep";
  import { articlesTouched, subUnitOf } from "../core/compute";
  import { isDecided, placementOf } from "../core/decision";
  import { reasonHeading } from "../core/edit/inline";
  import { baseTextFor, effectiveText } from "../core/edit/draft";
  import { placesLine } from "../core/docLabel";
  import { DOT, fmtDate, unbroken } from "../core/format";
  import { goesWithLine } from "../core/goesWith";
  import { isWithdrawn } from "../core/select";
  import { passageMates, sharedStanding } from "../core/passageMates";
  import {
    amendmentsLine,
    amendmentsToDecide,
    clashTail,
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
  import { SUGGESTED_BY } from "../core/passageIdeas";
  import { suggestionWaits } from "../core/suggestionPlace";
  import { mayComment, session } from "../core/session";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import DependsLine from "./DependsLine.svelte";
  import CitedElsewhere from "./screens/CitedElsewhere.svelte";
  import Icon from "./Icon.svelte";
  import Markdown from "./Markdown.svelte";
  import NoteChair from "./NoteChair.svelte";
  import NoteComments from "./NoteComments.svelte";
  import NoteSuggestions from "./NoteSuggestions.svelte";
  import Popover from "./Popover.svelte";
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
    suggestOnly = false,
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
    /** What they type is only ever sent as a suggestion: they can neither save, record nor amend it. */
    suggestOnly?: boolean;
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
    /** A write is under way, so Withdraw waits. */
    busy?: boolean;
    /** What became of a Withdraw that did not simply succeed. */
    problem?: string;
    /** The meeting's current item: its step is in the bar, and only there. */
    inBar?: string;
  } = $props();
  /** Who it was suggested by, where someone else filed it; a redacted record holds none (SPEC §20). */
  const credit = $derived(p.origin?.startsWith(SUGGESTED_BY) ? p.origin : "");
  /** What it changes in the set's other documents, each with the link to its note there. */
  const otherPlaces = $derived(
    !open
      ? []
      : set.documents.flatMap((d) => {
          const edits = p.edits[d.id] ?? [];
          if (d.id === docId || !edits.length) return [];
          const unit = subUnitOf(set.config.documents.find((c) => c.id === d.id)?.structure);
          const touched = articlesTouched(splitlines(d.base.text), edits, unit);
          const line = placesLine(set.config.documents, [{ docId: d.id, touched }]);
          return line ? [{ id: d.id, line }] : [];
        }),
  );
  /** One's own suggestion on it, still waiting. */
  const waiting = $derived(suggested.find((s) => s.mine && s.open)?.range);
  /** What is said of it. The last line stands while the next is worked out, or it would blink at every refresh. */
  let waitingSaid = $state("");
  $effect(() => {
    if (!waiting) return void (waitingSaid = "");
    let live = true;
    void suggestionWaits(set, p, waiting).then((line) => {
      if (live) waitingSaid = line;
    });
    return () => (live = false);
  });

  const uid = $props.id();
  const menu = `note-menu-${uid}`;
  const href = (id: string) => hashFor({ kind: "proposal", set: set.id, id });
  const mayWrite = $derived(mayComment($session, set.id));
  /** With an action to lead the row, the rest sit behind "…"; a reader with none has them in the row. */
  const menued = $derived(mayWrite || !!onChange);
  const reason = $derived(p.body.find((s) => s.heading === reasonHeading(set))?.text.trim());
  // As on the proposal's page (SPEC §8), worked out only for a note that is open.
  const cited = $derived(
    open && p.state !== "closed" && !p.folded && !isWithdrawn(p) && !p.behind?.written ? citedByProposal(set, p) : null,
  );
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

  // A long reason is cut short, so the note's buttons stay in view and an open note leaves no long gap in the text.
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
    // The key is the open menu's (menuKeys.ts).
    if (menued && card!.querySelector(".menu:popover-open")) return;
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

{#snippet more()}
  <button type="button" class="btn is-plain is-icon" popovertarget={menu} aria-label={`More for #${p.id}`} title={`More for #${p.id}`}>
    <Icon name="more" />
  </button>
{/snippet}

<!-- A note's rarer actions, as rows of its menu or, where it has none, as plain buttons in the row. -->
{#snippet rest(inMenu: boolean)}
  {@const look = inMenu ? undefined : "btn is-plain"}
  {@const shut = inMenu ? menu : undefined}
  {@const press = inMenu ? "hide" : undefined}
  {#if !off}
    {#if !hidden && (onShowAll || onShowOnly)}
      <!-- One row for both states: as a plain button it keeps the focus; in the menu the "…" takes it back. -->
      <button type="button" class={look} popovertarget={shut} popovertargetaction={press} onclick={onShowAll ?? onShowOnly}>
        {onShowAll ? "Show all" : "Show only this"}
      </button>
    {/if}
    <button type="button" class={look} popovertarget={shut} popovertargetaction={press} onclick={onHide}>
      {hidden ? "Show in the text" : "Hide in the text"}
    </button>
  {/if}
  <a class={look} href={href(p.id)}>Open proposal</a>
  {#if onWithdraw}
    <!-- What goes with it is named on its page before anything is sent. -->
    {#if byPage}<a class={look} href={href(p.id)}>Withdraw on its page</a>
    {:else}
      <button
        type="button"
        class={inMenu ? "is-danger" : "btn is-plain"}
        popovertarget={shut}
        popovertargetaction={press}
        disabled={busy}
        onclick={onWithdraw}
      >
        Withdraw proposal
      </button>
    {/if}
  {/if}
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions (the key is caught from the controls inside) -->
<div class="margin-card" data-proposal-id={p.id} bind:this={card} {onkeydown}>
  <button type="button" class="note-head" aria-expanded={open} onclick={onToggle}>
    <span class="meta">
      {p.author}{#if credit}{DOT}{credit}{/if}
    </span> <span class="id">#{p.id}</span> <span class="note-title">{p.title}</span>{#if hidden}<span class="meta">
        {DOT}Hidden
      </span>{/if}
    {@render chipOf(p, record.chip)}
    {#if updated}<span class="chip">Updated</span>{/if}
  </button>
  {#if !open && !p.locked && waiting && waitingSaid}<p class="meta">{waitingSaid}</p>{/if}
  {#if open}
    {#if p.condition}<p class="meta"><DependsLine {set} line={p.condition} /></p>{/if}
    {#if p.goesWith}<p class="meta"><DependsLine {set} line={goesWithLine(p)} goes /></p>{/if}
    {#if otherPlaces.length}
      <p class="meta">
        Also changes {#each otherPlaces as other, i (other.id)}{i ? "; " : ""}<a
            href={hashFor({ kind: "text", set: set.id, note: p.id, ...(other.id !== set.documents[0]!.id && { doc: other.id }) })}
          >
            {unbroken(other.line)}
          </a>{/each}.
      </p>
    {/if}
    {#if off}
      <p class="meta">
        Not shown in the text: {placementOf(set, p)?.placement === "cut"
          ? "the committee removed it from the report."
          : "the committee decided against it."}
      </p>
    {/if}
    {#if !reason}<p class="meta">No reason yet.</p>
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
    {#if cited}
      <CitedElsewhere
        {set}
        rows={cited.rows}
        docs={cited.docs}
        href={({ doc, line }) => hashFor({ kind: "text", set: set.id, doc, line })}
      />
    {/if}
    {#if competes.length && changesSeveral(set, p)}
      <!-- Changing several places, "the same place" would not say which. -->
      {#each competes as id (id)}
        <p class="meta">Conflicts with <a class="id" href={href(id)}>#{id}</a>{unbroken(clashTail(set, p.id, id))}.</p>
      {/each}
    {:else if competes.length}
      <p class="meta">
        Conflicts with {#each competes as id, i (id)}{#if i > 0},
          {/if}<a class="id" href={href(id)}>#{id}</a>{/each}: {competes.length === 1 ? "both" : "they"} change the same place in the text.
      </p>
    {/if}
    {#if beside}
      {@const shared = sharedStanding(beside.others)}
      {@const combined = hashFor({
        kind: "combine",
        set: set.id,
        sel: { ids: [p.id, ...beside.others.map((m) => m.p.id)], blanks: {} },
        glance: true,
      })}
      <p class="meta">
        {#if beside.others.some((m) => m.at)}
          Also changed by: {#each beside.others as { p: other, words: stands, at }, i (other.id)}{i ? "; " : ""}<a
              class="id"
              href={href(other.id)}
            >
              #{other.id}
            </a>{#if stands}{" "}({stands}){/if}{#if at}{" "}at {unbroken(at)}{/if}{/each}.
        {:else}
          {#each beside.others as { p: other, words: stands }, i (other.id)}{#if i > 0}{i === beside.others.length - 1
                ? " and "
                : ", "}{/if}<a class="id" href={href(other.id)}>
              #{other.id}
            </a>{#if !shared && stands}{" "}({stands}){/if}{/each}{#if shared}, {shared},{/if}
          also {beside.others.length === 1 ? "changes" : "change"} this {beside.unit}.
        {/if}
        <a href={combined}>See them combined</a>
      </p>
    {/if}
    {#each p.alternatives as id (id)}<p class="meta">Offered as a competing version of <a class="id" href={href(id)}>#{id}</a></p>{/each}
    {#if agreed}<p class="meta">The committee agreed this wording on {fmtDate(agreed.date)}.</p>{/if}
    {#each [...record.lines, ...record.earlier] as line, i (i)}<p class="meta">{line}</p>{/each}
    {#if suggested.length}<NoteSuggestions {set} {p} rows={suggested} {owner} onWritten={onSuggestions} {toast} />{/if}
    <NoteComments {set} {p} {ownComments} {owner} {writing} {quiet} {toast} />
    <div class="toolbar note-actions">
      {#if mayWrite && !writing}
        <button type="button" class="btn" aria-label={`Comment on #${p.id}`} onclick={onWrite}>Comment</button>
      {/if}
      {#if onChange}
        <!-- Held together, so the "…" is never left alone on a line. -->
        <div class="note-tail">
          <button type="button" class="btn" onclick={onChange}>{suggestOnly ? "Suggest wording" : "Change the wording"}</button>
          {@render more()}
        </div>
      {:else if menued}
        {@render more()}
      {:else}
        {@render rest(false)}
      {/if}
    </div>
    {#if menued}<Popover id={menu} beside>{@render rest(true)}</Popover>{/if}
    {#if p.id !== inBar}<NoteChair {set} {p} {role} {toast} otherItem={inBar !== undefined} />{/if}
    {#if waits(p)}<p class="meta">{waits(p)}</p>{/if}
    {#if barred && !off}<p class="meta">A voting member or the chair can ask the committee to change this.</p>{/if}
    {#if problem}<p class="notice" role="alert">{problem}</p>{/if}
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
  /* A link lands here with air above it: the meeting's line can come after the jump and make the top bar taller. */
  .note-head {
    scroll-margin-top: var(--s-7);
  }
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
