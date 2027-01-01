<!-- "Start meeting" where the bar is not (SPEC §5): on the list, and on a proposal's page, where it starts on that item. For the set's chair, while
     this browser runs none. It keeps what Text's own button keeps: a change not sent, and a list for the minutes not copied. -->
<script lang="ts">
  import { tick } from "svelte";
  import { today } from "../core/format";
  import { minutesOf, minutesText, readMeeting } from "../core/meeting";
  import { hashFor, type Route } from "../core/route";
  import { session } from "../core/session";
  import type { SetSnapshot } from "../core/snapshot";
  import { hiddenChanges, navigate, refreshSnapshot, textDraft, writeRecovery } from "../core/state";
  import { followMeeting, keepMeeting, keptMeetings, meetingKey, newMeeting, presentIn } from "./meeting";
  import { isCopied } from "./MeetingMinutes.svelte";
  import { isDirty } from "./textDraft";

  let { set, item }: { set: SetSnapshot; item?: string } = $props();

  const role = $derived($session?.roles[set.id]);
  const key = $derived(role === "chair" && $session?.activityOwner ? meetingKey($session.activityOwner, set.id) : null);
  $effect(() => (key === null ? undefined : followMeeting(key)));
  const kept = $derived(key === null ? null : readMeeting($keptMeetings[key] ?? null, set, role));
  const runs = $derived(kept !== null && kept.until === undefined);
  const text = $derived<Route>({ kind: "text", set: set.id });

  let stopped = $state<"list" | "draft" | null>(null);
  let why = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();
  let starting = $state(false);
  const stop = async (at: "list" | "draft") => {
    stopped = at;
    await tick();
    why?.focus();
  };
  async function start(cleared = false) {
    if (starting) return;
    if (textDraft.get() && isDirty(textDraft.get()!)) return stop("draft");
    // Another tab may have begun one after this page was read.
    starting = true;
    await refreshSnapshot().catch(() => {});
    await tick();
    starting = false;
    if (key === null) return;
    if (!runs) {
      const uncopied = kept && (minutesOf(set, kept).length || presentIn($keptMeetings[key]).trim()) && !isCopied(minutesText(set, kept));
      if (uncopied && !cleared) return stop("list");
      textDraft.set(null);
      hiddenChanges.set({ ...hiddenChanges.get(), [set.id]: [] });
      keepMeeting(key, newMeeting(set, today(), item));
    }
    stopped = null;
    navigate(text);
  }
  const back = async () => {
    stopped = null;
    await tick();
    button?.focus();
  };
</script>

{#if key !== null && !runs}
  {#if stopped === null}
    <button type="button" class="btn" disabled={starting || $writeRecovery !== null} onclick={() => void start()} bind:this={button}>
      {item === undefined ? "Start meeting" : "Start meeting on this item"}
    </button>
  {:else}
    <p role="alert" class="toolbar" tabindex="-1" bind:this={why}>
      {#if stopped === "list"}
        The list for the minutes has not been copied. Starting a meeting clears it.
        <button type="button" class="btn" disabled={starting || $writeRecovery !== null} onclick={() => void start(true)}>
          Start the meeting
        </button>
      {:else}
        A change you typed in the text is not sent. Propose or discard it first.
        <a href={hashFor(text)}>Open the text</a>
      {/if}
      <button type="button" class="btn is-plain" onclick={() => void back()}>Go back</button>
    </p>
  {/if}
{/if}
