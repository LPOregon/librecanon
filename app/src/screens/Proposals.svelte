<script lang="ts">
  import { flushSync, onMount, tick, untrack } from "svelte";
  import {
    activityChanged,
    activityLabel,
    activityOwner,
    forgetPrivateActivity,
    changesSince,
    readActivity,
    unseenItems,
    unseenComments,
    updatedSince,
    REWORDED,
  } from "../../core/proposalActivity";
  import { markListed, recordStart } from "../../core/news";
  import { minuteDays, minutesDayText } from "../../core/meeting";
  import { itemStands } from "../../core/meetingLine";
  import { mayComment, mayPropose, session } from "../../core/session";
  import { watchPassage } from "../../core/passageUpdates";
  import { unsentList } from "../../core/unsentList";
  import { pluralWord, setUnitWords } from "../../core/edit/sections";
  import { placesLine } from "../../core/docLabel";
  import { SUGGESTED_BY } from "../../core/passageIdeas";
  import { loadSuggestionActivity, SuggestionActivityDenied } from "../../core/passageClient";
  import ProposalActivity from "./ProposalActivity.svelte";
  import UpdateAll from "./UpdateAll.svelte";
  import NewProposal from "./NewProposal.svelte";
  import Ranking from "./Ranking.svelte";
  import MeetingOrder from "./MeetingOrder.svelte";
  import ReportOrder from "./ReportOrder.svelte";
  import { conflictMap, conflictsWith, standingOf } from "../../core/report";
  import { splitlines } from "../../core/merge/merge";
  import { articlesTouched, articleToken, procedureFor, statusChipOf, subUnitOf, type Touched } from "../../core/compute";
  import { asksAdoption, isDecided, placementOf, standingDecision, voteOpen } from "../../core/decision";
  import { nextMeeting, nextMeetingText } from "../../core/nextMeeting";
  import { carriedOverWords, closedChip, closedHeading, closedRowWords } from "../../core/closedYear";
  import { passageMates, sharedPassage, sharedStanding } from "../../core/passageMates";
  import { leftSelectionWords, rivalStanding } from "../../core/listWords";
  import { hashFor } from "../../core/route";
  import DependsLine from "../DependsLine.svelte";
  import { goesWithLine, tieGroups } from "../../core/goesWith";
  import { listed as numberList } from "../../core/edit/inline";
  import { ownParent } from "../../core/edit/draft";
  import { DOT, fmtDate, fmtLocalDate, goToLine, recordHeader, unbroken } from "../../core/format";
  import { installPageRules } from "../print";
  import Markdown from "../Markdown.svelte";
  import {
    AWAITING_DECISION,
    AWAITING_PICKUP,
    DECIDED,
    GOES,
    HELD,
    LIST_VIEW,
    listViews,
    MINE,
    navigate,
    NEXT_CALL,
    patchListView,
    readPassively,
    snapshot,
    UPDATED,
    lastDoc,
    textRoute,
    day,
  } from "../../core/state";
  import { blankWords } from "../../core/redline";
  import {
    amendmentsToDecide,
    carriedFrom,
    closedWith,
    closedWording,
    differsFromRecommended,
    heldNow,
    heldOver,
    heldWords,
    inParent,
    inParentChip,
    latestRecorded,
    reportItems,
    rewordedWhen,
    statusCount,
  } from "../../core/proposalView";
  import { isNoChange, NO_CHANGE_ASK, ruleFor } from "../../core/minority";
  import {
    cycleProposals,
    cyclesOf,
    behindMark,
    competingIds,
    decidedAgainst,
    selectableIds,
    isWithdrawn,
    leftOutOfAll,
    NO_PACKAGE,
    packageIds,
    restrictTo,
    visibleProposals,
    type Selection,
  } from "../../core/select";
  import { isWorkerSnapshot, type SnapProposal, type SetSnapshot } from "../../core/snapshot";
  import { listChanges } from "../listChanges";
  import BehindBadge from "../BehindBadge.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Redline from "../Redline.svelte";
  import Icon from "../Icon.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import StartMeeting from "../StartMeeting.svelte";
  import StatusChip from "../StatusChip.svelte";
  import { itemNow } from "../meeting";
  import Toast from "../Toast.svelte";

  type TouchedDoc = { docId: string; touched: Touched[] };
  type RowItem = { p: SnapProposal; child: boolean; note?: string | undefined };

  function touchedOf(set: SetSnapshot, linesByDoc: Map<string, string[]>, p: SnapProposal): TouchedDoc[] {
    const out: TouchedDoc[] = [];
    // One its cycle closed stays where it was written for, though the text has since taken its wording in (SPEC §19).
    const closed = p.state === "closed" ? closedWording(set, p) : undefined;
    for (const doc of set.documents) {
      if (closed) {
        const own = closed.find((c) => c.docId === doc.id);
        const touched = own
          ? articlesTouched(splitlines(own.base), own.edits, subUnitOf(set.config.documents.find((c) => c.id === doc.id)?.structure))
          : [];
        if (touched.length > 0) out.push({ docId: doc.id, touched });
        continue;
      }
      // One in conflict is placed by the text it was written on (SPEC §5).
      const written = p.behind?.written?.[doc.id];
      const edits = written?.edits ?? p.edits[doc.id] ?? [];
      const touched = articlesTouched(
        written ? splitlines(written.base) : (linesByDoc.get(doc.id) ?? []),
        edits,
        subUnitOf(set.config.documents.find((c) => c.id === doc.id)?.structure),
      );
      if (touched.length > 0) out.push({ docId: doc.id, touched });
    }
    return out;
  }

  // The accepted Proposals route owns the selection (SPEC §8); every change goes through navigate().
  let { set, sel, pending }: { set: SetSnapshot; sel: Selection; pending?: boolean } = $props();
  // A set that bars minority reports lists a declared one as an ordinary proposal (SPEC §5).
  const minorityAllowed = $derived($snapshot ? ruleFor($snapshot, set).allowed : true);

  const linesByDoc = $derived.by(() => {
    const m = new Map<string, string[]>();
    for (const doc of set.documents) m.set(doc.id, splitlines(doc.base.text));
    return m;
  });
  // Suggested wording and which of it is still awaiting pickup, for people with a role in the set (a private read, SPEC §20).
  let privateActivity = $state.raw<{ who: typeof $session; setId: string; byNumber: Map<number, { id: string; open: boolean }[]> }>();
  let privateError = $state(false);
  // The read was refused: the role is gone, so a kept Awaiting pickup filter falls back (a load failure or a read still pending keeps it).
  let privateDenied = $state(false);
  let reloadActivity = $state(0);
  // Filters and search live outside the component, so reading a proposal and coming back keeps them (core/state.ts).
  const view = $derived($listViews[set.id] ?? LIST_VIEW);
  // A kept filter or cycle that the config no longer has falls back rather than listing nothing.
  const filter = $derived(
    ["all", "withdrawn", AWAITING_DECISION, DECIDED, HELD, NEXT_CALL, UPDATED].includes(view.filter) ||
      (view.filter === GOES && set.proposals.some((p) => p.goesWith)) || // the last group can have ended
      (view.filter === MINE && !!$session) || // signed out, nothing is anyone's
      (view.filter === AWAITING_PICKUP && mayComment($session, set.id) && !privateDenied)
      ? view.filter
      : "all",
  );
  const section = $derived(view.section);
  // Focusing the search box selects its text so new typing replaces it. WebKit drops that selection on the mouseup that ends the click which
  // focused the box, so that one mouseup is swallowed (a click on an already focused box still places the caret).
  let swallowMouseup = false;
  const show = (patch: Partial<typeof LIST_VIEW>) => {
    if (pending && patch.filter && patch.filter !== AWAITING_DECISION) navigate({ kind: "set", set: set.id, sel }, "replace");
    patchListView(set.id, patch);
  };
  // One cycle at a time (SPEC §11): the current one unless the reader chose an earlier one for this set.
  const cycles = $derived(cyclesOf(set));
  const cycle = $derived(view.cycle !== undefined && view.cycle !== null && cycles.includes(view.cycle) ? view.cycle : set.config.cycle);
  // A past cycle is for reading: nothing that files, selects for or reports on the current one is offered beside it.
  const past = $derived(cycle !== set.config.cycle);
  const inView = $derived(cycleProposals(set, cycle));
  const ids = $derived(sel.ids);

  const pick = (next: string[]) =>
    navigate({ kind: "set", set: set.id, sel: restrictTo(sel, next), ...(pending && { filter: "pending" as const }) }, "replace");
  // A selection naming a proposal that cannot be selected (withdrawn, decided against, closed) drops it and cleans the URL in place
  // (SPEC §5, §8); for a withdrawn one Combined says so in words.
  // What was dropped is said once, in the selection bar, until the reader next changes the selection.
  let dropped = $state<{ set: string; words: string }>();
  const left = $derived(dropped?.set === set.id ? dropped.words : "");
  const choose = (next: string[]) => {
    dropped = undefined;
    pick(next);
  };
  $effect(() => {
    const kept = selectableIds(set, sel.ids);
    if (kept.length === sel.ids.length) return;
    const words = leftSelectionWords(
      set,
      sel.ids.filter((id) => !kept.includes(id)),
    );
    untrack(() => (dropped = { set: set.id, words }));
    pick(kept);
  });
  const selectable = $derived(
    new Set(
      selectableIds(
        set,
        set.proposals.map((p) => p.id),
      ),
    ),
  );
  const toggle = (id: string) => {
    if (!selectable.has(id)) return;
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    choose(set.proposals.map((p) => p.id).filter((pid) => next.has(pid)));
  };
  const recommendedIds = $derived(packageIds(set));
  const selectPackage = () => choose(recommendedIds);
  /** The bar goes with the last of them. A press by keyboard is left on the first row that was ticked, or the search box when none is
   *  listed; a click is left alone, or the next Space would tick a row out of sight. */
  const clearSelection = async (press: MouseEvent) => {
    const was = ids;
    choose([]);
    if (press.detail !== 0) return;
    await tick();
    const box = was.map((id) => document.getElementById(`select-${id}`)).find((el) => el);
    if (box) box.focus();
    else showAndSearch({});
  };
  const hasPackage = $derived(recommendedIds.length > 0);
  let search: HTMLInputElement | undefined = $state();
  /** The box was given focus with its text selected: the reader's first click on it keeps the selection, as a first click does. */
  let handed = false;
  /** For the buttons that take themselves off the page: focus goes to the search box, not nowhere. */
  const showAndSearch = (patch: Parameters<typeof show>[0]) => {
    show(patch);
    search?.focus();
    handed = true;
  };
  const clearFilters = () => showAndSearch({ filter: "all", query: "", section: "" });
  /** The rows as drawn under "Updated"; the search and the article stay. */
  function markAllSeen() {
    const n = markListed(owner, set, shown);
    if (!n) return toaster?.show("Could not save that in this browser.");
    showAndSearch({ filter: "all" });
    toaster?.show(`${n} marked as seen.`);
  }
  // The place Reports prints as "Report item N", said on a row the saved order names.
  const itemNumbers = $derived(reportItems(set));
  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  // The instance's day, turned over by itself on a page left open.
  const onDay = $derived($day);
  // "Next meeting": the agenda a meeting started now would have, and what is held over past it.
  const meeting = $derived(nextMeeting(set, onDay, $snapshot ?? undefined));
  const laterOf = (from: SnapProposal[]) => meeting.later.filter((x) => from.includes(x.p));
  const toggleFilter = (id: string) => show({ filter: filter === id ? "all" : id });

  // Touched articles for every proposal, once per set: filters never recompute them.
  const docsById = $derived.by(() => {
    const m = new Map<string, TouchedDoc[]>();
    for (const p of set.proposals) m.set(p.id, touchedOf(set, linesByDoc, p));
    return m;
  });
  // Every article a proposal touches, in any of its documents; the first one groups it while no article is chosen.
  const keysOf = (p: SnapProposal): string[] => {
    const keys = (docsById.get(p.id) ?? []).flatMap((d) => d.touched.filter((t) => t.article).map((t) => `${d.docId}|${t.article}`));
    // An amendment that changes nothing where it stands now is listed with what it amends.
    const parent = keys.length > 0 ? undefined : set.proposals.find((q) => q.id === p.parentId);
    return keys.length > 0 ? [...new Set(keys)] : parent ? keysOf(parent) : ["—"];
  };
  const headOf = (key: string): string => {
    const [docId, token] = key.split("|") as [string, string];
    return (
      (linesByDoc.get(docId) ?? [])
        .find((l) => l.startsWith("## ") && articleToken(l) === token)
        ?.slice(3)
        .replace(/^(\S+ \S+) +[–—-] +/, "$1 · ") ?? token
    );
  };
  /** `p` and everything it goes with, by number: "#4, #7 and #9". */
  const tiedWords = (p: SnapProposal): string => {
    const group = new Set([p.id, ...(p.goesWith ?? [])]);
    return numberList(set.proposals.filter((q) => group.has(q.id)).map((q) => q.id));
  };
  // A filter key is one article ("doc|IV") or, where the set has several documents, a whole one ("doc|").
  const several = $derived(set.config.documents.length > 1);
  const withDocuments = (keys: string[]): string[] => [
    ...new Set(keys.flatMap((k) => (several && k.includes("|") ? [k.slice(0, k.indexOf("|") + 1), k] : [k]))),
  ];
  const inSection = (p: SnapProposal, key: string): boolean => withDocuments(keysOf(p)).includes(key);
  const docTitle = (key: string): string => {
    const id = key.split("|")[0]!;
    return set.config.documents.find((d) => d.id === id)?.title ?? id;
  };
  const sectionLabel = (key: string): string => {
    if (key.endsWith("|")) return `All of ${docTitle(key)}`;
    if (key === "—") return "No text changes";
    if (key === "@next") return "Next meeting";
    if (key === "@later") return "Held over to a later day";
    if (key.startsWith(GOES)) return key.slice(GOES.length + 1);
    if (key.startsWith("@")) return key === "@" ? "Decided" : `Decided ${fmtDate(key.slice(1))}`;
    const title = set.config.documents.find((d) => d.id === key.split("|")[0])?.title;
    return set.config.documents.length > 1 && title ? `${title} · ${headOf(key)}` : headOf(key);
  };
  // Every article of every document, in document order, whether or not anything is proposed for it, each document headed by its own entry.
  const sections = $derived.by(() => {
    const keys = set.documents.flatMap((doc) => [
      ...(several ? [`${doc.id}|`] : []),
      ...(linesByDoc.get(doc.id) ?? []).filter((l) => l.startsWith("## ")).map((l) => `${doc.id}|${articleToken(l)}`),
    ]);
    return [...new Set([...keys, ...inView.flatMap(keysOf)])]; // a key outside the headings (no text changes) closes the list
  });

  // Once per snapshot: filters and search never recompute the pairwise merges.
  const conflicts = $derived(conflictMap(set));
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  // What the "Showing" line counts: rows, as the "All" chip does, named by what the list holds.
  const countable = $derived(visibleProposals(inView, filter === "withdrawn" ? "withdrawn" : "all"));
  const rowsWord = $derived(countable.some((p) => p.parentId) ? "proposals and amendments" : "proposals");
  const needle = $derived(view.query.trim().replace(/^#/, "").toLowerCase());
  // A number typed in full is that proposal and its amendments, not every title or wording that happens to contain it ("AE" is not #Y).
  const exactId = $derived(needle ? countable.find((p) => p.id.toLowerCase() === needle) : undefined);
  const inTree = (p: SnapProposal, root: SnapProposal): boolean => {
    let q: SnapProposal | undefined = p;
    for (let hops = 0; q && hops <= inView.length; hops++, q = ownParent(set, q)) if (q.id === root.id) return true; // the hop bound ends a parent loop
    return false;
  };
  // Who a proposal filed for someone else came from (SPEC §9). A redacted instance serves none (§20).
  const suggestedBy = (p: SnapProposal): string => (p.origin?.startsWith(SUGGESTED_BY) ? p.origin : "");
  // Every word typed is found somewhere in the proposal, in any order.
  const matches = (p: SnapProposal): boolean => {
    const text = [
      p.id,
      p.title,
      p.author,
      suggestedBy(p),
      p.condition ?? "",
      goesWithLine(p),
      ...p.body.map((part) => part.text),
      ...Object.values(p.edits).flatMap((edits) => edits.map(([, , rep]) => rep.join("\n"))),
    ]
      .join("\n")
      .toLowerCase();
    return needle.split(/\s+/).every((word) => text.includes(word));
  };
  // The search and the article choice narrow the list and its header; the chips ignore the search (`counted`, B21).
  const searched = $derived(exactId ? inView.filter((p) => inTree(p, exactId)) : inView.filter(matches));
  const underSection = (from: SnapProposal[]) => (section === "" ? from : from.filter((p) => inSection(p, section)));
  const scoped = $derived(underSection(searched));
  const awaitingPickup = $derived(
    new Set(
      privateActivity && privateActivity.who === $session && privateActivity.setId === set.id
        ? [...privateActivity.byNumber].filter(([, list]) => list.some((s) => s.open)).map(([number]) => number)
        : [],
    ),
  );
  // What Reports counts as still to decide (nothing held over, nothing under an item already settled) and what it lists as held over.
  const standing = $derived(standingOf(set, undefined, $snapshot ?? undefined));
  const awaiting = $derived(new Set([...standing.undecided, ...standing.amendments]));
  const held = $derived(new Set(standing.held.map((h) => h.p)));
  // "All" leaves out what was decided against, but for a declared minority report, which asks the convention to adopt it and wants
  // signers, and the meeting's item while its row says so ("Before the committee now", "Just decided"), so a result makes none vanish.
  const aside = $derived(leftOutOfAll(set, (p) => minorityAllowed && asksAdoption(p)));
  const marked = $derived(
    set.proposals.find((p) => $itemNow?.set === set.id && $itemNow.item === p.id && itemStands(set, p, onDay).mark)?.id,
  );
  const inAll = (p: SnapProposal): boolean => !aside.has(p.id) || p.id === marked;
  const filtered = (f: string, from = scoped): SnapProposal[] =>
    f === AWAITING_DECISION
      ? from.filter((p) => awaiting.has(p))
      : f === AWAITING_PICKUP
        ? // Open and still in drafting: pickup is refused once the proposal is under consideration or decided (SPEC §9).
          from.filter((p) => p.state === "open" && !p.locked && p.behind?.result !== "empty" && awaitingPickup.has(p.number))
        : f === MINE
          ? from.filter((p) => !isWithdrawn(p) && p.author === $session?.name)
          : f === DECIDED
            ? from.filter((p) => p.state === "open" && isDecided(set, p))
            : f === GOES
              ? // A withdrawn one is not listed; the others' line still names it, with where it stands.
                visibleProposals(from, "all").filter((p) => p.goesWith)
              : f === HELD
                ? from.filter((p) => held.has(p))
                : f === NEXT_CALL
                  ? meeting.items.filter((p) => from.includes(p)) // in the agenda's order
                  : f === UPDATED
                    ? from.filter(isUpdated) // every row that carries the mark, a withdrawn one included, so the chip agrees with the summary
                    : f === "all"
                      ? visibleProposals(from, f).filter(inAll)
                      : visibleProposals(from, f);
  /** The rows under the current filter. A search under "All" finds what it leaves out too: whoever types is looking for it. */
  const listed = (from: SnapProposal[]) => (filter === "all" && needle ? visibleProposals(from, filter) : filtered(filter, from));
  // shortcut: a/an goes by the first letter, fine for article, section, plank, rule and policy.
  // Where undecided proposals go next (SPEC §8): the same date the proposal page shows, absent once it has passed.
  const convention = $derived(goToLine(set.config));
  const me = $derived($session);
  // Read again when the editor closes: a Discard deletes its draft as it closes, after the page last read them.
  let draftsRead = $state(0);
  const unsent = $derived((void draftsRead, unsentList(set, Object.keys(localStorage), me?.activityOwner)));
  const words = $derived(setUnitWords(set.config.documents)); // the documents' own heading words
  // Chips keep their counts while a search narrows the list; the chosen article still applies.
  const counted = $derived(underSection(inView));
  const countOf = (f: string): number => filtered(f, counted).length;
  // The record-keeper's copy (SPEC §5): for anyone with a role, or an admin, and only of a whole day, so no part of one passes for it.
  const keeps = $derived($session?.admin === true || mayComment($session, set.id));
  // Days the committee acted on, also where no result stands on them: a meeting may have held things over. Read only by the list below.
  const minuted = $derived(minuteDays(set, inView));
  const CHIPS = [
    [AWAITING_DECISION, "Awaiting decision"],
    [AWAITING_PICKUP, "Not yet taken up"],
    [MINE, "Mine"],
    [NEXT_CALL, "Next meeting"],
    [DECIDED, "Decided"],
    [HELD, "Held over"],
    [GOES, "Goes with"],
    [UPDATED, "Updated"],
    ["withdrawn", "Withdrawn"],
  ] as const;
  // A chip is drawn once it has something in it (or is chosen) and then stays for this visit, at 0 and disabled, so none moves under the pointer.
  const drawn = $derived.by(() => {
    void cycle;
    void $session;
    return new Set<string>();
  });
  const chips = $derived(
    // "Next meeting" is there also when everything is held over past it: `also` are the rows under its second heading.
    CHIPS.map(([id, label]) => ({ id, label, n: countOf(id), also: id === NEXT_CALL ? laterOf(counted).length : 0 })).filter(
      ({ id, n, also }) => {
        if (n + also > 0) drawn.add(id);
        return filter === id || drawn.has(id);
      },
    ),
  );
  // A phone's filters are one row that scrolls sideways (the style below): the current one is brought into it. Only the row moves, never
  // the page. A row the reader is on, or has pushed along by hand, stays put until the filter changes.
  let chipRow = $state<HTMLElement>();
  let placed = { filter: "", at: 0 };
  const bring = (row: HTMLElement, to: Element) => {
    const [box, chip] = [row.getBoundingClientRect(), to.getBoundingClientRect()];
    // Clear of the edge fade, which `scroll-x` gives as its scroll padding.
    const edge = parseFloat(getComputedStyle(row).scrollPaddingLeft) || 0;
    row.scrollLeft += Math.min(0, chip.left - box.left - edge) || Math.max(0, chip.right - box.right + edge);
  };
  /** The browser leaves a chip half in view where it is when the keyboard reaches it. Not for a press: the chip would move from under it. */
  const reached = (e: FocusEvent & { currentTarget: HTMLElement }) => {
    const chip = e.target as Element;
    if (chip.matches(":focus-visible")) bring(e.currentTarget, chip);
  };
  $effect(() => {
    const key = `${set.id} ${filter}`;
    void chips.length; // one arriving ahead of the current one pushes it along
    const row = chipRow;
    if (!row) return;
    const place = () => {
      const on = row.querySelector('[aria-pressed="true"]');
      const held = document.activeElement;
      // Moved under a reader who has just turned a filter off, the chip they pressed, and the keyboard with it, would leave the row.
      if (held !== on && row.contains(held)) return void (placed = { filter: key, at: -1 });
      if (!on || (placed.filter === key && row.scrollLeft !== placed.at)) return;
      bring(row, on);
      placed = { filter: key, at: row.scrollLeft };
    };
    place();
    // The chips' widths change when the webfont comes.
    let live = true;
    void document.fonts.ready.then(() => live && place());
    return () => (live = false);
  });
  // Proposals per article under the current status and search, counted once rather than per option.
  const perSection = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const p of listed(searched)) for (const key of withDocuments(keysOf(p))) counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  });
  // The article's own name with its document when there are several, without the heading's title: "Bylaws · Article IV".
  const sectionShort = (key: string): string =>
    sectionLabel(key)
      .split(" · ")
      .slice(0, set.config.documents.length > 1 ? 2 : 1)
      .join(" · ");
  const filterName = $derived(CHIPS.find(([id]) => id === filter)?.[1] ?? filter);
  const summary = $derived.by(() => {
    const top = shown.filter((p) => !p.parentId).length;
    // Under a search the line counts against the whole list, so "0 of 6" never contradicts "All 6"; else it counts what is listed.
    const parts = needle
      ? [`${shown.length} of ${countable.length} ${rowsWord} ${shown.length === 1 ? "matches" : "match"} “${view.query.trim()}”`]
      : [plural(top, "proposal"), ...(shown.length > top ? [plural(shown.length - top, "amendment")] : [])];
    // A filter that is still on says so, with how many there are in all, so "0 proposals" never contradicts it: those decided against are
    // among them, though "All" leaves them out. Not for the withdrawn: the "Showing" line under this one counts them in.
    if (filter !== "all")
      parts.push(
        needle || filter === "withdrawn"
          ? `${filterName} only`
          : `${filterName} only (${visibleProposals(counted, "all").length} in all, amendments counted)`,
      );
    // Counted over the rows listed, so each figure agrees with what the filter leaves on screen.
    for (const s of set.config.statuses) {
      if (!s.in_package || !s.applies_to.includes("proposal")) continue;
      if (visibleProposals(shown, s.id).length > 0) parts.push(statusCount(set, shown, s));
    }
    const removed = shown.filter((p) => p.state === "open" && !isWithdrawn(p) && placementOf(set, p)?.placement === "cut").length;
    if (removed > 0) parts.push(`${removed} removed from report`);
    const inConflict = shown.filter((p) => (conflicts.get(p.id)?.length ?? 0) > 0).length; // the rows that carry a conflict chip
    if (inConflict > 0) parts.push(`${inConflict} in conflict`);
    return parts.join(" · ");
  });
  /** Proposals this browser has seen whose revision, status or comment count has changed since (SPEC §10). */
  const isUpdated = (p: SnapProposal) => {
    void $activityChanged;
    return updatedSince(readActivity(owner, set.id, p.number), p);
  };

  const shown = $derived(listed(scoped));
  const later = $derived(filter === NEXT_CALL ? laterOf(scoped) : []);
  // Under "All" it counts what the "Updated" chip does, so a rejection it leaves out is still announced.
  const updatedCount = $derived((filter === "all" ? scoped : [...shown, ...later.map((x) => x.p)]).filter(isUpdated).length);
  /** Under "All", those left out that were decided against, counted in the set's own words; each count opens "Decided". */
  const against = $derived.by(() => {
    if (filter !== "all") return [];
    const listedIds = new Set(shown.map((p) => p.id));
    const out = visibleProposals(scoped, "all").filter((p) => !listedIds.has(p.id) && decidedAgainst(set, p));
    return set.config.statuses.flatMap((s) => {
      const n = out.filter((p) => p.status === s.id).length;
      return n ? [{ id: s.id, words: `${n} ${s.label.toLowerCase()}` }] : [];
    });
  });
  const toDecided = (event: MouseEvent) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    showAndSearch({ filter: DECIDED });
  };
  // Under Decided nothing nests: an amendment sits under the date of its own decision, not its proposal's.
  const shownIds = $derived(new Set(filter === DECIDED ? [] : shown.map((p) => p.id)));

  // An amendment nests under its parent only when the parent is shown; otherwise it is a top-level row.
  const childrenOf = $derived.by(() => {
    const m = new Map<string, SnapProposal[]>();
    for (const p of shown) {
      if (!p.parentId || !shownIds.has(p.parentId)) continue;
      const list = m.get(p.parentId) ?? [];
      list.push(p);
      m.set(p.parentId, list);
    }
    return m;
  });
  // The newest event recorded (highest row id, so a date the recorder chose cannot reorder it), with its own date:
  // on a call, which item the committee last acted on. Derived from the record; nothing new is written.
  const latest = $derived(latestRecorded(set, inView));

  async function copy(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      toaster?.show(done);
    } catch {
      toaster?.show("Could not copy the list. Allow clipboard access and try again.");
    }
  }
  const copyDecisions = (key: string, rows: RowItem[]) => {
    const lines = rows.map(({ p }) => `#${p.id} ${p.title} — ${statusChipOf(set, p).def?.label ?? p.status}`);
    return copy([sectionLabel(key), ...lines].join("\n"), `Copied ${sectionLabel(key)}.`);
  };
  const wholeDays = $derived(keeps && filter === DECIDED && section === "" && needle === "");
  const copyMinutes = (day: string) => copy(minutesDayText(set, day), `Copied for the minutes, ${fmtDate(day)}.`);

  // Group top-level rows by the chosen article, else the first one touched, in document order; under Decided, by decision date.
  const groups = $derived.by((): Array<{ key: string; rows: RowItem[] }> => {
    // The agenda keeps its own order: nothing is regrouped or nested.
    if (filter === NEXT_CALL)
      return [
        { key: "@next", rows: shown.map((p) => ({ p, child: false })) },
        { key: "@later", rows: later.map(({ p, note }) => ({ p, child: false, note })) },
      ].filter((g) => g.rows.length > 0);
    // Each group under the numbers of everybody in it, one not listed too.
    if (filter === GOES)
      return tieGroups(shown).map((rows) => ({
        key: `${GOES} ${tiedWords(rows[0]!)}`,
        rows: rows.map((p) => ({ p, child: false })),
      }));
    const order: string[] = [];
    const members = new Map<string, RowItem[]>();
    const walk = (p: SnapProposal, child: boolean, into: RowItem[]) => {
      into.push({ p, child });
      for (const c of childrenOf.get(p.id) ?? []) walk(c, true, into);
    };
    for (const p of shown) {
      if (p.parentId && shownIds.has(p.parentId)) continue;
      // Decided reads as the committee's meetings: by the date of the decision that stands, newest first.
      // Under a whole document a row is still grouped by article: the first one it touches there.
      const article = section === "" || section.endsWith("|") ? keysOf(p).find((k) => k.startsWith(section))! : section;
      const key = filter === DECIDED ? `@${standingDecision(set, p)?.date ?? ""}` : article;
      if (!members.has(key)) {
        members.set(key, []);
        order.push(key);
      }
      walk(p, false, members.get(key)!);
    }
    // Only beside a decided day: a day with none does not make a "Decided" list of its own.
    if (wholeDays && members.size > 0) {
      for (const key of minuted.map((day) => `@${day}`)) {
        if (members.has(key)) continue;
        members.set(key, []);
        order.push(key);
      }
    }
    const at = (key: string) => sections.indexOf(key);
    return order.sort((a, b) => (filter === DECIDED ? b.localeCompare(a) : at(a) - at(b))).map((key) => ({ key, rows: members.get(key)! }));
  });

  let owner = $state<string>();
  // Procedure badges and Select recommended are the chair's or an admin's tools, as Set report order; Combined is unchanged.
  const isChair = $derived($session?.admin === true || $session?.roles[set.id] === "chair");
  // Every listed proposal, not only the rows shown, so the Awaiting pickup filter and its count cover the whole list.
  const activityNumbers = $derived(inView.map((p) => p.number).join(","));
  $effect(() => {
    const who = $session;
    owner = undefined;
    let alive = true;
    void activityOwner(who).then((value) => {
      if (alive && session.get() === who) owner = value;
    });
    return () => {
      alive = false;
    };
  });
  // Where this reader starts from is recorded on the list too, so a first visit that begins here counts (SPEC §9).
  $effect(() => {
    const who = $session;
    const seenBy = owner;
    const current = set;
    if (!who || !seenBy) return;
    untrack(() => recordStart(seenBy, current, { name: who.name, role: who.roles[current.id] }));
  });
  let toaster = $state<Toast>();
  const liveRecord = $derived(isWorkerSnapshot($snapshot));
  $effect(() => {
    if (!liveRecord) return;
    let mounted = true;
    const read = async (alive = () => mounted) => {
      const before = snapshot.get()?.sets.find((x) => x.id === set.id);
      const result = await readPassively(undefined, () => mounted && alive());
      // A refresh that moved the list says what moved, so a reorder is never silent.
      if (result === "updated" && mounted) {
        const moved = listChanges(
          before,
          snapshot.get()?.sets.find((x) => x.id === set.id),
        );
        if (moved) toaster?.show(`List updated: ${moved}.`);
      }
      return result;
    };
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => {
      mounted = false;
      stop();
    };
  });
  $effect(() => {
    const who = $session;
    const setId = set.id;
    const numbers = activityNumbers ? activityNumbers.split(",").map(Number) : [];
    void reloadActivity;
    // Kept across a changed list so badges and Awaiting pickup do not blink; dropped for another person or set (private, SPEC §20).
    const kept = untrack(() => privateActivity);
    if (kept?.who !== who || kept.setId !== setId || !numbers.length) privateActivity = undefined;
    privateError = false;
    privateDenied = false;
    if (!mayComment(who, setId) || !numbers.length) return;
    const controller = new AbortController();
    let issued = 0;
    const read = async () => {
      const sequence = ++issued;
      const current = () => sequence === issued && !controller.signal.aborted && session.get() === who;
      try {
        const result = await loadSuggestionActivity(setId, numbers, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (result && current()) {
          privateActivity = { who, setId, byNumber: result };
          privateError = false;
        }
      } catch (error) {
        if (current()) {
          if (who && error instanceof SuggestionActivityDenied) void forgetPrivateActivity(who, setId, current, undefined, error.refused);
          privateActivity = undefined;
          // A removed role is not a load failure: there is nothing to retry.
          privateDenied = error instanceof SuggestionActivityDenied;
          privateError = !privateDenied;
        }
      }
    };
    void read();
    const stop = watchPassage(read);
    return () => {
      controller.abort();
      stop();
    };
  });
  // Back on the list: bring the row the reader left by into view and focus it, by id, so a changed list cannot misplace it.
  onMount(() => {
    const left = listViews.get()[set.id]?.row;
    if (!left) return;
    show({ row: undefined });
    void tick().then(() => {
      const title = document.getElementById(`proposal-row-${left}`);
      title?.closest("li")?.scrollIntoView({ block: "center", behavior: "instant" });
      title?.focus({ preventScroll: true });
      // A row that has left the view, as a proposal just decided against does: the search box takes the focus.
      if (!title) showAndSearch({});
    });
  });
  /** Remember the row a reader leaves by, whichever of its links they follow; a link opened in another tab leaves them here. */
  function leaveBy(event: MouseEvent, id: string) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if ((event.target as Element).closest("a")) show({ row: id });
  }

  function activityFor(proposal: SnapProposal) {
    void $activityChanged;
    const seen = readActivity(owner, set.id, proposal.number);
    const suggestionIds =
      privateActivity && privateActivity.who === $session && privateActivity.setId === set.id
        ? // Only wording still waiting: one already accepted or declined is not news in the list.
          privateActivity.byNumber
            .get(proposal.number)
            ?.filter((s) => s.open)
            .map((s) => s.id)
        : undefined;
    const live = proposal.comments.filter((c) => !c.withdrawnAt);
    const commentIds = live.flatMap((comment) => (comment.id === undefined ? [] : [comment.id]));
    // Where "All" leaves rows out, only those listed are counted, so the figure matches them.
    const hiding = filter === "all" && !needle;
    const children = set.proposals
      .filter((p) => p.parentId === proposal.id && !isWithdrawn(p) && (!hiding || inAll(p)))
      .map((p) => p.number);
    const wording = proposal.wordingRevision ?? proposal.revision;
    // Only one still to decide is news as a new amendment (SPEC §5).
    const toDecide = amendmentsToDecide(set, proposal).map((p) => p.number);
    return {
      wording: seen.wording !== undefined && seen.wording < wording ? wording : undefined,
      comments: activityLabel("comment", live.length, commentIds.length === live.length ? unseenComments(live, seen.comments).length : 0),
      suggestions:
        suggestionIds && activityLabel("suggested wording", suggestionIds.length, unseenItems(suggestionIds, seen.suggestions).length),
      amendments: activityLabel("amendment", children.length, unseenItems(toDecide, seen.amendments).length),
    };
  }

  const checked = $derived(new Set(ids));
  const unlisted = $derived(ids.filter((id) => !shown.some((p) => p.id === id) && !later.some((x) => x.p.id === id)).length);
  // Print is the reading packet. The toolbar's button (and the browser's own) prints the whole list as filtered and grouped on screen (so
  // Decided prints by date), whatever is ticked; the selection bar's prints the ticked ones, by section in document order.
  let printSelected = $state(false);
  const picked = $derived(printSelected && ids.length > 0);
  function print(selected: boolean) {
    flushSync(() => {
      printSelected = selected;
    });
    window.print();
  }
  const packet = $derived.by(() => {
    // A day with nothing decided has a button on screen and nothing to print.
    if (!picked) return groups.filter((g) => g.rows.length > 0).map((g) => ({ key: g.key, items: g.rows.map((r) => r.p) }));
    const byKey = new Map<string, SnapProposal[]>();
    for (const p of set.proposals) if (checked.has(p.id)) byKey.set(keysOf(p)[0]!, [...(byKey.get(keysOf(p)[0]!) ?? []), p]);
    return [...byKey].sort(([a], [b]) => sections.indexOf(a) - sections.indexOf(b)).map(([key, items]) => ({ key, items }));
  });
  /** "13 proposals and 2 amendments": the same units as the headline, since an amendment is printed with its own wording. */
  const packetWords = $derived.by(() => {
    const items = packet.flatMap((g) => g.items);
    const amendments = items.filter((p) => p.parentId).length;
    return amendments
      ? `${plural(items.length - amendments, "proposal")} and ${plural(amendments, "amendment")}`
      : plural(items.length, "proposal");
  });
  // Heads a printed selection in place of the screen's counts, which are of the list.
  const selectedWords = $derived.by(() => {
    const all = visibleProposals(cycleProposals(set, set.config.cycle), "all");
    return `${ids.length} of ${all.length} ${all.some((p) => p.parentId) ? "proposals and amendments" : "proposals"}, selected`;
  });
  let printedAt = $state(new Date());
  $effect(() =>
    installPageRules(
      ["packet"],
      recordHeader($snapshot?.organization?.name, set.config),
      `Reading packet · Record revision ${$snapshot?.revision ?? ""}`,
    ),
  );
  const combineHref = $derived(hashFor({ kind: "combine", set: set.id, sel }));

  /** "/" goes to the search box from anywhere on the screen but a field or a dialog. */
  function searchKey(event: KeyboardEvent) {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const field = "select, textarea, [contenteditable], input:not([type=checkbox], [type=radio], [type=button])";
    if ((event.target as Element | null)?.closest?.(field) || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    search?.focus();
  }
</script>

<!-- `saidAbove`: the group's heading already says who else is on the passage (`sharedPassage`). -->
{#snippet row({ p, child, note }: RowItem, saidAbove: boolean)}
  {@const docs = docsById.get(p.id) ?? []}
  {@const first = docs[0]}
  {@const proc = first ? procedureFor(set, first.docId, first.touched) : { label: "" }}
  {@const { def, entry, placement } = statusChipOf(set, p)}
  {@const withdrawn = isWithdrawn(p)}
  {@const touchedText = placesLine(set.config.documents, docs)}
  {@const mark = behindMark(set, p)}
  {@const reworded = rewordedWhen(p, onDay)}
  <!-- Its words are in its parent: the chip says so, and nothing else about where it stands (SPEC §5). -->
  {@const takenBy = inParent(set, p)}
  <!-- A folded amendment's chip says where its words went: nothing else on its row names the parent again. -->
  {@const behind = takenBy || p.folded ? undefined : mark}
  {@const done = closedChip(set, p)}
  {@const held = heldOver(set, p)}
  {@const holding = heldNow(set, p, onDay)}
  {@const from = carriedFrom(set, p)}
  {@const competing = competingIds(set.proposals, p)}
  <!-- Under its group's own heading, with every one it goes with in a row beside it, the line would only say the heading again. -->
  {@const groupSaid = filter === GOES && !!p.goesWith?.every((id) => shownIds.has(id))}
  {@const mates = passageMates(set, p).mates.filter((m) => !competing.includes(m.p.id))}
  {@const why = decidedAgainst(set, p) ? standingDecision(set, p)?.note : undefined}
  {@const location = touchedText || (isNoChange(p) ? NO_CHANGE_ASK : mark || p.state === "closed" ? "" : "No changes")}
  {@const blanks = Object.keys(p.blanks)}
  {@const blankWord = `${blanks.length} ${blanks.length === 1 ? "blank" : "blanks"}`}
  {@const behindWord = !behind
    ? ""
    : behind.result === "empty"
      ? behind.onto === "adopted"
        ? "already in the adopted text"
        : `#${behind.onto} already has this wording`
      : behind.result === "conflict"
        ? "no longer fits"
        : "earlier text"}
  {@const clashes = conflicts.get(p.id) ?? []}
  {@const selWord = conflictsWith(conflicts, p.id, ids) ? "conflicts with your selection" : ""}
  {@const words = [blanks.length > 0 ? blankWord : "", behindWord].filter(Boolean).join(", ")}
  <!-- One other is named, as a link; more than one are counted. -->
  {#snippet clash()}{#if clashes.length === 1}conflicts with <a href={`#/${set.id}/p/${clashes[0]}`}>#{clashes[0]}</a>{:else}{plural(
        clashes.length,
        "conflict",
      )}{/if}{/snippet}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions: the links inside are the controls; Enter on one clicks it. -->
  <li class="row" class:is-child={child} class:is-withdrawn={withdrawn} onclick={(e) => leaveBy(e, p.id)}>
    {#if selectable.has(p.id)}
      <label class="check-cell">
        <input id={`select-${p.id}`} class="check" type="checkbox" checked={checked.has(p.id)} onchange={() => toggle(p.id)} />
        <span class="visually-hidden">Select #{p.id}</span>
      </label>
    {:else}
      <span class="check-cell"></span>
    {/if}
    <!-- Out of the Tab order: the title beside it is the same link. -->
    <a class="id" href={`#/${set.id}/p/${p.id}`} tabindex="-1">#{p.id}</a>
    <div class="proposal-row-content">
      <a class="title" id={`proposal-row-${p.id}`} href={`#/${set.id}/p/${p.id}`} title={p.title}>{p.title}</a>
      {#if isUpdated(p)}
        <!-- While the row's mark says the wording changed, the chip does not say it again. -->
        {@const changed = changesSince(set, readActivity(owner, set.id, p.number), p, activityFor(p)).filter(
          (w) => !reworded || w !== REWORDED,
        )}
        <span class="chip" title="Changed since you last saw it in this browser">
          Updated{changed.length ? `: ${changed.join(", ")}` : ""}
        </span>
      {/if}
      <ProposalActivity
        set={set.id}
        id={p.id}
        {...activityFor(p)}
        reworded={reworded ? { when: reworded, at: p.rewordedAt! } : undefined}
      />
    </div>
    <!-- The status everything starts in says nothing in a list, so it draws no chip. A closed one's chip is its outcome, never gold. -->
    {#if done}
      {#if p.folded}<span class="status">
          <span class="chip">Folded into <a href={`#/${set.id}/p/${p.parentId}`}>#{p.parentId}</a></span>
        </span>
      {:else if done.chip}<span class="status"><span class="chip">{done.chip}</span></span>{/if}
    {:else if takenBy}
      <span class="status"><span class="chip">{inParentChip(takenBy)}</span></span>
    {:else if holding}
      <span class="status"><span class="chip">{heldWords(holding.to)}</span></span>
    {:else if withdrawn || !def?.default || voteOpen(set, p)}
      <span class="status"><StatusChip {def} id={p.status} {entry} {withdrawn} {placement} short /></span>
    {/if}
    {#if words || clashes.length}
      <span class="marks">
        {#if blanks.length > 0}
          <span title={blanks.map((b) => blankWords(b, p.blanks[b])).join(", ")}>{blankWord}</span>
        {/if}
        {#if behind}<BehindBadge short onto={behind.onto} result={behind.result} />{/if}
        {#if clashes.length}<span class="is-conflict">
            <Icon name="conflict" /><span>{@render clash()}</span>
          </span>{/if}
      </span>
    {/if}
    <span class="meta">
      {#if p.condition}<DependsLine {set} line={p.condition} />{/if}
      {#if p.goesWith && !groupSaid}<DependsLine {set} line={goesWithLine(p)} goes />{/if}
      {#if asksAdoption(p) && minorityAllowed}<span class="item">Minority report asking for adoption</span>
      {:else if p.minorityReport && minorityAllowed}<span class="item">
          Minority report on <a href={`#/${set.id}/p/${p.minorityReport.for}`}>#{p.minorityReport.for}</a>
        </span>{/if}
      {#if $itemNow?.set === set.id && $itemNow.item === p.id}{@const mark = itemStands(set, p, onDay).mark}{#if mark}<strong class="item">
            {mark}
          </strong>{/if}{/if}
      {#if itemNumbers.has(p.id)}<span class="item">Report item {itemNumbers.get(p.id)}</span>{/if}
      {#if location}<span class="item">{unbroken(location)}</span>{/if}
      <span class="item">{p.author}</span>
      {#if suggestedBy(p)}<span class="item">{suggestedBy(p)}</span>{/if}
      {#if p.state === "closed"}
        {@const closed = closedWith(set, p)}
        {#if !p.folded}<span class="item">{closedRowWords(set, p)}</span>{/if}
        {#if done?.decision}<span class="item">{done.decision}</span>{/if}
        {#if differsFromRecommended(set, p)}<span class="item">The adopted text differs from the recommended wording.</span>{/if}
        {#if closed?.carried}<span class="item">
            Carried forward as <a href={`#/${set.id}/p/${closed.carried.id}`}>#{closed.carried.id}</a>
          </span>{/if}
      {/if}
      {#if from}
        <span class="item">{carriedOverWords(from)} (<a href={`#/${set.id}/p/${from.id}`}>#{from.id}</a>)</span>
      {/if}
      <!-- While the hold stands the chip says it; past the date it is history. -->
      {#if held && !holding}<span class="item">{heldWords(held.to)}</span>{/if}
      {#if note}<span class="item">{note}</span>{/if}
      {#if p.parentId && !p.folded}
        <span class="item">amends <a href={`#/${set.id}/p/${p.parentId}`}>#{p.parentId}</a></span>
      {/if}
      {#if competing.length > 0}
        <span class="item">
          competing version of {#each competing as a, i (a)}{@const other = byId.get(a)}{@const stands = other
              ? rivalStanding(set, other)
              : ""}{i > 0 ? ", " : ""}<a href={`#/${set.id}/p/${a}`}>#{a}</a>{stands ? ` (${stands})` : ""}{/each}
        </span>
      {/if}
      {#if mates.length > 0 && !saidAbove}
        <!-- Where this one changes several places, each other says which it shares, and no one standing is said for all. -->
        {@const placed = mates.some((m) => m.at)}
        {@const shared = placed ? null : sharedStanding(mates)}
        <span class="item">
          {placed ? "Also changed by" : "Also on this passage"}: {#each mates as m, i (m.p.id)}{i > 0 ? (placed ? "; " : ", ") : ""}<a
              href={`#/${set.id}/p/${m.p.id}`}
            >
              #{m.p.id}
            </a>{#if !shared && m.words}{" "}({m.words}){/if}{#if m.at}{" "}at {unbroken(m.at)}{/if}{/each}{#if shared}{" "}({shared}){/if}
        </span>
      {/if}
      {#if proc.exceptional && isChair}
        <span class="item"><ProcBadge label={proc.label} detail={proc.detail} warn /></span>
      {/if}
      {#if words || clashes.length}<span class="item narrow">
          {words}{words && clashes.length ? ", " : ""}{#if clashes.length}{@render clash()}{/if}
        </span>{/if}
      <!-- Its room is kept while unticked, so that ticking a box elsewhere moves no row. -->
      {#if clashes.length}<span class="item sel-conflict" class:is-reserved={!selWord} data-words="conflicts with your selection">
          {selWord}
        </span>{/if}
      <!-- Why the committee decided against it, on a line of its own. -->
      {#if why}<span class="why" title={why}>{why}</span>{/if}
    </span>
  </li>
{/snippet}

<svelte:window
  onkeydown={searchKey}
  onbeforeprint={() =>
    flushSync(() => {
      printedAt = new Date();
    })}
  onafterprint={() => (printSelected = false)}
/>

<main class="packet">
  <Toast bind:this={toaster} />
  <div class="head">
    <h1>{set.config.name}</h1>
    <p class="meta" class:no-print={picked}>
      {unbroken(summary)}{#each against as a (a.id)}<span class="no-print">
          {DOT}<a href={`#/${set.id}`} onclick={toDecided}>{a.words}</a>
        </span>{/each}{#if updatedCount > 0}<span class="no-print">{DOT}{updatedCount} updated since your last visit</span>{/if}
    </p>
    {#if picked}<p class="meta print-only">{selectedWords}</p>{/if}
    {#if $session && $session.roles[set.id] === undefined && !past}
      <p class="meta">You have no role in this committee: you can read, not propose.</p>
    {/if}
    {#if convention && !past}<p class="meta">{convention}</p>{/if}
    <p class="meta print-only">
      Reading packet: {picked ? `the ${packetWords} you selected` : `every proposal in this list (${packetWords})`}, each with its wording
      and reasons · Printed {fmtLocalDate(printedAt.toISOString())}
    </p>
    <!-- One line where there is room, so a refresh that names a longer title moves no row; a phone wraps it (the style below). -->
    {#if latest}<p class="meta latest no-print">
        <span>Latest recorded ·{latest.placement ? " Report order:" : ""}</span>
        <a
          href={hashFor({ kind: "proposal", set: set.id, id: latest.p.id })}
          title={latest.placement ? latest.p.title : `#${latest.p.id} ${latest.p.title}`}
        >
          #{latest.p.id}{latest.placement ? "" : ` ${latest.p.title}`}
        </a><span>
          <!-- On a phone this is one paragraph, so the dot holds the title before it; on a wider screen the parts are flex items. -->
          {#if !latest.placement}<span class="only-narrow">&nbsp;</span>·&nbsp;{/if}{unbroken(
            `${latest.label}${latest.date ? ` · ${fmtDate(latest.date)}` : ""}`,
          )}
        </span>
      </p>{/if}
    {#if unsent.length > 0}<p class="meta">
        Unsent wording in this browser:
        {#each unsent as d, i (d.key)}{i > 0 ? ", " : ""}<a href={hashFor(d.route)}>{d.label}</a>{/each}.
      </p>{/if}
    <!-- A past year is headed by what became of it (SPEC §19). -->
    {#if past}<h2 class="closed-head" class:no-print={picked}>{closedHeading(set, cycle)}</h2>{/if}
  </div>

  <div class="toolbar no-print">
    {#if cycles.length > 1}
      <ChoicePicker
        label="Cycle"
        searchLabel="Find a cycle"
        value={cycle}
        nativeForShortList
        onChoose={(c) => show({ cycle: c === set.config.cycle ? undefined : c, section: "" })}
        options={cycles.map((c) => ({ value: c, label: c === set.config.cycle ? `${c} (current)` : c }))}
      />
    {/if}
    <div class="chip-line">
      <div class="chips scroll-x" role="group" aria-label="Filter by status" bind:this={chipRow} onfocusin={reached}>
        <button type="button" class="chip" aria-pressed={filter === "all"} onclick={() => show({ filter: "all" })}>
          All {countOf("all")}
        </button>
        {#each chips as c (c.id)}
          <button
            type="button"
            class="chip"
            aria-pressed={filter === c.id}
            disabled={c.n + c.also === 0 && filter !== c.id}
            onclick={() => toggleFilter(c.id)}
          >
            {c.label}
            {c.n}
          </button>
        {/each}
      </div>
      {#if !past}<StartMeeting {set} />{/if}
    </div>
    <span class="spacer"></span>
    <input
      bind:this={search}
      id="proposal-search"
      aria-keyshortcuts="/"
      class="input"
      type="search"
      onmousedown={(event) => {
        swallowMouseup = document.activeElement !== event.currentTarget;
        if (handed) event.preventDefault();
        handed = false;
      }}
      onkeydown={() => (handed = false)}
      onblur={() => (handed = false)}
      onmouseup={(event) => {
        if (swallowMouseup) event.preventDefault();
        swallowMouseup = false;
      }}
      onfocus={(event) => event.currentTarget.select()}
      placeholder={$snapshot?.visibility === "redacted" ? "Title, number or wording" : "Title, number, person or wording"}
      aria-label="Find a proposal"
      bind:value={() => view.query, (query) => show({ query })}
    />
    <div class="article-filter">
      <ChoicePicker
        label={`Filter by ${words.top}`}
        searchLabel={`Find ${/^[aeiou]/.test(words.top) ? "an" : "a"} ${words.top}`}
        value={section}
        compact
        onChoose={(key) => show({ section: key })}
        options={[
          { value: "", label: `All ${pluralWord(words.top)}`, pinned: true },
          ...sections.map((key) => ({
            value: key,
            label: sectionLabel(key),
            detail: plural(perSection.get(key) ?? 0, "proposal"),
          })),
        ]}
      />
    </div>
    <!-- Every action in one group after the filters, so it wraps as a unit and never interleaves with them. -->
    <div class="toolbar">
      {#if isChair && !past}<button
          type="button"
          class="btn is-plain"
          onclick={selectPackage}
          disabled={!hasPackage}
          title={hasPackage ? undefined : NO_PACKAGE}
        >
          Select recommended{#if !hasPackage}<span class="visually-hidden">: {NO_PACKAGE}</span>{/if}
        </button>{/if}
      {#if !past}
        {#key [set.id, $session?.activityOwner].join("/")}<Ranking {set} />{/key}
        <ReportOrder {set} />
      {/if}
      {#if !past}<NewProposal {set} onClosed={() => draftsRead++} />{/if}
      {#if !past && mayComment($session, set.id) && !mayPropose($session, set.id)}<a
          class="btn is-plain"
          href={hashFor(textRoute(set.id, $lastDoc))}
        >
          Suggest a change
        </a>{/if}
      {#if groups.length > 0}<button type="button" class="btn is-plain" onclick={() => print(false)}>Print</button>{/if}
    </div>
    {#if !past}<UpdateAll {set} scope="all" />{/if}
  </div>

  <!-- The empty state below has its own Clear filters, so this line is only for a list that still has rows. -->
  {#if shown.length > 0 && (filter !== "all" || view.query !== "" || section !== "")}
    <p class="meta no-print toolbar" role="status">
      <span>
        Showing {shown.length} of {filter === "withdrawn" ? inView.length : countable.length}
        {rowsWord}, narrowed to {[
          filter !== "all" ? filterName : "",
          view.query !== "" ? `a search for “${view.query}”` : "",
          section !== "" ? sectionShort(section) : "",
        ]
          .filter(Boolean)
          .join(", ")}.
      </span>
      <button type="button" class="btn is-plain" onclick={clearFilters}>Clear filters</button>
      {#if filter === UPDATED}<button type="button" class="btn is-plain" onclick={markAllSeen}>Mark all as seen</button>{/if}
    </p>
  {/if}

  {#if shown.length === 0 && later.length === 0 && !(filter === UPDATED && owner === undefined)}
    <div class="empty">
      {#if inView.length === 0}
        <p class="lead">Nothing has been proposed {cycle === set.config.cycle ? "yet" : `in ${cycle}`}.</p>
      {:else if section !== "" && !inView.some((p) => inSection(p, section))}
        <p class="lead">Nothing is proposed for {section.endsWith("|") ? docTitle(section) : sectionShort(section)}.</p>
        <button type="button" class="btn" onclick={clearFilters}>Clear filters</button>
      {:else if filter === "all" && !needle && visibleProposals(scoped, "all").length > 0}
        <p class="lead">
          {section === ""
            ? "Nothing proposed is still open."
            : `Nothing is still open for ${section.endsWith("|") ? docTitle(section) : sectionShort(section)}.`}
        </p>
        {#if section !== ""}<button type="button" class="btn" onclick={clearFilters}>Clear filters</button>{/if}
      {:else}
        <p class="lead">No proposals match these filters.</p>
        <p>Try another status, {words.top} or search.</p>
        {#if view.query !== "" && section !== ""}
          <p>The search for “{view.query}” is still applied to {sectionShort(section)}.</p>
          <button type="button" class="btn" onclick={() => showAndSearch({ query: "" })}>Clear the search</button>
        {/if}
        <button type="button" class="btn" onclick={clearFilters}>Clear filters</button>
      {/if}
      <!-- Under what it answers, level with the other buttons. -->
      {#if needle && (section || filter !== "all")}
        <button type="button" class="btn" onclick={() => showAndSearch({ filter: "all", section: "" })}>
          Search all proposals for “{view.query}”
        </button>
      {/if}
    </div>
  {/if}

  {#if privateError}<p role="status">
      Couldn’t load suggested wording activity. <button
        type="button"
        class="btn is-plain"
        onclick={() => {
          reloadActivity++;
        }}
      >
        Retry
      </button>
    </p>{/if}
  {#each groups as g (g.key)}
    <!-- Only under an article: "Decided" groups by day and "Next meeting" keeps the agenda's order, so neither says it once. -->
    {@const together =
      filter === DECIDED || filter === NEXT_CALL || filter === GOES
        ? null
        : sharedPassage(
            set,
            g.rows.map((r) => r.p),
          )}
    <section class="no-print">
      <h2 class="group-head"><span class="label">{unbroken(sectionLabel(g.key))}</span><span class="label">{g.rows.length}</span></h2>
      {#if wholeDays && g.key.length > 1}<button type="button" class="btn is-plain" onclick={() => copyMinutes(g.key.slice(1))}>
          Copy for the minutes
        </button>{:else if filter === DECIDED}<button type="button" class="btn is-plain" onclick={() => copyDecisions(g.key, g.rows)}>
          Copy short list
        </button>{/if}
      {#if g.key === "@next"}<button
          type="button"
          class="btn is-plain"
          onclick={() => copy(nextMeetingText(set, shown), "Copied the list.")}
        >
          Copy list
        </button>
        <MeetingOrder {set} />{/if}
      {#if together}<p class="meta">{together}</p>{/if}
      <ul class="rows">
        {#each g.rows as r (r.p.id)}
          {@render row(r, together !== null)}
        {/each}
      </ul>
    </section>
  {/each}

  <!-- What Print puts on paper: the reading packet (`packet`), each proposal with its author, its redline and its reasons. shortcut: always rendered (hidden on screen), so a Ctrl+P prints it too; render on beforeprint if a very long list gets slow. -->
  {#each packet as g (g.key)}
    <section class="print-only">
      <h2>{sectionLabel(g.key)}</h2>
      {#each g.items as p (p.id)}
        <article>
          <h3>#{p.id} — {p.title}</h3>
          {#if p.condition}<p><DependsLine {set} line={p.condition} /></p>{/if}
          {#if p.goesWith}<p><DependsLine {set} line={goesWithLine(p)} goes /></p>{/if}
          <p>
            {p.author}{suggestedBy(p) ? ` · ${suggestedBy(p)}` : ""} · {set.config.statuses.find((x) => x.id === p.status)?.label ??
              p.status}{p.parentId ? ` · amends #${p.parentId}` : ""}
          </p>
          {#each Object.entries(p.edits).filter(([, edits]) => edits.length > 0) as [docId, edits] (docId)}
            {#if set.config.documents.length > 1}<h4>{set.config.documents.find((d) => d.id === docId)?.title ?? docId}</h4>{/if}
            <Redline
              base={linesByDoc.get(docId) ?? []}
              structure={set.config.documents.find((c) => c.id === docId)?.structure}
              segments={edits.map(([start, end, lines]) => ({ kind: "edit", base: [start, end], lines, from: [] }))}
              mode="changes-only"
              blanks={p.blanks}
              titles={{}}
              literalBlanks
            />
          {:else}
            <p>
              {isNoChange(p)
                ? "Asks that the text stay as it is."
                : p.behind?.result === "conflict"
                  ? "No longer fits the adopted text; its wording is on its page."
                  : "No wording is shown for this proposal."}
            </p>
          {/each}
          {#each p.body.filter((part) => part.text.trim() !== "") as part (part.heading)}
            <h4>{part.heading}</h4>
            <Markdown text={part.text} minHeading={5} />
          {/each}
        </article>
      {/each}
    </section>
  {/each}

  <!-- Rendered empty too: it holds its room, so the first tick neither grows the page nor lands the bar on the last row. -->
  {#if ids.length > 0 || shown.length > 0 || later.length > 0 || left}
    <div class="tray no-print" class:is-empty={ids.length === 0 && !left} class:has-note={!!left} role="region" aria-label="Selection">
      <span class="summary">
        <strong>{ids.length} selected</strong>{unlisted > 0 ? ` (${unlisted} not in this list)` : ""} · {ids
          .map((id) => `#${id}`)
          .join(" ")}
      </span>
      <button type="button" class="btn is-plain" onclick={clearSelection}>Clear</button>
      <!-- With the last one gone and only the note left, there is nothing to combine. -->
      {#if ids.length > 0 || !left}
        <button type="button" class="btn is-plain print-picked" onclick={() => print(true)}>Print {ids.length} selected</button>
        <a class="btn is-primary" href={combineHref}>{ids.length === 1 ? "Read in context" : `Combine ${ids.length} proposals`}</a>
      {/if}
      <span class="left" role="status">{left}</span>
    </div>
  {/if}
</main>

<style>
  @media screen {
    .print-only {
      display: none;
    }
  }
  @media print {
    /* Named on the root, not on `main`: a change of page name starts a new page, so anything that takes room above `main` left page 1 blank. */
    :global(:root:has(main.packet)) {
      page: packet;
    }
    /* A heading, a proposal's author line or a section title never ends a page with its text on the next. */
    :is(h2, h3, h4) {
      break-after: avoid;
    }
    /* With a condition or what it goes with between them, the author line is the second or third. */
    article > h3 + p,
    article > h3 + p:has(> :global(.depends)) + p,
    article > h3 + p:has(> :global(.depends)) + p:has(> :global(.depends)) + p {
      break-after: avoid;
    }
    /* The counts of unchanged sections between changes open nothing on paper. */
    .print-only :global(.gap) {
      display: none;
    }
  }
  .head {
    margin-bottom: var(--s-6);
  }
  .head > .meta {
    margin: var(--s-2) 0 0;
    /* The search words are repeated here, however long. */
    overflow-wrap: anywhere;
  }
  .closed-head {
    margin: var(--s-4) 0 0;
  }
  /* Filters on a row of their own; then the search and the article filter, then the actions as one group that wraps whole. The search takes the free width, so the actions end at the right edge when they fit beside it. */
  .chip-line {
    flex: 1 1 100%;
    /* Or a phone's one row of filters would widen the page by all of them. */
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-3);
  }
  /* At the far end of the line, so it does not read as one more filter. */
  @media (width >= 48rem) {
    .chip-line > :global(.btn) {
      margin-inline-start: auto;
    }
  }
  /* On a phone the filters are one row that scrolls sideways, with the fade `scroll-x` brings; wider, they wrap as any chips do. */
  .chip-line > .chips {
    gap: var(--s-2) var(--s-3);
  }
  @media (width < 48rem) {
    .chip-line > .chips {
      flex: 1 1 100%;
      flex-wrap: nowrap;
      min-width: 0;
    }
  }
  @media (width >= 48rem) {
    .chip-line > .chips {
      max-width: none;
      margin: 0;
      padding: 0;
      overflow: visible;
      mask-image: none;
    }
  }
  .toolbar > .input {
    text-overflow: ellipsis;
  }
  @media (width >= 48rem) {
    .toolbar > .spacer {
      display: none;
    }
    .toolbar > .input {
      flex: 1 1 18rem;
    }
  }
  /* The search field takes the toolbar's free width; the article filter stays its natural size. */
  .article-filter {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 11rem;
  }
  /* Phone: the article filter takes the width its row has left, and its value wraps there rather than being cut off. */
  @media (width < 48rem) {
    .article-filter {
      flex: 1 1 8rem;
      max-width: none;
    }
    .article-filter :global(.trigger) {
      /* The picker caps its button: here it ends level with the search box above. */
      max-width: 100%;
      padding-block: var(--s-2);
      text-align: start;
      white-space: normal;
      overflow-wrap: anywhere;
      line-height: 1.4;
    }
  }
  /* A dot between two facts and never at the end or the start of a line: each stands in the gap before its fact, and the first fact of a
     line has its dot outside the row, where it is clipped away. The other edges leave room for focus rings. */
  .row > .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--s-3);
    clip-path: inset(-1em -1em -1em calc(-1 * var(--s-1)));
  }
  .row > .meta > .item {
    position: relative;
  }
  .row > .meta > .item::before {
    content: "·";
    position: absolute;
    right: 100%;
    width: var(--s-3);
    text-align: center;
  }
  /* A recorded note can be one very long word. */
  .item {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .why {
    flex: 0 0 100%;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  span.check-cell {
    cursor: auto;
  }
  /* On a phone the bar's two actions share what Clear leaves and wrap their words: a longer label adds no row, so ticking moves nothing. */
  @media (width < 40rem) {
    .tray .print-picked,
    .tray .is-primary {
      flex: 1 1 0;
      text-align: center;
    }
  }
  .tray.has-note {
    flex-wrap: wrap;
  }
  .tray .left:not(:empty) {
    flex: 1 1 100%;
    font-size: var(--t-small);
  }
  .tray .left:empty {
    position: absolute;
  }
  /* Below 40rem of list width `.marks` is hidden by ui.css, so its facts are repeated here as words. */
  .narrow {
    display: none;
  }
  @container (width < 40rem) {
    .narrow {
      display: block;
    }
  }
  .latest {
    display: flex;
    gap: var(--s-1);
    white-space: nowrap;
    overflow: hidden;
  }
  .latest > a {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* On a phone the counts take one line or two as the filters change: two are held, so nothing under them moves at a tap. */
  @media (width < 48rem) {
    .head > h1 + .meta {
      min-height: 2lh;
    }
  }
  /* What changed wraps inside its chip rather than being cut off. */
  .proposal-row-content > .chip {
    height: auto;
    min-height: var(--chip-h);
    white-space: normal;
  }
  /* On a phone one line leaves only dots of the title. */
  @media (width < 48rem) {
    .latest {
      display: block;
      white-space: normal;
    }
  }
</style>
