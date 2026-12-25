<script lang="ts">
  // The meeting's bar (SPEC §5): one agenda item at a time, with the chair's step on it. Where the chair is, is kept in this browser; the rest is the record.
  import { onMount, tick, untrack } from "svelte";
  import { isDecided, standingDecision } from "../core/decision";
  import { decidedSince, foldPending, joinItems, lastEvent, leftToDecide, undoable, type Meeting } from "../core/meeting";
  import { heldOver } from "../core/proposalView";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { refreshSnapshot, snapshot, writeRecovery } from "../core/state";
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
  } = $props();

  type Found = (set: SetSnapshot, p: SnapProposal) => boolean;
  /** False once another tab ended the meeting while something here was waiting. */
  const running = () => !!m && m.until === undefined;

  const today = () => new Date().toLocaleDateString("en-CA");
  const recordNow = () => snapshot.get()?.sets.find((s) => s.id === set.id) ?? set;
  const item = $derived(set.proposals.find((p) => p.id === m.cur));
  const at = $derived(m.cur === null ? -1 : m.items.indexOf(m.cur));
  const left = $derived(leftToDecide(set, m, today()));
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

  // What came up since joins the agenda; nothing already on it leaves or moves.
  $effect(() => {
    const items = joinItems(set, m.items, today());
    if (items.length > m.items.length) untrack(() => onKeep({ ...m, items }));
  });

  let step = $state<ReturnType<typeof NoteChair>>();
  let head = $state<HTMLElement>();
  let agenda = $state(false);
  let leaving = $state(false);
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

  // The bar's height, for what else sits at the bottom edge and for how far the page scrolls to show something.
  let agendaButton = $state<HTMLButtonElement>();
  let height = $state(0);
  $effect(() => {
    document.documentElement.style.setProperty("--meeting-h", `${height}px`);
  });
  onMount(() => () => document.documentElement.style.removeProperty("--meeting-h"));

  const toHead = async () => {
    await tick();
    head?.focus({ preventScroll: true });
  };
  /** The next item still to settle after `id`, then any passed over before it. */
  const after = (id: string | null, open = left) => {
    const from = id === null ? -1 : m.items.indexOf(id);
    const others = open.filter((x) => x !== id);
    return others.find((x) => m.items.indexOf(x) > from) ?? others[0] ?? null;
  };
  const move = (cur: string | null) => {
    agenda = false;
    refused = null;
    onKeep({ ...m, cur });
    return toHead();
  };

  const unsent = () => {
    if (blocked()) return true;
    if (!step?.typed()) return false;
    toast("Record what you typed, or press Back, first.");
    return true;
  };
  /** Leaves the current item, folding in an amendment adopted on it. False when it has to be looked at first, or another tab went on meanwhile. */
  async function leave(): Promise<boolean> {
    if (off || unsent()) return false;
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
    // The item already in the bar: the list has done its work all the same.
    if (id === m.cur) {
      agenda = false;
      agendaButton?.focus(); // the button pressed is gone with the list
    } else if (await leave()) await move(id);
  };
  const next = async () => {
    if (await leave()) await move(after(m.cur, leftToDecide(recordNow(), m, today())));
  };
  const end = async () => {
    if (!(await leave())) return;
    // What someone else recorded a moment ago belongs in the minutes too.
    leaving = true;
    await refreshSnapshot().catch(() => {});
    leaving = false;
    if (running()) onKeep({ ...m, cur: null, until: lastEvent(recordNow()) });
  };
  const undo = async () => {
    const id = last?.p.id;
    if (id === undefined || off || unsent()) return;
    if (id !== m.cur) {
      if (!(await leave())) return;
      await move(id);
    }
    step?.undo();
  };

  function done(id: string, became: string, found: Found) {
    if (!running()) return;
    if (became === "uncertain" || became === "saved-refresh-failed") unknown = { id, found };
    else if (became === "saved") settled(id);
  }
  /** The record shows what was sent for `id`: go on, unless another tab already did. */
  function settled(id: string) {
    refused = null;
    const now = recordNow();
    const p = now.proposals.find((x) => x.id === id);
    const standing = p ? standingDecision(now, p) : null;
    const kept = { ...m, ...(standing && { last: Number(standing.id) }) };
    if (m.cur !== id) return onKeep(kept);
    // An adopted amendment stays until the chair goes on, so Undo still works.
    onKeep({ ...kept, cur: foldPending(now, id) ? id : after(id, leftToDecide(now, m, today())) });
    void toHead();
  }
</script>

<!-- Escape shuts the list of items, as it does a menu; the button that opened it keeps the focus or gets it back. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions (the key is caught from the buttons inside) -->
<section
  class="meeting-bar no-print"
  aria-label="Meeting"
  bind:offsetHeight={height}
  onkeydown={(e) => {
    // Only from the list or its button: Escape in the reason field is that field's own.
    if (e.key !== "Escape" || !agenda || !(e.target as Element).closest("#meeting-agenda, [aria-controls='meeting-agenda']")) return;
    agenda = false;
    agendaButton?.focus();
  }}
>
  {#if last}
    <p class="meta">
      Last recorded: #{last.p.id}, {last.label}.
      <button type="button" class="btn is-plain" disabled={off} onclick={() => void undo()}>Undo</button>
    </p>
  {/if}
  <div class="line">
    <p class="meta">
      {at < 0 ? `${m.items.length} ${m.items.length === 1 ? "item" : "items"}` : `Item ${at + 1} of ${m.items.length}`} · {decided} decided
    </p>
    <button
      type="button"
      class="btn"
      aria-expanded={agenda}
      aria-controls={agenda ? "meeting-agenda" : undefined}
      bind:this={agendaButton}
      onclick={() => (agenda = !agenda)}
    >
      {agenda ? "Close the list" : "Go to item"}
    </button>
    {#if agenda}
      <ol class="agenda" id="meeting-agenda">
        {#each m.items as id (id)}
          {@const p = set.proposals.find((x) => x.id === id)!}
          <li>
            <button
              type="button"
              class="btn is-plain is-wrap"
              aria-current={id === m.cur || undefined}
              disabled={off}
              onclick={() => void goTo(id)}
            >
              #{id}
              {p.title}
              {#if !left.includes(id)}
                <span class="meta">
                  · {isDecided(set, p)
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
    {/if}
    <p class="what" tabindex="-1" bind:this={head}>
      {#if item}
        <b class="id">#{item.id}</b>
        {item.author}: {item.title}{item.parentId === undefined ? "" : `, amendment to #${item.parentId}`}
      {:else if left.length}
        {left.length} left to decide.
      {:else}
        Nothing left to decide.{heldBack ? ` ${heldBack} held over.` : ""}
      {/if}
    </p>
    {#if waiting}
      <p class="meta">
        {waiting}
        {waiting === 1 ? "suggestion on this is" : "suggestions on this are"} not answered.
      </p>
    {/if}
    {#if item}
      {#key item.id}
        <NoteChair
          bind:this={step}
          {set}
          p={item}
          {role}
          {toast}
          meeting={{ blocked, done, busy: sending, sending: (on) => (sending = on), go: (id) => void goTo(id) }}
        />
      {/key}
      {#if item.state !== "open"}
        <p class="meta">#{item.id} is {item.state === "withdrawn" ? "withdrawn" : "closed"}.</p>
      {/if}
    {/if}
    {#if $writeRecovery !== null && !step?.awaitingRecord()}<RecoveryBar />{/if}
    <div class="toolbar">
      {#if item}
        <button type="button" class="btn is-plain" disabled={off || at === 0} onclick={() => void goTo(m.items[at - 1]!)}>
          Previous item
        </button>
      {/if}
      {#if item || left.length}
        <button type="button" class="btn" disabled={off || (left.length === 1 && left[0] === item?.id)} onclick={() => void next()}>
          Next item
        </button>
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
  .agenda {
    flex: 1 1 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .agenda .btn {
    justify-content: flex-start;
    width: 100%;
    text-align: left;
  }
  .agenda [aria-current] {
    font-weight: 600;
  }
</style>
