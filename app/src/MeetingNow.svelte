<!-- Which item the chair's meeting has before the committee, for the set's people (SPEC §5, §20). -->
<script lang="ts">
  import { loadMeetingItem } from "../core/client";
  import { noteOf } from "../core/edit/inline";
  import { readMeeting } from "../core/meeting";
  import { hashFor } from "../core/route";
  import { session } from "../core/session";
  import { isWorkerSnapshot, type SetSnapshot } from "../core/snapshot";
  import { readPassively, snapshot } from "../core/state";
  import { followMeeting, keptMeetings, meetingKey, meetingSent } from "./meeting";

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
  const href = $derived.by(() => {
    if (!p) return "";
    const noted = noteOf(set, p.id);
    if (!noted) return hashFor({ kind: "proposal", set: id, id: p.id });
    return hashFor({ kind: "text", set: id, note: noted.note, ...(noted.doc !== set.documents[0]!.id && { doc: noted.doc }) });
  });
</script>

<div role="status">
  {#if asks && p}
    <p class="notice is-info no-print">
      <span>Before the committee now: <a {href}>#{p.id} {p.title}</a></span>
    </p>
  {/if}
</div>

<style>
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
