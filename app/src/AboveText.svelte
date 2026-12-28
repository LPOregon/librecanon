<script lang="ts">
  // The lines above the text (SPEC §9): what someone else put to this person, and what changed since they last looked.
  import { tick, type Snippet } from "svelte";
  import { loadCommittee } from "../core/client";
  import { ownParent } from "../core/edit/draft";
  import { fmtDate } from "../core/format";
  import type { SuggestionActivity } from "../core/passageClient";
  import type { IdeaSummary } from "../core/passageIdeas";
  import { changesIn, otherDocument } from "../core/docLabel";
  import { activityChanged, markActivity, markIdeaMention, markVisit, readActivity, readIdeaMentions } from "../core/proposalActivity";
  import { heldOver } from "../core/proposalView";
  import { hashFor } from "../core/route";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { assignmentLine, assignmentOf, waitingFor, withdrawalLine, type Waiting } from "../core/waiting";

  let {
    set,
    who,
    ideas,
    suggestions,
    unchecked,
    ideasRead,
    owner,
    updated,
    reach,
    docId,
    children,
  }: {
    set: SetSnapshot;
    who: { name: string; role: string };
    ideas: readonly IdeaSummary[];
    /** Suggested wording on open proposals; undefined until it is read. */
    suggestions: ReadonlyMap<number, readonly SuggestionActivity[]> | undefined;
    /** That read failed. */
    unchecked: boolean;
    /** The adopted-text comments of this document have been read. */
    ideasRead: boolean;
    /** Whose "seen" marks these are; undefined until known. */
    owner: string | undefined;
    updated: readonly SnapProposal[];
    /** Opens the item's note or card on this page; false when it is not on it, and the link then goes to its record. */
    reach: (at: { proposal: string; comment?: number; amendment?: string } | { ideaId: string }) => boolean;
    /** The document shown: a line about another one says which. */
    docId: string;
    /** A further list, sharing the two lists' label column. */
    children?: Snippet;
  } = $props();

  // The roster tells "@Ann Lee" from "@Ann", and a member's own unfiled wording from wording the chair must file. Not read otherwise.
  const setId = $derived(set.id);
  const named = $derived(set.proposals.some((p) => p.comments.some((c) => c.body.includes("@"))));
  const unfiled = $derived(
    who.role === "chair" && ideas.some((i) => i.changes?.length && !i.filed && !i.resolvedAt && i.author !== who.name),
  );
  const needed = $derived(named || unfiled);
  let people = $state.raw<readonly { name: string; role: string }[] | null>(null);
  /** Without the roster "@Ann Lee" would read as naming Ann, and a member's wording as the chair's to file: neither is shown. */
  let unread = $state(false);
  $effect(() => {
    void who.name;
    people = null;
    unread = false;
    if (!needed) return;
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
    if (!owner || (needed && !people)) return null;
    const seen = {
      mentions: (number: number) => readActivity(owner, set.id, number).mentions,
      ideas: readIdeaMentions(owner, set.id),
    };
    const rows = [...(suggestions ?? [])].flatMap(([number, list]) => list.map(({ id, ...row }) => ({ ...row, number, suggestionId: id })));
    const left = (number: number) => readActivity(owner, set.id, number).left;
    const today = new Date().toLocaleDateString("en-CA");
    const all = waitingFor(set, who, people ?? [], ideas, seen, today, rows, left);
    return unread ? all.filter((w) => w.kind !== "mention" && w.kind !== "unfiled") : all;
  });

  /** A withdrawal named above is not listed again under "Since your last visit". */
  const covers = (w: Waiting, p: SnapProposal) =>
    (w.kind === "suggestion-gone" && w.proposal === p.id) || (w.kind === "amendment-gone" && (w.proposal === p.id || w.parent === p.id));
  const news = $derived(updated.filter((p) => !waiting?.some((w) => covers(w, p))));
  const proposalOf = (id: string) => set.proposals.find((p) => p.id === id)!;
  const elsewhere = (id: string) => otherDocument(set.config.documents, changesIn(proposalOf(id)), docId);
  const label = (w: Waiting): string => {
    if (w.kind === "mention") return `${w.by} named you in a comment on #${w.proposal}`;
    if (w.kind === "idea-mention") return `${w.by} named you in a comment on “${w.title}”`;
    if (w.kind === "unfiled") return `${w.by} suggested wording for “${w.title}”`;
    const p = proposalOf(w.proposal);
    if (w.kind === "suggestion")
      return `${w.by === who.name ? "You" : w.by} suggested a change to ${p.author === who.name ? "your " : ""}#${p.id}`;
    // The row does not say who declined: the author or the chair could have.
    if (w.kind === "declined") return `Your suggestion on #${p.id} was declined`;
    if (w.kind === "filed") return `Your idea was filed as #${p.id}`;
    if (w.kind === "amendment-gone") return `Your amendment #${p.id} was withdrawn with #${w.parent}`;
    if (w.kind === "suggestion-gone") return `#${p.id} was withdrawn with your suggestion on it`;
    if (w.kind === "vote-open") return `#${p.id}: the vote is open`;
    if (w.kind === "held-over-due") return `#${p.id} was held over to ${fmtDate(heldOver(set, p)!.to)}`;
    return `#${p.id} is adopted and not yet folded into #${ownParent(set, p)?.id}`;
  };
  const hrefOf = (w: Waiting): string =>
    "ideaId" in w
      ? hashFor({ kind: "idea", set: set.id, ideaId: w.ideaId })
      : hashFor({
          kind: "proposal",
          set: set.id,
          id: w.proposal,
          ...(w.kind === "mention" && { activity: "comments" as const }),
          ...(("suggestionId" in w || w.kind === "suggestion-gone") && { activity: "suggestions" as const }),
        });
  /** The proposal whose note holds this one's row: the top of its chain. */
  const topOf = (p: SnapProposal): SnapProposal => {
    const parent = ownParent(set, p);
    return parent ? topOf(parent) : p;
  };
  const targetOf = (w: Waiting): Parameters<typeof reach>[0] => {
    if ("ideaId" in w) return { ideaId: w.ideaId };
    if (w.kind === "mention") return { proposal: w.proposal, comment: w.comment };
    const top = topOf(proposalOf(w.proposal)).id;
    const inNote = w.kind === "vote-open" || w.kind === "held-over-due" || w.kind === "not-folded";
    return inNote && top !== w.proposal ? { proposal: top, amendment: w.proposal } : { proposal: w.proposal };
  };
  const keyOf = (w: Waiting) =>
    `${w.kind}:${"ideaId" in w ? w.ideaId : w.proposal}:${"comment" in w ? w.comment : "suggestionId" in w ? w.suggestionId : ""}`;
  let group = $state<HTMLElement>();
  /** Everything the list is made from has been read, so an empty one can say so. */
  const checked = $derived(!!suggestions && ideasRead && !unread && !unchecked);
  /** The last Done leaves a line to say so, and to hold the focus. */
  let cleared = $state(false);
  /** Past five, four show and the rest fold: the text comes first, and a fold never holds a single line. An opened fold is that set's. */
  let unfolded = $state<Record<"waiting" | "updated", string | undefined>>({ waiting: undefined, updated: undefined });
  const folded = (list: readonly unknown[], which: "waiting" | "updated", at: number) =>
    at >= 4 && list.length > 5 && unfolded[which] !== set.id;
  const dones = () => [...(group?.querySelectorAll<HTMLElement>("li:not([hidden]) > [data-done]") ?? [])];
  const dismissable = ["mention", "idea-mention", "declined", "filed", "amendment-gone", "suggestion-gone"] as const;
  type Dismissable = Extract<Waiting, { kind: (typeof dismissable)[number] }>;
  const canDone = (w: Waiting): w is Dismissable => (dismissable as readonly string[]).includes(w.kind);
  /** For a line that only tells, or a mention that needs no answer (a comment there clears it by itself). */
  async function finish(w: Dismissable, button: HTMLButtonElement) {
    const at = dones().indexOf(button);
    // Or the news of it would come back below once this line is gone.
    updated.filter((p) => covers(w, p)).forEach((p) => markVisit(owner, set.id, p));
    if (w.kind === "idea-mention") markIdeaMention(owner, set.id, w.ideaId, w.at);
    else {
      const number = proposalOf(w.proposal).number;
      if (w.kind === "mention") markActivity(owner, set.id, number, "mentions", [w.comment]);
      // For a declined one, the same mark as Leave it on the suggestion itself: read, and not taken further.
      else {
        const mark = w.kind === "declined" ? w.suggestionId : w.kind === "filed" ? "filed" : w.event;
        markActivity(owner, set.id, number, "left", [mark]);
      }
    }
    // The pressed button leaves with its line: the next Done takes the focus, or the group once none is left.
    cleared = true;
    await tick();
    const left = dones();
    (left[at] ?? left.at(-1) ?? group)?.focus();
  }
  async function seenAll() {
    news.forEach((p) => markVisit(owner, set.id, p));
    // The list leaves with its button, and nothing near it is sure to stay.
    await tick();
    document.getElementById("content")?.focus({ preventScroll: true });
  }
  function follow(event: MouseEvent, at: Parameters<typeof reach>[0]) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (reach(at)) event.preventDefault();
  }
</script>

{#snippet fold(count: number, which: "waiting" | "updated")}
  {@const open = unfolded[which] === set.id}
  <li class="above-action">
    <button type="button" class="btn is-plain" aria-expanded={open} onclick={() => (unfolded[which] = open ? undefined : set.id)}>
      {open ? "Show fewer" : `${count} more`}
    </button>
  </li>
{/snippet}

<div class="above no-print">
  {#if waiting && (waiting.length > 0 || checked || unread || unchecked || cleared)}
    <div role="group" aria-label="Waiting for you" tabindex="-1" bind:this={group}>
      <span class="meta">Waiting for you</span>
      <ul class="above-rows">
        {#each waiting as w, i (keyOf(w))}
          {@const other = "proposal" in w ? elsewhere(w.proposal) : undefined}
          {#if i === 4 && waiting.length > 5}{@render fold(waiting.length - 4, "waiting")}{/if}
          <li class="waiting-line" hidden={folded(waiting, "waiting", i)}>
            <span>
              <a href={hrefOf(w)} onclick={(e) => follow(e, targetOf(w))}>{label(w)}</a>
              {#if other}<span class="meta">· {other}</span>{/if}
            </span>
            {#if canDone(w)}
              <button
                type="button"
                class="btn is-plain"
                data-done
                aria-label={`Done: ${label(w)}`}
                onclick={(e) => void finish(w, e.currentTarget)}
              >
                Done
              </button>
            {/if}
          </li>
        {:else}
          <!-- Not everything read yet: the line cannot say nothing is waiting, only that the press landed. -->
          {#if checked}<li class="meta">
              Nothing is waiting for you{set.documents.length > 1 ? " in this document" : ""}.
            </li>{:else if cleared && !unread && !unchecked}<li class="meta">Done.</li>{/if}
        {/each}
        {#if unread}<li class="meta">
            Couldn’t check {[named && "who is named in comments", unfiled && "whose wording is waiting to be filed"]
              .filter(Boolean)
              .join(" or ")}. Reload to try again.
          </li>{/if}
        {#if unchecked}<li class="meta">Couldn’t check for suggested wording. Reload to try again.</li>{/if}
      </ul>
    </div>
  {/if}
  {#if news.length}
    <div role="group" aria-label="Since your last visit">
      <span class="meta">Since your last visit</span>
      <ul class="above-rows">
        {#each news as p, i (p.id)}
          {#if i === 4 && news.length > 5}{@render fold(news.length - 4, "updated")}{/if}
          {@const given = assignmentOf(p, who, readActivity(owner, set.id, p.number))}
          <li class="waiting-line" hidden={folded(news, "updated", i)}>
            <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })} onclick={(e) => follow(e, { proposal: p.id })}>
              {#if p.state === "withdrawn"}
                {withdrawalLine(p)}
              {:else if given}
                {assignmentLine(p, given.by)}
              {:else}
                #{p.id}
                {p.title}
              {/if}
            </a>
          </li>
        {/each}
        <li class="above-action">
          <button type="button" class="btn is-plain" onclick={() => void seenAll()}>Mark all as seen</button>
        </li>
      </ul>
    </div>
  {/if}
  {@render children?.()}
</div>
