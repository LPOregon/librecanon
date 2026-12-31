<script lang="ts">
  // The lines above the text (SPEC §9): what someone else put to this person, and what changed since they last looked.
  import { tick, type Snippet } from "svelte";
  import { loadCommittee } from "../core/client";
  import { ownParent } from "../core/edit/draft";
  import { coversNews, markAllNews, markNews, markSeen, newsFor, type News } from "../core/news";
  import type { PrivateActivity } from "../core/passageClient";
  import type { IdeaSummary } from "../core/passageIdeas";
  import { changesIn, otherDocument } from "../core/docLabel";
  import { activityChanged, markActivity, markIdeaMention, readActivity, readIdeaMentions, readSetMarks } from "../core/proposalActivity";
  import { DOT } from "../core/format";
  import { hashFor } from "../core/route";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { LIST_VIEW, NEXT_CALL, patchListView } from "../core/state";
  import { waitingLine, waitingRows, type WaitingRow } from "../core/waiting";

  let {
    set,
    who,
    ideas,
    activity,
    unchecked,
    ideasRead,
    owner,
    reach,
    onUpdate,
    busy,
    docId,
    children,
  }: {
    set: SetSnapshot;
    who: { name: string; role: string };
    /** The document's adopted-text comments, placed on today's text where they can be. */
    ideas: readonly IdeaSummary[];
    /** Suggested wording on open proposals and what else only this reader is told; undefined until it is read. */
    activity: PrivateActivity | undefined;
    /** That read failed. */
    unchecked: boolean;
    /** The adopted-text comments of this document have been read. */
    ideasRead: boolean;
    /** Whose "seen" marks these are; undefined until known. */
    owner: string | undefined;
    /** Opens the item's note or card on this page; false when it is not on it, and the link then goes to its record. */
    reach: (at: { proposal: string; comment?: number; amendment?: string } | { ideaId: string }) => boolean;
    /** Brings the reader's own proposal onto the current text. */
    onUpdate: (p: SnapProposal) => void;
    /** A write is under way, so Update waits. */
    busy: boolean;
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

  const suggestions = $derived(activity?.byNumber);
  const waiting = $derived.by(() => {
    void $activityChanged;
    if (!owner || (needed && !people)) return null;
    const all = waitingRows(set, who, {
      people: people ?? [],
      ideas,
      seen: { mentions: (number) => readActivity(owner, set.id, number).mentions, ideas: readIdeaMentions(owner, set.id) },
      today: new Date().toLocaleDateString("en-CA"),
      suggestions: [...(suggestions ?? [])].flatMap(([number, list]) =>
        list.map(({ id, ...row }) => ({ ...row, number, suggestionId: id })),
      ),
      left: (number) => readActivity(owner, set.id, number).left,
      // What only the Worker can tell: `authorless`, `ownComments`, `reportText`, `reportTextDeclined`.
      ...activity,
    });
    return unread ? all.filter((w) => w.kind !== "mention" && w.kind !== "unfiled") : all;
  });

  const news = $derived.by(() => {
    void $activityChanged;
    if (!owner) return [];
    return newsFor(set, docId, who, {
      seenOf: (number) => readActivity(owner, set.id, number),
      marks: readSetMarks(owner, set.id),
      seenIdeas: readIdeaMentions(owner, set.id),
      ideas: ideasRead ? ideas : [],
      suggestedOn: new Set([...(suggestions ?? [])].filter(([, list]) => list.some((x) => x.mine)).map(([number]) => number)),
      waiting: waiting ?? [],
    });
  });
  const proposalOf = (id: string) => set.proposals.find((p) => p.id === id)!;
  const elsewhere = (id: string) => otherDocument(set.config.documents, changesIn(proposalOf(id)), docId);
  const label = (w: WaitingRow): string => waitingLine(set, who, w);
  const hrefOf = (w: WaitingRow): string => {
    if (w.kind === "due") return hashFor({ kind: "set", set: set.id });
    if ("ideaId" in w) return hashFor({ kind: "idea", set: set.id, ideaId: w.ideaId });
    return hashFor({
      kind: "proposal",
      set: set.id,
      id: w.proposal,
      ...(w.kind === "mention" && { activity: "comments" as const }),
      ...((w.kind === "report-text" || w.kind === "report-declined") && { activity: "explanation" as const }),
      ...(("suggestionId" in w || w.kind === "suggestion-gone") && { activity: "suggestions" as const }),
    });
  };
  /** The proposal whose note holds this one's row: the top of its chain. */
  const topOf = (p: SnapProposal): SnapProposal => {
    const parent = ownParent(set, p);
    return parent ? topOf(parent) : p;
  };
  const targetOf = (w: Exclude<WaitingRow, { kind: "due" }>): Parameters<typeof reach>[0] => {
    if ("ideaId" in w) return { ideaId: w.ideaId };
    if (w.kind === "mention") return { proposal: w.proposal, comment: w.comment };
    const top = topOf(proposalOf(w.proposal)).id;
    const inNote = w.kind === "vote-open" || w.kind === "held-over-due" || w.kind === "not-folded";
    return inNote && top !== w.proposal ? { proposal: top, amendment: w.proposal } : { proposal: w.proposal };
  };
  const keyOf = (w: WaitingRow) =>
    `${w.kind}:${"ideaId" in w ? w.ideaId : "proposal" in w ? w.proposal : ""}:${"comment" in w ? w.comment : "suggestionId" in w ? w.suggestionId : ""}`;
  let group = $state<HTMLElement>();
  /** Everything the list is made from has been read. */
  const checked = $derived(!!suggestions && ideasRead && !unread && !unchecked);
  /** Whose list this visit is about. */
  const visit = $derived(`${owner} ${set.id} ${docId}`);
  /** At rest an empty list is not drawn (SPEC §9). One the person has just emptied says so for the visit, and holds the focus. */
  let cleared = $state<string>();
  /** Past five, four show and the rest fold: the text comes first, and a fold never holds a single line. An opened fold is that set's. */
  let unfolded = $state<Record<"waiting" | "updated", string | undefined>>({ waiting: undefined, updated: undefined });
  const folded = (list: readonly unknown[], which: "waiting" | "updated", at: number) =>
    at >= 4 && list.length > 5 && unfolded[which] !== set.id;
  const dones = () => [...(group?.querySelectorAll<HTMLElement>("li:not([hidden]) > [data-done]") ?? [])];
  const dismissable = [
    "mention",
    "idea-mention",
    "declined",
    "filed",
    "amendment-gone",
    "suggestion-gone",
    "comment",
    "report-declined",
  ] as const;
  type Dismissable = Extract<WaitingRow, { kind: (typeof dismissable)[number] }>;
  const canDone = (w: WaitingRow): w is Dismissable => (dismissable as readonly string[]).includes(w.kind);
  /** For a line that only tells, or a mention that needs no answer (a comment there clears it by itself). */
  async function finish(w: Dismissable, button: HTMLButtonElement) {
    const at = dones().indexOf(button);
    // Or the news of it would come back below once this line is gone.
    set.proposals.filter((p) => coversNews(w, p)).forEach((p) => markSeen(owner, set, p));
    if ("ideaId" in w) markIdeaMention(owner, set.id, w.ideaId, w.at);
    else {
      const number = proposalOf(w.proposal).number;
      if (w.kind === "mention") markActivity(owner, set.id, number, "mentions", [w.comment]);
      // For a declined one, the same mark as Leave it on the suggestion itself: read, and not taken further.
      else if (w.kind === "report-declined") markActivity(owner, set.id, number, "left", w.ids);
      else {
        const mark = w.kind === "declined" ? w.suggestionId : w.kind === "filed" ? "filed" : w.event;
        markActivity(owner, set.id, number, "left", [mark]);
      }
    }
    // The pressed button leaves with its line: the next Done takes the focus, or the group once none is left.
    // Said before the page is redrawn, or the group would go with its last line.
    if (!waiting?.length) cleared = visit;
    await tick();
    const left = dones();
    (left[at] ?? left.at(-1) ?? group)?.focus();
  }
  async function seenAll() {
    const had = !!waiting?.length;
    markAllNews(owner, set, news);
    if (had && !waiting?.length) cleared = visit;
    // The list leaves with its button, and nothing near it is sure to stay.
    await tick();
    document.getElementById("content")?.focus({ preventScroll: true });
  }
  const elsewhereToo = (event: MouseEvent) => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  function follow(event: MouseEvent, at: Parameters<typeof reach>[0]) {
    if (elsewhereToo(event)) return;
    if (reach(at)) event.preventDefault();
  }
  function followRow(event: MouseEvent, w: WaitingRow) {
    if (w.kind === "due") return void (elsewhereToo(event) || patchListView(set.id, { ...LIST_VIEW, filter: NEXT_CALL }));
    // Edit, Assign and the Report explanation are on the proposal's own page, not in its note.
    if (
      w.kind !== "earlier-text" &&
      w.kind !== "no-longer-fits" &&
      w.kind !== "no-author" &&
      w.kind !== "report-text" &&
      w.kind !== "report-declined"
    )
      follow(event, targetOf(w));
  }
  const newsHref = (n: News): string => {
    if (n.kind === "proposal") return hashFor({ kind: "proposal", set: set.id, id: n.p.id });
    if (n.kind === "comment") return hashFor({ kind: "idea", set: set.id, ideaId: n.ideaId });
    if (n.kind === "text") return hashFor({ kind: "changes", set: set.id, doc: n.docId });
    return hashFor({ kind: "set", set: set.id });
  };
  function followNews(event: MouseEvent, n: News) {
    if (n.kind === "proposal") follow(event, { proposal: n.p.id });
    else if (n.kind === "comment") follow(event, { ideaId: n.ideaId });
    else if (n.kind === "closed" && !elsewhereToo(event)) patchListView(set.id, { ...LIST_VIEW, cycle: n.cycle });
    // Once the press has done its work: the line goes with its mark.
    const who = owner;
    setTimeout(() => markNews(who, set, n));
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

<div class="above no-print" data-nothing-waiting={checked && waiting && !waiting.length ? "" : undefined}>
  {#if waiting && (waiting.length > 0 || unread || unchecked || cleared === visit)}
    <div role="group" aria-label="Waiting for you" tabindex="-1" bind:this={group}>
      <span class="meta">Waiting for you</span>
      <ul class="above-rows">
        {#each waiting as w, i (keyOf(w))}
          {@const other = "proposal" in w ? elsewhere(w.proposal) : undefined}
          {#if i === 4 && waiting.length > 5}{@render fold(waiting.length - 4, "waiting")}{/if}
          <li class="waiting-line" hidden={folded(waiting, "waiting", i)}>
            <span>
              <a href={hrefOf(w)} onclick={(e) => followRow(e, w)}>{label(w)}</a>{#if other}<span class="meta">
                  {DOT}{other}
                </span>{/if}
            </span>
            {#if w.kind === "earlier-text"}
              <button
                type="button"
                class="btn is-plain"
                disabled={busy}
                aria-label={`Update #${w.proposal} to the current text`}
                onclick={() => onUpdate(proposalOf(w.proposal))}
              >
                Update
              </button>
            {/if}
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
          {#if checked && cleared === visit}<li class="meta">
              Nothing is waiting for you{set.documents.length > 1 ? " in this document" : ""}.
            </li>{:else if cleared === visit && !unread && !unchecked}<li class="meta">Done.</li>{/if}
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
        {#each news as n, i (n.key)}
          {#if i === 4 && news.length > 5}{@render fold(news.length - 4, "updated")}{/if}
          <li class="waiting-line" hidden={folded(news, "updated", i)}>
            <span>
              <a href={newsHref(n)} onclick={(e) => followNews(e, n)}>{n.line}</a>{#if n.what}<span class="meta">
                  {DOT}{n.what}
                </span>{/if}
            </span>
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
