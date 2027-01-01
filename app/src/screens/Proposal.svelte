<script lang="ts">
  import {
    activityChanged,
    activityLabel,
    activityOwner,
    changesSince,
    markActivity,
    markOwnActivity,
    readActivity,
    unseenItems,
    unseenComments,
    updatedSince,
    type ActivitySection,
  } from "../../core/proposalActivity";
  import ProposalActivity from "./ProposalActivity.svelte";
  import ProposalComparison from "./ProposalComparison.svelte";
  import CommentForm from "./CommentForm.svelte";
  import { handOnInComment } from "../handOn";
  import { commentOn } from "../commentOn";
  import AssignSheet from "./AssignSheet.svelte";
  import Unconfirmed from "../Unconfirmed.svelte";
  import { copyLink } from "../copyLink";
  import LinkField from "../LinkField.svelte";
  import MinoritySheets from "./MinoritySheets.svelte";
  import WriteMinority from "./WriteMinority.svelte";
  import DecisionSheets from "./DecisionSheets.svelte";
  import NoteChair from "../NoteChair.svelte";
  import ViewWordingSheet from "./ViewWordingSheet.svelte";
  import RecordSheets from "./RecordSheets.svelte";
  import DrawnText from "../DrawnText.svelte";
  import CitedElsewhere from "./CitedElsewhere.svelte";
  import { citedByProposal, type CitedAt } from "../../core/citations";
  import StartMeeting from "../StartMeeting.svelte";
  import { loadPassages, loadPrivateActivity } from "../../core/passageClient";
  import { readPassageComments, type PassageCommentLine } from "../../core/proposalPassageComments";
  import { reasonHeading } from "../../core/edit/inline";
  import { isWorkerSnapshot } from "../../core/snapshot";
  import { watchPassage } from "../../core/passageUpdates";
  import type { SuggestionRange, PassageRecord, WordingSuggestion } from "../../core/passageIdeas";
  import PassageSuggestions from "./PassageSuggestions.svelte";
  import ReportRationale from "./ReportRationale.svelte";
  import MachineReview from "./MachineReview.svelte";
  import { flushSync, onDestroy, tick, untrack } from "svelte";
  import { followMeeting, itemNow, keptMeetings, meetingKey } from "../meeting";
  import { capitalize } from "../../core/edit/sections";
  import { readMeeting, togetherWords } from "../../core/meeting";
  import { itemStands } from "../../core/meetingLine";
  import Markdown from "../Markdown.svelte";
  import { recoveryFocus } from "../recoveryFocus";
  import { refusalText, saveWrite, type WriteRequest } from "../../core/client";
  import type { SnapProposal } from "../../core/snapshot";
  import { lastDoc, refreshSnapshot, readPassively, remembered, snapshot, textRoute, writeRecovery } from "../../core/state";
  import { numberedSegments, projectNumbering } from "../../core/structuralNumbering";
  import { articlesTouched, statusChipOf, subUnitOf } from "../../core/compute";
  import { clashesNoMore, conflictMap } from "../../core/report";
  import {
    guidanceOf,
    isDecided,
    mannerText,
    keepsOut,
    PLACEMENT_PHRASE,
    restated,
    stageOf,
    standingDecision,
    tallyWords,
    asksAdoption,
    ASKS_ADOPTION,
  } from "../../core/decision";
  import {
    isNoChange,
    minorityNext,
    minorityView,
    moreSigners,
    NO_CHANGE_ASK,
    reportsAgainst,
    ruleFor,
    signerLine,
    waitingForSigners,
  } from "../../core/minority";
  import Seg from "../Seg.svelte";
  import { amendable, recordAbove, votedBelow } from "../../core/chairStep";
  import { authorless, isAuthor as isAuthorOf, offersOn, signatureOf, type Offered } from "../../core/proposalActions";
  import { newBaseText, openAbove, ownParent, retypable, waitsFor, wordedAt, workingText } from "../../core/edit/draft";
  import { acceptSeeds, changedSeeds, openingSeeds, refiledSeeds, refiledTitle } from "../../core/edit/selection";
  import { changedPhrase, suggestionSpan, suggestionText } from "../../core/edit/proposalSuggestion";
  import { AMEND_HINT, SUGGEST_HINT, selectionActions } from "../popoverActions";
  import EditPopover from "./EditPopover.svelte";
  import Chooser from "./Chooser.svelte";
  import { ensureWorkerSession, mayComment, mayPropose, notOnList, session } from "../../core/session";
  import { DOT, fmtDate, fmtDateTime, fmtLocalDate, fmtRelative, nextStepLine, unbroken } from "../../core/format";
  import { mergeEdits, splitlines, type Edit } from "../../core/merge/merge";
  import { editsOf } from "../../core/merge/difflib";
  import Redline from "../Redline.svelte";
  import { plainBlanks } from "../../core/redline";
  import { competingIds, decidedAgainst, isWithdrawn, selectableIds, underDecidedAgainst } from "../../core/select";
  import { hashFor } from "../../core/route";
  import { dependentsOf } from "../../core/dependsOn";
  import { placesLine } from "../../core/docLabel";
  import DependsLine from "../DependsLine.svelte";
  import { goesWithLine } from "../../core/goesWith";
  import {
    clashTail,
    documentRules,
    againstParent as againstParentOf,
    amendmentsToDecide,
    carriedFrom,
    closedWith,
    differsFromRecommended,
    endedWords,
    heldFrom,
    inParent,
    takenInto,
    inParentChip,
    inParentLine,
    shownCarried,
    closedWording,
    decidedTitle,
    docTitle,
    heldNow,
    heldOver as heldOverOf,
    heldWords,
    histMeta,
    outcomeText,
    replacedBy,
    stateWords,
    withdrawAsk,
  } from "../../core/proposalView";
  import type { Correction, Placement, SetSnapshot, StatusEntry } from "../../core/snapshot";
  import { outcomeLine, outcomeTarget } from "../../core/closedYear";
  import { fittingSteps, passagesToday, placesToday, restatedOn } from "../../core/earlierText";
  import { heldText, loadFiled, loadRevisions } from "../../core/filedWording";
  import { markSeen } from "../../core/news";
  import { passageMates, sharedStanding } from "../../core/passageMates";
  import { beforeRewording, meetable, reasonsBy, revisedSinceFiling, rewordedAt, standingChip, wasAssigned } from "../../core/proposalPage";
  import { draftsLine, revisionRows, type Revision } from "../../core/revisions";
  import { sameWords } from "../../core/sameWords";
  import { titleWarning } from "../../core/titleWarning";
  import { isOwnComment } from "../../core/waiting";
  import { titleSpan, wordingChanges } from "../../core/wordingChange";
  import BehindBadge from "../BehindBadge.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import StatusChip from "../StatusChip.svelte";
  import Toast from "../Toast.svelte";
  import Editor, { justFiled, type EditOpen } from "./Editor.svelte";

  // "explanation" only lands on the Report explanation (the Reports blocker links there); it is not tracked activity.
  let { set, id, activity }: { set: SetSnapshot; id: string; activity?: ActivitySection | "explanation" } = $props();

  const p = $derived(set.proposals.find((q) => q.id === id));
  // Decided against: it no longer clashes with the rest (conflictMap), so its own page says what it would have done.
  const settled = $derived(!!p && decidedAgainst(set, p));
  // As `settled`, or an amendment under one: no earlier-text mark and no Update.
  const lapsed = $derived(!!p && underDecidedAgainst(set, p));
  const conflicts = $derived(p && p.state === "open" ? (conflictMap(set, p.id).get(p.id) ?? []) : []);
  let picks = $state<Record<string, string>>({});
  // Turned-down wording opens marked up: drawn clean, it read as the rule. The reader may still switch.
  let wordingView = $derived<"proposed" | "redline">(settled ? "redline" : "proposed");
  let comparison = $state<"parent" | "current">("parent");
  // The editor opens on the proposal's changed passages (every document it changes); a proposal with no text yet opens the chooser first.
  let edit = $state<(EditOpen & { mode: "amend" | "edit" | "agree"; parent?: SnapProposal }) | null>(null);
  let choosing = $state<"amend" | "edit" | "agree" | null>(null);
  /** What had the focus when the editor, or its section chooser, was asked for. */
  let opener: Element | null = null;
  $effect.pre(() => {
    if (edit || choosing) untrack(() => (opener ??= document.activeElement));
  });
  /**
   * The editor has closed. Saving redraws the page under it, so the browser drops the focus: give it back to what opened it, else to Edit,
   * else to the title (DESIGN §7). `first` goes before them all.
   */
  async function giveBack(first?: string) {
    const from = opener;
    opener = null;
    const page = window.location.hash;
    await tick();
    if (window.location.hash !== page) return; // off to what was just filed: the new screen takes the focus
    if ($writeRecovery === "uncertain" || $writeRecovery === "refresh") return; // the recovery button takes it
    const named = first ? document.getElementById(first) : null;
    if (named) return named.focus();
    if (document.activeElement && document.activeElement !== document.body) return;
    const targets = [from, ...document.querySelectorAll('[data-action="edit"]'), document.querySelector(".proposal-title h1")];
    targets.find((el): el is HTMLElement => el instanceof HTMLElement && el !== document.body && el.checkVisibility())?.focus();
  }
  /** "Add a reason" opens the editor at "Why?". */
  let toReason = false;
  $effect(() => {
    if (!edit || !toReason) return;
    toReason = false;
    // The editor draws the template's fields first, in the template's order.
    const at = untrack(() => set.config.template.findIndex((t) => t.heading === reasonHeading(set)));
    void tick().then(() => {
      const box = document.querySelector<HTMLTextAreaElement>(`dialog[open] textarea[id$="-section-${at}"]`);
      box?.closest("details")?.setAttribute("open", "");
      box?.focus();
    });
  });
  // A new proposal started from wording selected here, on text this proposal does not change.
  let fresh = $state<EditOpen | null>(null);
  let writing = $state.raw<SnapProposal | null>(null);
  let assignSheet = $state<ReturnType<typeof AssignSheet>>();
  const startEdit = (mode: "amend" | "edit" | "agree", why = false) => {
    toReason = why; // an earlier "Add a reason" that opened no editor leaves nothing behind
    const passages = p
      ? openingSeeds(
          set,
          p,
          docs.map((d) => d.def.id),
        )
      : [];
    if (passages.length > 0) edit = { mode, passages, ...(mode === "agree" && { agree: {} }) };
    else choosing = mode;
  };
  /** The author's ordinary edit, begun from an amendment's wording (SPEC §9). */
  const acceptInto = (c: SnapProposal) => {
    if (p) edit = { mode: "edit", passages: acceptSeeds(set, p, c), sources: { ids: [c.id], blanks: {} } };
  };
  // Back to the list keeps the ruleset's remembered selection (SPEC §8).
  const backHref = $derived(hashFor({ kind: "set", set: set.id, sel: $remembered[set.id] }));
  let commentForm = $state<CommentForm>();
  // The pinned action bar lets go while the comment box is where it stands, or it would lie over "Post comment". Anywhere else on the
  // screen the box leaves it alone: at the page's foot it went out of view as soon as the page grew.
  let commentArea = $state<HTMLElement>();
  let bar = $state<HTMLElement>();
  let windowHeight = $state(0);
  let commentSeen = $state(false);
  $effect(() => {
    if (!commentArea || !bar || !windowHeight) return;
    const strip = bar.offsetHeight + (parseFloat(getComputedStyle(bar).bottom) || 0);
    const seen = new IntersectionObserver((entries) => (commentSeen = entries.at(-1)!.isIntersecting), {
      rootMargin: `${Math.min(0, Math.ceil(strip) - windowHeight)}px 0px 0px 0px`,
    });
    seen.observe(commentArea);
    return () => {
      seen.disconnect();
      commentSeen = false;
    };
  });
  let printedAt = $state(new Date());
  let printing = $state(false); // a phone prints the background lines too, not the folded summary
  let minoritySheets = $state<MinoritySheets>();
  let decisionSheets = $state<DecisionSheets>();
  let wordingSheet = $state<ViewWordingSheet>();
  let chairStep = $state<NoteChair>();
  let upperStep = $state<NoteChair>();
  let recordSheets = $state<RecordSheets>();
  let primaryBtn: HTMLButtonElement | undefined = $state();
  let recoverBtn: HTMLButtonElement | undefined = $state();
  // The message that explains a recovery goes when the recovery does, even if another screen's read cleared it.
  let recoveryNote = $state(false);
  $effect(() => {
    if ($writeRecovery === null && recoveryNote) {
      recoveryNote = false;
      error = null;
    }
  });
  // When a recovery appears its button takes focus: the control that was just clicked is now disabled.
  const focusRecovery = recoveryFocus(untrack(() => $writeRecovery));
  $effect(() => focusRecovery($writeRecovery, recoverBtn, busy));
  let busy = $state(false);
  let confirmWithdraw = $state<number | null>(null); // the comment whose Withdraw awaits confirmation
  // A result that could not be known keeps every action off until the record has been read again: a second click could write twice.
  const blocked = $derived($writeRecovery !== null);
  const uncertain = $derived($writeRecovery === "uncertain");
  // A confirmed save whose snapshot read failed: nothing to write again, only the read to retry.
  const refreshFailed = $derived($writeRecovery === "refresh");
  // Why the greyed actions are greyed, for their tooltip; the banner says the rest.
  const stuck = $derived(uncertain ? "Check the record first." : refreshFailed ? "Retry refresh first." : undefined);
  let error = $state<string | null>(null);
  let toaster: { show: (text: string) => void } | undefined = $state();
  $effect(() => {
    const toast = toaster;
    const filed = $justFiled;
    if (!p || !toast || filed?.hash !== hashFor({ kind: "proposal", set: set.id, id: p.id })) return;
    justFiled.set(null);
    const text = filed.text ?? `Filed as #${p.id}. The committee can see it.`;
    void tick().then(() => toast.show(text)); // the live region is there before its words
  });

  const labelById = $derived.by(() => {
    const m = new Map(set.config.statuses.map((s) => [s.id, s.label]));
    return (sid: string) => m.get(sid) ?? sid;
  });
  const titleOf = (docId: string): string => docTitle(set, docId);
  const docsOf = (q: SnapProposal) => {
    // One its cycle closed is read as the committee left it, not against a text adopted since (SPEC §19).
    const closed = q.state === "closed" ? closedWording(set, q) : undefined;
    return set.documents
      .map((d) => {
        if (closed) {
          const own = closed.find((c) => c.docId === d.id);
          return { def: d, base: splitlines(own?.base ?? d.base.text), edits: own?.edits ?? [] };
        }
        // One in conflict is drawn against the text it was written on (SPEC §5).
        const written = q.behind?.written?.[d.id];
        return { def: d, base: splitlines(written?.base ?? d.base.text), edits: written?.edits ?? q.edits[d.id] ?? [] };
      })
      .filter((d) => d.edits.length > 0)
      .map(({ def, base, edits }) => ({
        def,
        base,
        edits,
        result: mergeEdits(base, [[q.id, [...edits]]]),
        touched: articlesTouched(base, [...edits], subUnitOf(set.config.documents.find((c) => c.id === def.id)?.structure)),
      }));
  };
  const docs = $derived(p ? docsOf(p) : []);
  // A new section shows the number it will take, as in Combined and Reports. Only the display is numbered: the line indices
  // that a selection maps back to (suggestFromRange) are those of the raw merge.
  const numbered = (d: Pick<(typeof docs)[number], "def" | "base" | "result">) =>
    numberedSegments(d.result.segments, projectNumbering(d.base, set.config.documents.find((c) => c.id === d.def.id)?.structure, d.result));
  /** Closed with its cycle (or folded) after a decision: the wording drawn is the decision's own, on the text of that day. One folded
      without a decision, with no parent wording kept to draw it on, shows its own as last recorded. */
  const asDecided = $derived(!!p && p.state === "closed" && (standingDecision(set, p) !== null || (!!p.folded && !p.behind?.included)));
  const displayDocs = $derived.by(() => {
    const parent = p && ownParent(set, p);
    if (!p || !parent || comparison === "current" || p.behind?.written || asDecided) return docs;
    // One its parent already holds changes nothing there now: its change is drawn on the parent's wording it was written on.
    return p.behind?.included ? docsOf({ ...p, behind: { ...p.behind, written: p.behind.included } }) : againstParentOf(set, p, parent);
  });
  /** The wording on screen is drawn on an earlier text, whose line numbers are not today's. */
  const onEarlierText = $derived(
    !!p?.behind?.written ||
      (!!p?.behind?.included && comparison === "parent") ||
      (p?.state === "closed" && docs.some((d) => d.base.join("\n") !== splitlines(d.def.base.text).join("\n"))),
  );
  /** The provisions elsewhere that cite what it changes; an amendment's own changes only (SPEC §8). */
  const citedHere = $derived.by((): { rows: CitedAt[]; docs: string[] } => {
    if (!p || p.state === "closed" || p.folded || isWithdrawn(p) || onEarlierText) return { rows: [], docs: [] };
    return citedByProposal(set, p, ownParent(set, p));
  });
  /** Withdrawn ones last: the heading counts the others. */
  const children = $derived(
    p ? set.proposals.filter((q) => q.parentId === p.id).sort((a, b) => Number(isWithdrawn(a)) - Number(isWithdrawn(b))) : [],
  );
  const unpicked = $derived(
    p
      ? Object.entries(p.blanks).filter(
          ([name]) =>
            !displayDocs.some((d) =>
              d.result.segments.some((s) => s.kind === "edit" && s.lines.some((line) => line.includes(`[[${name}]]`))),
            ),
        )
      : [],
  );
  const role = $derived($session?.roles[set.id]);
  // The bar is on the text, so a chair who leaves it mid-meeting is told the meeting is still on.
  const meetKey = $derived(role === "chair" && $session?.activityOwner ? meetingKey($session.activityOwner, set.id) : null);
  $effect(() => (meetKey === null ? undefined : followMeeting(meetKey)));
  const kept = $derived(meetKey === null ? null : readMeeting($keptMeetings[meetKey] ?? null, set, role));
  const meetingOn = $derived(kept !== null && kept.until === undefined);
  // Straight after an amendment's result the proposal above takes its own here (SPEC §5); in a meeting the bar goes there instead.
  const upper = $derived(p && !meetingOn ? recordAbove(set, p, role) : undefined);
  // What its heading and the heading's tooltip add after its number, by how it reads.
  const UPPER = {
    amended: [" as amended", " as amended"],
    unchanged: [", unchanged", ", which stays as it was"],
    reworded: [", reworded", " as it reads now"],
    "": ["", " as it reads now"],
  } as const;
  const standing = $derived(p ? standingDecision(set, p) : null);
  // The decisions a later reconsideration took back, so the history says which rows no longer stand.
  const takenBack = $derived(new Set((p?.statusHistory ?? []).flatMap((e) => (e.reconsiders === undefined ? [] : [e.reconsiders]))));
  const decisionDate = (id: string) => p?.statusHistory.find((e) => e.id === id)?.date;
  const withdrawn = $derived(p ? isWithdrawn(p) : false);
  // What became of a proposal its cycle closed (SPEC §19): the outcome the admin noted, and the proposal it was carried forward as.
  const closed = $derived(p ? closedWith(set, p) : null);
  const outcome = $derived(p ? outcomeText(set, p) : []);
  const closedAt = $derived(p?.state === "closed" ? p.stateHistory.findLast((e) => e.event === "cycle-closed")?.recordedAt : undefined);
  const from = $derived(p ? carriedFrom(set, p) : undefined);
  const replacement = $derived(p ? replacedBy(set, p) : undefined);
  const chip = $derived(p ? statusChipOf(set, p) : null);
  // What happens next for an open top-level proposal the committee has not decided; absent when the committee set no convention date,
  // or the date has passed (SPEC §8).
  // The held-over line is the page's first news for someone arriving on a phone, so it stays out of the folded part.
  const heldOver = $derived(p ? heldOverOf(set, p) : null);
  // Under the desktop width the side column comes after the discussion, so the signers are drawn before it (SPEC §5).
  const stackedQuery = typeof matchMedia === "function" ? matchMedia("(width < 64rem)") : null;
  let stacked = $state(stackedQuery?.matches ?? false);
  $effect(() => {
    if (!stackedQuery) return;
    const on = () => (stacked = stackedQuery.matches);
    stackedQuery.addEventListener("change", on);
    return () => stackedQuery.removeEventListener("change", on);
  });
  const narrowQuery = typeof matchMedia === "function" ? matchMedia("(width < 48rem)") : null;
  let narrow = $state(narrowQuery?.matches ?? false);
  $effect(() => {
    if (!narrowQuery) return;
    const on = () => (narrow = narrowQuery.matches);
    narrowQuery.addEventListener("change", on);
    return () => narrowQuery.removeEventListener("change", on);
  });
  // A sheet opened from "More actions" (sidebar or bottom bar) has no visible opener once it closes (the menu closed with the click), so the browser drops
  // focus on the page: put it back on that button. A dialog whose opener is still on screen keeps its own return.
  $effect(() => {
    const back = (e: Event) => {
      if (!(e.target instanceof HTMLDialogElement)) return;
      void tick().then(() => {
        const a = document.activeElement;
        // The closed dialog still holds focus for a moment, then the browser drops it on the page.
        if (a && a !== document.body && !a.closest("dialog:not([open])")) return;
        [...document.querySelectorAll<HTMLElement>('main [aria-label="More actions"]')].find((b) => b.offsetParent !== null)?.focus();
      });
    };
    document.addEventListener("close", back, true);
    return () => document.removeEventListener("close", back, true);
  });
  const nextStep = $derived.by(() => {
    if (p?.minorityReport && minority && p.state === "open") return minorityNext(set, p, minority);
    if (!p || p.state !== "open" || p.parentId || withdrawn || isDecided(set, p) || p.behind?.result === "empty") return "";
    return fitting ? "" : nextStepLine(set.config); // its own steps say what is next
  });
  // What this person may do here comes from the Worker's `/api/session` (core/proposalActions.ts); the Worker refuses the rest regardless (SPEC §10).
  const inCommittee = $derived(role !== undefined);
  const isChair = $derived(role === "chair");
  const proposing = $derived(mayPropose($session, set.id));
  const redacted = $derived($snapshot?.visibility === "redacted");
  const isAuthor = $derived(!!p && isAuthorOf($snapshot, set, p, $session));
  /** The amendment's words are in what it amends: nothing is left to decide on it. */
  const taken = $derived(p ? inParent(set, p) : undefined);
  /** Its outcome, or "In #M", in place of the status chip. */
  const standsAs = $derived(p ? standingChip(set, p) : null);
  const fitting = $derived(p && !lapsed ? fittingSteps(set, p) : null);
  // A closed parent is never updated, so nothing waits for it, and the Worker updates nothing under it.
  const parent = $derived(p ? ownParent(set, p) : undefined);
  const parentClosed = $derived(parent !== undefined && parent.state !== "open");
  const parentBehind = $derived(!parentClosed && parent?.behind !== undefined);
  const closedAbove = $derived(!!p && !openAbove(set, p));
  /** What is left to do with one that Update cannot bring along (SPEC §5). */
  const behindNote = $derived.by(() => {
    if (taken) return inParentLine(taken);
    if (!p?.behind || p.state !== "open" || lapsed || fitting || (p.locked && !isDecided(set, p))) return "";
    if (p.behind.result === "empty") return p.parentId ? "" : "Nothing is left to do. It is closed when the year is closed.";
    if (p.behind.result === "rebased")
      return isDecided(set, p) ? "The decision stays: the wording is restated on the new text, not changed." : "";
    if (p.passedFirst !== undefined || p.minorityReport || isDecided(set, p)) return "";
    // Said only where that vote is all that keeps Edit away (`offersOn`).
    const voting = retypable(p) && !parentBehind && !closedAbove && votedBelow(set, p);
    return voting ? `It can be edited once the vote on #${voting.id}, an amendment to it, is decided or closed.` : "";
  });
  // What Edit and Amend wait for, in the words Save refuses them with (SPEC §5). A conflict is said by the badge: no update to wait for.
  const waits = $derived(p ? waitsFor(set, p, { name: $session?.name, mayPropose: proposing, redacted }) : "");
  const statusDef = (sid: string) => set.config.statuses.find((x) => x.id === sid);
  /** What the chair's bar being on it makes of it, in the members' line's own words. */
  const meetingMark = $derived(
    p && $itemNow?.set === set.id && $itemNow.item === p.id ? itemStands(set, p, new Date().toLocaleDateString("en-CA")).mark : null,
  );
  /** Location line: same expressions as the Proposals row, for this one proposal. */
  const today = $derived(p ? passagesToday(set, p) : []);
  const touchedText = $derived(
    // One that no longer fits is cited where its passage stands now: its own text has older numbers.
    today.some((t) => t.cites.length)
      ? today.flatMap((t) => t.cites).join("; ")
      : placesLine(
          set.config.documents,
          docs.map((d) => ({ docId: d.def.id, touched: d.touched })),
        ),
  );
  /** The rule each changed document is adopted by, strictest first; the chip names the strictest. */
  const rules = $derived(
    documentRules(
      set,
      docs.map((d) => ({ docId: d.def.id, base: d.base, edits: [...d.edits] })),
    ),
  );
  const proc = $derived(rules[0] ?? { label: "", detail: undefined, exceptional: false });
  const rulesDiffer = $derived(new Set(rules.map((r) => `${r.label}\n${r.detail ?? ""}`)).size > 1);

  const rule = $derived($snapshot ? ruleFor($snapshot, set) : null);
  // A set that bars minority reports shows a declared one as an ordinary proposal, with the note (SPEC §5).
  // The declaration as recorded, whatever the rule: withdrawing a signature or the declaration still works where the rule bars them (SPEC §5).
  const record = $derived(p && $snapshot ? minorityView($snapshot, set, p) : null);
  const minority = $derived(rule?.allowed ? record : null);
  const answeredBy = $derived(p && rule?.allowed ? reportsAgainst(set, p) : []);
  const short = $derived(new Map($snapshot ? waitingForSigners($snapshot, set).map((w) => [w.p.id, w.needs]) : []));
  // A minority report and the decision it answers are listed apart from competing versions: the committee does not choose between them.
  const reportIds = $derived([
    ...new Set([...answeredBy.map((x) => x.id), ...(p && minority?.for && minority.for.id !== p.id ? [minority.for.id] : [])]),
  ]);
  const competing = $derived(p ? competingIds(set.proposals, p).filter((x) => !reportIds.includes(x)) : []);
  const dependents = $derived(p ? dependentsOf(set.proposals, p) : []);
  /** The others on this passage that no line above names: those to read together with it, and what competes with the wording it amends. */
  const mates = $derived.by(() => {
    if (!p) return { unit: "", beside: [], rivals: [], alike: [] };
    const { unit, mates } = passageMates(set, p);
    const others = mates.filter((m) => !competing.includes(m.p.id));
    const rivals = others.filter((m) => m.words.startsWith("competing version"));
    // Two that give the shared words alike merge as one change, so no conflict is found between them (SPEC §6).
    const alike = others.filter((m) => !rivals.includes(m) && sameWords(set, p!, m.p));
    return { unit, rivals, alike, beside: others.filter((m) => !rivals.includes(m) && !alike.includes(m) && !conflicts.includes(m.p.id)) };
  });
  /** Combined with this one and those beside it ticked; "" where they cannot all be selected. */
  const together = $derived.by(() => {
    const ids = p ? [p.id, ...mates.beside.map((m) => m.p.id)] : [];
    return selectableIds(set, ids).length === ids.length
      ? hashFor({ kind: "combine", set: set.id, sel: { ids, blanks: {} }, glance: true })
      : "";
  });
  // shortcut: matches the signed-in name, so a namesake sees the wrong button (the Worker still acts on the real caller); upgrade by serving the caller's own signatures from /api/session.
  const mySignature = $derived(p ? signatureOf($snapshot, p, $session) : undefined);
  type Action = {
    id?: "status" | "edit";
    label: string;
    run: (event: Event & { currentTarget: HTMLElement }) => void;
    primary?: boolean;
    danger?: boolean;
    title?: string;
    /** Writes nothing, so it stays on while a write is in flight or unconfirmed. */
    read?: boolean;
  };
  const decided = $derived(p ? statusDef(p.status)?.decided === true : false);
  const decidedLock = $derived(p !== undefined && p.locked && decided);
  let privateDiscussion = $state.raw<PassageRecord | null>(null);
  // "The author decides" is not said to the author, nor where the chair answers for one who has left.
  const suggestHint = $derived(privateDiscussion?.proposer === "other" ? SUGGEST_HINT : undefined);
  const authorGone = $derived(!!p && authorless(p, privateDiscussion));
  const offers = $derived(p && $snapshot ? offersOn($snapshot, set, p, $session, privateDiscussion) : new Set<Offered>());
  // One in conflict is retyped (Update), not edited.
  const canEdit = $derived(offers.has("edit") && p?.behind?.result !== "conflict");
  /** On a site that hides names every member reads as the author: there the private record says who is. */
  const ownDraft = $derived(offers.has("edit") && isAuthor && (!redacted || privateDiscussion?.proposer === "self"));
  /** Update went through here: this line takes the button's place, so nothing else slides under the pointer, and the focus. */
  let updatedHere = $state<string>();
  let updatedLine = $state<HTMLElement>();
  const UPDATE = "Update to the current text";
  const COPY_LINK = "Copy link";
  const GOES_WITH = "Goes with";
  let manualLink = $state("");
  async function copyPageLink(id: string) {
    const url = new URL(hashFor({ kind: "proposal", set: set.id, id }), window.location.href).href;
    manualLink = (await copyLink(url)) ? "" : url;
    if (!manualLink) toaster?.show("Link copied.");
  }
  const actions = $derived.by((): Action[] => {
    if (!p) return [];
    const proposal = p;
    const update: Action | undefined = offers.has("update")
      ? {
          label: UPDATE,
          run: () => {
            const before = { title: proposal.title, where: touchedText };
            const said = () =>
              [
                "Updated.",
                p && p.title !== before.title ? `Its title is now “${p.title}”.` : "",
                touchedText && touchedText !== before.where ? `It is now at ${touchedText}.` : "",
              ]
                .filter(Boolean)
                .join(" ");
            void act(
              said,
              (post) => post(`/api/proposal/${proposal.number}/rebase`, { set: set.id, expectedRev: proposal.revision }),
              (data) => void markOwnActivity(set.id, proposal.number, "wording", Number(data["revision"])),
            ).then(async (saved) => {
              if (!saved || p?.id !== proposal.id) return;
              updatedHere = proposal.id;
              await tick();
              if (updatedLine?.offsetParent) updatedLine.focus();
            });
          },
        }
      : undefined;
    const copy: Action = { label: COPY_LINK, read: true, run: () => void copyPageLink(proposal.id) };
    const outcome: Action[] = offers.has("outcome")
      ? [{ label: outcomeTarget(set, proposal)!.label, run: () => recordSheets?.open("outcome") }]
      : [];
    if (!inCommittee) return [...(update ? [update] : []), ...outcome, copy];
    // Sign is a member's primary action on a minority report they have not signed (DESIGN §8).
    const signFirst = offers.has("sign") && !redacted;
    const updatable = retypable(proposal);
    const list: Action[] = [{ label: "Comment", primary: !signFirst, run: () => commentForm?.reveal() }];
    if (update) list.unshift(update);
    const edit: Action = { id: "edit", label: updatable ? "Update" : "Edit", run: () => startEdit("edit") };
    // Second for the author of an undecided proposal, before Amend (SPEC §9).
    if (ownDraft && !updatable) list.push(edit);
    // SPEC §8: someone who cannot propose has it among the actions; the panel that holds it sits down the page.
    if (!proposing && privateDiscussion?.canSuggest)
      list.push({ label: "Suggest wording", title: suggestHint, run: (event) => suggestionPanel?.suggest(event.currentTarget) });
    if (offers.has("sign")) list.push({ label: "Add my name", primary: signFirst, run: () => minoritySheets?.openSign() });
    if (offers.has("change-reservation")) list.push({ label: "Change my note", run: () => minoritySheets?.openSign() });
    if (offers.has("unsign"))
      list.push({
        label: "Take my name off",
        run: () =>
          void act(redacted ? "If your name was on it, it is taken off." : "Your name is taken off.", (post) =>
            post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "unsign" }),
          ),
      });
    if (offers.has("undeclare"))
      list.push({
        label: "Withdraw the declaration",
        run: () => {
          if (isAuthor && !window.confirm("Withdraw the declaration and remove all signatures from this minority report?")) return;
          void act("Declaration withdrawn.", (post) =>
            post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "undeclare" }),
          );
        },
      });
    if (offers.has("declare")) list.push({ label: "Declare as minority report", run: () => minoritySheets?.openDeclare() });
    if (offers.has("answer")) list.push({ label: "Write a minority report", run: () => (writing = proposal) });
    if (offers.has("assign")) list.push({ label: "Assign to…", run: () => void assignSheet?.open() });
    if (offers.has("amend")) list.push({ label: "Amend", title: AMEND_HINT, run: () => startEdit("amend") });
    // Wording one convention passed is ratified as it stands (SPEC §5): no edit, amendment or agreed wording; it can be re-filed as a new proposal.
    if (offers.has("refile"))
      list.push({
        label: "Re-file as a new first-passage proposal",
        run: () => {
          fresh = {
            passages: docs.flatMap((d) => changedSeeds(set, proposal, d.def.id)),
            sources: { ids: [proposal.id], blanks: {} },
            refiledFrom: proposal.number,
          };
        },
      });
    // The chair's button is named for what it does.
    if (offers.has("record") || offers.has("try"))
      list.push({ label: offers.has("record") ? "Record as agreed wording" : "Try out a wording", run: () => startEdit("agree") });
    if (offers.has("file-alone") && parent) {
      const above = parent;
      const passages = proposal.behind?.result === "conflict" ? [] : set.documents.flatMap((d) => refiledSeeds(set, proposal, d.id));
      if (passages.length)
        list.push({
          label: "File as a new proposal",
          run: () => {
            const kept = passages.map((s) => s.text).join("\n");
            const blanks = Object.entries({ ...above.blanks, ...proposal.blanks }).filter(([name]) => kept.includes(`[[${name}]]`));
            fresh = { passages, prefill: { title: refiledTitle(set, proposal), body: proposal.body, blanks: Object.fromEntries(blanks) } };
          },
        });
    }
    if (offers.has("edit") && updatable) list.unshift(edit);
    else if (offers.has("edit") && !ownDraft) list.push(edit);
    if (offers.has("title")) list.push({ label: "Change title", run: () => recordSheets?.open("title") });
    if (offers.has("condition")) list.push({ label: "Change the Depends on line", run: () => recordSheets?.open("condition") });
    if (offers.has("status"))
      list.push({
        id: "status",
        label: "Set status",
        title: "Mark where the proposal stands. It records no decision.",
        run: () => decisionSheets?.openStatus(),
      });
    if (offers.has("place")) list.push({ label: "Record a placement vote", run: () => decisionSheets?.openPlacement() });
    if (offers.has("relate")) list.push({ label: "Competing versions", run: () => decisionSheets?.openAlternatives() });
    if (offers.has("tie"))
      list.push({ label: GOES_WITH, title: "Say which proposals the committee takes together.", run: () => decisionSheets?.openTie() });
    if (offers.has("withdraw"))
      list.push({
        label: "Withdraw",
        danger: true,
        run: () => decisionSheets?.openWithdraw("withdraw"),
      });
    if (offers.has("restore")) {
      list.push({
        label: "Restore",
        run: () => decisionSheets?.openWithdraw("restore"),
      });
    }
    list.push(...outcome, copy);
    return list;
  });
  // One gold button per layer (DESIGN §3): an open dialog owns it; else Post comment once the field has text, else the role's primary action.
  const minorityOpen = $derived(minoritySheets?.isOpen() ?? false);
  const decisionSheetOpen = $derived(decisionSheets?.isOpen() ?? false);
  const dialogOpen = $derived(
    decisionSheetOpen ||
      minorityOpen ||
      writing !== null ||
      (assignSheet?.isOpen() ?? false) ||
      (recordSheets?.isOpen() ?? false) ||
      wordingSheet?.isOpen() ||
      edit !== null ||
      choosing !== null ||
      fresh !== null,
  );
  const typing = $derived(commentForm?.typing() ?? false);
  const pagePrimary = $derived(!dialogOpen && !typing);
  // Gold says "this is the thing to do here", and for the chair that is the decision, which has no expected outcome (DESIGN §8).
  const deciding = $derived(isChair && (!!chairStep?.offered() || !!upper));
  const isGold = (a: Action) => pagePrimary && !(deciding && a.label === "Comment");
  const stage = $derived(p ? stageOf(set, p) : null);
  // Read in context: this proposal alone, or added to the selection the reader already holds (SPEC §8 item 3).
  const held = $derived(selectableIds(set, $remembered[set.id]?.ids ?? []));
  /** The passage as the text has it now: one link for each document it changes. */
  const seeToday = $derived.by((): Array<{ label: string; href: string }> => {
    const places = p ? placesToday(set, p) : [];
    if (places.length < 2) return [{ label: "See it in the text today", href: hashFor({ kind: "text", set: set.id, ...places[0] }) }];
    return places.map((at) => ({ label: `See it today in ${titleOf(at.doc)}`, href: hashFor({ kind: "text", set: set.id, ...at }) }));
  });
  const readIn = $derived.by((): Array<{ label: string; href: string }> => {
    if (!p) return [];
    // Closed: there is nothing to combine.
    if (p.state === "closed") return seeToday;
    // One that cannot be selected is only looked at: the held selection stays as it is.
    if (!selectableIds(set, [p.id]).length)
      return [
        { label: "Read in context", href: hashFor({ kind: "combine", set: set.id, sel: { ids: [p.id], blanks: {} }, glance: true }) },
      ];
    const adding = held.length > 0 && !held.includes(p.id);
    const sel = { ...($remembered[set.id] ?? { blanks: {} }), ids: adding ? [...held, p.id] : held.includes(p.id) ? held : [p.id] };
    return [{ label: adding ? "Add to combination" : "Read in context", href: hashFor({ kind: "combine", set: set.id, sel }) }];
  });
  // "Copy link" is never the one button on offer: a reader with nothing else to do gets "Sign in" there. Nor is "Goes with", which is
  // never the thing to do here: both wait under "⋯".
  const primary = $derived(actions.find((a) => a.primary) ?? actions.find((a) => a.label !== COPY_LINK && a.label !== GOES_WITH));
  const rest = $derived(primary ? actions.filter((a) => a !== primary) : actions);
  // Where the side column's buttons are not drawn, the author's Edit stands on the bar, not under "⋯".
  const barEdit = $derived(stacked && ownDraft ? rest.find((a) => a.id === "edit") : undefined);
  const barRest = $derived(rest.filter((a) => a !== barEdit));
  /** The author of an open proposal that gives no reason is asked for one beside the wording. */
  const noReason = $derived.by(() => {
    const heading = reasonHeading(set);
    return !!p && canEdit && ownDraft && heading !== null && !p.body.some((s) => s.heading === heading && s.text.trim() !== "");
  });
  // The rail keeps taking part in view; the chair's other actions and the rarer ones wait under More. A lone one is shown as itself.
  const rail = $derived.by(() => {
    const keep = actions.filter(
      (a) =>
        a.primary ||
        ["Update", UPDATE, "Comment", ownDraft && !retypable(p!) ? "Edit" : "Amend", "Suggest wording", "Competing versions"].includes(
          a.label,
        ),
    );
    const others = actions.filter((a) => !keep.includes(a) && a.label !== COPY_LINK);
    // "Copy link" always waits under More, and never by itself pushes a lone action in there with it.
    const copy = actions.filter((a) => a.label === COPY_LINK);
    const more = others.length > 1 ? [...others, ...copy] : copy;
    return { keep: actions.filter((a) => !more.includes(a)), more };
  });

  const decidedStatus = $derived(new Set(set.config.statuses.filter((d) => d.decided === true).map((d) => d.id)));
  // The wording the vote was opened or agreed on, while it is still the one being voted on: a fold since then changed it (SPEC §5),
  // and the page then shows the wording voted on itself. Competing versions related since leave the words as they were.
  const wordingFrom = $derived(p && wordedAt(p));
  const considered = $derived(
    p && stage?.kind === "considering"
      ? p.considerationHistory.findLast(
          (e) => (e.action === "begin" || e.action === "agree") && (e.boundRev ?? 0) >= (wordingFrom ?? Infinity),
        )
      : undefined,
  );

  /**
   * Every write goes through `saveWrite` (stale-tab guard, one POST, one snapshot read). A refusal keeps whatever the person typed and
   * says why; a result that cannot be known is never repeated for them. True when the Worker accepted it.
   */
  let lastRefusal: string | null = null; // the code of the last refused write, for an action that answers one refusal itself
  const act = async (
    label: string | (() => string),
    request: WriteRequest,
    confirmed?: (data: Record<string, unknown>) => void,
  ): Promise<boolean> => {
    error = null;
    lastRefusal = null;
    busy = true;
    try {
      const out = await saveWrite(request, confirmed);
      switch (out.kind) {
        case "preflight-failed":
          error = out.message;
          return false;
        case "refused":
          lastRefusal = out.refusal.error;
          error = `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
          if (out.refusal.error === "signed-out") session.set(null);
          return false;
        case "uncertain":
          recoveryNote = true; // the banner says it, naming the write
          return false;
        default:
          if (out.kind === "saved-refresh-failed") {
            recoveryNote = true;
            error = "Saved, but the page could not refresh.";
          } else error = null; // a refused second click while this write was in flight left its alert behind
          toaster?.show(typeof label === "string" ? label : label());
          return true;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "Save failed.";
      return false;
    } finally {
      busy = false;
    }
  };

  /** Recovery for an uncertain or a saved-but-unread action: only the snapshot read, never a second write. */
  const checkRecord = async () => {
    busy = true;
    try {
      const fromComment = commentForm?.awaitingRecord() ?? false;
      const fromStep = [chairStep, upperStep].find((s) => s?.awaitingRecord());
      await refreshSnapshot();
      if ($writeRecovery !== null) {
        error = "The record could not be read yet. Try again.";
        return;
      }
      error = null;
      await tick();
      if (fromStep?.focus()) return;
      if (fromComment || !primaryBtn) commentForm?.focus();
      else primaryBtn.focus();
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };

  const discussionSet = $derived(set.id);
  const discussionNumber = $derived(p?.number);
  let suggestionPanel = $state<PassageSuggestions>();
  const liveRecord = $derived(isWorkerSnapshot($snapshot));
  // Whoever may comment already polls the page's private record below, and that read says when the instance moved: one poll per page, not two
  // (SPEC §15). Everyone else, and a page for a proposal the snapshot does not hold yet ("No such proposal"), follows the snapshot itself.
  const privateRead = $derived(discussionNumber !== undefined && mayComment($session, discussionSet));
  $effect(() => {
    if (!liveRecord || privateRead) return;
    let mounted = true;
    const refresh = (alive = () => mounted) => readPassively(undefined, alive);
    if (!untrack(() => p)) void refresh().catch(() => {}); // a proposal the snapshot lacks is read at once; one it holds waits for the first tick
    const stop = watchPassage(refresh);
    return () => {
      mounted = false;
      stop();
    };
  });

  let discussionError = $state(false);
  let discussionLoading = $state(false);
  let readDiscussion = $state<() => Promise<unknown>>(async () => {});
  $effect(() => {
    const who = $session,
      setId = discussionSet,
      number = discussionNumber;
    privateDiscussion = null;
    discussionError = false;
    discussionLoading = false;
    if (number === undefined || !mayComment(who, setId)) return;
    discussionLoading = true;
    let mounted = true;
    let issued = 0;
    let version = -1;
    const read = async (alive = () => mounted) => {
      const seq = ++issued;
      const current = () => mounted && alive() && seq === issued && session.get() === who;
      // This read is the page's only poll (`privateRead`): when it cannot say the instance moved, the snapshot is read in its place.
      const follow = () => (isWorkerSnapshot(snapshot.get()) ? readPassively(undefined, alive).catch(() => {}) : undefined);
      let next: PassageRecord | null;
      try {
        next = await loadPassages(setId, { number }, current);
      } catch (error) {
        if (current()) {
          discussionError = true;
          discussionLoading = false;
        }
        await follow();
        throw error;
      }
      if (!current()) return;
      discussionError = false;
      discussionLoading = false;
      if (!next) {
        privateDiscussion = null;
        await follow();
        return;
      }
      if (next.dataVersion < version) return;
      version = next.dataVersion;
      privateDiscussion = next;
      // The instance moved past the record this page holds (a status, a decision, a wording): read it, so the page never lags the list.
      if (next.dataVersion > (snapshot.get()?.revision ?? 0)) await follow();
    };
    readDiscussion = read;
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => {
      mounted = false;
      stop();
    };
  });
  // A save, restore or withdrawal made from this page moves the snapshot: read the private record then, not at the next poll, or
  // "Suggest wording" stays as it was before.
  $effect(() => {
    void [p?.revision, p?.state, p?.locked, p?.status, p?.passedFirst, !!p?.minorityReport];
    untrack(() => {
      if (privateDiscussion && privateDiscussion.dataVersion < (snapshot.get()?.revision ?? 0)) void readDiscussion().catch(() => {});
    });
  });

  function suggestFromRange(proposal: SnapProposal, docId: string, selection: Range) {
    if (!privateDiscussion?.canSuggest || privateDiscussion.revision !== proposal.revision || !suggestionPanel?.ready()) return;
    if (onEarlierText) return; // the lines on screen are an earlier text's, not the ones a suggestion would name
    const revision = privateDiscussion.revision;
    const source = suggestionText(set, proposal, docId, privateDiscussion?.pendingDraft);
    const lines = splitlines(source);
    const rendered = displayDocs.find((doc) => doc.def.id === docId);
    const renderedLines = rendered?.result.segments.flatMap((segment) =>
      segment.kind === "edit" ? segment.lines : rendered.base.slice(...segment.base),
    );
    const sameSource = renderedLines?.length === lines.length && renderedLines.every((line, i) => line === lines[i]);
    const elementOf = (node: Node) => (node instanceof HTMLElement ? node : node.parentElement);
    // Only a selection inside the redline's own marked wording may fall back to a phrase of the changed lines: an unchanged
    // paragraph whose rendering differs from its source (emphasis, a link) must not match a changed line elsewhere.
    const inChange = (node: Node) => {
      const element = elementOf(node);
      return !!element?.closest(".hunk") && !element.closest("[data-line], [data-suggestion-line], .insertion-context");
    };
    const locate = (node: Node, offset: number) => {
      const line = elementOf(node)?.closest<HTMLElement>("[data-suggestion-line], [data-line]");
      if (!line) return undefined;
      let index = Number(line.dataset["suggestionLine"]);
      if (line.dataset["line"] !== undefined) {
        const baseLine = Number(line.dataset["line"]);
        index = baseLine;
        for (const segment of rendered?.result.segments ?? []) {
          if (segment.kind !== "edit") continue;
          if (segment.base[1] <= baseLine) index += segment.lines.length - (segment.base[1] - segment.base[0]);
          else if (segment.base[0] <= baseLine) return undefined;
        }
      }
      const markdownPrefix = Number(line.dataset["linePrefix"] ?? 0);
      if (line.textContent !== lines[index]?.slice(markdownPrefix)) return undefined;
      const leading = document.createRange();
      leading.selectNodeContents(line);
      leading.setEnd(node, offset);
      return { index, column: markdownPrefix + leading.toString().length };
    };
    const from = locate(selection.startContainer, selection.startOffset);
    const to = locate(selection.endContainer, selection.endOffset);
    const origin = elementOf(selection.startContainer)?.closest<HTMLElement>("p, h2, h3");
    if (!origin) return;
    const quote = selection.cloneContents();
    quote.querySelectorAll("del, .note").forEach((node) => node.remove());
    const phrase = quote.textContent?.trim() ?? "";
    const query = phrase.slice(0, 80);
    const bounds =
      sameSource &&
      from &&
      to &&
      to.index >= from.index &&
      selection.startContainer.parentElement?.closest(".hunk") === selection.endContainer.parentElement?.closest(".hunk")
        ? { start: from.index, end: to.index + 1, startColumn: from.column, endColumn: to.column }
        : sameSource && inChange(selection.startContainer) && inChange(selection.endContainer)
          ? changedPhrase(newBaseText(set, ownParent(set, proposal), docId), lines, phrase)
          : undefined;
    return {
      label: "Suggest wording",
      hint: suggestHint,
      run: () => {
        origin.tabIndex = -1;
        suggestionPanel?.openHighlight({ docId, revision, source, origin, bounds, query });
      },
    };
  }

  // The chair opens a saved suggestion in the preview (SPEC §9): the same guards as offering it, and the wording is the chair's to record or not.
  function previewSuggestion(suggestion: WordingSuggestion, range: SuggestionRange, expectedRev: number) {
    // The review sheet's line numbers are those of the wording under consideration, and the preview opens on the current wording: they must be the same revision.
    if (!p || privateDiscussion?.revision !== expectedRev || privateDiscussion.revision !== p.revision) return false;
    const baseSha = set.documents.find((d) => d.id === range.docId)?.base.sha;
    edit = {
      mode: "agree",
      passages: [{ docId: range.docId, start: range.start, end: range.end, baseSha }],
      agree: {
        suggestion: {
          suggestionId: suggestion.suggestionId,
          expectedRev,
          range,
          replacement: suggestion.replacement,
          suggestedBy: suggestion.author,
        },
      },
    };
    return true;
  }

  function offerWording(suggestion: WordingSuggestion, range: SuggestionRange, expectedRev: number) {
    if (!p || privateDiscussion?.revision !== expectedRev || privateDiscussion.revision !== p.revision) return false;
    const baseSha = set.documents.find((d) => d.id === range.docId)?.base.sha;
    const { pendingDraft } = privateDiscussion;
    const parent: SnapProposal = {
      ...p,
      behind: undefined,
      blanks: pendingDraft?.blanks ?? p.blanks,
      edits: Object.fromEntries(
        set.documents.map((doc) => [doc.id, editsOf(splitlines(doc.base.text), splitlines(suggestionText(set, p!, doc.id, pendingDraft)))]),
      ),
    };
    edit = {
      mode: "amend",
      parent,
      passages: [{ docId: range.docId, start: range.start, end: range.end, baseSha }],
      suggestionOffer: {
        suggestionId: suggestion.suggestionId,
        expectedRev,
        range,
        replacement: suggestion.replacement,
        suggestedBy: suggestion.author,
      },
    };
    return true;
  }

  let activityAccount = $state.raw<{ who: typeof $session; owner?: string }>();
  const owner = $derived(activityAccount?.who === $session ? activityAccount?.owner : undefined);
  const seen = $derived.by(() => {
    void $activityChanged;
    return p ? readActivity(owner, set.id, p.number) : {};
  });
  const wordingRev = $derived(p?.wordingRevision ?? p?.revision ?? 0);
  /** Only wording still waiting, as the list counts it: one already answered is not news. */
  const suggestionIds = $derived(privateDiscussion?.suggestions.filter((s) => s.disposition === "open").map((s) => s.suggestionId));
  const amendmentIds = $derived(children.filter((child) => !isWithdrawn(child)).map((child) => child.number));
  /** The comments that count: a withdrawn one stays in the record and out of the number. */
  const liveComments = $derived(p?.comments.filter((c) => !c.withdrawnAt) ?? []);
  const commentIds = $derived(liveComments.flatMap((comment) => (comment.id === undefined ? [] : [comment.id])));
  const newComments = $derived(commentIds.length === liveComments.length ? unseenComments(liveComments, seen.comments) : []);
  const newSuggestions = $derived(unseenItems(suggestionIds ?? [], seen.suggestions));
  // One already in this wording, or decided, is not news to act on; opening the page takes every one as seen.
  const newAmendments = $derived(unseenItems(p ? amendmentsToDecide(set, p).map((c) => c.number) : [], seen.amendments));
  const wordingNew = $derived(seen.wording !== undefined && seen.wording < wordingRev);
  /** The committee's comments on the adopted text where this changes it: none for a reader who may not read them. */
  let passageLines = $state.raw<PassageCommentLine[]>([]);
  const passageKey = $derived(`${set.id}/${p?.number}/${p?.revision}/${p?.state}`);
  const recordVersion = $derived($snapshot?.revision);
  $effect(() => {
    void [passageKey, $session];
    passageLines = [];
  });
  $effect(() => {
    void [passageKey, recordVersion, $session];
    const held = untrack(() => p);
    if (!held) return;
    let live = true;
    void untrack(() => readPassageComments(set, held, () => live))
      .then((lines) => {
        if (live) passageLines = lines;
      })
      .catch(() => {}); // the count is a pointer: what it points at is on Text
    return () => {
      live = false;
    };
  });
  let comparisonSheet = $state<ProposalComparison>();
  // Every revision since filing (SPEC §5): the snapshot carries only the one readers see. Read when asked for, or when a line of the page
  // rests on it; it is drawn only when asked for.
  let revisions = $state.raw<Revision[] | "failed" | null>(null);
  let revisionsShown = $state(false);
  let revisionsFailed = $state(false);
  const known = $derived(Array.isArray(revisions) ? revisions : undefined);
  const listed = $derived(revisionRows(known ?? [], p?.parentId));
  const drafts = $derived(draftsLine(known ?? []));
  let revisionReads = 0;
  // Words, not the objects they come from: every refresh of the record hands over a new set and a new proposal.
  const setId = $derived(set.id);
  const pageOf = $derived(`${set.id}/${p?.number}`);
  const pageAt = $derived(`${pageOf}/${p?.revision}`);
  /** The page and revision the list was last read for. */
  let readFor = "";
  /** What is on screen stays until the answer is in. */
  const readRevisions = async (): Promise<void> => {
    if (!p) return;
    const mine = ++revisionReads;
    readFor = pageAt;
    if (revisions === "failed") revisions = null;
    revisionsFailed = false;
    const got = await loadRevisions(set.id, p.number).catch(() => "failed" as const);
    if (mine !== revisionReads) return;
    // A list already on screen stays, with the failure said above it.
    if (got === "failed" && known) revisionsFailed = true;
    else revisions = got;
  };
  let revisionsLabel = $state<HTMLElement>();
  // Each of these presses takes its own button away: the focus goes to the heading of the list first.
  const showRevisions = () => {
    revisionsLabel?.focus();
    revisionsShown = true;
    if (!known) void readRevisions();
  };
  const retryRevisions = () => {
    revisionsLabel?.focus();
    void readRevisions();
  };
  $effect(() => {
    void pageOf;
    revisionReads++;
    readFor = "";
    revisions = null;
    revisionsShown = false;
    revisionsFailed = false;
    sinceTitle = [];
  });
  const reworded = $derived(p && rewordedAt(p, known));
  // New wording can arrive while the page is being read: say so then. One's own save is marked read as it is made, so it says nothing.
  let opened = $state.raw<{ page: string; rev: number }>();
  const changedHere = $derived(!!p && opened?.page === pageOf && wordingRev > opened.rev && (!owner || wordingNew));
  $effect(() => {
    const page = pageOf;
    untrack(() => {
      if (p && opened?.page !== page) opened = { page, rev: wordingRev };
    });
  });
  /** Who may put the title right is told when a later change of wording left it behind (SPEC §9). */
  const checksTitle = $derived(
    p?.state === "open" && !p.minorityReport && (offers.has("title") || isChair || (isAuthor && !redacted) || ownDraft),
  );
  const needsRevisions = $derived(
    !!p &&
      liveRecord &&
      revisedSinceFiling(p) &&
      (checksTitle || (wasAssigned(p) && !redacted) || (reworded === "unknown" && p.comments.length > 0)),
  );
  // A new revision while the page is open makes a loaded list stale: read again where it is used, else dropped.
  $effect(() => {
    const at = pageAt;
    const needed = needsRevisions;
    untrack(() => {
      if (readFor === at) return;
      if (needed || revisionsShown) void readRevisions();
      else revisions = null;
    });
  });
  /** The wording as it was when the title was written, against today's. */
  let sinceTitle = $state.raw<Array<{ before: string; after: string }>>([]);
  const sinceSpan = $derived((checksTitle && known && titleSpan(known)?.join("-")) || "");
  $effect(() => {
    void pageOf;
    const span = sinceSpan;
    const number = untrack(() => p?.number);
    if (!span || number === undefined) return void (sinceTitle = []);
    let alive = true;
    const held = untrack(() => heldText(set));
    const [from, to] = span.split("-").map(Number) as [number, number];
    void loadFiled(setId, number, from, to)
      .then((got) => {
        if (alive && got !== "denied") sinceTitle = wordingChanges(...got, held).flatMap((c) => (c.kind === "same" ? [c] : []));
      })
      .catch(() => {
        if (alive) sinceTitle = []; // the line is a help: without the read nothing is said
      });
    return () => {
      alive = false;
    };
  });
  const titleSays = $derived(p && checksTitle ? titleWarning(p.title, sinceTitle) : "");

  /** The reader's own comments, by the Worker's word: asked only where names are hidden, since elsewhere the name tells (SPEC §9, §20). */
  let ownComments = $state.raw<ReadonlySet<number>>();
  /** Whose they are and how many there are: another reader's answer is never kept, and a new comment asks again. */
  const asker = $derived(redacted && p && mayComment($session, set.id) ? ($session?.activityOwner ?? "") : "");
  const asked = $derived(`${pageOf}/${asker}`);
  const commentCount = $derived(p?.comments.length ?? 0);
  $effect(() => {
    void asked;
    ownComments = undefined;
  });
  $effect(() => {
    void [asked, commentCount];
    const who = asker;
    const number = untrack(() => p?.number);
    if (!who || number === undefined) return;
    const stop = new AbortController();
    void loadPrivateActivity(setId, [number], stop.signal)
      .then((got) => {
        if (!stop.signal.aborted && session.get()?.activityOwner === who) ownComments = got?.ownComments;
      })
      .catch(() => {}); // no button then: the Worker would take the withdrawal, but nobody is offered another's
    return () => stop.abort();
  });
  const reasonsOf = $derived(p && !redacted ? reasonsBy(p, known) : "");
  /** A passage quoted from the wording, with its blanks as the wording draws them. */
  const quoted = (text: string) =>
    text
      .split("\n")
      .map((line) => plainBlanks(line, (name) => picks[name], p?.blanks))
      .join("\n");
  let handledActivity: ActivitySection | "explanation" | undefined;

  $effect(() => {
    const who = $session;
    let alive = true;
    void activityOwner(who).then((account) => {
      if (alive && session.get() === who) activityAccount = { who, owner: account };
    });
    return () => {
      alive = false;
    };
  });

  // Opening clears the list's "Updated" mark; the page says so once, with what changed that no line below says (SPEC §10).
  let updatedOnOpen = $state.raw<{ id: string; words: string }>();
  $effect(() => {
    if (!p || !owner) return;
    const before = readActivity(owner, set.id, p.number);
    if (updatedSince(before, p)) {
      const said = changesSince(
        set,
        before,
        p,
        untrack(() => ({ wording: wordingNew ? wordingRev : undefined, comments: newComments.length ? "new" : "" })),
      );
      updatedOnOpen = { id: p.id, words: said.join(", ") };
    }
    markSeen(owner, set, p);
  });

  $effect(() => {
    if (!p || !owner) return;
    markActivity(owner, set.id, p.number, "wording", wordingRev, true);
    if (commentIds.length === liveComments.length) markActivity(owner, set.id, p.number, "comments", commentIds, true);
    markActivity(owner, set.id, p.number, "amendments", amendmentIds, true);
    if (suggestionIds) markActivity(owner, set.id, p.number, "suggestions", suggestionIds, true);
  });

  // Leaving the page reads its comments: the Discussion was on it. While it is open they stay "new".
  onDestroy(() => {
    // Not after sign-out, which unmounts the page: teardown still reads the old values, so the live session is asked.
    if (session.get() === null || session.get() !== activityAccount?.who) return;
    if (p && owner && commentIds.length === liveComments.length) markActivity(owner, set.id, p.number, "comments", commentIds);
  });

  $effect(() => {
    const section = activity;
    if (section === handledActivity || !p || activityAccount?.who !== $session || (section === "suggestions" && !privateDiscussion)) return;
    handledActivity = section;
    if (section) void tick().then(() => openActivity(section));
  });

  async function openActivity(section: ActivitySection | "explanation") {
    if (!p || section === "explanation") return; // ReportRationale lands there itself once its section has loaded
    if (section === "wording" && wordingNew && seen.wording !== undefined) {
      await comparisonSheet?.show(seen.wording, wordingRev);
      return;
    }
    const id =
      section === "comments" && newComments.length
        ? `comment-${newComments[0]}`
        : section === "suggestions" && newSuggestions.length
          ? `wording-${newSuggestions[0]}`
          : section === "amendments" && newAmendments.length
            ? `amendment-${newAmendments[0]}`
            : `proposal-${section}`;
    const target = document.getElementById(id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }

  function markSection(section: Exclude<ActivitySection, "wording">) {
    if (!p) return;
    markActivity(
      owner,
      set.id,
      p.number,
      section,
      section === "comments" ? commentIds : section === "suggestions" ? (suggestionIds ?? []) : amendmentIds,
    );
  }
</script>

{#if !p}
  <main>
    <div class="empty">
      <p class="lead">No such proposal.</p>
      <p>It may have been renumbered or removed.</p>
      <p><a class="btn" href={backHref}>Go to proposals</a></p>
    </div>
  </main>
{:else}
  {@const proposal = p}
  {@const comparisonParent = comparison === "parent" ? ownParent(set, proposal) : undefined}
  <main tabindex="-1">
    <EditPopover
      suggest={(doc, range) => suggestFromRange(proposal, doc, range)}
      resolve={(pick) => {
        // Unchanged words of an earlier text have no place in today's to start a change from.
        if (onEarlierText && !pick.hunks.length)
          return mayComment($session, set.id) ? [{ label: "Comment", run: () => commentOn(set, proposal, pick.quote) }] : [];
        return selectionActions({
          set,
          who: $session,
          pick,
          comparisonParent,
          docId: docs[0]?.def.id ?? set.documents[0]!.id,
          propose: (seed) => {
            fresh = { passages: [seed] };
          },
          amend: (parent, passages) => {
            edit = { mode: "amend", parent, passages };
          },
        });
      }}
    />
    <p class="no-print"><a class="meta" href={backHref}>← Proposals</a></p>
    <div class="head">
      {#if meetingOn}<p class="meta no-print">
          A meeting is in progress. <a href={hashFor(textRoute(set.id, $lastDoc))}>Back to the meeting</a>
        </p>{/if}
      {#if role === "nonvoting" || role === "alternate"}<p class="meta no-print">
          You can comment, but your role does not include voting.
        </p>{/if}
      {#if minority && asksAdoption(proposal)}<p class="label">{ASKS_ADOPTION}</p>{:else if minority}<p class="label">
          Minority report on <a href={hashFor({ kind: "proposal", set: set.id, id: proposal.minorityReport!.for })}>
            #{proposal.minorityReport!.for}
          </a>
        </p>{/if}
      <p class="meta print-only">{set.config.name} · Printed {fmtLocalDate(printedAt.toISOString())}</p>
      <div class="proposal-title">
        <span class="id">#{proposal.id}</span>
        <h1 tabindex="-1">{proposal.title}</h1>
      </div>
      {#if titleSays}
        <p class="notice no-print">
          <span>
            {titleSays}
            {#if offers.has("title")}<button type="button" class="btn is-plain" onclick={() => recordSheets?.open("title")}>
                Change title
              </button>{:else if canEdit}<button type="button" class="btn is-plain" onclick={() => startEdit("edit")}>
                Edit
              </button>{:else}The chair can change it.{/if}
          </span>
        </p>
      {/if}
      {#if proposal.condition}<p class="meta"><DependsLine {set} line={proposal.condition} /></p>{/if}
      {#if proposal.goesWith}<p class="meta"><DependsLine {set} line={goesWithLine(proposal)} goes /></p>{/if}
      <!-- The dots are drawn after each item, so a wrapped line never starts with one. -->
      <p class="meta facts">
        {#if meetingMark}<span><strong>{meetingMark}</strong></span>{/if}
        {#if !standsAs || standsAs.chip}
          <span class="pair">
            {#if standsAs?.chip}<span class="chip">{standsAs.chip}</span>{:else if !standsAs}
              <StatusChip def={chip?.def ?? null} id={proposal.status} entry={chip?.entry} {withdrawn} placement={chip?.placement} />
            {/if}
          </span>
        {/if}
        {#if updatedOnOpen?.id === proposal.id}
          <span>
            <span class="chip" title="Changed since you last saw it in this browser">
              Updated{updatedOnOpen.words ? `: ${updatedOnOpen.words}` : ""}
            </span>
          </span>
        {/if}
        {#if standsAs?.decision}<span>{standsAs.decision}</span>{/if}
        <span>{proposal.author}</span>
        {#if touchedText}<span>{unbroken(touchedText)}</span>{/if}
        {#if proc.label}<span class="pair">
            <ProcBadge label={proc.label} warn={proc.exceptional ?? false} />
          </span>{/if}
        {#if proposal.revisedAt}<span>{unbroken(`Revised ${fmtLocalDate(proposal.revisedAt)}`)}</span>{/if}
        {#if proposal.parentId}
          <span>amends <a href={hashFor({ kind: "proposal", set: set.id, id: proposal.parentId })}>#{proposal.parentId}</a></span>
        {/if}
        {#if competing.length > 0}
          <span>
            Competing versions:{#each competing as a, i (a)}{#if i > 0},{/if}
              <a href={hashFor({ kind: "proposal", set: set.id, id: a })}>#{a}</a>{/each}
          </span>
        {/if}
        {#if proposal.behind?.result === "rebased" && parentBehind && !withdrawn && !lapsed && proposal.state === "open" && record === null && !closedAbove && (!proposal.locked || decidedLock)}
          <!-- What it amends waits for its own update: the text under both changed, not the wording it amends. -->
          <span>
            <span class="behind">
              <span class="chip">Earlier text</span>
              <span>The adopted text under #{proposal.parentId} has changed. #{proposal.parentId} is updated first.</span>
            </span>
          </span>
        {:else if proposal.behind && !taken && !withdrawn && !lapsed && (proposal.state !== "closed" || (proposal.folded && proposal.behind.result === "empty"))}
          <span>
            <BehindBadge
              onto={proposal.behind.onto}
              result={proposal.behind.result}
              next={record !== null || closedAbove
                ? ""
                : proposal.locked && !decidedLock
                  ? "It can be updated once the vote is closed."
                  : undefined}
            />
          </span>
        {/if}
      </p>
      {#if behindNote}<p class="meta">{behindNote}</p>{/if}
      {#if settled && proposal.state === "open" && !proposal.parentId && !proposal.minorityReport && displayDocs.length > 0 && proposal.behind?.result !== "empty"}
        <p class="meta">
          The current rule stands.{#each seeToday as see (see.href)}{" "}<a href={see.href}>{see.label}</a>{/each}
        </p>
      {/if}
      {#if fitting}
        <p class="meta">
          {fitting.next < 3 ? "It was decided on the earlier text." : "It was decided on the earlier text and has been fitted since."} Next: {fitting
            .steps[fitting.next]}
        </p>
        <ol class="meta steps" aria-label="How it is fitted to the text of today">
          {#each fitting.steps as step, i (i)}
            <li aria-current={i === fitting.next ? "step" : undefined}>
              {step}{#if i < fitting.next}{" "}Done.{/if}
            </li>
          {/each}
        </ol>
      {/if}
      {#if proposal.state === "closed"}
        <p class="meta">
          {endedWords(set, proposal)}{#if differsFromRecommended(set, proposal)}{" "}The adopted text differs from the recommended wording.{/if}{#if closed?.carried}{" "}Carried
            forward as
            <a href={hashFor({ kind: "proposal", set: set.id, id: closed.carried.id })}>#{closed.carried.id}</a>.{/if}
        </p>
      {/if}
      {#each conflicts as other (other)}
        <p class="meta">
          <a href={hashFor({ kind: "proposal", set: set.id, id: other })}>
            {clashesNoMore(set, proposal) ? "Would have conflicted with" : "Conflicts with"} #{other}
          </a>{unbroken(clashTail(set, proposal.id, other))}.
        </p>
      {/each}
      {#each dependents as q (q.id)}
        <p class="meta"><DependsLine {set} line={q.condition!} from={q.id} /></p>
      {/each}
      {#each mates.alike as m (m.p.id)}
        <p class="meta">
          <a href={hashFor({ kind: "proposal", set: set.id, id: m.p.id })}>#{m.p.id}</a> makes the same change {m.at
            ? unbroken(`at ${m.at}`)
            : "here"}.
        </p>
      {/each}
      {#if mates.beside.length}
        <p class="meta">
          {#if mates.beside.some((m) => m.at)}
            <!-- It changes several places, so each of the others is named with where it meets this one. -->
            Also changed by: {#each mates.beside as m, i (m.p.id)}{i > 0 ? "; " : ""}<a
                href={hashFor({ kind: "proposal", set: set.id, id: m.p.id })}
              >
                #{m.p.id}
              </a>{m.words ? ` (${m.words})` : ""}{m.at ? unbroken(` at ${m.at}`) : ""}{/each}.
          {:else}
            {@render names(mates.beside, sharedStanding(mates.beside))}
            {mates.beside.length === 1 ? "also changes" : "also change"} this {mates.unit}.
          {/if}{#if together}{" "}<a href={together}>See them combined</a>{/if}
        </p>
      {/if}
      {#if mates.rivals.length}<p class="meta">Also on this passage: {@render names(mates.rivals)}</p>{/if}
      {#if heldOver}
        <p class="meta">
          {heldWords(heldOver.to)}{heldOver.note && heldNow(set, proposal) ? `: ${heldOver.note}` : ""}
        </p>
      {/if}
      <!-- On a phone these background lines fold away, so the wording is nearer the top of the page (#146). -->
      <details class="head-more" open={!narrow || printing}>
        <summary class="only-narrow">About this proposal</summary>
        <!-- The tag above names the procedure; this line says what it requires. -->
        {#if rulesDiffer}
          {#each rules as r (r.docId)}
            <p class="meta">{unbroken(`${[r.title, ...r.places].join(", ")}: ${r.detail ?? r.label}`)}</p>
          {/each}
        {:else if proc.label && proc.detail}<p class="meta">{proc.detail}</p>{/if}
        {#if from}
          {@const said = closedWith(set, from)?.note}
          {@const held = heldFrom(proposal.origin)}
          {@const count = from.comments.filter((c) => !c.withdrawnAt).length}
          <p class="meta">
            Carried forward from <a href={hashFor({ kind: "proposal", set: set.id, id: from.id })}>#{from.id}</a>
            ({from.cycle}){said ? `: ${said.replace(/\.$/, "")}` : ""}.{#if held}{" "}{held}{/if}{#if count}{" "}<a
                href={hashFor({ kind: "proposal", set: set.id, id: from.id, activity: "comments" })}
              >
                {count}
                {count === 1 ? "comment" : "comments"} on #{from.id} ({from.cycle})
              </a>{/if}
          </p>
        {:else if proposal.origin}<p class="meta">Origin: {shownCarried(proposal.origin)}</p>{/if}
        {#if proposal.passedFirst}<p class="meta">
            Passed first in {proposal.passedFirst}: up for ratification as it stands, so its wording cannot change.
          </p>{/if}
        {#if nextStep}<p class="meta">{nextStep}</p>{/if}
        {#if waits}<p class="meta">{waits}</p>{/if}
      </details>
      {#if answeredBy.length > 0}
        <p class="meta">
          {answeredBy.length === 1
            ? "A minority report has been filed:"
            : "Minority reports have been filed:"}{#each answeredBy as r, i (r.id)}{i > 0 ? "," : ""}
            <a href={hashFor({ kind: "proposal", set: set.id, id: r.id })}>#{r.id}</a>{#if short.has(r.id)}{" "}({moreSigners(
                short.get(r.id)!,
              )}){/if}{/each}
        </p>
      {/if}
      {#if proposal.minorityReport && rule && !rule.allowed}<p class="meta">Minority reports are not permitted ({rule.basis})</p>{/if}
    </div>
    <ProposalActivity
      set={set.id}
      id={proposal.id}
      wording={wordingNew ? wordingRev : undefined}
      comments={activityLabel("comment", liveComments.length, newComments.length)}
      suggestions={suggestionIds && activityLabel("suggested wording", suggestionIds.length, newSuggestions.length)}
      amendments={activityLabel("amendment", amendmentIds.length, newAmendments.length)}
      onOpen={(section) => void openActivity(section)}
    />
    {#if error}<p class="notice" role="alert">{error}</p>{/if}
    {#if manualLink}<LinkField url={manualLink} onDone={() => (manualLink = "")} />{/if}
    {#if uncertain}
      <p class="notice" id="write-recovery" role={recoveryNote ? "alert" : undefined}>
        <Unconfirmed here={proposal && hashFor({ kind: "proposal", set: set.id, id: proposal.id })} />
      </p>
      <p>
        <button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>
          Check the record
        </button>
        before trying again.
      </p>
    {/if}
    {#if refreshFailed}<p id="write-recovery">
        <button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Retry refresh</button> to
        show what was saved.
      </p>{/if}
    <div class="proposal">
      <div id="proposal-wording" tabindex="-1">
        <div role="status">
          {#if changedHere}<p class="meta">The wording changed while this page was open.</p>{/if}
        </div>
        {#if displayDocs.length > 0}
          <Seg
            label="Wording view"
            name="wording-view"
            options={[
              { value: "proposed", label: "Proposed wording" },
              { value: "redline", label: "Redline" },
            ]}
            bind:value={wordingView}
          />
        {/if}
        {#if proposal.parentId && !proposal.behind?.written && !asDecided}
          <Seg
            label="Compare against"
            name="comparison"
            options={[
              { value: "parent", label: `against #${proposal.parentId}` },
              { value: "current", label: "against the adopted text" },
            ]}
            bind:value={comparison}
          />
        {/if}
        {#if isNoChange(proposal)}
          <section>
            <h2>Wording</h2>
            <p>{NO_CHANGE_ASK}</p>
          </section>
        {:else if displayDocs.length === 0 && (proposal.behind?.result === "empty" || takenInto(set, proposal))}
          <section>
            <h2>Wording</h2>
            {#if proposal.parentId}<p>Its wording is the same as #{proposal.parentId}’s.</p>
            {:else}
              <p>
                This is in the adopted text now.
                {#each seeToday as see (see.href)}<a href={see.href}>{see.label}</a>{" "}{/each}
              </p>
            {/if}
          </section>
        {/if}
        {#each displayDocs as d (d.def.id)}
          <section data-doc-id={d.def.id}>
            <h2>
              {settled
                ? `Wording the committee turned down${set.documents.length > 1 ? `: ${titleOf(d.def.id)}` : ""}`
                : set.documents.length > 1
                  ? titleOf(d.def.id)
                  : "Wording"}
            </h2>
            {#if proposal.behind?.written}<p class="label">Written on the earlier text</p>{/if}
            <Redline
              base={d.base}
              structure={set.config.documents.find((c) => c.id === d.def.id)?.structure}
              segments={numbered(d)}
              mode="changes-only"
              blanks={proposal.blanks}
              {picks}
              onPick={(name, cand) => (picks = { ...picks, [name]: cand })}
              titles={{ [proposal.id]: proposal.title }}
              linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
              proposalView={true}
              proposed={wordingView === "proposed"}
              omitId={proposal.id}
              parentRelative={!!comparisonParent && !asDecided}
            />
          </section>
          {#each today.filter((t) => t.docId === d.def.id) as now (now.docId)}
            <section class="today">
              <h3 class="label">
                {proposal.parentId ? `#${proposal.parentId} as it reads now` : "The text today"}{now.cites.length
                  ? unbroken(` · ${now.cites.join("; ")}`)
                  : ""}
              </h3>
              <div class="doc">
                {#each now.passages as blocks, i (i)}
                  {#if blocks.length}<DrawnText {blocks} base={now.base} edits={new Map()} authorOf={() => ""} idPrefix="today" />
                  {:else}<p>This passage is no longer in the text.</p>{/if}
                {/each}
              </div>
            </section>
          {/each}
        {/each}
        <CitedElsewhere
          {set}
          rows={citedHere.rows}
          docs={citedHere.docs}
          href={({ doc, line }) => hashFor({ kind: "text", set: set.id, doc, line })}
        />
        {#each outcome as o, i (i)}
          {@const plain = (text: string) =>
            text
              .split("\n")
              .map((line) => plainBlanks(line, () => undefined, proposal.blanks))
              .join("\n")}
          <section class="argument">
            <h2>What became of it{set.documents.length > 1 ? `: ${titleOf(o.docId)}` : ""}</h2>
            <h3>{statusDef(proposal.status)?.in_package ? "The committee recommended" : "The proposal said"}</h3>
            {#if o.recommended}<Markdown text={plain(o.recommended)} minHeading={4} />{:else}<p>To take this passage out.</p>{/if}
            <h3>The adopted text says now</h3>
            {#if o.now}<Markdown text={plain(o.now)} minHeading={4} />{:else}<p>Nothing in this place.</p>{/if}
          </section>
        {/each}
        {#if noReason}
          <p class="no-print">
            <button
              type="button"
              class="btn"
              disabled={busy || blocked}
              title={stuck}
              onclick={() => {
                startEdit("edit", true);
              }}
            >
              Add a reason
            </button>
          </p>
        {/if}
        {#each proposal.body as s, i (i)}
          <section class="argument">
            <h2>{s.heading}</h2>
            {#if i === 0 && reasonsOf}<p class="meta">{reasonsOf}</p>{/if}
            <Markdown text={s.text} />
          </section>
        {/each}
        <ReportRationale {set} {proposal} {isAuthor} land={activity === "explanation"} toast={(text) => toaster?.show(text)} />
        {#if unpicked.length > 0}
          <section>
            <h2>Blanks</h2>
            <ul>
              {#each unpicked as [name, def] (name)}
                <li>{def.label}: {def.candidates.join(", ")}</li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if competing.length > 0}
          <section>
            <h2>Competing versions</h2>
            {#if proposal.state === "open" && competing.some((a) => set.proposals.some((q) => q.id === a && q.state === "open"))}
              <p>Only one of these can be adopted.</p>
            {/if}
            {#each competing as a (a)}
              {@const ap = set.proposals.find((q) => q.id === a)}
              <div class="rival">
                <ul class="rows">
                  {@render related(a, ap)}
                </ul>
                {#if ap && !isWithdrawn(ap)}
                  {#each docsOf(ap) as d (d.def.id)}
                    {#if docsOf(ap).length > 1}<h3>{titleOf(d.def.id)}</h3>{/if}
                    <!-- Names the document a selection is in, apart from this proposal's own (`data-doc-id`). -->
                    <div data-other-doc={d.def.id}>
                      <Redline
                        base={d.base}
                        structure={set.config.documents.find((c) => c.id === d.def.id)?.structure}
                        segments={numbered(d)}
                        mode="changes-only"
                        blanks={ap.blanks}
                        titles={{ [a]: ap.title }}
                        linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
                        proposalView={true}
                        proposed={wordingView === "proposed"}
                        omitId={a}
                      />
                    </div>
                  {/each}
                  {#each Object.entries(ap.blanks) as [name, def] (name)}
                    <p class="meta">{def.label}: {def.candidates.join(", ")}</p>
                  {/each}
                  {#each ap.body as s, i (i)}
                    {#if s.text.trim()}
                      <h3>{s.heading}</h3>
                      <Markdown text={s.text} minHeading={4} />
                    {/if}
                  {/each}
                {/if}
              </div>
            {/each}
          </section>
        {/if}
        {#if children.length > 0}
          <section>
            <h2 id="proposal-amendments" tabindex="-1">
              Amendments ({amendmentIds.length}){newAmendments.length ? ` · ${newAmendments.length} new` : ""}{children.length >
              amendmentIds.length
                ? ` · ${children.length - amendmentIds.length} withdrawn`
                : ""}
            </h2>
            {#if newAmendments.length}<button type="button" class="btn is-plain" onclick={() => markSection("amendments")}>
                Mark amendments read
              </button>{/if}
            <ul class="rows">
              {#each children as c (c.id)}
                <li class="row no-check" id={`amendment-${c.number}`} tabindex="-1">
                  <span class="id">#{c.id}</span>
                  <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>{c.title}</a>
                  <span class="status">
                    {@render chipOf(c)}
                  </span>
                  {#if canEdit && !votedBelow(set, proposal) && c.state === "open" && !isDecided(set, c) && !c.behind && !inParent(set, c)}
                    <span class="marks">
                      <button type="button" class="btn is-plain no-print" onclick={() => acceptInto(c)}>Accept into #{proposal.id}</button>
                    </span>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if minority?.for && minority.for.id !== proposal.id}
          <section>
            <h2>Answers #{minority.for.id}</h2>
            <ul class="rows">
              {@render related(minority.for.id, minority.for)}
            </ul>
          </section>
        {/if}
        {#if answeredBy.length > 0}
          <section>
            <h2>{answeredBy.length === 1 ? "Minority report" : "Minority reports"}</h2>
            <ul class="rows">
              {#each answeredBy as r (r.id)}
                {@render related(r.id, r)}
              {/each}
            </ul>
          </section>
        {/if}
        {#if privateDiscussion?.idea}
          <p class="note no-print">
            <a href={hashFor({ kind: "idea", set: set.id, ideaId: privateDiscussion.idea.ideaId })}>
              Passage comment this came from (committee only)
            </a>
          </p>
        {/if}
        {#if discussionError}
          <p role="status">
            Couldn’t load suggested wording. <button
              type="button"
              class="btn is-plain no-print"
              onclick={() => void readDiscussion().catch(() => {})}
            >
              Try again
            </button>
          </p>
        {:else if discussionLoading}
          <p role="status">Loading suggested wording…</p>
        {/if}
        {#if privateDiscussion && (proposal.state !== "closed" || privateDiscussion.suggestions.length || privateDiscussion.pendingDraft)}
          {#if newSuggestions.length}<button type="button" class="btn is-plain no-print" onclick={() => markSection("suggestions")}>
              Mark suggested wording read
            </button>{/if}
          <PassageSuggestions
            unseen={newSuggestions.length}
            bind:this={suggestionPanel}
            {set}
            target={{ number: proposal.number }}
            record={privateDiscussion}
            withdrawn={proposal.state === "withdrawn"}
            proposalLabel={`#${proposal.id} · ${proposal.title}`}
            defaultSpan={privateDiscussion.canSuggest ? suggestionSpan(set, proposal, privateDiscussion.pendingDraft) : undefined}
            read={async () => {
              await readDiscussion();
              await tick();
            }}
            returnToRange={(range) => {
              const section = document.querySelector<HTMLElement>(`[data-doc-id="${CSS.escape(range.docId)}"]`);
              const place =
                section?.querySelector<HTMLElement>(`[data-suggestion-line="${range.start}"]`)?.closest<HTMLElement>("p, h2, h3") ??
                section;
              if (!place) return false;
              place.tabIndex = -1;
              place.focus();
              return true;
            }}
            updating={privateDiscussion.revision !== proposal.revision}
            textOf={(docId) => suggestionText(set, proposal, docId, privateDiscussion?.pendingDraft)}
            onOffer={mayPropose($session, set.id) && amendable(set, proposal) ? offerWording : undefined}
            onPreview={isChair && proposal.state === "open" && !decided && privateDiscussion.revision === proposal.revision
              ? previewSuggestion
              : undefined}
          />
        {/if}
        {#if proposal.state === "open" && (mayComment($session, set.id) || $session?.admin === true)}
          <MachineReview set={set.id} number={proposal.number} revision={proposal.revision} canRun={proposing} />
        {/if}
        {#if stacked}{@render signers()}{/if}
        <section>
          <h2 id="proposal-comments" tabindex="-1">
            Discussion{liveComments.length ? ` (${liveComments.length})` : ""}{newComments.length ? ` · ${newComments.length} new` : ""}
          </h2>
          {#if newComments.length}<button type="button" class="btn is-plain no-print" onclick={() => markSection("comments")}>
              Mark comments read
            </button>{/if}
          {#each passageLines as at (at.words)}
            <p class="meta no-print"><a href={hashFor({ kind: "text", set: set.id, doc: at.doc, line: at.line })}>{at.words}</a></p>
          {/each}
          {#if proposal.comments.length === 0}
            <p class="meta">No comments yet.</p>
          {:else}
            {#each proposal.comments as c, i (i)}
              {@const answered = c.replyTo === undefined ? undefined : proposal.comments.find((o) => o.id === c.replyTo)}
              <article class="comment" id={c.id === undefined ? undefined : `comment-${c.id}`} tabindex="-1">
                <header>
                  <span class="name">{c.by}</span>
                  {#if answered}<a class="meta" href={`#comment-${c.replyTo}`}>replying to {answered.by}</a>{/if}
                  <time datetime={c.createdAt} title={fmtDateTime(c.createdAt)}>{fmtRelative(c.createdAt)}</time>
                  {#if closedAt && c.createdAt > closedAt}<span class="meta">added after the close</span>
                  {:else if beforeRewording(c.createdAt, reworded)}<span class="meta">{beforeRewording(c.createdAt, reworded)}</span>{/if}
                </header>
                <!-- A withdrawn comment keeps its text in the record: folded away on a private site, not served on any other (SPEC §9). -->
                {#if c.withdrawnAt && !c.body}
                  <p class="meta">Withdrawn by author · {fmtRelative(c.withdrawnAt)}</p>
                {:else if c.withdrawnAt}
                  <details>
                    <summary class="meta">Withdrawn by author · {fmtRelative(c.withdrawnAt)}</summary>
                    {#if c.quote}<blockquote><Markdown text={quoted(c.quote)} /></blockquote>{/if}
                    <Markdown text={c.body} comment={set} />
                  </details>
                {:else}
                  {#if c.quote}
                    <blockquote>
                      <Markdown text={quoted(c.quote)} />
                    </blockquote>
                  {/if}
                  <Markdown text={c.body} comment={set} />
                  {#if inCommittee && c.id !== undefined}
                    {@const id = c.id}
                    <div class="toolbar no-print">
                      <button type="button" class="btn is-plain" disabled={busy || blocked} onclick={() => commentForm?.replyTo(c)}>
                        Reply
                      </button>
                      <!-- Told by the name, or where names are hidden by the ids the Worker gives the reader; it checks the fingerprint itself (§9). -->
                      {#if isOwnComment(c, $session?.name, ownComments) && confirmWithdraw !== id}
                        <button
                          type="button"
                          class="btn is-plain"
                          disabled={busy || blocked}
                          data-withdraw
                          onclick={(e) => {
                            confirmWithdraw = id;
                            void handOnInComment(e.currentTarget, "[data-ask]");
                          }}
                        >
                          Withdraw comment
                        </button>
                      {/if}
                    </div>
                    {#if confirmWithdraw === id}
                      <div role="alert" class="no-print">
                        <p tabindex="-1" data-ask>{withdrawAsk($snapshot?.visibility)}</p>
                        <div class="toolbar">
                          <button
                            type="button"
                            class="btn"
                            disabled={busy || blocked}
                            onclick={(e) => {
                              void handOnInComment(e.currentTarget);
                              confirmWithdraw = null;
                              void act(
                                "Comment withdrawn.",
                                (post) => post("/api/comment/withdraw", { set: set.id, id }),
                                () => void markOwnActivity(set.id, proposal.number, "withdrawn", id!),
                              ).then((ok) => {
                                // Names are not unique: the Worker's not-found means it is someone else's comment.
                                if (!ok && lastRefusal === "not-found")
                                  error =
                                    "Only the person who wrote a comment can withdraw it, and this one is not yours (or it was already withdrawn).";
                              });
                            }}
                          >
                            Yes, withdraw it
                          </button>
                          <button
                            type="button"
                            class="btn is-plain"
                            onclick={(e) => {
                              confirmWithdraw = null;
                              void handOnInComment(e.currentTarget, "[data-withdraw]:enabled");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    {/if}
                  {/if}
                {/if}
              </article>
            {/each}
          {/if}
          {#if !inCommittee}
            {#if $session}
              <p class="meta no-print">
                {$session.admin
                  ? "You are an admin but not on this committee's list: you can read this, and bring an open proposal up to date when the adopted text has moved, but not comment."
                  : "You are not on this committee's list; ask the chair."}
              </p>
            {:else if !$notOnList}
              <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
            {/if}
          {:else}
            <div class="no-print" bind:this={commentArea}>
              <CommentForm
                bind:this={commentForm}
                setId={set.id}
                {proposal}
                {redacted}
                {dialogOpen}
                {blocked}
                bind:busy
                bind:error
                toast={(text) => toaster?.show(text)}
              />
            </div>
          {/if}
        </section>
      </div>
      <aside aria-label="Actions and history">
        <section class="zone" aria-label="Stage and decision" tabindex="-1">
          {#if authorGone && stage?.kind === "draft"}
            <p class="stage">
              Open. No one on the committee is its author.{#if isChair}{" "}Assign it to a member, or withdraw it.{/if}
            </p>
          {:else}
            <p class="stage">
              {taken ? inParentChip(taken) : unbroken(stage?.text ?? "")}{#if stage?.kind === "decided" && offers.has("answer")}{" "}<button
                  type="button"
                  class="btn is-plain no-print"
                  disabled={busy || blocked}
                  onclick={() => (writing = proposal)}
                >
                  Write a minority report
                </button>{/if}
            </p>
          {/if}
          <!-- Said here too: on a phone the line under the title is a long way above the buttons it explains. -->
          {#if heldOver}<p class="meta">{heldWords(heldOver.to)}.</p>{/if}
          <!-- The wording voted on is under History, with the decision. -->
          {#if stage?.kind === "decided" && stage.entry && restated(proposal, stage.entry)}
            <p class="meta">Restated on {restatedOn(set, proposal)}. The decision stays.</p>
          {:else if considered}
            {@const c = considered}
            <button type="button" class="btn is-plain" onclick={() => wordingSheet?.open("Wording being voted on", c)}>
              View wording being voted on
            </button>
          {/if}
          <div class="no-print">
            <NoteChair
              bind:this={chairStep}
              {set}
              p={proposal}
              {role}
              toast={(text) => toaster?.show(text)}
              onAgree={actions.some((a) => a.label === "Record as agreed wording") ? () => startEdit("agree") : undefined}
              pageRecovers
            />
            {#if upper}
              {@const q = upper.above}
              {@const [head, about] = UPPER[upper.reads]}
              <h2 class="upper-head" title={`Record what the committee agreed about #${q.id}${about}.`}>
                <a href={hashFor({ kind: "proposal", set: set.id, id: q.id })}>#{q.id}</a>{head}
              </h2>
              <NoteChair bind:this={upperStep} {set} p={q} {role} toast={(text) => toaster?.show(text)} pageRecovers />
            {/if}
            {#if meetable(set, proposal, $snapshot ?? undefined)}<div class="meet"><StartMeeting {set} item={proposal.id} /></div>{/if}
          </div>
          {#if stage?.kind === "considering" || stage?.kind === "decided"}
            {@const g = guidanceOf(set)[0]}
            {@const basis = g?.rule?.basis ? ` (${g.rule.basis})` : ""}
            {#if g?.rule && !g.isDefault}
              <p class="help is-state">{g.title}: {g.rule.label}{basis}.</p>
            {/if}
          {/if}
        </section>
        <section class="zone no-print" aria-label="Take part and read">
          <div class="actions">
            {#each readIn as link (link.href)}<a class="btn" href={link.href}>{link.label}</a>{/each}
            {#if updatedHere === proposal.id && !offers.has("update")}
              <p class="meta updated-line" tabindex="-1" bind:this={updatedLine}>Restated on {restatedOn(set, proposal)}.</p>
            {/if}
            {#each rail.keep as a (a.label)}
              <button
                type="button"
                class="btn"
                data-action={a.id}
                class:is-primary={a.primary && isGold(a)}
                class:is-danger={a.danger}
                disabled={(busy || blocked) && !a.read}
                title={(!a.read && stuck) || a.title}
                aria-describedby={!a.read && stuck ? "write-recovery" : undefined}
                onclick={a.run}
              >
                {a.label}
              </button>
            {/each}
            {#if rail.more.length > 0}
              <button type="button" class="btn is-plain" popovertarget="proposal-more" aria-label="More actions">More</button>
              <Popover id="proposal-more">
                {#each rail.more as a (a.label)}
                  {@render menuItem("proposal-more", a)}
                {/each}
              </Popover>
            {/if}
            {#if !$session && !$notOnList}
              <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
            {/if}
          </div>
        </section>
        {#if !stacked}{@render signers()}{/if}
        {#if withdrawn}<p class="meta">
            Withdrawn.{#if replacement}{" "}Replaced by
              <a href={hashFor({ kind: "proposal", set: set.id, id: replacement.id })}>
                #{replacement.id}
                {replacement.title}
              </a>{replacement.state === "open" ? "" : ` (${replacement.folded ? "folded" : replacement.state} since)`}.{/if}
          </p>{/if}
        {#if proposal.statusHistory.length > 0}
          <span class="label">History</span>
          <ol class="timeline">
            {#each proposal.statusHistory as s, i (i)}
              {@const meta = histMeta(s)}
              <li>
                <strong>
                  {s.reconsiders === undefined ? labelById(s.status) : "Reopened"}
                </strong>{#if s.reconsiders !== undefined}{"\u00a0· the decision"}{#if decisionDate(s.reconsiders)}{" of "}{fmtDate(
                      decisionDate(s.reconsiders)!,
                    )}{/if}{/if}{#if takenBack.has(s.id)}{"\u00a0· reopened later"}{/if}{#if s.tally}{DOT}{tallyWords(
                    s.tally,
                  )}{#if s.corrections?.length}{"\u00a0· count corrected below"}{/if}{/if}{#if s.consensus}{"\u00a0· by consensus"}{/if}{#if s.withoutObjection}{"\u00a0· without objection"}{/if}{#if s.asAmended}{DOT}{mannerText(
                    {
                      asAmended: true,
                      keptOut: s.keptOut ?? keepsOut(set.config.statuses.find((d) => d.id === s.status)),
                    },
                  )}{/if}<br />
                {#if meta.length > 0}<span class="meta">{meta.join(" · ")}</span>{/if}
                {#if s.together}<br /><span class="meta">{capitalize(togetherWords(s.together.with))}</span>{/if}
                {#if s.note}<br /><span class="meta">{s.note}</span>{/if}
                {#if s.roll}
                  <details>
                    <summary class="meta">Roll call</summary>
                    <ul>
                      {#each s.roll as r, j (j)}<li>{r.member}: {r.vote}</li>{/each}
                    </ul>
                  </details>
                {/if}
                <!-- The step above corrects a decision's count. -->
                {@render corrections(s, "", false)}
                {#if s.boundRev !== undefined}
                  <button
                    type="button"
                    class="btn is-plain"
                    aria-label={s.date ? `View wording decided ${fmtDate(s.date)}` : "View decided wording"}
                    onclick={() => wordingSheet?.open(decidedTitle(s), s)}
                  >
                    View decided wording
                  </button>
                {:else if decidedStatus.has(s.status) && s.reconsiders === undefined}
                  <p class="meta">Exact wording not recorded</p>
                {/if}
              </li>
            {/each}
          </ol>
        {/if}
        {#if proposal.placementHistory?.length}
          <span class="label" id="placement-history">Placement</span>
          <ol class="timeline" aria-labelledby="placement-history">
            {#each proposal.placementHistory as v (v.id)}
              {@const asRecorded = mannerText({ ...v, corrections: undefined })}
              <li>
                <strong>
                  {v.question}
                </strong>{` · ${PLACEMENT_PHRASE[v.placement]} · ${v.carried ? "carried" : "did not carry"}`}{#if asRecorded}{` · ${asRecorded}`}{/if}<br
                />
                <span class="meta">
                  {histMeta(v).join(" · ")}
                </span>
                {#if v.note}<br /><span class="meta">{v.note}</span>{/if}
                {#if v.roll}
                  <details>
                    <summary class="meta">Roll call</summary>
                    <ul>
                      {#each v.roll as r, j (j)}<li>{r.member}: {r.vote}</li>{/each}
                    </ul>
                  </details>
                {/if}
                {#if v.decision !== standing?.id}<p class="meta">Applied to a decision that was reopened</p>{/if}
                {@render corrections(v, `placement vote${v.date ? `, ${fmtDate(v.date)}` : ""}`)}
              </li>
            {/each}
          </ol>
        {/if}
        {#if proposal.considerationHistory.length > 0}
          <span class="label" id="wording-history">Wording</span>
          <ol class="timeline" aria-labelledby="wording-history">
            {#each proposal.considerationHistory as c, i (i)}
              <li>
                <strong>
                  {c.action === "begin"
                    ? `Vote opened · revision ${c.boundRev}`
                    : c.action === "agree"
                      ? `Wording agreed · revision ${c.fromRev} → ${c.boundRev}`
                      : "Vote closed without a result"}
                </strong><br />
                <span class="meta">{histMeta(c).join(" · ")}</span>
                {#if c.authorization}<br /><span class="meta">{c.authorization}</span>{/if}
                {#if c.action !== "release"}
                  <button
                    type="button"
                    class="btn is-plain"
                    aria-label={`View wording, revision ${c.boundRev}, ${fmtDate(c.date)}`}
                    onclick={() =>
                      wordingSheet?.open(
                        c.action === "agree"
                          ? `Wording agreed · revision ${c.boundRev}`
                          : `Wording when the vote opened · revision ${c.boundRev}`,
                        c,
                      )}
                  >
                    View wording
                  </button>
                {/if}
                {#if c.action === "agree" && c.fromRev !== undefined}
                  <button
                    type="button"
                    class="btn is-plain"
                    aria-label={`View earlier wording, revision ${c.fromRev}`}
                    onclick={() =>
                      wordingSheet?.open(`Earlier wording · revision ${c.fromRev}`, {
                        boundRev: c.fromRev!,
                        ...(c.fromWording && { wording: c.fromWording }),
                      })}
                  >
                    View earlier wording
                  </button>
                {/if}
              </li>
            {/each}
          </ol>
        {/if}
        {#if revisedSinceFiling(proposal)}
          <span class="label" id="wording-revisions" tabindex="-1" bind:this={revisionsLabel}>Revisions</span>
          {#if !revisionsShown}
            <button type="button" class="btn is-plain" onclick={showRevisions}>Show every revision</button>
          {:else if revisions === "failed"}
            <p class="meta" role="alert">
              Couldn’t read the revisions. <button type="button" class="btn is-plain" onclick={retryRevisions}> Try again </button>
            </p>
          {:else if !known}
            <p class="meta" role="status">Reading the revisions…</p>
          {:else}
            {#if revisionsFailed}
              <p class="meta" role="alert">
                Couldn’t read the newest revisions. <button type="button" class="btn is-plain" onclick={retryRevisions}> Try again </button>
              </p>
            {/if}
            {#if drafts}<p class="meta">{drafts}</p>{/if}
            <ol class="timeline" aria-labelledby="wording-revisions">
              {#each listed as r, i (r.rev)}
                <li>
                  <strong>{r.head}</strong><br />
                  <span class="meta">{r.meta}</span>
                  {#if r.views}
                    <button
                      type="button"
                      class="btn is-plain"
                      aria-label={`View wording changes, revision ${r.rev}`}
                      onclick={() => void comparisonSheet?.show(listed[i - 1]!.rev, r.rev)}
                    >
                      View wording
                    </button>
                  {/if}
                </li>
              {/each}
            </ol>
          {/if}
        {/if}
        {#if proposal.stateHistory.length > 0}
          <span class="label">Changes of state and hold-overs</span>
          <ol class="timeline">
            {#each proposal.stateHistory as e, i (i)}
              <li>
                {#if e.event === "outcome"}<strong>{outcomeLine(proposal, e)}</strong>
                {:else}
                  <strong>{stateWords(proposal, e.event)}{e.to ? ` to ${fmtDate(e.to)}` : ""}</strong><br />
                  <span class="meta">{e.by} · {fmtDate(e.date)}</span>
                {/if}
                {#if e.note}<br /><span class="meta">{shownCarried(e.note, set.proposals)}</span>{/if}
              </li>
            {/each}
          </ol>
        {/if}
      </aside>
    </div>
    <div class="tray action-bar" bind:this={bar} class:typing={typing || commentSeen}>
      {#if inCommittee || primary || ($session && rest.length > 0)}
        {#if primary}
          <button
            type="button"
            class="btn"
            data-action={primary.id}
            class:is-primary={isGold(primary)}
            bind:this={primaryBtn}
            disabled={(busy || blocked) && !primary.read}
            title={stuck ?? primary.title}
            aria-describedby={stuck ? "write-recovery" : undefined}
            onclick={primary.run}
          >
            {primary.label}
          </button>
        {/if}
        {#each readIn as link (link.href)}<a class="btn" href={link.href}>{link.label}</a>{/each}
        {#if barEdit}
          <button
            type="button"
            class="btn"
            data-action={barEdit.id}
            disabled={busy || blocked}
            title={stuck}
            aria-describedby={stuck ? "write-recovery" : undefined}
            onclick={barEdit.run}
          >
            {barEdit.label}
          </button>
        {/if}
        {#if barRest.length > 0}
          <button
            type="button"
            class="btn is-plain is-icon"
            popovertarget="proposal-actions"
            aria-label="More actions"
            title="More actions"
          >
            <Icon name="more" />
          </button>
          <Popover id="proposal-actions">
            {#each barRest as a (a.label)}
              {@render menuItem("proposal-actions", a)}
            {/each}
          </Popover>
        {/if}
      {:else if !$session && !$notOnList}
        <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
      {/if}
    </div>
    {#snippet signers()}
      {#if minority}
        <section aria-label="Signers">
          <span class="label">Signers</span>
          {#if minority.signers.length === 0}<p class="meta">No one has signed yet.</p>{/if}
          <ul class="signers">
            {#each minority.signers as s, i (i)}
              {@const flag = minority.flags.find((f) => f.name === s.name)}
              <li>
                {signerLine(s)}{#if flag}<span class="meta">{DOT}Recorded as {flag.vote} on #{minority.for?.id}</span>{/if}
              </li>
            {/each}
          </ul>
          {#if minority.needs > 0}<p class="short">Needs {minority.needs} more {minority.needs === 1 ? "signer" : "signers"}</p>{/if}
          {#if minority.reconsidered}<p class="meta">The decision it answered was reopened</p>{/if}
          <!-- The side column's own button is not drawn at this width, and the bar's is a scroll away from the names. -->
          {#if stacked && offers.has("sign")}
            <button type="button" class="btn no-print" disabled={busy || blocked} onclick={() => minoritySheets?.openSign()}>
              Add my name
            </button>
          {/if}
        </section>
      {/if}
    {/snippet}
    {#snippet names(list: ReturnType<typeof passageMates>["mates"], shared: string | null = null)}
      {#each list as m, i (m.p.id)}{i === 0 ? "" : i === list.length - 1 ? " and " : ", "}<a
          href={hashFor({ kind: "proposal", set: set.id, id: m.p.id })}
        >
          #{m.p.id}
        </a>{#if !shared}{m.words ? ` (${m.words})` : ""}{m.at ? unbroken(` at ${m.at}`) : ""}{/if}{/each}{#if shared}, {shared},{/if}
    {/snippet}
    {#snippet chipOf(q: SnapProposal)}
      {@const own = standingChip(set, q)}
      {@const status = statusChipOf(set, q)}
      {#if own}{#if own.chip}<span class="chip">{own.chip}</span>{/if}{#if own.decision}{" "}<span class="meta">{own.decision}</span>{/if}
      {:else}<StatusChip def={status.def} id={q.status} entry={status.entry} withdrawn={isWithdrawn(q)} placement={status.placement} />{/if}
    {/snippet}
    {#snippet related(a: string, ap: SnapProposal | undefined)}
      <li class="row no-check">
        <span class="id">#{a}</span>
        {#if ap}
          <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: a })}>{ap.title}</a>
          <span class="status">{@render chipOf(ap)}</span>
        {:else}
          <span class="title">#{a}</span>
        {/if}
      </li>
    {/snippet}
    {#snippet menuItem(menu: string, a: Action)}
      <button
        type="button"
        data-action={a.id}
        class:is-danger={a.danger}
        popovertarget={menu}
        popovertargetaction="hide"
        disabled={(busy || blocked) && !a.read}
        title={(!a.read && stuck) || a.title}
        aria-describedby={!a.read && stuck ? "write-recovery" : undefined}
        onclick={(e) => {
          // Closed here: `run` greys this button before the browser acts on popovertargetaction, which a greyed button does not.
          e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          a.run(e);
        }}
      >
        {a.label}
      </button>
    {/snippet}
    {#snippet corrections(
      e: { id: string; tally?: StatusEntry["tally"]; roll?: StatusEntry["roll"]; corrections?: Correction[] },
      label: string,
      correctable = true,
    )}
      {#each e.corrections ?? [] as c (c.id)}
        <p class="meta">
          Count corrected to {tallyWords(c.tally)} · {c.reason} · source {c.source} · {c.by} · {fmtDate(c.date)}
        </p>
      {/each}
      {#if correctable && isChair && (e.tally || e.roll)}
        <button
          type="button"
          class="btn is-plain"
          aria-label={`Correct the count: ${label}`}
          onclick={() => decisionSheets?.openCorrection(e, label)}
        >
          Correct the count
        </button>
      {/if}
    {/snippet}
    <DecisionSheets
      bind:this={decisionSheets}
      {set}
      {proposal}
      {isChair}
      {isAuthor}
      {act}
      lastRefusal={() => lastRefusal}
      {busy}
      {blocked}
      bind:error
    />
    <MinoritySheets
      bind:this={minoritySheets}
      {set}
      {proposal}
      {redacted}
      {mySignature}
      signable={!!minority}
      {act}
      lastRefusal={() => lastRefusal}
      {busy}
      {blocked}
      bind:error
    />
    <RecordSheets
      bind:this={recordSheets}
      {set}
      {proposal}
      {offers}
      {act}
      lastRefusal={() => lastRefusal}
      {busy}
      {blocked}
      {error}
      since={sinceTitle}
    />
    <AssignSheet bind:this={assignSheet} {set} {proposal} {act} {busy} {blocked} />
    {#if writing}
      <WriteMinority {set} target={writing} onClose={() => (writing = null)} />
    {/if}
    <ViewWordingSheet bind:this={wordingSheet} {set} {proposal} />
    {#if fresh}
      <Editor {set} open={fresh} onClose={() => (fresh = null)} />
    {/if}
    {#if choosing}
      <Chooser
        sheet
        title={choosing === "edit"
          ? `Edit #${proposal.id}`
          : choosing === "agree"
            ? `${offers.has("record") ? "Record agreed wording" : "Try out a wording"} · #${proposal.id}`
            : `Amend #${proposal.id}`}
        {set}
        textOf={(d) => workingText(set, undefined, proposal, d)}
        onChoose={(seed) => {
          edit = { mode: choosing!, passages: [seed], ...(choosing === "agree" && { agree: {} }) };
          choosing = null;
        }}
        onCancel={() => {
          choosing = null;
          toReason = false;
          void giveBack();
        }}
      />
    {/if}
    {#if edit}
      <Editor
        {set}
        parent={edit.mode === "amend" ? (edit.parent ?? proposal) : undefined}
        proposal={edit.mode === "edit" || edit.mode === "agree" ? proposal : undefined}
        open={edit}
        onClose={() => {
          const fromSuggestion = edit?.suggestionOffer?.suggestionId ?? edit?.agree?.suggestion?.suggestionId;
          edit = null;
          void giveBack(fromSuggestion && `wording-${fromSuggestion}`);
        }}
      />
    {/if}
    <ProposalComparison bind:this={comparisonSheet} {set} {proposal} {owner} {wordingRev} />
    <Toast bind:this={toaster} />
  </main>
{/if}

<svelte:window
  bind:innerHeight={windowHeight}
  onbeforeprint={() =>
    flushSync(() => {
      printedAt = new Date();
      printing = true;
    })}
  onafterprint={() => (printing = false)}
/>

<style>
  @media screen {
    .print-only {
      display: none;
    }
    /* The switch sat flush on the "Wording" heading under it. */
    #proposal-wording :global(.seg) {
      margin-bottom: var(--s-4);
    }
  }
  /* Buttons and the wording-view switches only act on the page; the page prints what they chose. */
  @media print {
    main :global(button),
    #proposal-wording :global(.seg) {
      display: none;
    }
    .head-more > summary {
      display: none;
    }
  }
  /* A long title takes the room beside its number and wraps there, not under it. */
  @media (width >= 48rem) {
    .proposal-title h1 {
      flex: 1 1 var(--title-min);
    }
  }
  /* Chips on wrapped lines kept clear of each other; the warning with its sentence has a line of its own and no dot before it. */
  .facts {
    line-height: var(--lh-chips);
  }
  .facts > span:has(> :global(.behind)) {
    display: block;
    margin-top: var(--s-1);
  }
  .facts > :has(+ span > :global(.behind))::after {
    content: none;
  }
  /* The proposal above an amendment, headed in the stage's own voice: it is the tool speaking, not the rules. */
  .upper-head {
    margin: var(--s-3) 0 var(--s-2);
    font: 600 var(--t-body) / 1.3 var(--sans);
  }
  /* Clear of the rule the step above ends with, and its button as wide as those below it. */
  .meet:not(:empty) {
    margin-top: var(--s-3);
  }
  /* A plain button's words start where the lines around it do, on a line of its own, not run into the note before it. */
  /* The stage's own button too: inside the sentence it shared the last line with half a count. */
  .zone > .btn.is-plain,
  .stage > .btn.is-plain,
  .timeline li > .btn.is-plain {
    display: flex;
    margin-inline-start: calc(-1 * var(--btn-inset));
  }
  /* "What became of it: <document>" wraps: keep it off the first heading under it. */
  .argument > h2 + h3 {
    margin-top: var(--s-4);
  }
  /* The first button under it sat on the label, and its focus ring on the word. */
  #wording-revisions {
    margin-bottom: var(--s-2);
  }
  .short {
    color: var(--warn);
  }
  .behind > .chip {
    margin-inline-end: var(--s-2);
  }
  /* The first name sat on the heading, and on its focus ring. */
  #proposal-comments {
    margin-bottom: var(--s-3);
  }
  .steps {
    margin: var(--s-1) 0 var(--s-3);
    padding-inline-start: var(--s-5);
  }
  .steps > [aria-current] {
    font-weight: 600;
  }
  /* Another proposal's words, set apart from this one's by an edge all round. */
  .rival {
    margin-block: var(--s-4);
    padding: var(--s-3) var(--s-4);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-2);
  }
  .today {
    margin-top: var(--s-4);
  }
  /* As tall as the button it stands in for: what follows keeps its place under the pointer. */
  .updated-line {
    display: flex;
    align-items: center;
    min-height: var(--control-h);
    margin: 0;
  }
  .signers {
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
