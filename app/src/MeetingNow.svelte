<!-- Which item the chair's meeting has before the committee, for the set's people (SPEC §5, §20): the last row of the top bar, on every screen of the set. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { loadMeetingItem } from "../core/client";
  import { readMeeting } from "../core/meeting";
  import { decidedOn, itemRoute } from "../core/meetingLine";
  import { meetingOn } from "../core/passageUpdates";
  import { hashFor } from "../core/route";
  import { session } from "../core/session";
  import { isWorkerSnapshot, type SetSnapshot } from "../core/snapshot";
  import { DECIDED, LIST_VIEW, patchListView, readPassively, remembered, snapshot } from "../core/state";
  import { followMeeting, itemNow, keptMeetings, meetingKey, meetingSent } from "./meeting";

  let { set }: { set: SetSnapshot } = $props();

  const EVERY = 30_000;
  // A refresh of the record hands over a new set: only another id starts again.
  const id = $derived(set.id);
  const role = $derived($session?.roles[id]);
  // The browser running the meeting has its bar; it asks nothing.
  const key = $derived(role === "chair" && $session?.activityOwner ? meetingKey($session.activityOwner, id) : null);
  $effect(() => (key === null ? undefined : followMeeting(key)));
  const kept = $derived(key === null ? null : readMeeting($keptMeetings[key] ?? null, set, role));
  const own = $derived(kept !== null && kept.until === undefined);
  const asks = $derived(!!$session && ($session.admin || role !== undefined) && isWorkerSnapshot($snapshot) && !own);

  let item = $state<string | null>(null);
  $effect(() => {
    if (!asks) return;
    const of = id;
    let alive = true;
    let last: string | null = null;
    let asked = 0;
    let failed = 0;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const mine = ++asked;
      await meetingSent();
      const found = await loadMeetingItem(of).catch(() => undefined);
      if (!alive || mine !== asked) return;
      if (found === undefined) {
        // A failed read waits for the next; after three the line is too old to show.
        if (++failed >= 3) item = null;
        return;
      }
      failed = 0;
      item = found;
      // The item moved on: what was just decided is in the record.
      // Read too while the held record lacks the item, so one failed read does not hide it.
      if (found !== last || (found !== null && !set.proposals.some((x) => x.id === found)))
        void readPassively(undefined, () => alive).catch(() => {});
      last = found;
    };
    void ask();
    const timer = setInterval(() => void ask(), EVERY);
    document.addEventListener("visibilitychange", ask);
    return () => {
      alive = false;
      item = null;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  });

  // Only an item the held record has is shown.
  const p = $derived(set.proposals.find((x) => x.id === item));
  const href = $derived(p ? hashFor(itemRoute(set, p.id)) : "");
  const shown = $derived(asks && !!p);
  const decided = $derived(shown ? decidedOn(set, new Date().toLocaleDateString("en-CA")) : 0);

  // The chair's own page marks the item too, and keeps the same pace: another chair or an author may be at work on it.
  const current = $derived(own ? (kept?.cur ?? null) : shown ? item : null);
  $effect(() => itemNow.set(current === null ? null : { set: id, item: current }));
  $effect(() => meetingOn(own || current !== null));
  onMount(() => () => {
    itemNow.set(null);
    meetingOn(false);
  });

  // The row's height: on a phone only this row of the top bar stays in view.
  let height = $state(0);
  $effect(() => {
    document.documentElement.style.setProperty("--now-h", `${height}px`);
  });
  onMount(() => () => document.documentElement.style.removeProperty("--now-h"));

  // Followed again, the link changes no address, so no screen opens and takes the keyboard there.
  const again = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || window.location.hash !== href) return;
    e.preventDefault();
    const note = p && document.querySelector<HTMLElement>(`#content .margin-card[data-proposal-id="${CSS.escape(p.id)}"] .note-head`);
    const at = note ?? document.querySelector<HTMLElement>("#content h1");
    if (!at) return;
    if (at !== note) at.tabIndex = -1;
    at.focus();
  };
</script>

<div aria-live="polite" class="now no-print" class:is-on={shown} bind:offsetHeight={height}>
  {#if shown && p}
    <p>
      <span class="what">Before the committee now: <a {href} onclick={again}>#{p.id} {p.title}</a></span>
      {#if decided}
        <a
          href={hashFor({ kind: "set", set: id, ...($remembered[id] && { sel: $remembered[id] }) })}
          onclick={() => patchListView(id, { ...LIST_VIEW, cycle: undefined, filter: DECIDED })}
        >
          Decided today: {decided}
        </a>
      {/if}
    </p>
  {/if}
</div>

<style>
  /* Always there, so that a screen reader hears it fill; out of the bar's rows while it is empty. */
  .now {
    position: absolute;
  }
  .now.is-on {
    position: static;
    flex: 1 0 100%;
    min-width: 0;
    padding-block: var(--s-2);
    border-top: 1px solid var(--line);
    font-size: var(--t-small);
  }
  p {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1) var(--s-4);
    margin: 0;
  }
  /* Two lines at most: a very long title must not take the screen. The item's own page has the whole of it. */
  .what {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  @media (width >= 48rem) {
    /* The row above keeps the height it has without this one. */
    :global(.app-bar:has(> .now.is-on) > .nav) {
      min-height: var(--bar-min-h);
    }
  }
  /* A phone's top bar scrolls away; this row of it stays, and what sticks to the top stands under it. */
  @media (width < 48rem) {
    :global(.app-bar:has(> .now.is-on)) {
      position: sticky;
      top: calc(var(--now-h, 0px) - var(--bar-h));
    }
    :global(html:has(.app-bar > .now.is-on) :is(.group-head, .sticky-tools, .editor-in-place .editor-context)) {
      top: var(--now-h, 0px);
    }
  }
</style>
