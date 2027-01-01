<script module lang="ts">
  // The list last copied: it outlives the screen, so reading the report and coming back does not ask again. A reload does.
  let copied = "";
  /** The line of who was present that went with it. */
  let copiedPresent = "";
  export const isCopied = (text: string) => text === copied;
</script>

<script lang="ts">
  // What the meeting recorded, for the minutes (SPEC §5): read from the record, and here until it is dismissed.
  import { onMount, tick } from "svelte";
  import { fmtDate } from "../core/format";
  import { minutesOf, minutesText, outsideOn, type Meeting } from "../core/meeting";
  import { hashFor } from "../core/route";
  import { session } from "../core/session";
  import type { SetSnapshot } from "../core/snapshot";
  import { day as dayNow } from "../core/state";
  import { copyLink } from "./copyLink";
  import { keepPresent, keptMeetings, MAX_PRESENT, meetingKey, presentIn, withPresent } from "./meeting";
  import { visible } from "./stripHidden";

  let {
    set,
    m,
    fresh,
    toast,
    oncopied,
    onResume,
    onDismiss,
  }: {
    set: SetSnapshot;
    m: Meeting;
    /** The meeting ended just now, so the keyboard comes here from the bar. */
    fresh: boolean;
    toast: (text: string) => void;
    oncopied: () => void;
    onResume: () => void;
    onDismiss: () => void;
  } = $props();

  const lines = $derived(minutesOf(set, m));
  const outside = $derived(outsideOn(set, m));
  // Kept with the meeting, so it goes when the list does.
  const key = $derived($session?.activityOwner ? meetingKey($session.activityOwner, set.id) : null);
  const present = $derived(key === null ? "" : presentIn($keptMeetings[key]));
  const day = $derived(m.day === $dayNow ? "today" : `on ${fmtDate(m.day ?? "")}`);
  let failed = $state(false);
  /** Dismiss was pressed on a list not copied in this visit: it asks first. */
  let asked = $state(false);
  let closer = $state<HTMLElement>();
  let dismisser = $state<HTMLElement>();
  let heading = $state<HTMLElement>();
  onMount(() => {
    if (fresh) heading?.focus();
  });
  async function copy() {
    const [text, line] = [minutesText(set, m), present];
    failed = !(await copyLink(withPresent(text, line)));
    if (failed) return;
    [copied, copiedPresent] = [text, line];
    toast("Copied.");
    oncopied();
    asked = false;
  }
  async function dismiss() {
    if (!(lines.length || present.trim()) || (isCopied(minutesText(set, m)) && copiedPresent === present)) return onDismiss();
    asked = true;
    await tick();
    closer?.focus();
  }
  async function keep() {
    asked = false;
    await tick();
    dismisser?.focus();
  }
</script>

<section class="minutes no-print" aria-labelledby="minutes-heading">
  <h2 id="minutes-heading" tabindex="-1" bind:this={heading}>
    For the minutes{m.day ? `, ${fmtDate(m.day)}` : ""}: {lines.length} recorded at this meeting
  </h2>
  {#if key !== null}
    <label class="field">
      <span>Present, and who took the chair <span class="meta">(copied with the minutes, not saved to the record)</span></span>
      <input
        type="text"
        maxlength={MAX_PRESENT}
        autocomplete="off"
        value={present}
        oninput={(e) => {
          keepPresent(key, visible(e.currentTarget));
          copied = ""; // what was copied is older than what is typed, also for a start that asks
        }}
      />
    </label>
  {/if}
  {#if lines.length}
    <ul>
      {#each lines as line, i (i)}<li>{line}</li>{/each}
    </ul>
  {:else}<p>Nothing was recorded at this meeting.</p>{/if}
  {#if outside}
    <p class="meta">
      {outside}
      {outside === 1 ? "result was" : "results were"} dated {day} and recorded outside the meeting and {outside === 1 ? "is" : "are"} not listed.
    </p>
  {/if}
  {#if failed}<p class="notice" role="alert">Could not copy. Select the list and copy it.</p>{/if}
  {#if asked}
    <p role="alert">Close the minutes without copying them?</p>
    <div class="toolbar">
      <button type="button" class="btn" bind:this={closer} onclick={onDismiss}>Close the minutes</button>
      <button type="button" class="btn is-plain" onclick={() => void keep()}>Go back</button>
    </div>
  {/if}
  <div class="toolbar">
    {#if lines.length || present.trim()}<button type="button" class="btn" onclick={() => void copy()}>Copy for the minutes</button>{/if}
    <button type="button" class="btn is-plain" onclick={onResume}>Resume meeting</button>
    <button type="button" class="btn is-plain" bind:this={dismisser} onclick={() => void dismiss()}>Dismiss</button>
    <a class="btn is-plain" href={hashFor({ kind: "reports", set: set.id })}>Open the report</a>
  </div>
</section>

<style>
  .minutes {
    max-width: var(--measure);
    margin-block: var(--s-4);
    padding-block: var(--s-3);
    border-block: 1px solid var(--line);
  }
  .minutes h2 {
    margin: 0;
    font-size: var(--t-body);
  }
</style>
