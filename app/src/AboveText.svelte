<script lang="ts">
  // The lines above the text (SPEC §9): what someone else put to this person, and what changed since they last looked.
  import { loadCommittee } from "../core/client";
  import { ownParent } from "../core/edit/draft";
  import { fmtDate } from "../core/format";
  import type { IdeaSummary } from "../core/passageIdeas";
  import { activityChanged, markVisit, readActivity, readIdeaMentions } from "../core/proposalActivity";
  import { heldOver } from "../core/proposalView";
  import { hashFor } from "../core/route";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { waitingFor, type Waiting } from "../core/waiting";

  let {
    set,
    who,
    ideas,
    owner,
    updated,
    reach,
  }: {
    set: SetSnapshot;
    who: { name: string; role: string };
    ideas: readonly IdeaSummary[];
    /** Whose "seen" marks these are; undefined until known. */
    owner: string | undefined;
    updated: readonly SnapProposal[];
    /** Opens the item's note or card on this page; false when it is not on it, and the link then goes to its record. */
    reach: (at: { proposal: string; comment?: number } | { ideaId: string }) => boolean;
  } = $props();

  // Names are needed only to tell "@Ann Lee" from "@Ann"; the roster is not read when no comment names anyone.
  const setId = $derived(set.id);
  const named = $derived(set.proposals.some((p) => p.comments.some((c) => c.body.includes("@"))));
  let people = $state.raw<readonly { name: string }[] | null>(null);
  /** Without the roster "@Ann Lee" would read as naming Ann, so no name on a proposal is shown. */
  let unread = $state(false);
  $effect(() => {
    void who.name;
    people = null;
    unread = false;
    if (!named) return;
    let live = true;
    void loadCommittee(setId).then((list) => {
      if (!live) return;
      people = list ?? [];
      unread = !list;
    });
    return () => (live = false);
  });

  const waiting = $derived.by(() => {
    void $activityChanged;
    if (!owner || (named && !people)) return null;
    const seen = {
      mentions: (number: number) => readActivity(owner, set.id, number).mentions,
      ideas: readIdeaMentions(owner, set.id),
    };
    const all = waitingFor(set, who, people ?? [], ideas, seen, new Date().toLocaleDateString("en-CA"));
    return unread ? all.filter((w) => w.kind !== "mention") : all;
  });

  const proposalOf = (id: string) => set.proposals.find((p) => p.id === id)!;
  const label = (w: Waiting): string => {
    if (w.kind === "mention") return `${w.by} named you in a comment on #${w.proposal}`;
    if (w.kind === "idea-mention") return `${w.by} named you in a comment on “${w.title}”`;
    const p = proposalOf(w.proposal);
    if (w.kind === "vote-open") return `#${p.id}: the vote is open`;
    if (w.kind === "held-over-due") return `#${p.id} was held over to ${fmtDate(heldOver(set, p)!.to)}`;
    return `#${p.id} is adopted and not yet folded into #${ownParent(set, p)?.id}`;
  };
  const hrefOf = (w: Waiting): string =>
    w.kind === "idea-mention"
      ? hashFor({ kind: "idea", set: set.id, ideaId: w.ideaId })
      : hashFor({ kind: "proposal", set: set.id, id: w.proposal, ...(w.kind === "mention" && { activity: "comments" as const }) });
  const targetOf = (w: Waiting) =>
    w.kind === "idea-mention" ? { ideaId: w.ideaId } : { proposal: w.proposal, ...(w.kind === "mention" && { comment: w.comment }) };
  function follow(event: MouseEvent, at: Parameters<typeof reach>[0]) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (reach(at)) event.preventDefault();
  }
</script>

{#if waiting}
  <div class="toolbar no-print" role="group" aria-label="Waiting for you">
    <span class="meta">Waiting for you</span>
    {#each waiting as w (`${w.kind}:${"ideaId" in w ? w.ideaId : w.proposal}:${"comment" in w ? w.comment : ""}`)}
      <a href={hrefOf(w)} onclick={(e) => follow(e, targetOf(w))}>{label(w)}</a>
    {:else}
      {#if !unread}<span class="meta">Nothing is waiting for you.</span>{/if}
    {/each}
    {#if unread}<span class="meta">Couldn’t check who is named in comments. Reload to try again.</span>{/if}
  </div>
{/if}
{#if updated.length}
  <div class="toolbar no-print" role="group" aria-label="Since your last visit">
    <span class="meta">Since your last visit</span>
    {#each updated as p (p.id)}
      <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })} onclick={(e) => follow(e, { proposal: p.id })}>#{p.id} {p.title}</a>
    {/each}
    <button type="button" class="btn is-plain" onclick={() => updated.forEach((p) => markVisit(owner, set.id, p))}>Mark all as seen</button>
  </div>
{/if}
