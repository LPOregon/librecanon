<script lang="ts">
  import {
    activityChanged,
    activityLabel,
    activityOwner,
    markActivity,
    markOwnActivity,
    markVisit,
    readActivity,
    unseenItems,
    updatedSince,
    type ActivitySection,
  } from "../../core/proposalActivity";
  import ProposalActivity from "./ProposalActivity.svelte";
  import ProposalComparison from "./ProposalComparison.svelte";
  import CommentForm from "./CommentForm.svelte";
  import MinoritySheets from "./MinoritySheets.svelte";
  import DecisionSheets from "./DecisionSheets.svelte";
  import { loadPassages } from "../../core/passageClient";
  import { isWorkerSnapshot } from "../../core/snapshot";
  import { watchPassage } from "../../core/passageUpdates";
  import type { SuggestionRange, PassageRecord, WordingSuggestion } from "../../core/passageIdeas";
  import PassageSuggestions from "./PassageSuggestions.svelte";
  import ReportRationale from "./ReportRationale.svelte";
  import MachineReview from "./MachineReview.svelte";
  import { flushSync, tick, untrack } from "svelte";
  import Markdown from "../Markdown.svelte";
  import { recoveryFocus } from "../recoveryFocus";
  import { loadRoster, refusalText, saveWrite, type WriteRequest, type Person } from "../../core/client";
  import type { SnapProposal } from "../../core/snapshot";
  import { refreshSnapshot, readPassively, remembered, snapshot, writeRecovery } from "../../core/state";
  import { numberedSegments, projectNumbering } from "../../core/structuralNumbering";
  import { articlesTouched, procedureFor, statusChipOf, subUnitOf } from "../../core/compute";
  import { conflictMap, decidedAgainst } from "../../core/report";
  import {
    boundWording,
    countOf,
    droppedByReopening,
    guidanceOf,
    isDecided,
    mannerText,
    PLACEMENT_PHRASE,
    placementOf,
    rollTally,
    stageOf,
    standingDecision,
    tallyWords,
    type BoundWording,
    type Guidance,
  } from "../../core/decision";
  import { declarable, minorityView, reportsAgainst, ruleFor } from "../../core/minority";
  import Seg from "../Seg.svelte";
  import { effectiveText, newBaseText, ownParent, thirdDegreeWarning } from "../../core/edit/draft";
  import { changedSeeds, type Seed } from "../../core/edit/selection";
  import { MAX_SUGGESTION_CHARS } from "../../core/edit/suggestionTarget";
  import { selectionActions } from "../popoverActions";
  import EditPopover from "./EditPopover.svelte";
  import Chooser from "./Chooser.svelte";
  import { ensureWorkerSession, mayComment, mayPropose, session, sessionEpoch } from "../../core/session";
  import { fmtDate, fmtDateTime, fmtLocalDate, fmtRelative, upcomingConvention } from "../../core/format";
  import { mergeEdits, splitlines } from "../../core/merge/merge";
  import { editsOf } from "../../core/merge/difflib";
  import { textBlocks } from "../../core/outline";
  import Redline from "../Redline.svelte";
  import { isWithdrawn } from "../../core/select";
  import { hashFor } from "../../core/route";
  import {
    againstParent as againstParentOf,
    decidedTitle,
    docTitle,
    dropsOf as dropsOfIn,
    eligibleStatuses,
    foldState,
    heldOver as heldOverOf,
    histMeta,
    reopensAbove as reopensAboveOf,
    STATE_WORDS,
  } from "../../core/proposalView";
  import { countOk as countOkOf, countReason, noVotes as noVotesOf, voteCount as voteCountOf } from "../../core/voteForm";
  import type { ConsiderationEntry, Correction, Placement, SetSnapshot, StateEvent, StatusEntry } from "../../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Sheet from "../Sheet.svelte";
  import StatusChip from "../StatusChip.svelte";
  import Toast from "../Toast.svelte";
  import Editor, { justFiled, type EditOpen } from "./Editor.svelte";

  // "explanation" only lands on the Report explanation (the Reports blocker links there); it is not tracked activity.
  let { set, id, activity }: { set: SetSnapshot; id: string; activity?: ActivitySection | "explanation" } = $props();

  const p = $derived(set.proposals.find((q) => q.id === id));
  // Decided against: it no longer clashes with the rest (conflictMap), so its own page says what it would have done.
  const settled = $derived(!!p && decidedAgainst(set, p));
  const conflicts = $derived(p && p.state === "open" ? (conflictMap(set, p.id).get(p.id) ?? []) : []);
  let picks = $state<Record<string, string>>({});
  let wordingView = $state<"proposed" | "redline">("proposed");
  let comparison = $state<"parent" | "current">("parent");
  // The editor opens on the proposal's changed passages (every document it changes); a proposal with no text yet opens the chooser first.
  let edit = $state<(EditOpen & { mode: "amend" | "edit" | "agree"; parent?: SnapProposal }) | null>(null);
  let choosing = $state<"amend" | "edit" | "agree" | null>(null);
  // A new proposal started from wording selected here, on text this proposal does not change.
  let fresh = $state<EditOpen | null>(null);
  const startEdit = (mode: "amend" | "edit" | "agree") => {
    const passages = p ? docs.flatMap((d) => changedSeeds(set, p, d.def.id)) : [];
    if (passages.length > 0) edit = { mode, passages, ...(mode === "agree" && { agree: {} }) };
    else choosing = mode;
  };
  // Back to the list keeps the ruleset's remembered selection (SPEC §8).
  const backHref = $derived(hashFor({ kind: "set", set: set.id, sel: $remembered[set.id] }));
  let commentForm = $state<CommentForm>();
  let printedAt = $state(new Date());
  let printing = $state(false); // a phone prints the background lines too, not the folded summary
  let minoritySheets = $state<MinoritySheets>();
  let decisionSheets = $state<DecisionSheets>();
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
  let error = $state<string | null>(null);
  // The wording a decision or consideration bound, open in a sheet (SPEC §5): read from the snapshot, never today's wording.
  let viewing = $state<{ title: string; entry: StatusEntry | ConsiderationEntry } | null>(null);
  let viewingOpen = $state(false);
  let toaster: { show: (text: string) => void } | undefined = $state();
  $effect(() => {
    const toast = toaster;
    if (!p || !toast || $justFiled !== hashFor({ kind: "proposal", set: set.id, id: p.id })) return;
    justFiled.set(null);
    const text = `Filed as #${p.id}. The committee can see it.`;
    void tick().then(() => toast.show(text)); // the live region is there before its words
  });

  const labelById = $derived.by(() => {
    const m = new Map(set.config.statuses.map((s) => [s.id, s.label]));
    return (sid: string) => m.get(sid) ?? sid;
  });
  const titleOf = (docId: string): string => docTitle(set, docId);
  const docs = $derived.by(() => {
    if (!p) return [];
    return set.documents
      .filter((d) => (p.edits[d.id] ?? []).length > 0)
      .map((d) => {
        const base = splitlines(d.base.text);
        return {
          def: d,
          base,
          result: mergeEdits(base, [[p.id, [...(p.edits[d.id] ?? [])]]]),
          touched: articlesTouched(base, [...(p.edits[d.id] ?? [])], subUnitOf(set.config.documents.find((c) => c.id === d.id)?.structure)),
        };
      });
  });
  // A new section shows the number it will take, as in Combined and Reports. Only the display is numbered: the line indices
  // that a selection maps back to (suggestFromRange) are those of the raw merge.
  const numbered = (d: (typeof docs)[number]) =>
    numberedSegments(d.result.segments, projectNumbering(d.base, set.config.documents.find((c) => c.id === d.def.id)?.structure, d.result));
  const displayDocs = $derived.by(() => {
    const parent = p && ownParent(set, p);
    return !p || !parent || comparison === "current" ? docs : againstParentOf(set, p, parent);
  });
  const children = $derived(p ? set.proposals.filter((q) => q.parentId === p.id) : []);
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
  const statuses = $derived(eligibleStatuses(set, p, role));
  const eligible = $derived(statuses.eligible);
  const eligibleDecided = $derived(statuses.decided);
  const standing = $derived(p ? standingDecision(set, p) : null);
  // The decisions a later reconsideration took back, so the history says which rows no longer stand.
  const takenBack = $derived(new Set((p?.statusHistory ?? []).flatMap((e) => (e.reconsiders === undefined ? [] : [e.reconsiders]))));
  const decisionDate = (id: string) => p?.statusHistory.find((e) => e.id === id)?.date;
  const withdrawn = $derived(p ? isWithdrawn(p) : false);
  // What became of a proposal its cycle closed (SPEC §19): the outcome the admin noted, and the proposal it was carried forward as.
  const closedWith = $derived.by(() => {
    const e = p?.state === "closed" && !p.folded ? p.stateHistory.findLast((x) => x.event === "cycle-closed") : undefined;
    if (!e) return null;
    // closeNote (core/newTerm.ts) writes the clause last; anchored, so an admin's own words about another number link nothing.
    const as = Number(/(?:^|; )carried forward as #(\d+)$/i.exec(e.note ?? "")?.[1]);
    return { note: e.note, carried: set.proposals.find((x) => x.number === as && x.cycle !== p!.cycle) };
  });
  const chip = $derived(p ? statusChipOf(set, p) : null);
  // What happens next for an open top-level proposal the committee has not decided; absent when the committee set no convention date,
  // or the date has passed (SPEC §8).
  // The held-over line is the page's first news for someone arriving on a phone, so it stays out of the folded part.
  const heldOver = $derived.by(() => {
    const held = p ? heldOverOf(set, p) : null;
    return held && { ...held, past: held.to < new Date().toLocaleDateString("en-CA") };
  });
  const narrowQuery = typeof matchMedia === "function" ? matchMedia("(width < 48rem)") : null;
  let narrow = $state(narrowQuery?.matches ?? false);
  $effect(() => {
    if (!narrowQuery) return;
    const on = () => (narrow = narrowQuery.matches);
    narrowQuery.addEventListener("change", on);
    return () => narrowQuery.removeEventListener("change", on);
  });
  // A sheet opened from "Other actions" has no visible opener once it closes (the menu closed with the click), so the browser drops focus on
  // the page: put it back on the menu button, or on "More actions" on a phone. A dialog whose opener is still on screen keeps its own return.
  $effect(() => {
    const back = (e: Event) => {
      if (!(e.target instanceof HTMLDialogElement)) return;
      void tick().then(() => {
        const a = document.activeElement;
        // The closed dialog still holds focus for a moment, then the browser drops it on the page.
        if (a && a !== document.body && !a.closest("dialog:not([open])")) return;
        [...document.querySelectorAll<HTMLElement>('main [data-menu="stage"], main [aria-label="More actions"]')]
          .find((b) => b.offsetParent !== null)
          ?.focus();
      });
    };
    document.addEventListener("close", back, true);
    return () => document.removeEventListener("close", back, true);
  });
  const nextStep = $derived.by(() => {
    const conv = upcomingConvention(set.config);
    if (!p || p.state !== "open" || p.parentId || withdrawn || !conv || isDecided(set, p)) return "";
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
  const parentBehind = $derived(p ? ownParent(set, p)?.behind !== undefined : false);
  const statusDef = (sid: string) => set.config.statuses.find((x) => x.id === sid);
  /** Location line: same expressions as the Proposals row, for this one proposal. */
  const touchedText = $derived(docs.flatMap((d) => d.touched.map((t) => (t.section ? `${t.article} ${t.section}` : t.article))).join("; "));
  const proc = $derived(docs[0] ? procedureFor(set, docs[0].def.id, docs[0].touched) : { label: "" });

  const rule = $derived($snapshot ? ruleFor($snapshot, set) : null);
  // A set that bars minority reports shows a declared one as an ordinary proposal, with the note (SPEC §5).
  // The declaration as recorded, whatever the rule: withdrawing a signature or the declaration still works where the rule bars them (SPEC §5).
  const record = $derived(p && $snapshot ? minorityView($snapshot, set, p) : null);
  const minority = $derived(rule?.allowed ? record : null);
  const answeredBy = $derived(p && rule?.allowed ? reportsAgainst(set, p) : []);
  const forChoices = $derived(p ? declarable(set, p) : []);
  // Declared on either side (SPEC §5), plus a minority report answering this one and the decision a minority report answers.
  const alternativeIds = $derived(
    p
      ? [
          ...new Set([
            ...p.alternatives,
            ...set.proposals.filter((x) => x.alternatives.includes(p.id)).map((x) => x.id),
            ...answeredBy.map((x) => x.id),
            ...(minority?.for ? [minority.for.id] : []),
          ]),
        ]
      : [],
  );
  // shortcut: matches the signed-in name, so a namesake sees the wrong button (the Worker still acts on the real caller); upgrade by serving the caller's own signatures from /api/session.
  const mySignature = $derived(redacted ? undefined : record?.signers.find((s) => s.name === $session?.name));
  const mayUnsign = $derived(!!record && (redacted || mySignature !== undefined));
  const maySign = $derived(!!minority && (redacted || mySignature === undefined));
  // An import's declaration has no declarer, so no one may withdraw it in the app.
  const declaredByMe = $derived(
    !!record &&
      record.declaredBy !== undefined &&
      (redacted || (record.declaredBy === $session?.name && record.signers.every((s) => s.name === $session?.name))),
  );
  // Zone 1 is Stage and decision (the next lifecycle step); zone 2 is Take part and read (SPEC §8 item 3).
  type Action = {
    id?: "status" | "decision";
    label: string;
    run: () => void;
    zone: 1 | 2;
    primary?: boolean;
    danger?: boolean;
    menu?: boolean;
  };
  const decided = $derived(p ? statusDef(p.status)?.decided === true : false);
  const decidedLock = $derived(p !== undefined && p.locked && decided);
  // The chair's gold button is the decision while the committee has the proposal under consideration; otherwise Comment, as for a member (DESIGN §8).
  const chairDecides = $derived(!!p && isChair && p.state === "open" && p.locked && !decided && proposing && eligibleDecided.length > 0);
  const canAmend = $derived(
    !!p && inCommittee && proposing && p.state === "open" && p.passedFirst === undefined && !thirdDegreeWarning(p.depth),
  );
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
      (isAuthor || isChair || $session?.admin) &&
      open &&
      (!proposal.locked || (passedFirst && decidedLock)) &&
      proposal.behind?.result === "rebased" &&
      !parentBehind
        ? {
            label: "Update to the current text",
            zone: 2,
            run: () =>
              void act("Updated.", (post) =>
                post(`/api/proposal/${proposal.number}/rebase`, { set: set.id, expectedRev: proposal.revision }),
              ),
          }
        : undefined;
    if (!inCommittee) return update ? [update] : [];
    // Sign is a member's primary action on a minority report they have not signed (DESIGN §8).
    const signFirst = proposing && open && minority !== null && !redacted && mySignature === undefined && !chairDecides;
    const list: Action[] = [{ label: "Comment", zone: 2, primary: !chairDecides && !signFirst, run: () => commentForm?.reveal() }];
    if (proposing && open && minority !== null && maySign)
      list.push({ label: "Sign", zone: 2, primary: signFirst, run: () => minoritySheets?.openSign() });
    if (proposing && open && minority !== null && !redacted && mySignature !== undefined)
      list.push({ label: "Change my note", zone: 2, run: () => minoritySheets?.openSign() });
    if (mayUnsign)
      list.push({
        label: "Withdraw my signature",
        zone: 2,
        run: () =>
          void act(redacted ? "If you had signed, your signature is withdrawn." : "Signature withdrawn.", (post) =>
            post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "unsign" }),
          ),
      });
    if (proposing && declaredByMe)
      list.push({
        label: "Withdraw the declaration",
        zone: 2,
        run: () =>
          void act("Declaration withdrawn.", (post) =>
            post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "undeclare" }),
          ),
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
      list.push({ label: "Declare as minority report", zone: 2, run: () => minoritySheets?.openDeclare() });
    if (canAmend) list.push({ label: "Amend", zone: 2, run: () => startEdit("amend") });
    if (proposing && open && passedFirst)
      list.push({
        label: "Re-file as a new first-passage proposal",
        zone: 2,
        run: () => {
          fresh = {
            passages: docs.flatMap((d) => changedSeeds(set, proposal, d.def.id)),
            sources: { ids: [proposal.id], blanks: {} },
            refiledFrom: proposal.number,
          };
        },
      });
    // The wording preview (SPEC §9): anyone in the committee can compare wording; only the chair, on an undecided item, can record it, so the chair's is a stage action named for that.
    const records = isChair && !decidedLock && !frozen;
    if (proposing && open && !passedFirst)
      list.push({ label: records ? "Record agreed wording" : "Preview wording", zone: records ? 1 : 2, run: () => startEdit("agree") });
    if (isAuthor && open && !proposal.locked && !passedFirst && !frozen)
      list.push({ label: "Edit", zone: 2, run: () => startEdit("edit") });
    if (proposing && open && !decidedLock && eligibleDecided.length > 0)
      list.push({
        id: "decision",
        label: "Record the committee's decision",
        zone: 1,
        primary: chairDecides,
        run: () => decisionSheets?.openDecision(),
      });
    if (proposing && open && !decidedLock && eligible.length > 0)
      list.push({ id: "status", label: "Set status", zone: 1, menu: true, run: () => decisionSheets?.openStatus() });
    if (isChair && open && standing)
      list.push({ label: "Undo this decision", zone: 1, menu: true, run: () => decisionSheets?.openReconsider() });
    if (isChair && open && placementOf(set, proposal) !== null)
      list.push({ label: "Record a placement vote", zone: 1, menu: true, run: () => decisionSheets?.openPlacement() });
    // Below a decided level it reopens that decision too, so the chair says how the committee agreed (SPEC §5).
    if (isChair && open && !proposal.locked)
      list.push({
        label: "Mark under consideration",
        zone: 1,
        run: () => decisionSheets?.consider(),
      });
    if (isChair && open && proposal.locked && !decided)
      list.push({ label: "Return to drafting", zone: 1, menu: true, run: () => decisionSheets?.openRelease() });
    if (isChair && open && !decidedLock) list.push({ label: "Hold over", zone: 1, menu: true, run: () => decisionSheets?.openHoldOver() });
    if (isChair && open && !decidedLock && !proposal.minorityReport)
      list.push({ label: "Competing versions", zone: 1, menu: true, run: () => decisionSheets?.openAlternatives() });
    if (update) list.push(update);
    if (isChair && proposal.parentId && statusDef(proposal.status)?.enables_fold && open && !ownParent(set, proposal)?.minorityReport) {
      list.push({ label: `Fold into #${proposal.parentId}`, zone: 1, run: () => decisionSheets?.askFold(proposal) });
    }
    if ((isAuthor || isChair) && open && !proposal.locked)
      list.push({
        label: "Withdraw",
        zone: 2,
        danger: true,
        run: () => decisionSheets?.openWithdraw("withdraw"),
      });
    if ((isAuthor || isChair) && proposal.state === "withdrawn") {
      list.push({
        label: "Restore",
        zone: 2,
        run: () => decisionSheets?.openWithdraw("restore"),
      });
    }
    return list;
  });
  // One gold button per layer (DESIGN §3): an open dialog owns it; else Post comment once the field has text, else the role's primary action.
  const minorityOpen = $derived(minoritySheets?.isOpen() ?? false);
  const decisionSheetOpen = $derived(decisionSheets?.isOpen() ?? false);
  const dialogOpen = $derived(decisionSheetOpen || minorityOpen || viewingOpen || edit !== null || choosing !== null || fresh !== null);
  const typing = $derived(commentForm?.typing() ?? false);
  const pagePrimary = $derived(!dialogOpen && !typing);
  const stage = $derived(p ? stageOf(set, p) : null);
  // Read in context: this proposal alone, or added to the selection the reader already holds (SPEC §8 item 3).
  const held = $derived($remembered[set.id]?.ids ?? []);
  const readIn = $derived.by(() => {
    if (!p) return { label: "Read in context", href: "" };
    const adding = held.length > 0 && !held.includes(p.id);
    const sel = { ...($remembered[set.id] ?? { blanks: {} }), ids: adding ? [...held, p.id] : held.includes(p.id) ? held : [p.id] };
    return { label: adding ? "Add to combination" : "Read in context", href: hashFor({ kind: "combine", set: set.id, sel }) };
  });
  const primary = $derived(actions.find((a) => a.primary) ?? actions[0]);
  const rest = $derived(primary ? actions.filter((a) => a !== primary) : actions);

  const decidedStatus = $derived(new Set(set.config.statuses.filter((d) => d.decided === true).map((d) => d.id)));
  const viewWording = (title: string, e: StatusEntry | ConsiderationEntry): void => {
    if (!p) return;
    viewing = { title, entry: e };
    viewingOpen = true;
  };
  // Derived, so a refresh that lands while the sheet is open updates it.
  const viewed = $derived<BoundWording | null>(viewing && p ? boundWording(set, p, viewing.entry) : null);
  // The wording the committee froze, while the proposal is under consideration (a release returns it to drafting).
  const considered = $derived(
    p && stage?.kind === "considering" ? p.considerationHistory.findLast((e) => e.action === "begin" || e.action === "agree") : undefined,
  );

  /**
   * Every write goes through `saveWrite` (stale-tab guard, one POST, one snapshot read). A refusal keeps whatever the person typed and
   * says why; a result that cannot be known is never repeated for them. True when the Worker accepted it.
   */
  let lastRefusal: string | null = null; // the code of the last refused write, for an action that answers one refusal itself
  const act = async (label: string, request: WriteRequest): Promise<boolean> => {
    error = null;
    lastRefusal = null;
    busy = true;
    try {
      const out = await saveWrite(request);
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
          recoveryNote = true;
          error = "The result could not be confirmed. Check the record before trying again.";
          return false;
        default: {
          const parent =
            typeof out.data["parent"] === "string" ? set.proposals.find((proposal) => proposal.id === out.data["parent"]) : undefined;
          if (parent && typeof out.data["revision"] === "number")
            void markOwnActivity(set.id, parent.number, "wording", out.data["revision"]);
          if (out.kind === "saved-refresh-failed") {
            recoveryNote = true;
            error = "Saved, but the page could not refresh.";
          } else error = null; // a refused second click while this write was in flight left its alert behind
          toaster?.show(label);
          return true;
        }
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
      await refreshSnapshot();
      if ($writeRecovery !== null) {
        error = "The record could not be read yet. Try again.";
        return;
      }
      error = null;
      await tick();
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
  let privateDiscussion = $state.raw<PassageRecord | null>(null);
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

  function suggestionText(proposal: SnapProposal, docId: string): string {
    if (!privateDiscussion?.pendingDraft) return effectiveText(set, proposal, docId);
    const saved = privateDiscussion.pendingDraft.changes.find((change) => change.docId === docId);
    const parent = ownParent(set, proposal);
    return saved?.text ?? (parent ? effectiveText(set, parent, docId) : (set.documents.find((doc) => doc.id === docId)?.base.text ?? ""));
  }

  function suggestionSpan(proposal: SnapProposal): Seed | undefined {
    const parent = ownParent(set, proposal);
    if (proposal.parentId !== undefined && !parent) return;
    for (const { id: docId } of set.documents) {
      const lines = splitlines(suggestionText(proposal, docId));
      let shift = 0;
      const changes = editsOf(splitlines(newBaseText(set, parent, docId)), lines).flatMap(([from, to, replacement]) => {
        const start = from + shift;
        shift += replacement.length - (to - from);
        return replacement.length ? [{ start, end: start + replacement.length }] : [];
      });
      if (!changes.length) continue;
      // A changed paragraph before a changed heading: the page button offers the wording, not the heading's markup.
      const found = textBlocks(lines)
        .map((block) => {
          const start = block.kind === "para" ? block.start : block.line;
          return { para: block.kind === "para", start, end: start + (block.kind === "para" ? block.lines.length : 1) };
        })
        .filter(
          ({ start, end }) =>
            changes.some((range) => range.start < end && start < range.end) &&
            lines.slice(start, end).join("\n").length <= MAX_SUGGESTION_CHARS,
        );
      const first = found.find((block) => block.para) ?? found[0];
      if (first) return { docId, start: first.start, end: first.end };
    }
  }

  // shortcut: a phrase that spans inline markup (**bold**, a link) never matches the raw line and falls back to the finder.
  /** The one changed line that holds the selected words: a redline's changed sentences carry no source line to read the selection from. */
  function changedPhrase(proposal: SnapProposal, docId: string, lines: string[], phrase: string) {
    if (!phrase) return;
    const parent = ownParent(set, proposal);
    let shift = 0;
    const hits: Array<{ start: number; end: number; startColumn: number; endColumn: number }> = [];
    for (const [from, to, replacement] of editsOf(splitlines(newBaseText(set, parent, docId)), lines)) {
      const start = from + shift;
      shift += replacement.length - (to - from);
      for (let i = start; i < start + replacement.length; i++) {
        const column = lines[i]!.indexOf(phrase);
        if (column >= 0 && lines[i]!.indexOf(phrase, column + 1) < 0)
          hits.push({ start: i, end: i + 1, startColumn: column, endColumn: column + phrase.length });
      }
    }
    return hits.length === 1 ? hits[0] : undefined;
  }

  function suggestFromRange(proposal: SnapProposal, docId: string, selection: Range) {
    if (!privateDiscussion?.canSuggest || privateDiscussion.currentRevision !== proposal.revision || !suggestionPanel?.ready()) return;
    const revision = privateDiscussion.revision;
    const source = suggestionText(proposal, docId);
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
          ? changedPhrase(proposal, docId, lines, phrase)
          : undefined;
    return {
      label: "Suggest wording",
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
    const parent: SnapProposal = {
      ...p,
      behind: undefined,
      blanks: privateDiscussion.pendingDraft?.blanks ?? p.blanks,
      edits: Object.fromEntries(
        set.documents.map((doc) => [doc.id, editsOf(splitlines(doc.base.text), splitlines(suggestionText(p!, doc.id)))]),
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
  const commentIds = $derived(p?.comments.flatMap((comment) => (comment.id === undefined ? [] : [comment.id])) ?? []);
  const suggestionIds = $derived(privateDiscussion?.suggestions.map((suggestion) => suggestion.suggestionId));
  const amendmentIds = $derived(children.map((child) => child.number));
  const newComments = $derived(commentIds.length === p?.comments.length ? unseenItems(commentIds, seen.comments) : []);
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
  let loadingRevisions = false;
  // A new wording revision while the page is open makes a loaded list stale.
  $effect(() => {
    void p?.wordingRevision;
    revisions = null;
  });
  const loadRevisions = async (): Promise<void> => {
    if (loadingRevisions) return;
    loadingRevisions = true;
    revisions = null;
    try {
      const response = await fetch(
        `/api/proposal-wording?${new URLSearchParams({ revisions: "1", set: set.id, number: String(p?.number ?? 0) })}`,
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
    if (commentIds.length === p.comments.length) markActivity(owner, set.id, p.number, "comments", commentIds, true);
    markActivity(owner, set.id, p.number, "amendments", amendmentIds, true);
    if (suggestionIds) markActivity(owner, set.id, p.number, "suggestions", suggestionIds, true);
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
      resolve={(pick, savedComparison) =>
        selectionActions({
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
        })}
    />
    <p><a class="meta" href={backHref}>← Proposals</a></p>
    <div class="head">
      {#if role === "nonvoting" || role === "alternate"}<p class="meta no-print">
          You can comment, but your role does not include voting.
        </p>{/if}
      {#if minority}<p class="label">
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
      <p class="meta">
        <StatusChip def={chip?.def ?? null} id={proposal.status} entry={chip?.entry} {withdrawn} placement={chip?.placement} />
        <span>·&nbsp;{proposal.author}</span>
        {#if touchedText}<span>·&nbsp;{touchedText}</span>{/if}
        {#if proc.label}<span class="pair">
            ·&nbsp;<ProcBadge label={proc.label} detail={proc.detail} warn={proc.exceptional ?? false} />
          </span>{/if}
        {#if proposal.revisedAt}<span>·&nbsp;Revised {fmtLocalDate(proposal.revisedAt)}</span>{/if}
        {#if proposal.parentId}
          <span>·&nbsp;amends <a href={hashFor({ kind: "proposal", set: set.id, id: proposal.parentId })}>#{proposal.parentId}</a></span>
        {/if}
        {#if proposal.alternatives.length > 0}
          <span>
            ·&nbsp;alternative:{#each proposal.alternatives as a, i (a)}{#if i > 0},{/if}
              <a href={hashFor({ kind: "proposal", set: set.id, id: a })}>#{a}</a>{/each}
          </span>
        {/if}
        {#if proposal.behind && (proposal.state !== "closed" || proposal.folded)}
          <span>·&nbsp;<BehindBadge onto={proposal.behind.onto} result={proposal.behind.result} /></span>
        {/if}
      </p>
      {#if closedWith}
        <p class="meta">
          Closed with the {proposal.cycle} cycle{closedWith.note ? `: ${closedWith.note}` : ""}. The status above is where the committee
          left it, not what the convention did.{#if closedWith.carried}{" "}<a
              href={hashFor({ kind: "proposal", set: set.id, id: closedWith.carried.id })}
            >
              Open #{closedWith.carried.id}
            </a>, the proposal it was carried forward as (no. {closedWith.carried.number}).{/if}
        </p>
      {/if}
      {#if conflicts.length > 0}
        <p class="meta">
          {#each conflicts as other, i (other)}
            {#if i > 0}{" · "}{/if}
            <a href={hashFor({ kind: "combine", set: set.id, sel: { ids: [proposal.id, other], blanks: {} }, glance: true })}>
              {settled ? "Would have conflicted with" : "Conflicts with"} #{other}
            </a>
          {/each}
        </p>
      {/if}
      {#if heldOver}
        <p class="meta">
          {heldOver.past ? "Was held" : "Held"} over to {fmtDate(heldOver.to)}{heldOver.note ? `: ${heldOver.note}` : ""}
        </p>
      {/if}
      <!-- On a phone these background lines fold away, so the wording is nearer the top of the page (#146). -->
      <details class="head-more" open={!narrow || printing}>
        <summary class="only-narrow">About this proposal</summary>
        {#if proc.label && proc.detail}<p class="meta">{proc.label}: {proc.detail}</p>{/if}
        {#if proposal.origin}<p class="meta">origin: {proposal.origin}</p>{/if}
        {#if proposal.passedFirst}<p class="meta">
            Passed first in {proposal.passedFirst}: up for ratification as it stands, so its wording cannot change.
          </p>{/if}
        {#if proposal.condition}<p class="meta">condition: {proposal.condition}</p>{/if}
        {#if nextStep}<p class="meta">{nextStep}</p>{/if}
      </details>
      {#if answeredBy.length > 0}
        <p class="meta">
          {answeredBy.length === 1
            ? "A minority report has been filed:"
            : "Minority reports have been filed:"}{#each answeredBy as r, i (r.id)}{i > 0 ? "," : ""}
            <a href={hashFor({ kind: "proposal", set: set.id, id: r.id })}>#{r.id}</a>{/each}
        </p>
      {/if}
      {#if proposal.minorityReport && rule && !rule.allowed}<p class="meta">Minority reports are not permitted ({rule.basis})</p>{/if}
    </div>
    <ProposalActivity
      set={set.id}
      id={proposal.id}
      wording={wordingNew ? wordingRev : undefined}
      comments={activityLabel("comment", proposal.comments.length, newComments.length)}
      suggestions={suggestionIds && activityLabel("suggested wording", suggestionIds.length, newSuggestions.length)}
      amendments={activityLabel("amendment", children.length, newAmendments.length)}
      onOpen={(section) => void openActivity(section)}
    />
    {#if error}<p class="notice" role="alert">{error}</p>{/if}
    {#if uncertain}<p>
        <button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>
          Check the record
        </button> to see whether it was saved before trying again.
      </p>{/if}
    {#if refreshFailed}<p>
        <button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Retry refresh</button> to
        show what was saved.
      </p>{/if}
    <div class="proposal">
      <div id="proposal-wording" tabindex="-1">
        <Seg
          label="Wording view"
          name="wording-view"
          options={[
            { value: "proposed", label: "Proposed wording" },
            { value: "redline", label: "Redline" },
          ]}
          bind:value={wordingView}
        />
        {#if proposal.parentId}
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
            A blank is a figure or name the proposal leaves open. Choose a value from the list in the wording to see the text filled in.
          </p>{/if}
        {#each displayDocs as d (d.def.id)}
          <section data-doc-id={d.def.id}>
            <h2>{displayDocs.length > 1 ? titleOf(d.def.id) : "Wording"}</h2>
            <Redline
              base={d.base}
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
              parentRelative={!!comparisonParent}
            />
          </section>
        {/each}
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
              Amendments ({children.length}){newAmendments.length ? ` · ${newAmendments.length} new` : ""}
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
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if alternativeIds.length > 0}
          <section>
            <h2>Alternatives</h2>
            <ul class="rows">
              {#each alternativeIds as a (a)}
                {@const ap = set.proposals.find((q) => q.id === a)}
                {@const ac = ap ? statusChipOf(set, ap) : null}
                <li class="row no-check">
                  <span class="id">#{a}</span>
                  {#if ap}
                    <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: a })}>{ap.title}</a>
                    {#if answeredBy.includes(ap)}<span class="meta">Minority report</span>
                    {:else if minority?.for?.id === a}<span class="meta">The decision this minority report answers</span>{/if}
                    <span class="status">
                      <StatusChip
                        def={ac?.def ?? null}
                        id={ap.status}
                        entry={ac?.entry}
                        withdrawn={isWithdrawn(ap)}
                        placement={ac?.placement}
                      />
                    </span>
                  {:else}
                    <span class="title">#{a}</span>
                  {/if}
                </li>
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
        {#if privateDiscussion && (!proposal.folded || privateDiscussion.suggestions.length || privateDiscussion.pendingDraft)}
          {#if newSuggestions.length}<button type="button" class="btn is-plain no-print" onclick={() => markSection("suggestions")}>
              Mark suggested wording read
            </button>{/if}
          <PassageSuggestions
            unseen={newSuggestions.length}
            bind:this={suggestionPanel}
            {set}
            target={{ number: proposal.number }}
            record={privateDiscussion}
            proposalLabel={`#${proposal.id} · ${proposal.title}`}
            defaultSpan={privateDiscussion.canSuggest ? suggestionSpan(proposal) : undefined}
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
            textOf={(docId) => suggestionText(proposal, docId)}
            onAmend={canAmend ? () => startEdit("amend") : undefined}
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
            Discussion{proposal.comments.length ? ` (${proposal.comments.length})` : ""}{newComments.length
              ? ` · ${newComments.length} new`
              : ""}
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
                </header>
                <!-- A withdrawn comment keeps its text in the record, folded away (SPEC §9). -->
                {#if c.withdrawnAt}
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
                    <div class="row no-print">
                      <button type="button" class="btn is-plain" disabled={busy || blocked} onclick={() => commentForm?.replyTo(c)}>
                        Reply
                      </button>
                      <!-- Comments come in the shared snapshot, which carries no per-viewer flag: own-comment is guessed by attested name, and on a
                           redacted instance (every author "Committee member") offered to every commenter. The Worker checks the fingerprint (§9). -->
                      {#if (redacted || c.by === $session?.name) && confirmWithdraw !== id}
                        <button type="button" class="btn is-plain" disabled={busy || blocked} onclick={() => (confirmWithdraw = id)}>
                          Withdraw
                        </button>
                      {/if}
                    </div>
                    {#if confirmWithdraw === id}
                      <p role="alert" class="no-print">
                        Withdraw this comment? It stays in the record, marked withdrawn by author, and cannot be edited.
                        <button
                          type="button"
                          class="btn"
                          disabled={busy || blocked}
                          onclick={() => {
                            confirmWithdraw = null;
                            void act("Comment withdrawn.", (post) => post("/api/comment/withdraw", { set: set.id, id })).then((ok) => {
                              // Names are not unique and redacted ones are all alike: the Worker's not-found means it is someone else's comment.
                              if (!ok && lastRefusal === "not-found")
                                error =
                                  "Only the person who wrote a comment can withdraw it, and this one is not yours (or it was already withdrawn).";
                            });
                          }}
                        >
                          Withdraw comment
                        </button>
                        <button type="button" class="btn is-plain" onclick={() => (confirmWithdraw = null)}>Cancel</button>
                      </p>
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
            <div class="no-print">
              <CommentForm bind:this={commentForm} setId={set.id} {proposal} {redacted} {dialogOpen} {blocked} bind:busy bind:error />
            </div>
          {/if}
        </section>
      </div>
      <aside aria-label="Actions and history">
        <section class="zone" aria-label="Stage and decision">
          <p class="stage">{stage?.text}</p>
          {#if stage?.kind === "decided" && stage.entry}
            {@const e = stage.entry}
            {#if e.boundRev !== undefined}
              <button
                type="button"
                class="btn is-plain"
                aria-label={e.date ? `View wording decided ${fmtDate(e.date)}` : "View decided wording"}
                onclick={() => viewWording(decidedTitle(e), e)}
              >
                View decided wording
              </button>
            {:else}
              <p class="meta">Exact wording not recorded</p>
            {/if}
          {:else if considered}
            {@const c = considered}
            <button type="button" class="btn is-plain" onclick={() => viewWording("Wording under consideration", c)}>
              View wording under consideration
            </button>
          {/if}
          <div class="actions no-print">
            {#if inCommittee}
              {@const stage1 = actions.filter((a) => a.zone === 1)}
              {@const menuItems = stage1.filter((a) => a.menu)}
              {#each stage1.filter((a) => !a.menu || menuItems.length === 1) as a (a.label)}
                <button
                  type="button"
                  class="btn"
                  data-action={a.id}
                  class:is-primary={a.primary && pagePrimary}
                  class:is-danger={a.danger}
                  disabled={busy || blocked}
                  onclick={a.run}
                >
                  {a.label}
                </button>
              {/each}
              <!-- The chair's other ways to record sit behind one button, so the sidebar shows the decision and not six near-identical buttons (#146). -->
              {#if menuItems.length > 1}
                <button type="button" class="btn is-plain" popovertarget="stage-actions" data-menu="stage">Other actions</button>
                <Popover id="stage-actions">
                  {#each menuItems as a (a.label)}
                    <button
                      type="button"
                      data-action={a.id}
                      popovertarget="stage-actions"
                      popovertargetaction="hide"
                      disabled={busy || blocked}
                      onclick={a.run}
                    >
                      {a.label}
                    </button>
                  {/each}
                </Popover>
              {/if}
            {/if}
          </div>
          {#if stage?.kind === "considering" || stage?.kind === "decided" || actions.some((a) => a.id === "decision")}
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
            {#if inCommittee || $session?.admin}
              {#each actions.filter((a) => a.zone === 2) as a (a.label)}
                <button
                  type="button"
                  class="btn"
                  data-action={a.id}
                  class:is-primary={a.primary && pagePrimary}
                  class:is-danger={a.danger}
                  disabled={busy || blocked}
                  onclick={a.run}
                >
                  {a.label}
                </button>
              {/each}
            {:else if !$session}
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
                  {s.name}{#if flag}<span class="meta">{" · "}Recorded as {flag.vote} on #{minority.for?.id}</span>{/if}
                  {#if s.note}<br /><span class="meta">Does not agree with: {s.note}</span>{/if}
                </li>
              {/each}
            </ul>
            {#if minority.needs > 0}<p class="short">Needs {minority.needs} more {minority.needs === 1 ? "signer" : "signers"}</p>{/if}
            {#if minority.reconsidered}<p class="meta">The decision it answered was undone</p>{/if}
          </section>
        {/if}
        {#if withdrawn}<p class="meta">Withdrawn.</p>{/if}
        {#if proposal.statusHistory.length > 0}
          <span class="label">History</span>
          <ol class="timeline">
            {#each proposal.statusHistory as s, i (i)}
              {@const meta = histMeta(s)}
              <li>
                <strong>
                  {s.reconsiders === undefined ? labelById(s.status) : "Decision undone"}
                </strong>{#if s.reconsiders !== undefined}{" · took back the decision"}{#if decisionDate(s.reconsiders)}{" of "}{fmtDate(
                      decisionDate(s.reconsiders)!,
                    )}{/if}{/if}{#if takenBack.has(s.id)}{" · reconsidered later"}{/if}{#if s.tally}{" · "}{tallyWords(
                    s.tally,
                  )}{/if}{#if s.consensus}{" · by consensus"}{/if}{#if s.withoutObjection}{" · without objection"}{/if}{#if s.asAmended}{" · as amended"}{/if}<br
                />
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
                {@render corrections(s, `${labelById(s.status)}${s.date ? `, ${fmtDate(s.date)}` : ""}`)}
                {#if s.boundRev !== undefined}
                  <button
                    type="button"
                    class="btn is-plain"
                    aria-label={s.date ? `View wording decided ${fmtDate(s.date)}` : "View decided wording"}
                    onclick={() => viewWording(decidedTitle(s), s)}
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
                  {[v.by, v.date && fmtDate(v.date), v.ballot && `ballot ${v.ballot}`].filter(Boolean).join(" · ")}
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
                {#if v.decision !== standing?.id}<p class="meta">Applied to a decision that was undone</p>{/if}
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
                    ? `Under consideration · revision ${c.boundRev}`
                    : c.action === "agree"
                      ? `Wording agreed by consensus · revision ${c.fromRev} → ${c.boundRev}`
                      : "Returned to drafting"}
                </strong><br />
                <span class="meta">{[c.by, fmtDate(c.date)].join(" · ")}</span>
                {#if c.authorization}<br /><span class="meta">{c.authorization}</span>{/if}
                {#if c.action !== "release"}
                  <button
                    type="button"
                    class="btn is-plain"
                    aria-label={`View wording, revision ${c.boundRev}, ${fmtDate(c.date)}`}
                    onclick={() =>
                      viewWording(
                        c.action === "agree"
                          ? `Wording agreed · revision ${c.boundRev}`
                          : `Wording under consideration · revision ${c.boundRev}`,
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
                      viewWording(`Earlier wording · revision ${c.fromRev}`, {
                        id: c.id,
                        action: "begin",
                        by: c.by,
                        date: c.date,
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
        {#if (proposal.wordingRevision ?? 1) > 1}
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
                    {i === 0 ? `Revision ${r.rev} · filed` : `Revision ${r.rev} · ${REVISION_HOW[r.reason] ?? "wording changed"}`}
                  </strong><br />
                  <span class="meta">{r.by} · <time datetime={r.date}>{fmtDateTime(r.date)}</time></span>
                  {#if i > 0}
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
                <strong>{STATE_WORDS[e.event]}{e.to ? ` to ${fmtDate(e.to)}` : ""}</strong><br />
                <span class="meta">{e.by} · {fmtDate(e.date)}</span>
                {#if e.note}<br /><span class="meta">{e.note}</span>{/if}
              </li>
            {/each}
          </ol>
        {/if}
      </aside>
    </div>
    <div class="tray action-bar" class:typing>
      {#if inCommittee || primary}
        {#if primary}
          <button
            type="button"
            class="btn"
            data-action={primary.id}
            class:is-primary={pagePrimary}
            bind:this={primaryBtn}
            disabled={busy || blocked}
            onclick={primary.run}
          >
            {primary.label}
          </button>
        {/if}
        <a class="btn" href={readIn.href}>{readIn.label}</a>
        {#if rest.length > 0}
          <button type="button" class="btn is-plain is-icon" popovertarget="proposal-actions" aria-label="More actions">
            <Icon name="more" />
          </button>
          <Popover id="proposal-actions">
            {#each rest as a (a.label)}
              <button
                type="button"
                data-action={a.id}
                popovertarget="proposal-actions"
                popovertargetaction="hide"
                disabled={busy || blocked}
                onclick={a.run}
              >
                {a.label}
              </button>
            {/each}
          </Popover>
        {/if}
      {:else if !$session}
        <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
      {/if}
    </div>
    {#snippet corrections(
      e: { id: string; tally?: StatusEntry["tally"]; roll?: StatusEntry["roll"]; corrections?: Correction[] },
      label: string,
    )}
      {#each e.corrections ?? [] as c (c.id)}
        <p class="meta">
          Count corrected to {tallyWords(c.tally)} · {c.reason} · source {c.source} · {c.by} · {fmtDate(c.date)}
        </p>
      {/each}
      {#if isChair && (e.tally || e.roll)}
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
    <Sheet bind:open={viewingOpen} title={viewing?.title ?? ""} footer={viewFooter} wide>
      {#if viewed}
        {@const v = viewed}
        {#if v.kind === "unrecorded"}
          <p>Exact wording not recorded</p>
        {:else if v.kind === "unavailable"}
          <p>Exact wording unavailable</p>
        {:else}
          {#if v.docs.length === 0}<p>No changes to the text</p>{/if}
          {#each v.docs as d (d.docId)}
            {@const result = mergeEdits(d.base, [[proposal.id, [...d.edits]]])}
            <section data-doc-id={d.docId}>
              <h3>{v.docs.length > 1 ? `Changes: ${titleOf(d.docId)}` : "Changes"}</h3>
              <Redline
                base={d.base}
                segments={result.segments}
                mode="changes-only"
                blanks={v.blanks}
                titles={{ [proposal.id]: proposal.title }}
              />
            </section>
          {/each}
          {#if Object.keys(v.blanks).length > 0}
            <section>
              <h3>Blanks</h3>
              <ul>
                {#each Object.values(v.blanks) as b (b.label)}<li>{b.label}: {b.candidates.join(", ")}</li>{/each}
              </ul>
            </section>
          {/if}
        {/if}
      {/if}
    </Sheet>
    {#snippet viewFooter()}
      <button type="button" class="btn is-primary" onclick={() => (viewingOpen = false)}>Close</button>
    {/snippet}
    {#if fresh}
      <Editor {set} open={fresh} onClose={() => (fresh = null)} />
    {/if}
    {#if choosing}
      <Chooser
        sheet
        title={choosing === "edit"
          ? `Edit #${proposal.id}`
          : choosing === "agree"
            ? `Preview wording · #${proposal.id}`
            : `Amend #${proposal.id}`}
        {set}
        textOf={(d) => effectiveText(set, proposal, d)}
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
    <Toast bind:this={toaster} top={narrow} />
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
  .short {
    color: var(--warn);
  }
  .signers {
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
