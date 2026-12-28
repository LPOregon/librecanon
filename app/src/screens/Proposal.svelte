<script lang="ts">
  import { cycleSlug } from "../../core/admin";
  import {
    activityChanged,
    activityLabel,
    activityOwner,
    markActivity,
    markOwnActivity,
    markVisit,
    readActivity,
    unseenItems,
    unseenComments,
    updatedSince,
    type ActivitySection,
  } from "../../core/proposalActivity";
  import ProposalActivity from "./ProposalActivity.svelte";
  import ProposalComparison from "./ProposalComparison.svelte";
  import CommentForm from "./CommentForm.svelte";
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
  import { loadPassages } from "../../core/passageClient";
  import { isWorkerSnapshot } from "../../core/snapshot";
  import { watchPassage } from "../../core/passageUpdates";
  import type { SuggestionRange, PassageRecord, WordingSuggestion } from "../../core/passageIdeas";
  import PassageSuggestions from "./PassageSuggestions.svelte";
  import ReportRationale from "./ReportRationale.svelte";
  import MachineReview from "./MachineReview.svelte";
  import { flushSync, onDestroy, tick, untrack } from "svelte";
  import { followMeeting, keptMeetings, meetingKey } from "../meeting";
  import { readMeeting } from "../../core/meeting";
  import Markdown from "../Markdown.svelte";
  import { recoveryFocus } from "../recoveryFocus";
  import { refusalText, saveWrite, type WriteRequest } from "../../core/client";
  import type { SnapProposal } from "../../core/snapshot";
  import { lastDoc, refreshSnapshot, readPassively, remembered, snapshot, textRoute, writeRecovery } from "../../core/state";
  import { numberedSegments, projectNumbering } from "../../core/structuralNumbering";
  import { articlesTouched, procedureFor, shortCite, statusChipOf, subUnitOf } from "../../core/compute";
  import { conflictMap } from "../../core/report";
  import {
    guidanceOf,
    isDecided,
    mannerText,
    keepsOut,
    PLACEMENT_PHRASE,
    placementOf,
    restated,
    restatedWords,
    stageOf,
    standingDecision,
    tallyWords,
    asksAdoption,
    ASKS_ADOPTION,
  } from "../../core/decision";
  import {
    answerable,
    declarable,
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
  import { amendable } from "../../core/chairStep";
  import { effectiveText, newBaseText, ownParent, retypable, waitsFor, workingText } from "../../core/edit/draft";
  import { acceptSeeds, changedSeeds, openingSeeds, refiledSeeds, refiledTitle } from "../../core/edit/selection";
  import { changedPhrase, suggestionSpan, suggestionText } from "../../core/edit/proposalSuggestion";
  import { AMEND_HINT, SUGGEST_HINT, selectionActions } from "../popoverActions";
  import EditPopover from "./EditPopover.svelte";
  import Chooser from "./Chooser.svelte";
  import { publicRead } from "../../core/sample";
  import { ensureWorkerSession, mayComment, mayPropose, session } from "../../core/session";
  import { fmtDate, fmtDateTime, fmtLocalDate, fmtRelative, upcomingConvention } from "../../core/format";
  import { mergeEdits, splitlines } from "../../core/merge/merge";
  import { editsOf } from "../../core/merge/difflib";
  import Redline from "../Redline.svelte";
  import { plainBlanks } from "../../core/redline";
  import { competingIds, decidedAgainst, isWithdrawn, selectableIds, underDecidedAgainst } from "../../core/select";
  import { hashFor } from "../../core/route";
  import {
    clashWords,
    competingChoices,
    againstParent as againstParentOf,
    ballotLabel,
    carriedFrom,
    closedWith,
    differsFromRecommended,
    endedWords,
    placeToday,
    shownCarried,
    closedWording,
    decidedTitle,
    docTitle,
    eligibleStatuses,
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
  let wordingView = $state<"proposed" | "redline">("proposed");
  let comparison = $state<"parent" | "current">("parent");
  // The editor opens on the proposal's changed passages (every document it changes); a proposal with no text yet opens the chooser first.
  let edit = $state<(EditOpen & { mode: "amend" | "edit" | "agree"; parent?: SnapProposal }) | null>(null);
  let choosing = $state<"amend" | "edit" | "agree" | null>(null);
  // A new proposal started from wording selected here, on text this proposal does not change.
  let fresh = $state<EditOpen | null>(null);
  let writing = $state.raw<SnapProposal | null>(null);
  let assignSheet = $state<ReturnType<typeof AssignSheet>>();
  const startEdit = (mode: "amend" | "edit" | "agree") => {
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
  // The sticky action bar would lie over "Post comment": it lets go while the comment box is on screen.
  let commentArea = $state<HTMLElement>();
  let commentSeen = $state(false);
  $effect(() => {
    if (!commentArea) return;
    const seen = new IntersectionObserver((entries) => (commentSeen = entries.at(-1)!.isIntersecting));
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
        result: mergeEdits(base, [[q.id, [...edits]]]),
        touched: articlesTouched(base, [...edits], subUnitOf(set.config.documents.find((c) => c.id === def.id)?.structure)),
      }));
  };
  const docs = $derived(p ? docsOf(p) : []);
  // A new section shows the number it will take, as in Combined and Reports. Only the display is numbered: the line indices
  // that a selection maps back to (suggestFromRange) are those of the raw merge.
  const numbered = (d: (typeof docs)[number]) =>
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
  const eligible = $derived(eligibleStatuses(set, p, role).eligible);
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
    const conv = upcomingConvention(set.config);
    if (!p || p.state !== "open" || p.parentId || withdrawn || !conv || isDecided(set, p) || p.behind?.result === "empty") return "";
    return `Next: the committee decides, then it can go to ${conv.name} on ${fmtDate(conv.date)}.`;
  });
  // What this person may do here comes from the Worker's `/api/session`; the Worker refuses the rest regardless (SPEC §10).
  const inCommittee = $derived(role !== undefined);
  const isChair = $derived(role === "chair");
  // Names are not unique, and a redacted instance shows every author as "Committee member": this only decides what to offer. The Worker
  // checks authorship by fingerprint and refuses the rest, so on a redacted instance anyone who may propose is offered it.
  const proposing = $derived(mayPropose($session, set.id));
  const redacted = $derived($snapshot?.visibility === "redacted");
  const isAuthor = $derived(!!p && proposing && (redacted || $session?.name === p.author));
  // A closed parent is never updated, so nothing waits for it, and the Worker updates nothing under it.
  const parent = $derived(p ? ownParent(set, p) : undefined);
  const parentClosed = $derived(parent !== undefined && parent.state !== "open");
  const parentBehind = $derived(!parentClosed && parent?.behind !== undefined);
  /** What is left to do with one that Update cannot bring along (SPEC §5). */
  const behindNote = $derived.by(() => {
    if (!p?.behind || p.state !== "open" || lapsed || (p.locked && !isDecided(set, p))) return "";
    if (p.behind.result === "empty")
      return !p.parentId
        ? "Nothing is left to do. It is closed when the year is closed."
        : p.locked
          ? ""
          : "Nothing is left to decide. Its author or the chair can withdraw it.";
    if (p.behind.result === "rebased")
      return isDecided(set, p) ? "The decision stays: the wording is restated on the new text, not changed." : "";
    return isDecided(set, p) && p.passedFirst === undefined && !p.minorityReport
      ? "This was decided on the earlier text. To fit it to the new one: the chair chooses Reopen, then Close the vote, which sets the decision aside; its author chooses Update and fits the wording by hand; the chair then records the committee’s decision on the fitted wording (Record a decision already made)."
      : "";
  });
  // What Edit and Amend wait for, in the words Save refuses them with (SPEC §5). A conflict is said by the badge: no update to wait for.
  const waits = $derived(p ? waitsFor(set, p, { name: $session?.name, mayPropose: proposing, redacted }) : "");
  const statusDef = (sid: string) => set.config.statuses.find((x) => x.id === sid);
  /** Location line: same expressions as the Proposals row, for this one proposal. */
  const touchedText = $derived(docs.flatMap((d) => d.touched.map((t) => shortCite(t))).join("; "));
  const proc = $derived(docs[0] ? procedureFor(set, docs[0].def.id, docs[0].touched) : { label: "" });

  const rule = $derived($snapshot ? ruleFor($snapshot, set) : null);
  // A set that bars minority reports shows a declared one as an ordinary proposal, with the note (SPEC §5).
  // The declaration as recorded, whatever the rule: withdrawing a signature or the declaration still works where the rule bars them (SPEC §5).
  const record = $derived(p && $snapshot ? minorityView($snapshot, set, p) : null);
  const canEdit = $derived(
    !!p &&
      isAuthor &&
      p.state === "open" &&
      !p.locked &&
      p.passedFirst === undefined &&
      record === null &&
      p.behind?.result !== "conflict" &&
      !parentBehind,
  );
  const minority = $derived(rule?.allowed ? record : null);
  const answeredBy = $derived(p && rule?.allowed ? reportsAgainst(set, p) : []);
  const short = $derived(new Map($snapshot ? waitingForSigners($snapshot, set).map((w) => [w.p.id, w.needs]) : []));
  const forChoices = $derived(p ? declarable(set, p) : []);
  // A minority report and the decision it answers are listed apart from competing versions: the committee does not choose between them.
  const reportIds = $derived([
    ...new Set([...answeredBy.map((x) => x.id), ...(p && minority?.for && minority.for.id !== p.id ? [minority.for.id] : [])]),
  ]);
  const competing = $derived(p ? competingIds(set.proposals, p).filter((x) => !reportIds.includes(x)) : []);
  // shortcut: matches the signed-in name, so a namesake sees the wrong button (the Worker still acts on the real caller); upgrade by serving the caller's own signatures from /api/session.
  const mySignature = $derived(redacted ? undefined : record?.signers.find((s) => s.name === $session?.name));
  const mayUnsign = $derived(!!record && (redacted || mySignature !== undefined));
  const maySign = $derived(!!minority && (redacted || mySignature === undefined));
  // A namesake may have declared the author's proposal. Only the Worker can distinguish that from a self-declaration.
  const mayUndeclare = $derived(
    proposing &&
      !!record?.declaredBy &&
      !(p && isNoChange(p)) && // it has no wording to be an ordinary proposal with: its author withdraws it
      (isAuthor || (record.declaredBy === $session?.name && record.signers.every((s) => s.name === $session?.name))),
  );
  type Action = {
    id?: "status";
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
  const canAmend = $derived(!!p && inCommittee && proposing && amendable(p));
  // The wording preview (SPEC §9): anyone in the committee can compare wording; only the chair, on an undecided item that is not a minority report, can record it.
  const records = $derived(isChair && !decidedLock && record === null);
  let privateDiscussion = $state.raw<PassageRecord | null>(null);
  // "The author decides" is not said to the author, nor where the chair answers for one who has left.
  const suggestHint = $derived(privateDiscussion?.proposer === "other" ? SUGGEST_HINT : undefined);
  // Nobody on the committee is its author (left, or imported without one): only the private record says so. A declared report is never assigned.
  const authorGone = $derived(
    p?.state === "open" && !p.minorityReport && privateDiscussion !== null && privateDiscussion.proposer === null,
  );
  const UPDATE = "Update to the current text";
  const COPY_LINK = "Copy link";
  let manualLink = $state("");
  async function copyPageLink(id: string) {
    const url = new URL(hashFor({ kind: "proposal", set: set.id, id }), window.location.href).href;
    manualLink = (await copyLink(url)) ? "" : url;
    if (!manualLink) toaster?.show("Link copied.");
  }
  const actions = $derived.by((): Action[] => {
    if (!p) return [];
    const proposal = p;
    const open = proposal.state === "open";
    // Wording one convention passed is ratified as it stands (SPEC §5): no edit, amendment or agreed wording; it can be re-filed as a new proposal.
    const passedFirst = proposal.passedFirst !== undefined;
    // A child cannot be updated while its parent is behind (SPEC §5).
    // A declared minority report keeps the words its signers signed (SPEC §5): no update, edit or recorded wording.
    const frozen = record !== null;
    const update: Action | undefined =
      !frozen &&
      !lapsed &&
      (isAuthor || isChair || $session?.admin) &&
      open &&
      (!proposal.locked || decidedLock) &&
      proposal.behind?.result === "rebased" &&
      !parentBehind &&
      !parentClosed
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
              void act(said, (post) => post(`/api/proposal/${proposal.number}/rebase`, { set: set.id, expectedRev: proposal.revision }));
            },
          }
        : undefined;
    const copy: Action = { label: COPY_LINK, read: true, run: () => void copyPageLink(proposal.id) };
    if (!inCommittee) return update && $session?.admin ? [update, copy] : [copy];
    // Sign is a member's primary action on a minority report they have not signed (DESIGN §8).
    const signFirst = proposing && open && minority !== null && !redacted && mySignature === undefined;
    // One in conflict whose earlier wording cannot be read has nothing Save would accept, so neither Update nor Edit is offered.
    const updatable = retypable(proposal);
    const stuck = proposal.behind?.result === "conflict" && !updatable;
    const list: Action[] = [{ label: "Comment", primary: !signFirst, run: () => commentForm?.reveal() }];
    if (update) list.unshift(update);
    // SPEC §8: someone who cannot propose has it among the actions; the panel that holds it sits down the page.
    if (!proposing && privateDiscussion?.canSuggest)
      list.push({ label: "Suggest wording", title: suggestHint, run: (event) => suggestionPanel?.suggest(event.currentTarget) });
    if (proposing && open && minority !== null && maySign)
      list.push({ label: "Add my name", primary: signFirst, run: () => minoritySheets?.openSign() });
    if (proposing && open && minority !== null && !redacted && mySignature !== undefined)
      list.push({ label: "Change my reservation", run: () => minoritySheets?.openSign() });
    if (mayUnsign)
      list.push({
        label: "Take my name off",
        run: () =>
          void act(redacted ? "If your name was on it, it is taken off." : "Your name is taken off.", (post) =>
            post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "unsign" }),
          ),
      });
    if (mayUndeclare)
      list.push({
        label: "Withdraw the declaration",
        run: () => {
          if (isAuthor && !window.confirm("Withdraw the declaration and remove all signatures from this minority report?")) return;
          void act("Declaration withdrawn.", (post) =>
            post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "undeclare" }),
          );
        },
      });
    if (
      proposing &&
      open &&
      rule?.allowed &&
      !proposal.minorityReport &&
      statusDef(proposal.status)?.in_package !== true &&
      proposal.parentId === undefined &&
      answeredBy.length === 0 &&
      forChoices.length > 0
    )
      list.push({ label: "Declare as minority report", run: () => minoritySheets?.openDeclare() });
    if (proposing && rule?.allowed && answerable(set).some((x) => x.id === proposal.id))
      list.push({ label: "Write a minority report", run: () => (writing = proposal) });
    if (isChair && authorGone) list.push({ label: "Assign to…", run: () => void assignSheet?.open() });
    if (canAmend) list.push({ label: "Amend", title: AMEND_HINT, run: () => startEdit("amend") });
    if (proposing && open && passedFirst)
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
    // Recording saves, which a conflict with nothing to type over or a behind parent refuses; a preview saves nothing.
    if (proposing && open && !passedFirst && !(records && (stuck || parentBehind)))
      list.push({ label: records ? "Record as agreed wording" : "Try out a wording", run: () => startEdit("agree") });
    // An amendment withdrawn with its parent can go on by itself while the parent stays out (SPEC §5).
    const parent = ownParent(set, proposal);
    const current = (q: SnapProposal) => cycleSlug(q.cycle ?? "") === cycleSlug(set.config.cycle ?? "");
    if (isAuthor && withdrawn && parent && parent.state !== "open" && current(proposal) && current(parent)) {
      const passages = proposal.behind?.result === "conflict" ? [] : set.documents.flatMap((d) => refiledSeeds(set, proposal, d.id));
      if (passages.length)
        list.push({
          label: "File as a new proposal",
          run: () => {
            const kept = passages.map((s) => s.text).join("\n");
            const blanks = Object.entries({ ...parent.blanks, ...proposal.blanks }).filter(([name]) => kept.includes(`[[${name}]]`));
            fresh = { passages, prefill: { title: refiledTitle(set, proposal), body: proposal.body, blanks: Object.fromEntries(blanks) } };
          },
        });
    }
    if (isAuthor && open && !proposal.locked && !passedFirst && !frozen && !stuck && !parentBehind)
      list[updatable ? "unshift" : "push"]({ label: updatable ? "Update" : "Edit", run: () => startEdit("edit") });
    if (proposing && open && !decidedLock && eligible.some((s) => s.id !== p?.status))
      list.push({ id: "status", label: "Set status", run: () => decisionSheets?.openStatus() });
    if (isChair && open && placementOf(set, proposal) !== null)
      list.push({ label: "Record a placement vote", run: () => decisionSheets?.openPlacement() });
    if (isChair && open && !decidedLock && !proposal.minorityReport && competingChoices(set, proposal, proposal.alternatives).length > 0)
      list.push({ label: "Competing versions", run: () => decisionSheets?.openAlternatives() });
    if ((isAuthor || isChair) && open && !proposal.locked)
      list.push({
        label: "Withdraw",
        danger: true,
        run: () => decisionSheets?.openWithdraw("withdraw"),
      });
    if ((isAuthor || isChair) && proposal.state === "withdrawn" && cycleSlug(proposal.cycle ?? "") === cycleSlug(set.config.cycle ?? "")) {
      list.push({
        label: "Restore",
        run: () => decisionSheets?.openWithdraw("restore"),
      });
    }
    list.push(copy);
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
      wordingSheet?.isOpen() ||
      edit !== null ||
      choosing !== null ||
      fresh !== null,
  );
  const typing = $derived(commentForm?.typing() ?? false);
  const pagePrimary = $derived(!dialogOpen && !typing);
  const stage = $derived(p ? stageOf(set, p) : null);
  // Read in context: this proposal alone, or added to the selection the reader already holds (SPEC §8 item 3).
  const held = $derived(selectableIds(set, $remembered[set.id]?.ids ?? []));
  const readIn = $derived.by(() => {
    if (!p) return { label: "Read in context", href: "" };
    // Closed: there is nothing to combine; the passage as the text has it now.
    if (p.state === "closed")
      return { label: "See it in the text today", href: hashFor({ kind: "text", set: set.id, ...placeToday(set, p) }) };
    // One that cannot be selected is only looked at: the held selection stays as it is.
    if (!selectableIds(set, [p.id]).length)
      return { label: "Read in context", href: hashFor({ kind: "combine", set: set.id, sel: { ids: [p.id], blanks: {} }, glance: true }) };
    const adding = held.length > 0 && !held.includes(p.id);
    const sel = { ...($remembered[set.id] ?? { blanks: {} }), ids: adding ? [...held, p.id] : held.includes(p.id) ? held : [p.id] };
    return { label: adding ? "Add to combination" : "Read in context", href: hashFor({ kind: "combine", set: set.id, sel }) };
  });
  // "Copy link" is never the one button on offer: a reader with nothing else to do gets "Sign in" there.
  const primary = $derived(actions.find((a) => a.primary) ?? actions.find((a) => a.label !== COPY_LINK));
  const rest = $derived(primary ? actions.filter((a) => a !== primary) : actions);
  // The rail keeps taking part in view; the chair's other actions and the rarer ones wait under More. A lone one is shown as itself.
  const rail = $derived.by(() => {
    const keep = actions.filter(
      (a) => a.primary || ["Update", UPDATE, "Comment", "Amend", "Suggest wording", "Competing versions"].includes(a.label),
    );
    const others = actions.filter((a) => !keep.includes(a) && a.label !== COPY_LINK);
    // "Copy link" always waits under More, and never by itself pushes a lone action in there with it.
    const copy = actions.filter((a) => a.label === COPY_LINK);
    const more = others.length > 1 ? [...others, ...copy] : copy;
    return { keep: actions.filter((a) => !more.includes(a)), more };
  });

  const decidedStatus = $derived(new Set(set.config.statuses.filter((d) => d.decided === true).map((d) => d.id)));
  // The wording the committee froze, while the proposal is under consideration (closing the vote frees it).
  const considered = $derived(
    p && stage?.kind === "considering" ? p.considerationHistory.findLast((e) => e.action === "begin" || e.action === "agree") : undefined,
  );

  /**
   * Every write goes through `saveWrite` (stale-tab guard, one POST, one snapshot read). A refusal keeps whatever the person typed and
   * says why; a result that cannot be known is never repeated for them. True when the Worker accepted it.
   */
  let lastRefusal: string | null = null; // the code of the last refused write, for an action that answers one refusal itself
  const act = async (label: string | (() => string), request: WriteRequest, confirmed?: () => void): Promise<boolean> => {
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
      const fromStep = chairStep?.awaitingRecord() ?? false;
      await refreshSnapshot();
      if ($writeRecovery !== null) {
        error = "The record could not be read yet. Try again.";
        return;
      }
      error = null;
      await tick();
      if (fromStep && chairStep?.focus()) return;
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
    if (!privateDiscussion?.canSuggest || privateDiscussion.currentRevision !== proposal.revision || !suggestionPanel?.ready()) return;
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
    if (
      !p ||
      privateDiscussion?.revision !== expectedRev ||
      privateDiscussion.currentRevision !== p.revision ||
      privateDiscussion.revision !== p.revision
    )
      return false;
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
    if (!p || privateDiscussion?.revision !== expectedRev || privateDiscussion.currentRevision !== p.revision) return false;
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
  const newAmendments = $derived(unseenItems(amendmentIds, seen.amendments));
  const wordingNew = $derived(seen.wording !== undefined && seen.wording < wordingRev);
  let comparisonSheet = $state<ProposalComparison>();
  // The revisions of the wording since filing, read when asked for (SPEC §5): the snapshot carries only the one readers see.
  let revisions = $state<Array<{ rev: number; reason: string; by: string; date: string }> | "failed" | null>(null);
  const revisionList = $derived(Array.isArray(revisions) ? revisions : []);
  /** How a listed revision came about, from the stored revision reason. */
  const REVISION_HOW: Record<string, string> = {
    edit: "wording edited",
    fold: "an adopted amendment folded in",
    agree: "agreed wording recorded by the chair",
  };
  const revisionHow = (reason: string): string =>
    reason === "rebase"
      ? `restated on ${p?.parentId ? `#${p.parentId}` : "the adopted text"}`
      : (REVISION_HOW[reason] ?? "wording changed");
  let loadingRevisions = false;
  // A new wording revision while the page is open makes a loaded list stale.
  $effect(() => {
    void p?.wordingRevision;
    void p?.restatedAt;
    revisions = null;
  });
  const loadRevisions = async (): Promise<void> => {
    if (loadingRevisions) return;
    loadingRevisions = true;
    revisions = null;
    try {
      const response = await fetch(
        publicRead(`/api/proposal-wording?${new URLSearchParams({ revisions: "1", set: set.id, number: String(p?.number ?? 0) })}`),
        {
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(15000),
        },
      );
      if (!response.ok) throw new Error();
      revisions = await response.json();
    } catch {
      revisions = "failed";
    } finally {
      loadingRevisions = false;
    }
  };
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

  // Opening clears the list's "Updated" mark; the page says so once (SPEC §10).
  let updatedOnOpen = $state<string>();
  $effect(() => {
    if (!p || !owner) return;
    if (updatedSince(readActivity(owner, set.id, p.number), p)) updatedOnOpen = p.id;
    markVisit(owner, set.id, p);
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
      {set}
      sourceIds={[proposal.id]}
      {comparison}
      suggest={(doc, range) => suggestFromRange(proposal, doc, range)}
      resolve={(pick, savedComparison) => {
        // Unchanged words of an earlier text have no place in today's to start a change from.
        if (onEarlierText && !pick.hunks.length)
          return mayComment($session, set.id) ? [{ label: "Comment", run: () => commentOn(set, proposal, pick.quote) }] : [];
        return selectionActions({
          set,
          who: $session,
          pick,
          comparisonParent:
            savedComparison === undefined ? comparisonParent : savedComparison === "parent" ? ownParent(set, proposal) : undefined,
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
    <p><a class="meta" href={backHref}>← Proposals</a></p>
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
        <h1>{proposal.title}</h1>
        {#if updatedOnOpen === proposal.id}<span
            class="chip"
            title="Changed since you last opened it in this browser. Opening it clears this mark; new comments and wording stay marked until you read them."
          >
            Updated
          </span>{/if}
      </div>
      <!-- The dots are drawn after each item, so a wrapped line never starts with one. -->
      <p class="meta facts">
        <span class="pair">
          <StatusChip
            def={chip?.def ?? null}
            id={proposal.status}
            entry={chip?.entry}
            {withdrawn}
            placement={chip?.placement}
            closed={!!closed}
          />
        </span>
        <span>{proposal.author}</span>
        {#if touchedText}<span>{touchedText}</span>{/if}
        {#if proc.label}<span class="pair">
            <ProcBadge label={proc.label} detail={proc.detail} warn={proc.exceptional ?? false} />
          </span>{/if}
        {#if proposal.revisedAt}<span>Revised {fmtLocalDate(proposal.revisedAt)}</span>{/if}
        {#if proposal.parentId}
          <span>amends <a href={hashFor({ kind: "proposal", set: set.id, id: proposal.parentId })}>#{proposal.parentId}</a></span>
        {/if}
        {#if competing.length > 0}
          <span>
            Competing versions:{#each competing as a, i (a)}{#if i > 0},{/if}
              <a href={hashFor({ kind: "proposal", set: set.id, id: a })}>#{a}</a>{/each}
          </span>
        {/if}
        {#if proposal.behind && !withdrawn && !lapsed && (proposal.state !== "closed" || (proposal.folded && proposal.behind.result === "empty"))}
          <span>
            <BehindBadge
              onto={proposal.behind.onto}
              result={proposal.behind.result}
              next={record !== null || parentClosed
                ? ""
                : proposal.locked && !decidedLock
                  ? "It can be updated once the vote is closed."
                  : parentBehind
                    ? `#${proposal.parentId} is updated first.`
                    : undefined}
            />
          </span>
        {/if}
      </p>
      {#if behindNote}<p class="meta">{behindNote}</p>{/if}
      {#if proposal.state === "closed"}
        <p class="meta">
          {endedWords(set, proposal)}{#if closed}{" "}The status above is where the committee left it, not what the adopting meeting did.{/if}{#if differsFromRecommended(set, proposal)}{" "}The
            adopted text differs from the recommended wording.{/if}{#if closed?.carried}{" "}Carried forward as
            <a href={hashFor({ kind: "proposal", set: set.id, id: closed.carried.id })}>#{closed.carried.id}</a>.{/if}
        </p>
      {/if}
      {#each conflicts as other (other)}
        {@const does = clashWords(set, proposal.id, other)}
        <p class="meta">
          <a href={hashFor({ kind: "proposal", set: set.id, id: other })}>
            {settled ? "Would have conflicted with" : "Conflicts with"} #{other}
          </a>{does ? `, which ${does}` : ""}.
        </p>
      {/each}
      {#if heldOver}
        <p class="meta">
          {heldWords(heldOver.to)}{heldOver.note && heldNow(set, proposal) ? `: ${heldOver.note}` : ""}
        </p>
      {/if}
      <!-- On a phone these background lines fold away, so the wording is nearer the top of the page (#146). -->
      <details class="head-more" open={!narrow || printing}>
        <summary class="only-narrow">About this proposal</summary>
        <!-- The tag above names the procedure; this line says what it requires. -->
        {#if proc.label && proc.detail}<p class="meta">{proc.detail}</p>{/if}
        {#if from}
          {@const said = closedWith(set, from)?.note}
          {@const count = from.comments.filter((c) => !c.withdrawnAt).length}
          <p class="meta">
            Carried forward from <a href={hashFor({ kind: "proposal", set: set.id, id: from.id })}>#{from.id}</a>
            ({from.cycle}){said ? `: ${said.replace(/\.$/, "")}` : ""}.{#if count}{" "}{count === 1
                ? "Its comment is there."
                : `Its ${count} comments are there.`}{/if}
          </p>
        {:else if proposal.origin}<p class="meta">Origin: {shownCarried(proposal.origin)}</p>{/if}
        {#if proposal.passedFirst}<p class="meta">
            Passed first in {proposal.passedFirst}: up for ratification as it stands, so its wording cannot change.
          </p>{/if}
        {#if proposal.condition}<p class="meta">condition: {proposal.condition}</p>{/if}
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
        {#if !isNoChange(proposal)}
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
              { value: "parent", label: "vs parent" },
              { value: "current", label: "vs current text" },
            ]}
            bind:value={comparison}
          />
        {/if}
        {#if Object.keys(proposal.blanks ?? {}).length}<p class="help">
            Choose a value from the list in the wording to see the text filled in.
          </p>{/if}
        {#if isNoChange(proposal)}
          <section>
            <h2>Wording</h2>
            <p>{NO_CHANGE_ASK}</p>
          </section>
        {/if}
        {#each displayDocs as d (d.def.id)}
          <section data-doc-id={d.def.id}>
            <h2>{displayDocs.length > 1 ? titleOf(d.def.id) : "Wording"}</h2>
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
        {/each}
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
        {#if competing.length > 0}
          <section>
            <h2>Competing versions</h2>
            {#each competing as a (a)}
              {@const ap = set.proposals.find((q) => q.id === a)}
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
              {/if}
            {/each}
          </section>
        {/if}
        {#each proposal.body as s}
          <section class="argument">
            <h2>{s.heading}</h2>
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
                {@const cc = statusChipOf(set, c)}
                <li class="row no-check" id={`amendment-${c.number}`} tabindex="-1">
                  <span class="id">#{c.id}</span>
                  <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>{c.title}</a>
                  <span class="status">
                    <StatusChip def={cc.def} id={c.status} entry={cc.entry} withdrawn={isWithdrawn(c)} placement={cc.placement} />
                  </span>
                  {#if canEdit && c.state === "open" && !isDecided(set, c) && !c.behind}
                    <span class="marks">
                      <button type="button" class="btn is-plain no-print" onclick={() => acceptInto(c)}>Accept into #{proposal.id}</button>
                    </span>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if reportIds.length > 0}
          <section>
            <h2>Minority report</h2>
            <ul class="rows">
              {#each reportIds as a (a)}
                {@render related(
                  a,
                  set.proposals.find((q) => q.id === a),
                )}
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
            updating={privateDiscussion.currentRevision !== proposal.revision}
            textOf={(docId) => suggestionText(set, proposal, docId, privateDiscussion?.pendingDraft)}
            onOffer={mayPropose($session, set.id) && proposal.depth < 2 ? offerWording : undefined}
            onPreview={isChair && proposal.state === "open" && !decided && privateDiscussion.revision === proposal.revision
              ? previewSuggestion
              : undefined}
          />
        {/if}
        {#if proposal.state === "open" && (mayComment($session, set.id) || $session?.admin === true)}
          <MachineReview set={set.id} number={proposal.number} revision={proposal.revision} canRun={proposing} />
        {/if}
        <section>
          <h2 id="proposal-comments" tabindex="-1">
            Discussion{liveComments.length ? ` (${liveComments.length})` : ""}{newComments.length ? ` · ${newComments.length} new` : ""}
          </h2>
          {#if newComments.length}<button type="button" class="btn is-plain no-print" onclick={() => markSection("comments")}>
              Mark comments read
            </button>{/if}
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
                  {#if closedAt && c.createdAt > closedAt}<span class="meta">added after the close</span>{/if}
                </header>
                <!-- A withdrawn comment keeps its text in the record: folded away on a private site, not served on any other (SPEC §9). -->
                {#if c.withdrawnAt && !c.body}
                  <p class="meta">Withdrawn by author · {fmtRelative(c.withdrawnAt)}</p>
                {:else if c.withdrawnAt}
                  <details>
                    <summary class="meta">Withdrawn by author · {fmtRelative(c.withdrawnAt)}</summary>
                    {#if c.quote}<blockquote><Markdown text={c.quote} /></blockquote>{/if}
                    <Markdown text={c.body} />
                  </details>
                {:else}
                  {#if c.quote}
                    <blockquote>
                      <Markdown text={c.quote} />
                    </blockquote>
                  {/if}
                  <Markdown text={c.body} />
                  {#if inCommittee && c.id !== undefined}
                    {@const id = c.id}
                    <div class="toolbar no-print">
                      <button type="button" class="btn is-plain" disabled={busy || blocked} onclick={() => commentForm?.replyTo(c)}>
                        Reply
                      </button>
                      <!-- Comments come in the shared snapshot, which carries no per-viewer flag: own-comment is guessed by attested name, and on a
                           redacted instance (every author "Committee member") offered to every commenter. The Worker checks the fingerprint (§9). -->
                      {#if (redacted || c.by === $session?.name) && confirmWithdraw !== id}
                        <button type="button" class="btn is-plain" disabled={busy || blocked} onclick={() => (confirmWithdraw = id)}>
                          Withdraw comment
                        </button>
                      {/if}
                    </div>
                    {#if confirmWithdraw === id}
                      <div role="alert" class="no-print">
                        <p>{withdrawAsk($snapshot?.visibility)}</p>
                        <div class="toolbar">
                          <button
                            type="button"
                            class="btn"
                            disabled={busy || blocked}
                            onclick={() => {
                              confirmWithdraw = null;
                              void act(
                                "Comment withdrawn.",
                                (post) => post("/api/comment/withdraw", { set: set.id, id }),
                                () => void markOwnActivity(set.id, proposal.number, "withdrawn", id!),
                              ).then((ok) => {
                                // Names are not unique and redacted ones are all alike: the Worker's not-found means it is someone else's comment.
                                if (!ok && lastRefusal === "not-found")
                                  error =
                                    "Only the person who wrote a comment can withdraw it, and this one is not yours (or it was already withdrawn).";
                              });
                            }}
                          >
                            Yes, withdraw it
                          </button>
                          <button type="button" class="btn is-plain" onclick={() => (confirmWithdraw = null)}>Cancel</button>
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
            {:else}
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
            <p class="stage">{stage?.text}</p>
          {/if}
          <!-- Said here too: on a phone the line under the title is a long way above the buttons it explains. -->
          {#if heldOver}<p class="meta">{heldWords(heldOver.to)}.</p>{/if}
          {#if stage?.kind === "decided" && stage.entry}
            {@const e = stage.entry}
            {#if restated(proposal, e)}
              <!-- The change stands once on this page, as it reads now; the wording voted on is under History. -->
              <p class="meta">{restatedWords(e.boundRev!, proposal.parentId ? `#${proposal.parentId}` : undefined)}</p>
            {:else if e.boundRev !== undefined}
              <button
                type="button"
                class="btn is-plain"
                aria-label={e.date ? `View wording decided ${fmtDate(e.date)}` : "View decided wording"}
                onclick={() => wordingSheet?.open(decidedTitle(e), e)}
              >
                View decided wording
              </button>
            {:else}
              <p class="meta">Exact wording not recorded</p>
            {/if}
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
          </div>
          {#if stage?.kind === "considering" || stage?.kind === "decided"}
            {@const g = guidanceOf(set)[0]}
            {@const basis = g?.rule?.basis ? ` (${g.rule.basis})` : ""}
            {#if g?.rule && !g.isDefault}
              <p class="help">{g.title}: {g.rule.label}{basis}.</p>
            {/if}
          {/if}
        </section>
        <section class="zone no-print" aria-label="Take part and read">
          <div class="actions">
            <a class="btn" href={readIn.href}>{readIn.label}</a>
            {#each rail.keep as a (a.label)}
              <button
                type="button"
                class="btn"
                data-action={a.id}
                class:is-primary={a.primary && pagePrimary}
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
            {#if !$session}
              <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
            {/if}
          </div>
        </section>
        {#if minority}
          <section aria-label="Signers">
            <span class="label">Signers</span>
            {#if minority.signers.length === 0}<p class="meta">No one has signed yet.</p>{/if}
            <ul class="signers">
              {#each minority.signers as s, i (i)}
                {@const flag = minority.flags.find((f) => f.name === s.name)}
                <li>
                  {signerLine(s)}{#if flag}<span class="meta">{" · "}Recorded as {flag.vote} on #{minority.for?.id}</span>{/if}
                </li>
              {/each}
            </ul>
            {#if minority.needs > 0}<p class="short">Needs {minority.needs} more {minority.needs === 1 ? "signer" : "signers"}</p>{/if}
            {#if minority.reconsidered}<p class="meta">The decision it answered was reopened</p>{/if}
          </section>
        {/if}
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
                </strong>{#if s.reconsiders !== undefined}{" · the decision"}{#if decisionDate(s.reconsiders)}{" of "}{fmtDate(
                      decisionDate(s.reconsiders)!,
                    )}{/if}{/if}{#if takenBack.has(s.id)}{" · reopened later"}{/if}{#if s.tally}{" · "}{tallyWords(
                    s.tally,
                  )}{#if s.corrections?.length}{" · count corrected below"}{/if}{/if}{#if s.consensus}{" · by consensus"}{/if}{#if s.withoutObjection}{" · without objection"}{/if}{#if s.asAmended}{" · "}{mannerText(
                    {
                      asAmended: true,
                      keptOut: s.keptOut ?? keepsOut(set.config.statuses.find((d) => d.id === s.status)),
                    },
                  )}{/if}<br />
                {#if meta.length > 0}<span class="meta">{meta.join(" · ")}</span>{/if}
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
                  {[v.by, v.date && fmtDate(v.date), v.ballot && ballotLabel(v.ballot)].filter(Boolean).join(" · ")}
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
                <span class="meta">{[c.by, fmtDate(c.date)].join(" · ")}</span>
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
                          : `Wording being voted on · revision ${c.boundRev}`,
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
        {#if (proposal.wordingRevision ?? 1) > 1 || proposal.restatedAt}
          <span class="label" id="wording-revisions">Revisions of the wording</span>
          {#if revisions === null}
            <button type="button" class="btn is-plain" onclick={() => void loadRevisions()}>Show every revision</button>
          {:else if revisions === "failed"}
            <p class="meta" role="alert">
              Couldn’t read the revisions. <button type="button" class="btn is-plain" onclick={() => void loadRevisions()}>
                Try again
              </button>
            </p>
          {:else}
            {#if revisionList.some((r, i) => i > 0 && r.rev !== revisionList[i - 1]!.rev + 1)}<p class="meta">
                Revision numbers count every saved change; one that changed only the title or the written sections is not listed here.
              </p>{/if}
            <ol class="timeline" aria-labelledby="wording-revisions">
              {#each revisionList as r, i (r.rev)}
                <li>
                  <strong>
                    {i === 0 ? `Revision ${r.rev} · filed` : `Revision ${r.rev} · ${revisionHow(r.reason)}`}
                  </strong><br />
                  <span class="meta">{r.by} · <time datetime={r.date}>{fmtDateTime(r.date)}</time></span>
                  <!-- Restated, the change is the same: what differs from the revision before is the text around it. -->
                  {#if i > 0 && r.reason !== "rebase"}
                    <button
                      type="button"
                      class="btn is-plain"
                      aria-label={`View wording changes, revision ${r.rev}`}
                      onclick={() => void comparisonSheet?.show(revisionList[i - 1]!.rev, r.rev)}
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
                <strong>{stateWords(proposal, e.event)}{e.to ? ` to ${fmtDate(e.to)}` : ""}</strong><br />
                <span class="meta">{e.by} · {fmtDate(e.date)}</span>
                {#if e.note}<br /><span class="meta">{shownCarried(e.note, set.proposals)}</span>{/if}
              </li>
            {/each}
          </ol>
        {/if}
      </aside>
    </div>
    <div class="tray action-bar" class:typing={typing || commentSeen}>
      {#if inCommittee || primary || ($session && rest.length > 0)}
        {#if primary}
          <button
            type="button"
            class="btn"
            data-action={primary.id}
            class:is-primary={pagePrimary}
            bind:this={primaryBtn}
            disabled={(busy || blocked) && !primary.read}
            title={stuck ?? primary.title}
            aria-describedby={stuck ? "write-recovery" : undefined}
            onclick={primary.run}
          >
            {primary.label}
          </button>
        {/if}
        <a class="btn" href={readIn.href}>{readIn.label}</a>
        {#if rest.length > 0}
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
            {#each rest as a (a.label)}
              {@render menuItem("proposal-actions", a)}
            {/each}
          </Popover>
        {/if}
      {:else if !$session}
        <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
      {/if}
    </div>
    {#snippet related(a: string, ap: SnapProposal | undefined)}
      {@const ac = ap ? statusChipOf(set, ap) : null}
      <li class="row no-check">
        <span class="id">#{a}</span>
        {#if ap}
          <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: a })}>{ap.title}</a>
          {#if answeredBy.includes(ap)}<span class="meta">Minority report</span>
          {:else if minority?.for?.id === a}<span class="meta">The decision this minority report answers</span>{/if}
          <span class="status">
            <StatusChip def={ac?.def ?? null} id={ap.status} entry={ac?.entry} withdrawn={isWithdrawn(ap)} placement={ac?.placement} />
          </span>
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
    <MinoritySheets bind:this={minoritySheets} {set} {proposal} {redacted} {mySignature} signable={!!minority} {act} {busy} {blocked} />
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
            ? `${records ? "Record agreed wording" : "Try out a wording"} · #${proposal.id}`
            : `Amend #${proposal.id}`}
        {set}
        textOf={(d) => workingText(set, undefined, proposal, d)}
        onChoose={(seed) => {
          edit = { mode: choosing!, passages: [seed], ...(choosing === "agree" && { agree: {} }) };
          choosing = null;
        }}
        onCancel={() => (choosing = null)}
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
          if (fromSuggestion) void tick().then(() => document.getElementById(`wording-${fromSuggestion}`)?.focus());
        }}
      />
    {/if}
    <ProposalComparison bind:this={comparisonSheet} {set} {proposal} {owner} {wordingRev} />
    <Toast bind:this={toaster} />
  </main>
{/if}

<svelte:window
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
  /* A plain button's words start where the lines around it do, on a line of its own, not run into the note before it. */
  .zone > .btn.is-plain,
  .timeline li > .btn.is-plain {
    display: flex;
    margin-inline-start: calc(-1 * var(--btn-inset));
  }
  /* "What became of it: <document>" wraps: keep it off the first heading under it. */
  .argument > h2 + h3 {
    margin-top: var(--s-4);
  }
  .short {
    color: var(--warn);
  }
  .signers {
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
