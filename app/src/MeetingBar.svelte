<script lang="ts">
  // The meeting's bar (SPEC §5): one agenda item at a time, with the chair's step on it. Where the chair is, is kept in this browser; the rest is the record.
  import { onMount, tick, untrack } from "svelte";
  import { groupOutcomes } from "../core/chairStep";
  import { isDecided, standingDecision } from "../core/decision";
  import {
    decidedSince,
    foldPending,
    inNewOrder,
    joinItems,
    lastEvent,
    lastOfResult,
    leftToDecide,
    MAX_GROUP,
    nextItem,
    orderOf,
    reordered,
    standingGroup,
    undoable,
    withItem,
    type Meeting,
  } from "../core/meeting";
  import { meetingMates, sharedStanding } from "../core/passageMates";
  import { fmtTime, today } from "../core/format";
  import { heldOver, rewordedWhen, standingState } from "../core/proposalView";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { day, refreshSnapshot, snapshot, writeRecovery } from "../core/state";
  import NoteChair from "./NoteChair.svelte";
  import RecoveryBar from "./RecoveryBar.svelte";

  let {
    set,
    m,
    role,
    unanswered,
    blocked,
    toast,
    onKeep,
    onShow,
    onHere,
  }: {
    set: SetSnapshot;
    m: Meeting;
    role: string | undefined;
    /** How many suggestions on a proposal (by number) nobody has answered. */
    unanswered: (number: number) => number;
    /** Says why and answers true while something typed in the text is not sent. */
    blocked: () => boolean;
    toast: (text: string) => void;
    onKeep: (m: Meeting) => void;
    /** Brings the current item back into view. */
    onShow: () => void;
    /** Says where the meeting is again, to the set's people. */
    onHere: (item: string | null) => void;
  } = $props();

  type Found = (set: SetSnapshot, p: SnapProposal) => boolean;
  /** False once another tab ended the meeting while something here was waiting. */
  const running = () => !!m && m.until === undefined;

  const recordNow = () => snapshot.get()?.sets.find((s) => s.id === set.id) ?? set;
  const item = $derived(set.proposals.find((p) => p.id === m.cur));
  const amends = $derived(item?.parentId === undefined ? "" : `, amendment to #${item.parentId}`);
  // The chair sees what else is on the passage before putting one of them; each is a jump (SPEC §5).
  const mates = $derived(item ? meetingMates(set, item) : []);
  const at = $derived(m.cur === null ? -1 : m.items.indexOf(m.cur));
  const left = $derived(leftToDecide(set, m, today(), $snapshot ?? undefined));
  const decided = $derived(decidedSince(set, m));
  const last = $derived(undoable(set, m));
  const heldBack = $derived(
    m.items.filter(
      (id) =>
        !left.includes(id) &&
        (heldOver(
          set,
          set.proposals.find((p) => p.id === id)!,
        )?.to ?? "") > today(),
    ).length,
  );
  const waiting = $derived(item ? unanswered(item.number) : 0);
  const onDay = $derived($day);
  const reworded = $derived(item ? rewordedWhen(item, onDay) : null);
  const rewordedLine = $derived(reworded ? `Wording changed ${reworded}, ${fmtTime(item!.rewordedAt!)}.` : "");
  /** Read out when the wording changes while the same item is up, not when the chair goes to another one. */
  let announced = $state("");
  let watched: { id: string | undefined; at: string | undefined } | undefined;
  $effect(() => {
    const now = { id: item?.id, at: item?.rewordedAt };
    untrack(() => {
      if (watched?.id !== now.id) announced = "";
      else if (watched?.at !== now.at) announced = rewordedLine;
      watched = now;
    });
  });
  const nothingLeft = $derived(`Nothing is left to decide.${heldBack ? ` ${heldBack} held over.` : ""}`);
  /** Where Next goes: named on the button, never an item already settled (SPEC §5). */
  const upcoming = $derived(nextItem(m, left));
  /** The item in the bar is done with, or there is none: going on is the chair's next step. */
  const settledHere = $derived(m.cur === null || !left.includes(m.cur));

  // What came up since joins the agenda, and nothing already on it leaves. Only a new order from the chair moves it (SPEC §5).
  $effect(() => {
    const snap = $snapshot ?? undefined;
    const revision = snap?.revision ?? 0;
    if (reordered(set, m, revision)) {
      const items = inNewOrder(set, m.items, today(), snap);
      return untrack(() => onKeep({ ...m, items, order: orderOf(set), orderAt: revision }));
    }
    const items = joinItems(set, m.items, today(), snap);
    if (items.length > m.items.length) untrack(() => onKeep({ ...m, items }));
  });

  let step = $state<ReturnType<typeof NoteChair>>();
  let head = $state<HTMLElement>();
  let agenda = $state(false);
  let leaving = $state(false);
  /** Ticked in the open list, for one result on all of them (SPEC §5, Several at once); gone with the list. */
  let ticks = $state<string[]>([]);
  let forming = $state(false);
  const ticked = $derived(
    m.items.flatMap((id) => (agenda && ticks.includes(id) && mayTick(id) ? [set.proposals.find((p) => p.id === id)!] : [])),
  );
  const mayTick = (id: string) =>
    left.includes(id) &&
    groupOutcomes(
      set,
      set.proposals.find((p) => p.id === id)!,
    ).length > 0;
  let several = $state<ReturnType<typeof NoteChair>>();
  $effect(() => {
    if (!agenda) ticks = [];
  });
  // The step for several goes when fewer than two are left to take, often under the chair's hands: the keyboard goes back to the list's button.
  const choosing = $derived(ticked.length > 1);
  $effect(() => {
    if (!choosing) return;
    return () =>
      void tick().then(() => {
        if (agenda && document.activeElement === document.body) opener?.focus();
      });
  });
  /** The amendment whose fold was refused: said once, and going on again leaves it. */
  let refused: string | null = null;
  /** A write from the bar is out. Here, not in the step: another tab can move this one to another item meanwhile. */
  let sending = $state(false);
  /** A result or a hold sent from here with no answer yet: when the record shows it, the meeting goes on as if it had one. */
  let unknown = $state.raw<{ id: string; found: Found } | null>(null);
  const off = $derived(leaving || sending || $writeRecovery !== null);

  $effect(() => {
    if ($writeRecovery !== null || unknown === null) return;
    const { id, found } = unknown;
    unknown = null;
    const now = recordNow();
    const p = now.proposals.find((x) => x.id === id);
    if (p && found(now, p)) untrack(() => settled(id));
  });

  /** The button that opened the list: it keeps the focus, or gets it back. */
  let opener: HTMLButtonElement | undefined;
  // The bar's height, for what else sits at the bottom edge and for how far the page scrolls to show something.
  let height = $state(0);
  $effect(() => {
    document.documentElement.style.setProperty("--meeting-h", `${height}px`);
  });
  onMount(() => () => document.documentElement.style.removeProperty("--meeting-h"));
  // A reloaded meeting says where it is again (SPEC §5); one left open from another day does not, or reading it would announce it.
  onMount(() => {
    if (m.cur !== null && m.day === today()) onHere(m.cur);
  });

  const toHead = async () => {
    await tick();
    head?.focus({ preventScroll: true });
  };
  const toggle = (e: MouseEvent) => {
    if (agenda && unsentSeveral()) return;
    opener = e.currentTarget as HTMLButtonElement;
    agenda = !agenda;
  };
  /** Opens the list at the current item; the list alone scrolls, so the buttons above it stay put. */
  const toCurrent = (list: HTMLElement) => {
    const row = list.querySelector<HTMLElement>("[aria-current]")?.closest("li");
    if (row) list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
  };
  const move = (cur: string | null) => {
    agenda = false;
    refused = null;
    // One decided before the meeting is not on the agenda until the chair goes to it.
    onKeep({ ...m, cur, ...(cur !== null && { items: withItem(set, m.items, cur) }) });
    return toHead();
  };

  const TYPED = "Record what you typed, or press Back, first.";
  /** Only what closing the list would lose: words in the item's own form, or in the text, are kept under it. */
  const unsentSeveral = () => {
    if (!several?.typed()) return false;
    toast(TYPED);
    return true;
  };
  const unsent = () => {
    if (blocked() || unsentSeveral()) return true;
    if (!step?.typed()) return false;
    toast(TYPED);
    return true;
  };
  /** One result for several takes the bar's own item with it, and what was typed on it. */
  const blockedSeveral = () => {
    if (blocked()) return true;
    if (!step?.typed() || !ticked.some((p) => p.id === m.cur)) return false;
    toast(`Close the list, and record what you typed on #${m.cur}, or press Back, first.`);
    return true;
  };
  /** Leaves the current item, folding in an amendment adopted on it. False when it has to be looked at first, or another tab went on meanwhile. */
  async function leave(): Promise<boolean> {
    if (off) return false;
    // What was said of the item being left goes with it; "Last recorded" above still says what was done.
    toast("");
    if (unsent()) return false;
    const id = m.cur;
    if (id === null || refused === id || !foldPending(set, id) || !step) return true;
    leaving = true;
    const became = await step.foldIn(`#${id} folded into #${item?.parentId}.`);
    leaving = false;
    if (became === "saved" || became === "folded") return running() && m.cur === id;
    // With no answer the record is checked first; what never reached the record, or went out on older wording, is tried again.
    if (!["uncertain", "saved-refresh-failed", "preflight-failed", "failed", "stale-revision"].includes(became)) refused = id;
    return false;
  }
  const goTo = async (id: string | null) => {
    const listed = agenda; // "Previous item" comes through here too, and keeps its own focus
    // The item already in the bar: the list has done its work all the same.
    if (id === m.cur) {
      agenda = false;
      if (listed) opener?.focus(); // the button pressed is gone with the list
      onShow();
    } else if (await leave()) await move(id);
    else {
      agenda = false; // refused: the list would go on covering the step the words are about
      if (listed) opener?.focus();
    }
  };
  /** `id`: what the button named when it was pressed, whatever the record says once the item before is left. */
  const next = async (id: string) => {
    if (await leave()) await move(id);
  };
  const end = async () => {
    if (!(await leave())) return;
    // What someone else recorded a moment ago belongs in the minutes too.
    leaving = true;
    await refreshSnapshot().catch(() => {});
    leaving = false;
    if (running()) onKeep({ ...m, until: lastEvent(recordNow()) });
  };
  const undo = async () => {
    const id = last?.p.id;
    const { hold, group } = last ?? {};
    if (id === undefined || off || unsent()) return;
    if (id !== m.cur) {
      if (!(await leave())) return;
      await move(id);
    }
    step?.undo(hold, group);
  };

  /** What a step in the bar asks of it. */
  const doing = $derived({
    blocked,
    done,
    busy: sending,
    sending: (on: boolean) => void (sending = on),
    go: (id: string) => void goTo(id),
  });
  function done(id: string, became: string, found: Found) {
    if (!running()) return;
    if (became === "uncertain" || became === "saved-refresh-failed") unknown = { id, found };
    else if (became === "saved") settled(id);
  }
  /** The record shows what was sent for `id`. The bar stays on it: the chair says what comes next (SPEC §5). */
  function settled(id: string) {
    refused = null;
    const now = recordNow();
    const p = now.proposals.find((x) => x.id === id);
    const held = p && standingState(p).at(-1);
    const decision = p && standingDecision(now, p);
    const last = decision ? lastOfResult(now, decision) : held?.event === "held-over" ? Number(held.id) : undefined;
    // One result for several: the bar stands on the first of them, unless it is on an item that was not among them.
    const all = decision ? standingGroup(now, decision) : null;
    const cur = all && (m.cur === null || all.includes(m.cur)) ? id : m.cur;
    agenda = false;
    onKeep({ ...m, cur, ...(last !== undefined && { last }) });
    if (cur === id || all) void toHead();
  }
</script>

<!-- Escape shuts the list of items, as it does a menu; the button that opened it keeps the focus or gets it back. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the key is caught from the buttons inside) -->
<section
  class="meeting-bar no-print"
  aria-label="Meeting"
  class:is-listing={agenda}
  class:is-forming={agenda && forming && choosing}
  bind:offsetHeight={height}
  onkeydown={(e) => {
    // Only from the list or its button: Escape in the reason field is that field's own.
    if (e.key !== "Escape" || !agenda || !(e.target as Element).closest("#meeting-agenda, [aria-controls='meeting-agenda']")) return;
    if (unsentSeveral()) return;
    agenda = false;
    opener?.focus();
  }}
>
  {#if last}
    <p class="meta">
      Last recorded: {(last.group?.items ?? [last.p.id]).map((id) => `#${id}`).join(", ")}, {last.label}.
      <button type="button" class="btn is-plain" disabled={off} onclick={() => void undo()}>Undo</button>
    </p>
  {/if}
  <div class="line">
    <button
      type="button"
      class="btn is-plain meta counter"
      aria-expanded={agenda}
      aria-controls={agenda ? "meeting-agenda" : undefined}
      onclick={toggle}
    >
      {left.length} left · {decided} decided
    </button>
    <button
      type="button"
      class="btn list-toggle"
      aria-expanded={agenda}
      aria-controls={agenda ? "meeting-agenda" : undefined}
      onclick={toggle}
    >
      {agenda ? "Close the list" : "List of items"}
    </button>
    {#if agenda}
      <ol class="agenda" id="meeting-agenda" use:toCurrent>
        {#each m.items as id (id)}
          {@const p = set.proposals.find((x) => x.id === id)!}
          <li>
            {#if mayTick(id)}
              <label class="tick">
                <input
                  class="check"
                  type="checkbox"
                  value={id}
                  aria-label="Take #{id} together with others"
                  disabled={off || (ticks.length >= MAX_GROUP && !ticks.includes(id))}
                  bind:group={ticks}
                />
              </label>
            {:else}<span class="tick"></span>{/if}
            <button
              type="button"
              class="btn is-plain is-wrap"
              aria-current={id === m.cur || undefined}
              disabled={off}
              onclick={() => void goTo(id)}
            >
              <span>#{id} {p.title}</span>
              {#if !left.includes(id)}
                <span class="meta">
                  {isDecided(set, p)
                    ? (set.config.statuses.find((s) => s.id === p.status)?.label ?? p.status)
                    : p.state !== "open"
                      ? p.state
                      : "held over"}
                </span>
              {/if}
            </button>
          </li>
        {/each}
      </ol>
      <!-- There before its words are, so that they are read out as a second one is ticked. -->
      <p class="visually-hidden" role="status">{choosing ? `${ticked.length} items ticked. Their results are under the list.` : ""}</p>
      {#if choosing}
        <div class="several">
          <NoteChair
            bind:this={several}
            {set}
            p={ticked[0]!}
            group={ticked}
            {role}
            {toast}
            meeting={{ ...doing, blocked: blockedSeveral, forming: (on) => (forming = on) }}
          />
        </div>
      {/if}
    {/if}
    <p class="what" tabindex="-1" title={item && `#${item.id}${amends ? `${amends},` : ""} ${item.author}: ${item.title}`} bind:this={head}>
      {#if item}
        <!-- What it amends comes first: where the line is cut, only the end of the title goes. -->
        <b class="id">#{item.id}</b>{amends ? `${amends},` : ""}
        {item.author}: {item.title}
      {:else if left.length}
        {left.length} left to decide.
      {:else}
        {nothingLeft}
      {/if}
    </p>
    {#if rewordedLine || waiting}
      <!-- A line of its own: beside the title it cut the title to a few words. -->
      <p class="meta state">
        {rewordedLine}
        {#if waiting}
          {waiting}
          {waiting === 1 ? "suggestion on this is" : "suggestions on this are"} not answered.
        {/if}
      </p>
    {/if}
    <!-- Words read out earlier go once the line says otherwise, as when the day turns. -->
    <p class="visually-hidden" role="status">{announced === rewordedLine ? announced : ""}</p>
    {#if mates.length}
      {@const shared = sharedStanding(mates)}
      <p class="meta state">
        Also on this passage:
        {#each mates as mate, i (mate.p.id)}
          <button type="button" class="btn is-plain mate" disabled={off} onclick={() => void goTo(mate.p.id)}>
            #{mate.p.id}
          </button>{#if !shared && mate.words}{" "}({mate.words}){/if}{i < mates.length - 1 ? ", " : ""}
        {/each}
        {#if shared}({shared}){/if}
      </p>
    {/if}
    {#if item}
      {#key item.id}
        <NoteChair bind:this={step} {set} p={item} {role} {toast} meeting={{ ...doing, opened: onShow }} />
      {/key}
      {#if item.state !== "open"}
        <p class="meta state">#{item.id} is {item.state === "withdrawn" ? "withdrawn" : "closed"}.</p>
      {/if}
    {/if}
    <!-- Shares the buttons' line: a line of its own made the open form taller. -->
    {#if item && !left.length}<p class="meta">{nothingLeft}</p>{/if}
    {#if $writeRecovery !== null && !step?.awaitingRecord()}<RecoveryBar />{/if}
    <div class="toolbar">
      {#if item}
        <button
          type="button"
          class="btn is-plain"
          aria-label="Previous item"
          disabled={off || at === 0}
          onclick={() => void goTo(m.items[at - 1]!)}
        >
          Previous
        </button>
      {/if}
      {#if upcoming !== null}
        {@const to = upcoming}
        <button type="button" class="btn" class:is-primary={settledHere} disabled={off} onclick={() => void next(to)}>Next: #{to}</button>
      {/if}
      <button type="button" class="btn is-plain" disabled={off} onclick={() => void end()}>End meeting</button>
    </div>
  </div>
</section>

<style>
  /* Sticky, not fixed: at the end of the page it stands below the last paragraph instead of over it. */
  .meeting-bar {
    position: sticky;
    bottom: var(--nav-h, 0px);
    z-index: 20;
    display: grid;
    gap: var(--s-2);
    max-height: 50dvh;
    overflow-y: auto;
    overscroll-behavior: contain;
    margin-top: var(--s-5);
    padding: var(--s-2) var(--s-3);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-2);
    background: var(--paper);
    box-shadow: var(--shadow);
    font-size: var(--t-small);
  }
  .meeting-bar p {
    margin: 0;
  }
  /* What is focused or shown in the text stops above the bar. Not padding on the page: that would scroll it for the bar's own controls too. */
  :global(:has(> .meeting-bar) > :not(.meeting-bar) :is(a, button, input, textarea, select, summary, [tabindex], [data-amendment])) {
    scroll-margin-bottom: calc(var(--nav-h, 0px) + var(--meeting-h, 0px) + var(--s-4));
  }
  /* The line being typed is kept in view by the page, which looks only at its padding. */
  :global(html:has(.meeting-bar):has(.doc textarea:focus)) {
    scroll-padding-bottom: calc(var(--nav-h, 0px) + var(--meeting-h, 0px) + var(--s-4));
  }
  /* On a phone the bar lets go of the edge while a change card is open, so the card's buttons are not under it. */
  @media (width < 48rem) {
    /* Beats the measured height the script sets: what stands above the bar stands at the edge again. */
    :global(html:has(.change-card)) {
      --meeting-h: 0px !important;
    }
    :global(html:has(.change-card)) .meeting-bar {
      position: static;
    }
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-3);
  }
  /* Previous, Next and End keep the bar's right edge, on whichever line they land: a longer title no longer moves them about. */
  .line > .toolbar {
    margin-inline-start: auto;
  }
  /* One row on a phone; the narrowest (under 360 px) may wrap rather than run off the edge. */
  @media (22.5rem <= width < 48rem) {
    .line > .toolbar {
      flex-wrap: nowrap;
    }
  }
  @media (width < 48rem) {
    .line > .toolbar {
      gap: var(--s-1);
    }
    .meeting-bar :global(.btn) {
      padding-inline: var(--s-2);
    }
  }
  .what {
    flex: 1 1 var(--tools-h);
    min-width: 0;
  }
  /* A desk screen keeps the closed bar to one row: a long title is cut, and whole on hover. */
  @media (width >= 48rem) {
    .what {
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
  }
  .counter {
    font-weight: inherit;
  }
  /* The whole closed bar on one row at 1280px: the title takes what the buttons leave, and they stand closer. */
  @media (width >= 64rem) {
    .what {
      flex: 1 1 0;
      min-width: var(--s-8);
    }
    .line,
    .meeting-bar :global(.step.is-bar) {
      column-gap: var(--s-2);
    }
    .line :global(.btn:not(.is-wrap)) {
      padding-inline: var(--s-2);
    }
    .line :global(.btn.is-plain:not(.is-wrap)) {
      padding-inline: var(--s-1);
    }
  }
  .state {
    flex: 1 0 100%;
  }
  @media (width >= 48rem) {
    /* The count is asked on one line, each name beside its box: in three tall columns the bar took a third of the window. */
    .meeting-bar :global(.step.is-bar .trio) {
      display: flex;
      align-items: start;
      gap: var(--s-3);
    }
    .meeting-bar :global(.step.is-bar .trio .field) {
      grid-template-columns: auto 9ch;
      align-items: center;
    }
    .meeting-bar :global(.step.is-bar .trio input) {
      width: 100%;
      min-width: 0;
    }
    .meeting-bar :global(.step.is-bar .trio .error) {
      grid-column: 1 / -1;
    }
    .meeting-bar :global(.step.is-bar form:has(.trio) > .toolbar) {
      padding-top: 0;
    }
    .meeting-bar :global(.step.is-bar form:has(.trio) > p.meta) {
      padding-top: var(--s-3);
    }
  }
  /* A link's place in the sentence, a button's height for the finger. */
  .meeting-bar .mate {
    padding-inline: var(--s-1);
  }
  /* An item lands with the line above it in view, so a rule right under its heading is not cut from it by the top bar. */
  :global(:has(> .meeting-bar) [data-unit]) {
    scroll-margin-top: var(--s-7);
  }
  /* The open list has the bar to itself, so its buttons stay in view while it scrolls. What is typed below is only hidden. */
  .is-listing > p,
  .is-listing .line > :global(:not(.agenda, .counter, .list-toggle, .several, .visually-hidden)),
  .is-forming .agenda {
    display: none;
  }
  /* In view however long the list: on a phone the bar itself scrolls. */
  .several {
    position: sticky;
    bottom: calc(-1 * var(--s-2));
    flex: 1 1 100%;
    padding-block: var(--s-2);
    background: var(--paper);
  }
  .agenda {
    position: relative;
    flex: 1 1 100%;
    max-height: calc(50dvh - var(--control-h) - 2 * var(--s-3));
    overflow-y: auto;
    overscroll-behavior: contain;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* Where an item stands is a column of its own. */
  .agenda li {
    display: flex;
    align-items: center;
  }
  /* The box's whole cell takes the press, so that a near miss does not go to the item. The titles start on one edge, with a box or not. */
  .agenda .tick {
    display: grid;
    flex: none;
    place-items: center;
    align-self: stretch;
    width: var(--control-h);
  }
  .agenda .btn {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 12ch;
    gap: var(--s-3);
    width: 100%;
    text-align: left;
  }
  .agenda [aria-current] {
    font-weight: 600;
  }
  /* The list leaves more than half the window to the text. */
  @media (width >= 48rem) {
    .agenda {
      max-height: calc(40dvh - var(--control-h) - 2 * var(--s-3));
    }
  }
</style>
