<script lang="ts">
  import { LETTER_ID } from "../core/ids";
  import { activityChanged, activityLabel, activityOwner, markActivity, markOwnActivity, readActivity, unseenItems, type ActivitySection } from "../core/proposalActivity";
  import ProposalActivity from "./ProposalActivity.svelte";
  import { loadPassages } from "../core/passageClient";
  import { watchPassage } from "../core/passageUpdates";
  import type { SuggestionRange, PassageRecord, WordingSuggestion } from "../core/passageIdeas";
  import PassageSuggestions from "./PassageSuggestions.svelte";
  import ReportRationale from "./ReportRationale.svelte";
  import MachineReview from "./MachineReview.svelte";
  import { tick, untrack } from "svelte";
  import Markdown from "../Markdown.svelte";
  import { recoveryFocus } from "../recoveryFocus";
  import { loadRoster, refusalText, saveWrite, type WriteRequest, type Person } from "../core/client";
  import type { SnapProposal } from "../core/snapshot";
  import { commentRev, getCommentForm, patchCommentForm, refreshSnapshot, readPassively, remembered, snapshot, writeRecovery } from "../core/state";
  import { articlesTouched, procedureFor, statusChipOf, subUnitOf } from "../core/compute";
  import { conflictMap } from "../core/report";
  import { boundWording, countOf, droppedByReopening, guidanceOf, isDecided, mannerText, PLACEMENT_PHRASE, placementOf, rollTally, stageOf, standingDecision, type BoundWording, type Guidance } from "../core/decision";
  import { declarable, minorityView, reportsAgainst, ruleFor } from "../core/minority";
  import Seg from "../Seg.svelte";
  import { effectiveText, newBaseText, ownParent, thirdDegreeWarning } from "../core/edit/draft";
  import { changedSeeds, type Seed } from "../core/edit/selection";
  import { MAX_SUGGESTION_CHARS } from "../core/edit/suggestionTarget";
  import { selectionActions } from "../popoverActions";
  import EditPopover from "./EditPopover.svelte";
  import Chooser from "./Chooser.svelte";
  import { ensureWorkerSession, mayComment, mayPropose, session, sessionEpoch } from "../core/session";
  import { fmtDate, fmtDateTime, fmtRelative } from "../core/format";
  import { mergeEdits, splitlines } from "../core/merge/merge";
  import { editsOf } from "../core/merge/difflib";
  import { textBlocks } from "../core/outline";
  import Redline from "../Redline.svelte";
  import { isWithdrawn } from "../core/select";
  import { hashFor } from "../core/route";
  import type { ConsiderationEntry, Correction, Placement, SetSnapshot, StateEvent, StatusEntry } from "../core/snapshot";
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
  const conflicts = $derived(p && p.state === "open" ? conflictMap(set, p.id).get(p.id) ?? [] : []);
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
  // The comment draft and an unconfirmed send live in core/state.ts (memory-only, keyed by proposal number) so they survive this
  // screen's remount on every proposal navigation and never leak onto another proposal. The effect below copies the stored text in on
  // navigation and when a send confirmed on an earlier mount clears it; typing writes the store from oninput, never from rendering.
  // Back to the list keeps the ruleset's remembered selection (SPEC §8).
  const backHref = $derived(hashFor({ kind: "set", set: set.id, sel: $remembered[set.id] }));
  let commentBody = $state("");
  // Mode and pending-refresh are read from the store on every change, so a screen mounted after a send began still sees its outcome.
  const commentMode = $derived.by(() => {
    void $commentRev;
    return p ? getCommentForm(set.id, p.number).mode : "idle";
  });
  const commentRefreshPending = $derived.by(() => {
    void $commentRev;
    return p ? getCommentForm(set.id, p.number).refreshPending : false;
  });
  $effect(() => {
    void $commentRev;
    const n = p?.number;
    if (n === undefined) return;
    const body = getCommentForm(set.id, n).body;
    // Untracked: typing must not re-run this before oninput has stored the new text.
    untrack(() => {
      if (commentBody !== body) commentBody = body;
    });
  });
  let commentField: HTMLTextAreaElement | undefined = $state();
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
  let stId = $state<string | null>(null);
  let stNote = $state("");
  let stDate = $state("");
  let stBallot = $state("");
  let stYes = $state("");
  let stNo = $state("");
  let stAbs = $state("");
  // The count's fields say what is wrong once the person has begun on them (not on a sheet that has just opened).
  let countTouched = $state(false);
  /** Today's date as the person's own calendar has it (the Worker accepts a day ahead of UTC for this). */
  const today = () => new Date().toLocaleDateString("en-CA");
  let relNote = $state("");
  // The decision sheet (SPEC §5): the manner of the vote, whether it was as amended, and the roll call from the roster.
  type Vote = "yes" | "no" | "abstain" | "absent";
  // Empty until chosen: the record holds how the committee actually decided, so nothing is preselected (SPEC §5).
  let manner = $state<"" | "consensus" | "tally" | "roll" | "consent">("");
  let stAmended = $state(false);
  // As amended with nothing folded is confirmed, not refused: the wording may have been agreed outside the app (SPEC §5).
  let amendedOk = $state(false);
  let amendedBox: HTMLInputElement | undefined = $state();
  let rollPeople = $state<Person[]>([]);
  let rollVotes = $state<Record<number, Vote>>({});
  let rollError = $state<string | null>(null);
  let rollSet = "";
  let recNote = $state("");
  let conNote = $state("");
  let considerOpen = $state(false);
  // A placement vote and a count correction (SPEC §5): the chair records them; they share the decision sheet's record, count and roll fields.
  let placeOpen = $state(false);
  let placeQuestion = $state("");
  let placeTo = $state<Placement | "">(""); // no default: where the motion moves the item is what was moved, never assumed
  let placeResult = $state<"carried" | "lost" | "">("");
  // What the placement sheet was opened on: the vote applies to that decision, wording and placement history, or is refused (SPEC §5).
  let placeTarget = { decision: 0, revision: 0, expected: 0 };
  // The decisions above that the open Reconsider or Mark-under-consideration sheet shows: the write reopens exactly these, or is refused.
  let reopenShown = $state<Array<{ id: string; decision: number }>>([]);
  let recTarget = 0; // the decision the Reconsider sheet was opened on
  let reopenWhy = $state<string | null>(null); // why a reopening sheet came back: said inside it, since the page's alert sits behind the dialog
  let correctOpen = $state(false);
  let correcting = $state<{ id: string; label: string; expected: number } | null>(null);
  let corrReason = $state("");
  let corrSource = $state("");
  // A refusal keeps the sheet's draft for the next open of the same sheet (and, for a correction, the same record).
  let keptVote: string | null = null;
  // A correction of a roll call starts from the roll as recorded, matched to the roster by name once it is read.
  let rollSeed = $state(new Map<string, "yes" | "no" | "abstain" | "absent">());
  // Minority reports (SPEC §5; RONR 51:64-71): declare this proposal for a decided one, or sign it with an optional note of what you do not agree with.
  let declareOpen = $state(false);
  let signOpen = $state(false);
  let mrFor = $state("");
  let mrSeen = $state.raw<SnapProposal>();
  let mrNote = $state("");
  let busy = $state(false);
  // Reset on open, not on close: the submit closes the sheet before its write reads these fields.
  // A refusal keeps the draft for the next open, as the rest of this screen does.
  let keepStatusDraft = false;
  let decisionOpen = $state(false);
  // The two sheets share their fields but list different statuses: a kept draft whose status the other sheet does not offer starts over.
  const openSheet = (decision: boolean) => {
    const offered = stId === null || (decision ? eligibleDecided : eligible).some((x) => x.id === stId);
    if (!keepStatusDraft || !offered) {
      stId = null;
      stNote = stBallot = stYes = stNo = stAbs = "";
      stDate = today();
      countTouched = false;
      manner = "";
      rollVotes = {};
      stAmended = children.some((c) => c.folded === true);
      amendedOk = false;
    }
    keepStatusDraft = false;
    foldError = null;
    foldNote = "";
    keptVote = null; // the sheets share their fields: a kept placement or correction draft is gone once these are reset
    rollSeed = new Map();
    rollError = null;
    decisionOpen = decision;
    statusOpen = !decision;
  };
  const openStatus = () => openSheet(false);
  const openDecision = () => openSheet(true);
  const loadRollPeople = async () => {
    if (rollSet !== set.id) {
      rollPeople = [];
      rollVotes = {};
      rollSet = set.id;
    }
    if (rollPeople.length > 0) return;
    rollError = null;
    const got = await loadRoster(set.id);
    if (!got.ok) {
      rollError = got.refusal ? refusalText(got.refusal) : "The committee's list could not be read.";
      manner = "tally";
      return;
    }
    rollPeople = got.people.filter((x) => x.role === "member" || x.role === "chair");
    rollVotes = Object.fromEntries(rollPeople.map((x) => [x.id, rollVotes[x.id] ?? rollSeed.get(x.name) ?? "absent"]));
  };
  $effect(() => {
    if (manner === "roll") untrack(() => void loadRollPeople());
  });
  // A decision records how it was decided: a count needs yes and no; abstain left blank is 0.
  const whole = (v: string) => /^\d+$/.test(v.trim());
  const countReason = (v: string, needed: boolean): string | null => (v.trim() === "" ? (needed && countTouched ? "Enter a whole number." : null) : whole(v) ? null : "Use a whole number, such as 7.");
  const countErr = $derived({ yes: countReason(stYes, decisionOpen || placeOpen || correctOpen), no: countReason(stNo, decisionOpen || placeOpen || correctOpen), abs: countReason(stAbs, false) });
  const countOk = $derived(whole(stYes) && whole(stNo) && (stAbs.trim() === "" || whole(stAbs)));
  // Names a recorded roll holds that the roster no longer has: a correction can name only current members (the Worker checks it).
  const rollGone = $derived(correctOpen && rollPeople.length > 0 ? [...rollSeed.keys()].filter((name) => !rollPeople.some((x) => x.name === name)) : []);
  const rollNow = $derived(rollPeople.map((x) => ({ member: x.name, vote: rollVotes[x.id] ?? "absent" })));
  // A vote with no votes cast is not a vote: a count of zeros, or a roll of only "absent", states no manner. The Worker refuses it too.
  const noVotes = $derived(manner === "tally" ? countOk && Number(stYes) + Number(stNo) + (stAbs.trim() === "" ? 0 : Number(stAbs)) === 0 : manner === "roll" && rollNow.every((r) => r.vote === "absent"));
  const decisionOk = $derived(manner !== "" && (manner !== "tally" || countOk) && !noVotes);
  const openVote = (kind: string, start: typeof manner): boolean => {
    const kept = keptVote === kind;
    if (!kept) {
      stNote = stBallot = stYes = stNo = stAbs = "";
      stDate = today();
      countTouched = false;
      rollVotes = {};
      rollSeed = new Map();
      manner = start;
    }
    keptVote = null;
    keepStatusDraft = false; // a kept decision draft is gone once the shared fields are reset
    rollError = null;
    return kept;
  };
  const openPlacement = () => {
    if (!standing) return;
    // A kept draft belongs to the decision it was opened on: a vote on a replaced decision is not a draft for the new one.
    if (!openVote(`placement ${standing.id}`, "")) {
      placeQuestion = "";
      placeTo = "";
      placeResult = "";
    }
    placeTarget = { decision: Number(standing.id), revision: p?.revision ?? 0, expected: Number(p?.placementHistory?.filter((e) => e.decision === standing!.id).at(-1)?.id ?? 0) };
    placeOpen = true;
  };
  const openCorrection = (e: { id: string; tally?: StatusEntry["tally"]; roll?: StatusEntry["roll"]; corrections?: Correction[] }, label: string) => {
    const now = countOf(e);
    if (!openVote(`correction ${e.id}`, now.roll ? "roll" : "tally")) {
      corrReason = corrSource = "";
      // Start from the record as it stands, so the chair changes only what was miscopied.
      if (now.tally) [stYes, stNo, stAbs] = [String(now.tally.yes), String(now.tally.no), String(now.tally.abstain)];
      if (now.roll) {
        rollSeed = new Map(now.roll.map((r) => [r.member, r.vote]));
        if (rollPeople.length > 0) rollVotes = Object.fromEntries(rollPeople.map((x) => [x.id, rollSeed.get(x.name) ?? "absent"]));
      }
    }
    correcting = { id: e.id, label, expected: Number(e.corrections?.at(-1)?.id ?? 0) };
    correctOpen = true;
  };
  const openReconsider = () => {
    recNote = "";
    reopenWhy = null;
    reopenShown = reopensAbove;
    recTarget = Number(standing?.id ?? 0);
    reconsiderOpen = true;
  };
  const openRelease = () => {
    relNote = "";
    releaseOpen = true;
  };
  // A result that could not be known keeps every action off until the record has been read again: a second click could write twice.
  const blocked = $derived($writeRecovery !== null);
  const uncertain = $derived($writeRecovery === "uncertain");
  // A confirmed save whose snapshot read failed: nothing to write again, only the read to retry.
  const refreshFailed = $derived($writeRecovery === "refresh");
  let error = $state<string | null>(null);
  let statusOpen = $state(false);
  let withdrawOpen = $state(false);
  let wdAction = $state<"withdraw" | "restore">("withdraw");
  let wdNote = $state(""); // why someone other than the author acts on their draft
  let releaseOpen = $state(false);
  // Folding rewrites the parent's wording, so it asks first and shows what moves (SPEC §5). Opened from the amendment or from the decision sheet.
  let foldOpen = $state(false);
  let foldId = $state("");
  let foldError = $state<string | null>(null);
  let foldNote = $state(""); // the page's toast sits behind the decision sheet
  const folding = $derived(set.proposals.find((q) => q.id === foldId));
  const askFold = (child: SnapProposal) => {
    foldError = null;
    foldNote = "";
    foldId = child.id;
    foldOpen = true;
  };
  let reconsiderOpen = $state(false);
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
  const titleOf = (docId: string): string =>
    set.config.documents.find((d) => d.id === docId)?.title ?? docId;
  const docs = $derived.by(() => {
    if (!p) return [];
    return set.documents
      .filter((d) => (p.edits[d.id] ?? []).length > 0)
      .map((d) => {
        const base = splitlines(d.base.text);
        const result = mergeEdits(base, [[p.id, [...(p.edits[d.id] ?? [])]]]);
        return { def: d, base, result, touched: articlesTouched(base, [...(p.edits[d.id] ?? [])], subUnitOf(set.config.documents.find((c) => c.id === d.id)?.structure)) };
      });
  });
  const againstParent = (q: SnapProposal, parent: SnapProposal) =>
    set.documents.flatMap((def) => {
      if (q.behind?.result === "conflict" && !(q.edits[def.id] ?? []).length) return [];
      const base = splitlines(effectiveText(set, parent, def.id));
      const edits = editsOf(base, splitlines(effectiveText(set, q, def.id)));
      return edits.length ? [{ def, base, result: mergeEdits(base, [[q.id, edits]]), touched: articlesTouched(base, edits, subUnitOf(set.config.documents.find((c) => c.id === def.id)?.structure)) }] : [];
    });
  const displayDocs = $derived.by(() => {
    const parent = p && ownParent(set, p);
    return !p || !parent || comparison === "current" ? docs : againstParent(p, parent);
  });
  const children = $derived(p ? set.proposals.filter((q) => q.parentId === p.id) : []);
  const unpicked = $derived(p ? Object.entries(p.blanks).filter(([name]) => !displayDocs.some((d) => d.result.segments.some((s) => s.kind === "edit" && s.lines.some((line) => line.includes(`[[${name}]]`))))) : []);
  const kind = $derived(p ? (p.parentId ? "amendment" : "proposal") : "proposal");
  const eligibleAll = $derived(set.config.statuses.filter((s) => s.applies_to.includes(kind) && (!p?.minorityReport || s.in_package !== true) && (!s.roles || (role !== undefined && s.roles.includes(role)))));
  const eligible = $derived(eligibleAll.filter((s) => s.decided !== true));
  const eligibleDecided = $derived(eligibleAll.filter((s) => s.decided === true));
  const standing = $derived(p ? standingDecision(set, p) : null);
  // Decisions above this amendment that reconsidering it reopens too, nearest first (SPEC §5).
  const reopensAbove = $derived.by(() => {
    const out: Array<{ id: string; decision: number }> = [];
    for (let q = p ? ownParent(set, p) : undefined; q; q = ownParent(set, q)) {
      const d = standingDecision(set, q);
      if (d) out.push({ id: q.id, decision: Number(d.id) });
    }
    return out;
  });
  // What each reopened decision stops counting for, so the chair sees it before confirming: this item's own, then those above.
  const dropsOf = (ids: string[]) => ids.map((id) => ({ id, drops: ((q) => (q ? droppedByReopening(set, q) : []))(set.proposals.find((x) => x.id === id)) })).filter((x) => x.drops.length);
  const aboveDrops = $derived(dropsOf(reopenShown.map((x) => x.id)));
  const ownDrops = $derived(p ? dropsOf([p.id]) : []);
  const withdrawn = $derived(p ? isWithdrawn(p) : false);
  // Amendments the wording does not yet hold (SPEC §5): adopted ones still to fold, and those not decided.
  const anyFolded = $derived(children.some((c) => c.folded === true));
  const foldable = (c: SnapProposal) => { const def = set.config.statuses.find((x) => x.id === c.status); return isDecided(set, c) && def?.enables_fold === true && def.applies_to.includes("amendment"); };
  const unfolded = $derived(children.filter((c) => c.state === "open" && foldable(c)));
  const undecidedChildren = $derived(children.filter((c) => c.state === "open" && !isDecided(set, c)));
  const guidance = $derived(guidanceOf(set));
  const defaults = $derived(guidance.filter((g) => g.isDefault));
  const amendedUnconfirmed = $derived(stAmended && !anyFolded && !amendedOk);
  const chip = $derived(p ? statusChipOf(set, p) : null);
  // What this person may do here comes from the Worker's `/api/session`; the Worker refuses the rest regardless (SPEC §10).
  const role = $derived($session?.roles[set.id]);
  const inCommittee = $derived(role !== undefined);
  const isChair = $derived(role === "chair");
  // Names are not unique, and a redacted instance shows every author as "Committee member": this only decides what to offer. The Worker
  // checks authorship by fingerprint and refuses the rest, so on a redacted instance anyone who may propose is offered it.
  const proposing = $derived(mayPropose($session, set.id));
  const redacted = $derived($snapshot?.visibility === "redacted");
  const isAuthor = $derived(!!p && proposing && (redacted || $session?.name === p.author));
  const parentBehind = $derived(p ? ownParent(set, p)?.behind !== undefined : false);
  const statusDef = (sid: string) => set.config.statuses.find((x) => x.id === sid);
  const statusOptions = $derived(decisionOpen ? eligibleDecided : eligible);
  const statusId = $derived(stId === null
    ? (!decisionOpen && eligible.some((s) => s.id === p?.status) ? p?.status : statusOptions[0]?.id)
    : statusOptions.find((s) => s.id === stId)?.id);

  /** Location line: same expressions as the Proposals row, for this one proposal. */
  const touchedText = $derived(
    docs.flatMap((d) => d.touched.map((t) => (t.section ? `${t.article} ${t.section}` : t.article))).join("; "),
  );
  const proc = $derived(docs[0] ? procedureFor(set, docs[0].def.id, docs[0].touched) : { label: "" });

  const rule = $derived($snapshot ? ruleFor($snapshot, set) : null);
  // A set that bars minority reports shows a declared one as an ordinary proposal, with the note (SPEC §5).
  // The declaration as recorded, whatever the rule: withdrawing a signature or the declaration still works where the rule bars them (SPEC §5).
  const record = $derived(p && $snapshot ? minorityView($snapshot, set, p) : null);
  const minority = $derived(rule?.allowed ? record : null);
  const answeredBy = $derived(p && rule?.allowed ? reportsAgainst(set, p) : []);
  const forChoices = $derived(p ? declarable(set, p) : []);
  const decisionChoices = $derived(forChoices.map((choice) => {
    const date = standingDecision(set, choice)?.date;
    return { value: choice.id, label: `#${choice.id} ${choice.title}`,
      detail: [statusDef(choice.status)?.label, date && fmtDate(date), choice.author].filter(Boolean).join(" · ") };
  }));
  // shortcut: matches the signed-in name, so a namesake sees the wrong button (the Worker still acts on the real caller); upgrade by serving the caller's own signatures from /api/session.
  const mySignature = $derived(redacted ? undefined : record?.signers.find((s) => s.name === $session?.name));
  const mayUnsign = $derived(!!record && (redacted || mySignature !== undefined));
  const maySign = $derived(!!minority && (redacted || mySignature === undefined));
  // An import's declaration has no declarer, so no one may withdraw it in the app.
  const declaredByMe = $derived(!!record && record.declaredBy !== undefined && (redacted || (record.declaredBy === $session?.name && record.signers.every((s) => s.name === $session?.name))));
  const mrChanged = $derived(!mrSeen || !p || mrSeen.number !== p.number || mrSeen.revision !== p.revision || mrSeen.minorityReport?.for !== p.minorityReport?.for);
  const openDeclare = () => {
    mrSeen = p;
    mrFor = forChoices[0]?.id ?? "";
    mrNote = "";
    declareOpen = true;
  };
  const openSign = () => {
    mrSeen = p;
    mrNote = mySignature?.note ?? "";
    signOpen = true;
  };
  // Zone 1 is Stage and decision (the next lifecycle step); zone 2 is Take part and read (SPEC §8 item 3).
  type Action = { label: string; run: () => void; zone: 1 | 2; primary?: boolean; danger?: boolean };
  const focusComment = () => {
    commentField?.scrollIntoView({ block: "center" });
    commentField?.focus({ preventScroll: true });
  };
  const decided = $derived(p ? statusDef(p.status)?.decided === true : false);
  const decidedLock = $derived(p !== undefined && p.locked && decided);
  // The chair's gold button is the decision while the committee has the proposal under consideration; otherwise Comment, as for a member (DESIGN §8).
  const chairDecides = $derived(!!p && isChair && p.state === "open" && p.locked && !decided && proposing && eligibleDecided.length > 0);
  const canAmend = $derived(!!p && inCommittee && proposing && p.state === "open" && p.passedFirst === undefined && !thirdDegreeWarning(p.depth));
  const actions = $derived.by((): Action[] => {
    if (!p) return [];
    const proposal = p;
    const open = proposal.state === "open";
    // Wording one convention passed is ratified as it stands (SPEC §5): no edit, amendment or agreed wording; it can be re-filed as a new proposal.
    const passedFirst = proposal.passedFirst !== undefined;
    // A child cannot be updated while its parent is behind (SPEC §5).
    // A declared minority report keeps the words its signers signed (SPEC §5): no update, edit or recorded wording.
    const frozen = record !== null;
    const update: Action | undefined = !frozen && (isAuthor || isChair || $session?.admin) && open && (!proposal.locked || (passedFirst && decidedLock)) && proposal.behind?.result === "rebased" && !parentBehind
      ? { label: "Update to the current text", zone: 2, run: () => void act("Updated.", (post) => post(`/api/proposal/${proposal.number}/rebase`, { set: set.id, expectedRev: proposal.revision })) }
      : undefined;
    if (!inCommittee) return update ? [update] : [];
    // Sign is a member's primary action on a minority report they have not signed (DESIGN §8).
    const signFirst = proposing && open && minority !== null && !redacted && mySignature === undefined && !chairDecides;
    const list: Action[] = [{ label: "Comment", zone: 2, primary: !chairDecides && !signFirst, run: focusComment }];
    if (proposing && open && minority !== null && maySign) list.push({ label: "Sign", zone: 2, primary: signFirst, run: openSign });
    if (proposing && open && minority !== null && !redacted && mySignature !== undefined) list.push({ label: "Change my note", zone: 2, run: openSign });
    if (mayUnsign) list.push({ label: "Withdraw my signature", zone: 2, run: () => void act(redacted ? "If you had signed, your signature is withdrawn." : "Signature withdrawn.", (post) => post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "unsign" })) });
    if (proposing && declaredByMe) list.push({ label: "Withdraw the declaration", zone: 2, run: () => void act("Declaration withdrawn.", (post) => post(`/api/proposal/${proposal.number}/minority-report`, { set: set.id, action: "undeclare" })) });
    if (proposing && open && rule?.allowed && !proposal.minorityReport && statusDef(proposal.status)?.in_package !== true && proposal.parentId === undefined && answeredBy.length === 0 && forChoices.length > 0) list.push({ label: "Declare as minority report", zone: 2, run: openDeclare });
    if (canAmend) list.push({ label: "Amend", zone: 2, run: () => startEdit("amend") });
    if (proposing && open && passedFirst) list.push({ label: "Re-file as a new first-passage proposal", zone: 2, run: () => { fresh = { passages: docs.flatMap((d) => changedSeeds(set, proposal, d.def.id)), sources: { ids: [proposal.id], blanks: {} }, refiledFrom: proposal.number }; } });
    // The wording preview (SPEC §9): anyone in the committee can compare wording; only the chair, on an undecided item, can record it, so the chair's is a stage action named for that.
    const records = isChair && !decidedLock && !frozen;
    if (proposing && open && !passedFirst) list.push({ label: records ? "Record agreed wording" : "Preview wording", zone: records ? 1 : 2, run: () => startEdit("agree") });
    if (isAuthor && open && !proposal.locked && !passedFirst && !frozen) list.push({ label: "Edit", zone: 2, run: () => startEdit("edit") });
    if (proposing && open && !decidedLock && eligibleDecided.length > 0) list.push({ label: "Record the committee's decision", zone: 1, primary: chairDecides, run: openDecision });
    if (proposing && open && !decidedLock && eligible.length > 0) list.push({ label: "Set status", zone: 1, run: openStatus });
    if (isChair && open && standing) list.push({ label: "Reconsider", zone: 1, run: openReconsider });
    if (isChair && open && placementOf(set, proposal) !== null) list.push({ label: "Record a placement vote", zone: 1, run: openPlacement });
    // Below a decided level it reopens that decision too, so the chair says how the committee agreed (SPEC §5).
    if (isChair && open && !proposal.locked) list.push({ label: "Mark under consideration", zone: 1, run: () => {
      reopenWhy = null;
      reopenShown = reopensAbove;
      if (reopenShown.length) considerOpen = true;
      else void submitConsider(proposal);
    } });
    if (isChair && open && proposal.locked && !decided) list.push({ label: "Return to drafting", zone: 1, run: openRelease });
    if (update) list.push(update);
    if (isChair && proposal.parentId && statusDef(proposal.status)?.enables_fold && open && !ownParent(set, proposal)?.minorityReport) {
      list.push({ label: `Fold into #${proposal.parentId}`, zone: 1, run: () => askFold(proposal) });
    }
    if ((isAuthor || isChair) && open && !proposal.locked) list.push({ label: "Withdraw", zone: 2, danger: true, run: () => { wdAction = "withdraw"; wdNote = ""; withdrawOpen = true; } });
    if ((isAuthor || isChair) && proposal.state === "withdrawn") {
      list.push({ label: "Restore", zone: 2, run: () => { wdAction = "restore"; wdNote = ""; withdrawOpen = true; } });
    }
    return list;
  });
  // One gold button per layer (DESIGN §3): an open dialog owns it; else Post comment once the field has text, else the role's primary action.
  const dialogOpen = $derived(statusOpen || decisionOpen || foldOpen || reconsiderOpen || considerOpen || declareOpen || signOpen || viewingOpen || withdrawOpen || releaseOpen || edit !== null || choosing !== null || fresh !== null);
  const typing = $derived(commentBody.trim() !== "");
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
  const decidedTitle = (e: StatusEntry): string => (e.date ? `Wording decided ${fmtDate(e.date)}` : "Wording decided");
  // The wording the committee froze, while the proposal is under consideration (a release returns it to drafting).
  const considered = $derived(p && stage?.kind === "considering" ? p.considerationHistory.findLast((e) => e.action === "begin" || e.action === "agree") : undefined);

  const histMeta = (s: StatusEntry): string[] => {
    const out: string[] = [];
    if (s.by) out.push(s.by);
    if (s.date) out.push(fmtDate(s.date));
    if (s.ballot) out.push(`ballot ${s.ballot}`);
    return out;
  };
  const STATE_WORDS: Record<StateEvent["event"], string> = { withdraw: "Withdrawn", restore: "Restored", fold: "Folded into its parent", "cycle-closed": "Closed with the cycle" };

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
          const parent = typeof out.data["parent"] === "string" ? set.proposals.find((proposal) => proposal.id === out.data["parent"]) : undefined;
          if (parent && typeof out.data["revision"] === "number") void markOwnActivity(set.id, parent.number, "wording", out.data["revision"]);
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
      const fromComment = commentMode === "uncertain" || commentRefreshPending;
      await refreshSnapshot();
      if ($writeRecovery !== null) {
        error = "The record could not be read yet. Try again.";
        return;
      }
      error = null;
      await tick();
      (fromComment ? commentField : (primaryBtn ?? commentField))?.focus();
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };

  const submitStatus = (proposal: { number: number; revision: number }) => {
    const status = statusId;
    if (!status) return;
    statusOpen = false;
    const tally =
      stYes.trim() !== "" || stNo.trim() !== "" || stAbs.trim() !== ""
        ? { yes: Number(stYes) || 0, no: Number(stNo) || 0, abstain: Number(stAbs) || 0 }
        : undefined;
    // A decision binds the revision on screen; an ordinary status carries none (SPEC §5).
    void act("Status recorded.", (post) =>
      post("/api/status", {
        set: set.id,
        number: proposal.number,
        event: "status",
        status,
        ...(statusDef(status)?.decided === true && { expectedRev: proposal.revision }),
        ...(stDate.trim() && { date: stDate.trim() }),
        ...(stNote.trim() && { note: stNote.trim() }),
        ...(stBallot.trim() && { ballot: stBallot.trim() }),
        ...(tally && { tally }),
      }),
    ).then((saved) => { keepStatusDraft = !saved; });
  };

  // One manner per decision: a reported consensus, a count, a roll call or unanimous consent, never two (the Worker refuses a count with consent, SPEC §5).
  const voteCount = () =>
    manner === "consensus" ? { consensus: true }
    : manner === "consent" ? { withoutObjection: true }
    : manner === "roll" ? { roll: rollNow }
    : { tally: { yes: Number(stYes), no: Number(stNo), abstain: stAbs.trim() === "" ? 0 : Number(stAbs) } };
  const submitFold = async (child: SnapProposal) => {
    foldOpen = false;
    const ok = await act(`Folded into #${child.parentId}.`, (post) => post(`/api/proposal/${child.number}/fold`, { set: set.id, expectedRev: child.revision }));
    if (!decisionOpen) return;
    if (ok) stAmended = true;
    // The way back from an unknown or unread result is on the page, so the sheet gives way to it, keeping its draft.
    if ($writeRecovery !== null) {
      keepStatusDraft = true;
      decisionOpen = false;
    } else if (!ok) {
      foldError = error; // the page's alert sits behind the dialog
      error = null;
    } else {
      foldError = null;
      foldNote = `Folded #${child.id} into #${child.parentId}.`;
      await tick();
      amendedBox?.focus();
    }
  };
  const submitDecision = (proposal: { number: number; revision: number }) => {
    const status = statusId!; // read before the sheet closes: the default status follows which sheet is open
    decisionOpen = false;
    const count = voteCount();
    void act("Decision recorded.", (post) =>
      post("/api/status", {
        set: set.id,
        number: proposal.number,
        event: "status",
        status,
        expectedRev: proposal.revision,
        asAmended: stAmended,
        ...(stDate.trim() && { date: stDate.trim() }),
        ...(stNote.trim() && { note: stNote.trim() }),
        ...(stBallot.trim() && { ballot: stBallot.trim() }),
        ...count,
      }),
    ).then((saved) => { keepStatusDraft = !saved; });
  };

  // The recorder states the result: a favourable count may carry a motion to remove the item (SPEC §5).
  const submitPlacement = (proposal: SnapProposal) => {
    placeOpen = false;
    const target = placeTarget;
    void act("Placement vote recorded.", (post) =>
      post(`/api/proposal/${proposal.number}/placement`, {
        set: set.id,
        decision: target.decision,
        expectedRev: target.revision,
        expected: target.expected,
        question: placeQuestion.trim(),
        placement: placeTo as Placement,
        carried: placeResult === "carried",
        ...(stDate.trim() && { date: stDate.trim() }),
        ...(stNote.trim() && { note: stNote.trim() }),
        ...(stBallot.trim() && { ballot: stBallot.trim() }),
        ...voteCount(),
      }),
    ).then(async (saved) => {
      keptVote = saved ? null : `placement ${target.decision}`;
      // What the sheet was opened on moved: read the record again, so the next open binds what stands now.
      if (["stale-decision", "stale-placement", "not-decided", "not-in-package"].includes(lastRefusal ?? "")) await reread();
    });
  };
  const submitCorrection = (proposal: { number: number }) => {
    const target = correcting!;
    correctOpen = false;
    void act("Count corrected.", (post) =>
      post(`/api/proposal/${proposal.number}/correction`, {
        set: set.id,
        corrects: Number(target.id),
        expected: target.expected,
        reason: corrReason.trim(),
        source: corrSource.trim(),
        ...(stDate.trim() && { date: stDate.trim() }),
        ...voteCount(),
      }),
    ).then((saved) => { keptVote = saved ? null : `correction ${target.id}`; });
  };

  const submitConsider = async (proposal: { number: number; revision: number }, note?: string) => {
    considerOpen = false;
    const reopens = reopenShown.map((x) => x.decision);
    const ok = await act("Marked under consideration.", (post) => post("/api/status", { set: set.id, number: proposal.number, event: "consider", expectedRev: proposal.revision, ...(note !== undefined && { note }), reopens }));
    if (ok) conNote = "";
    // A decision above landed, or was replaced, after this page was read: show the decisions it reopens now and ask again. Any other refusal keeps its own message.
    else if ((note === undefined && lastRefusal === "parent-decided") || lastRefusal === "reopen-changed") {
      const why = lastRefusal === "reopen-changed" ? error : null;
      if (!(await reread())) return;
      error = null;
      reopenShown = reopensAbove;
      if (p?.locked) error = "It is already under consideration or decided.";
      else if (!reopenShown.length) error = "Nothing above it is decided now. Mark it under consideration again.";
      else {
        reopenWhy = why;
        considerOpen = true;
      }
    }
  };
  const submitReconsider = async (proposal: { number: number }) => {
    reconsiderOpen = false;
    const reopens = reopenShown.map((x) => x.decision);
    const target = recTarget;
    await act("Reconsidered.", (post) => post("/api/status", { set: set.id, number: proposal.number, event: "status", reconsidersEventId: target, note: recNote.trim(), reopens }));
    if (lastRefusal !== "reopen-changed") return;
    // Show the decisions that stand now for a fresh confirmation; the note is kept.
    const why = error;
    if (!(await reread())) return;
    error = null;
    if (!standing) {
      error = "Its decision no longer stands, so there is nothing to reconsider.";
      return;
    }
    reopenShown = reopensAbove;
    recTarget = Number(standing.id);
    reopenWhy = why;
    reconsiderOpen = true;
  };
  /** Reads the record again after a refusal that says it moved. False, with the page saying so, when the read failed. */
  const reread = async (): Promise<boolean> => {
    try {
      await refreshSnapshot();
    } catch {
      error = "The record could not be read again. Reload the page before trying again.";
      return false;
    }
    await tick();
    return true;
  };

  const submitMinority = (action: "declare" | "sign") => {
    const seen = mrSeen;
    const target = action === "declare" ? mrFor : seen?.minorityReport?.for;
    if (mrChanged || !seen || !target) return;
    const note = mrNote.trim();
    declareOpen = signOpen = false;
    void act(action === "declare" ? `Declared the minority report for #${target}.` : "Signed.", (post) =>
      post(`/api/proposal/${seen.number}/minority-report`, { set: set.id, action, for: target, rev: seen.revision, ...(note && { note }) }));
  };

  const submitRelease = (proposal: { number: number }) => {
    releaseOpen = false;
    void act("Returned to drafting.", (post) => post("/api/status", { set: set.id, number: proposal.number, event: "return_to_drafting", note: relNote.trim() }));
  };

  async function submitComment(number: number) {
    const epoch = sessionEpoch();
    error = null;
    busy = true;
    patchCommentForm(set.id, number, { mode: "sending", refreshPending: false });
    // What was posted is fixed at the click; text typed while it is in flight is kept, not wiped or sent.
    const body = commentBody.trim();
    try {
      const out = await saveWrite((post) => post("/api/comment", { set: set.id, number, body }), (data) => {
        if (typeof data["id"] === "number") void markOwnActivity(set.id, number, "comments", data["id"]);
        const form = getCommentForm(set.id, number);
        if (form.body.trim() === body) form.body = commentBody = "";
      });
      if (epoch !== sessionEpoch()) return;
      patchCommentForm(set.id, number, { mode: out.kind === "uncertain" ? "uncertain" : "idle", refreshPending: out.kind === "saved-refresh-failed" });
      if (out.kind === "preflight-failed") error = out.message;
      else if (out.kind === "refused") {
        error = refusalText(out.refusal);
        if (out.refusal.error === "signed-out") session.set(null);
      }
    } catch (e) {
      if (epoch !== sessionEpoch()) return;
      patchCommentForm(set.id, number, { mode: "idle" });
      error = e instanceof Error ? e.message : "Comment failed.";
    } finally {
      busy = false;
    }
  }


  const discussionSet = $derived(set.id);
  const discussionNumber = $derived(p?.number);
  let suggestionPanel = $state<PassageSuggestions>();
  let discussionError = $state(false);
  let discussionLoading = $state(false);
  let privateDiscussion = $state.raw<PassageRecord | null>(null);
  let readDiscussion = $state<() => Promise<unknown>>(async () => {});
  $effect(() => {
    const who = $session, setId = discussionSet, number = discussionNumber;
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
      let next: PassageRecord | null;
      try {
        next = await loadPassages(setId, { number }, current);
      } catch (error) {
        if (current()) {
          discussionError = true;
          discussionLoading = false;
        }
        throw error;
      }
      if (!current()) return;
      discussionError = false;
      discussionLoading = false;
      if (!next) { privateDiscussion = null; return; }
      if (next.dataVersion < version) return;
      version = next.dataVersion;
      privateDiscussion = next;
      if (p?.revision !== next.currentRevision) await readPassively(undefined, alive);
    };
    readDiscussion = read;
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => { mounted = false; stop(); };
  });

  function suggestionText(proposal: SnapProposal, docId: string): string {
    if (!privateDiscussion?.pendingDraft) return effectiveText(set, proposal, docId);
    const saved = privateDiscussion.pendingDraft.changes.find((change) => change.docId === docId);
    const parent = ownParent(set, proposal);
    return saved?.text ?? (parent ? effectiveText(set, parent, docId) : set.documents.find((doc) => doc.id === docId)?.base.text ?? "");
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
      for (const block of textBlocks(lines)) {
        const start = block.kind === "para" ? block.start : block.line;
        const end = start + (block.kind === "para" ? block.lines.length : 1);
        if (changes.some((range) => range.start < end && start < range.end)
          && lines.slice(start, end).join("\n").length <= MAX_SUGGESTION_CHARS) return { docId, start, end };
      }
    }
  }

  function suggestFromRange(proposal: SnapProposal, docId: string, selection: Range) {
    if (!privateDiscussion?.canSuggest || privateDiscussion.currentRevision !== proposal.revision || !suggestionPanel?.ready()) return;
    const revision = privateDiscussion.revision;
    const source = suggestionText(proposal, docId);
    const lines = splitlines(source);
    const rendered = displayDocs.find((doc) => doc.def.id === docId);
    const renderedLines = rendered?.result.segments.flatMap((segment) => segment.kind === "edit" ? segment.lines : rendered.base.slice(...segment.base));
    const sameSource = renderedLines?.length === lines.length && renderedLines.every((line, i) => line === lines[i]);
    const elementOf = (node: Node) => node instanceof HTMLElement ? node : node.parentElement;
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
    const bounds = sameSource && from && to && to.index >= from.index
      && selection.startContainer.parentElement?.closest(".hunk") === selection.endContainer.parentElement?.closest(".hunk")
      ? { start: from.index, end: to.index + 1, startColumn: from.column, endColumn: to.column } : undefined;
    const quote = selection.cloneContents();
    quote.querySelectorAll("del, .note").forEach((node) => node.remove());
    const query = quote.textContent?.trim().slice(0, 80);
    return { label: "Suggest wording", run: () => {
      origin.tabIndex = -1;
      suggestionPanel?.openHighlight({ docId, revision, source, origin, bounds, query });
    } };
  }

  // The chair opens a saved suggestion in the preview (SPEC §9): the same guards as offering it, and the wording is the chair's to record or not.
  function previewSuggestion(suggestion: WordingSuggestion, range: SuggestionRange, expectedRev: number) {
    // The review sheet's line numbers are those of the wording under consideration, and the preview opens on the current wording: they must be the same revision.
    if (!p || privateDiscussion?.revision !== expectedRev || privateDiscussion.currentRevision !== p.revision || privateDiscussion.revision !== p.revision) return false;
    const baseSha = set.documents.find((d) => d.id === range.docId)?.base.sha;
    edit = {
      mode: "agree", passages: [{ docId: range.docId, start: range.start, end: range.end, baseSha }],
      agree: { suggestion: { suggestionId: suggestion.suggestionId, expectedRev, range, replacement: suggestion.replacement, suggestedBy: suggestion.author } },
    };
    return true;
  }

  function offerWording(suggestion: WordingSuggestion, range: SuggestionRange, expectedRev: number) {
    if (!p || privateDiscussion?.revision !== expectedRev || privateDiscussion.currentRevision !== p.revision) return false;
    const baseSha = set.documents.find((d) => d.id === range.docId)?.base.sha;
    const parent: SnapProposal = {
      ...p, behind: undefined, blanks: privateDiscussion.pendingDraft?.blanks ?? p.blanks,
      edits: Object.fromEntries(set.documents.map((doc) => [doc.id, editsOf(splitlines(doc.base.text), splitlines(suggestionText(p!, doc.id)))])),
    };
    edit = {
      mode: "amend", parent, passages: [{ docId: range.docId, start: range.start, end: range.end, baseSha }],
      suggestionOffer: { suggestionId: suggestion.suggestionId, expectedRev, range, replacement: suggestion.replacement, suggestedBy: suggestion.author },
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
  const commentIds = $derived(p?.comments.flatMap((comment) => comment.id === undefined ? [] : [comment.id]) ?? []);
  const suggestionIds = $derived(privateDiscussion?.suggestions.map((suggestion) => suggestion.suggestionId));
  const amendmentIds = $derived(children.map((child) => child.number));
  const newComments = $derived(commentIds.length === p?.comments.length ? unseenItems(commentIds, seen.comments) : []);
  const newSuggestions = $derived(unseenItems(suggestionIds ?? [], seen.suggestions));
  const newAmendments = $derived(unseenItems(amendmentIds, seen.amendments));
  const wordingNew = $derived(seen.wording !== undefined && seen.wording < wordingRev);
  let comparisonOpen = $state(false);
  let comparisonRead = $state(false);
  let comparisonFrom = $state(0);
  let comparisonTo = $state(0);
  let comparisonDocs = $state<{ id: string; before: string[]; after: string[] }[]>([]);
  let comparisonBlanks = $state(false);
  let comparisonFailure = $state<"denied" | "read">();
  let returnFromComparison: HTMLElement | null = null;
  let comparisonRequest = 0;
  let comparisonSession: typeof $session;
  const comparisonCurrent = () => comparisonOpen && comparisonSession === session.get();
  $effect(() => {
    if (comparisonOpen && $session !== comparisonSession) {
      comparisonOpen = false;
      comparisonDocs = [];
    }
  });
  let handledActivity: ActivitySection | "explanation" | undefined;

  $effect(() => {
    const who = $session;
    let alive = true;
    void activityOwner(who).then((account) => {
      if (alive && session.get() === who) activityAccount = { who, owner: account };
    });
    return () => { alive = false; };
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
      returnFromComparison = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      comparisonFrom = seen.wording;
      comparisonTo = wordingRev;
      comparisonSession = session.get();
      comparisonOpen = true;
      await loadComparison(p.number);
      return;
    }
    const id = section === "comments" && newComments.length ? `comment-${newComments[0]}`
      : section === "suggestions" && newSuggestions.length ? `wording-${newSuggestions[0]}`
      : section === "amendments" && newAmendments.length ? `amendment-${newAmendments[0]}`
      : `proposal-${section}`;
    const target = document.getElementById(id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }

  async function loadComparison(number: number) {
    const request = ++comparisonRequest;
    const current = () => request === comparisonRequest && comparisonCurrent();
    comparisonRead = true;
    comparisonFailure = undefined;
    comparisonBlanks = false;
    comparisonDocs = [];
    const params = new URLSearchParams({ set: set.id, number: String(number), from: String(comparisonFrom), to: String(comparisonTo) });
    try {
      const response = await fetch(`/api/proposal-wording?${params}`, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(15000) });
      if (!current()) return;
      if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
        comparisonFailure = "denied";
        return;
      }
      if (!response.ok) throw new Error();
      type Change = { docId: string; baseSha: string; text: string };
      const [before, after] = await response.json() as { changes: Change[]; blanks: unknown }[];
      if (!before || !after) throw new Error();
      if (!current()) return;
      const from = new Map(before.changes.map((change) => [change.docId, change]));
      const to = new Map(after.changes.map((change) => [change.docId, change]));
      comparisonBlanks = JSON.stringify(before.blanks) !== JSON.stringify(after.blanks);
      for (const id of new Set([...from.keys(), ...to.keys()])) {
        const old = from.get(id), next = to.get(id);
        const sha = old?.baseSha ?? next?.baseSha;
        const document = set.documents.find((doc) => doc.id === id);
        const base = document?.base.sha === sha ? document?.base.text : sha ? set.baseTexts?.[sha] : undefined;
        const prior = old?.text ?? base;
        const updated = next?.text ?? base;
        if (prior === undefined || updated === undefined) throw new Error();
        if (prior !== updated) comparisonDocs.push({ id, before: splitlines(prior), after: splitlines(updated) });
      }
    } catch {
      if (current()) comparisonFailure = "read";
    } finally {
      if (current()) comparisonRead = false;
    }
  }

  function markSection(section: Exclude<ActivitySection, "wording">) {
    if (!p) return;
    markActivity(owner, set.id, p.number, section, section === "comments" ? commentIds
      : section === "suggestions" ? suggestionIds ?? [] : amendmentIds);
  }

  function markComparison() {
    if (p && comparisonCurrent()) markActivity(owner, set.id, p.number, "wording", comparisonTo);
    comparisonOpen = false;
    void tick().then(() => (returnFromComparison?.isConnected ? returnFromComparison : document.getElementById("proposal-wording"))?.focus());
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
  <main>
    <EditPopover {set} sourceIds={[proposal.id]} {comparison} suggest={(doc, range) => suggestFromRange(proposal, doc, range)} resolve={(pick, savedComparison) => selectionActions({
      set, who: $session, pick,
      comparisonParent: savedComparison === undefined ? comparisonParent : savedComparison === "parent" ? ownParent(set, proposal) : undefined,
      docId: docs[0]?.def.id ?? set.documents[0]!.id,
      propose: (seed) => { fresh = { passages: [seed] }; },
      amend: (parent, passages) => { edit = { mode: "amend", parent, passages }; },
    })} />
    <p><a class="meta" href={backHref}>← Proposals</a></p>
    <div class="head">
      {#if minority}<p class="label">Minority report on <a href={hashFor({ kind: "proposal", set: set.id, id: proposal.minorityReport!.for })}>#{proposal.minorityReport!.for}</a></p>{/if}
      <div class="proposal-title"><span class="id">#{proposal.id}</span><h1>{proposal.title}</h1></div>
      <p class="meta">
        <StatusChip def={chip?.def ?? null} id={proposal.status} entry={chip?.entry} withdrawn={withdrawn} placement={chip?.placement} />
        <span>·&nbsp;{proposal.author}</span>
        {#if touchedText}<span>·&nbsp;{touchedText}</span>{/if}
        {#if proc.label}<span class="pair">·&nbsp;<ProcBadge label={proc.label} detail={proc.detail} warn={proc.exceptional ?? false} /></span>{/if}
        {#if proposal.revisedAt}<span>·&nbsp;Revised {fmtDate(proposal.revisedAt)}</span>{/if}
        {#if proposal.parentId}
          <span>·&nbsp;amends <a href={hashFor({ kind: "proposal", set: set.id, id: proposal.parentId })}>#{proposal.parentId}</a></span>
        {/if}
        {#if proposal.alternatives.length > 0}
          <span>·&nbsp;alternative:{#each proposal.alternatives as a, i (a)}{#if i > 0},{/if} <a href={hashFor({ kind: "proposal", set: set.id, id: a })}>#{a}</a>{/each}</span>
        {/if}
        {#if proposal.behind}
          <span class="pair">·&nbsp;<BehindBadge onto={proposal.behind.onto} result={proposal.behind.result} /></span>
        {/if}
      </p>
      {#if conflicts.length > 0}
        <p class="meta">
          {#each conflicts as other, i (other)}
            {#if i > 0}{" · "}{/if}
            <a href={hashFor({ kind: "combine", set: set.id, sel: { ids: [proposal.id, other], blanks: {} } })}>Conflicts with #{other}</a>
          {/each}
        </p>
      {/if}
      {#if LETTER_ID.test(proposal.id.split(".")[0]!)}<p class="meta">#{proposal.id} is a working id: it names this item while the committee works on it, and is not a section or report number.</p>{/if}
      {#if proposal.origin}<p class="meta">origin: {proposal.origin}</p>{/if}
      {#if proposal.passedFirst}<p class="meta">Passed first in {proposal.passedFirst}: up for ratification as it stands, so its wording cannot change.</p>{/if}
      {#if proposal.condition}<p class="meta">condition: {proposal.condition}</p>{/if}
      {#if answeredBy.length > 0}
        <p class="meta">{answeredBy.length === 1 ? "A minority report has been filed:" : "Minority reports have been filed:"}{#each answeredBy as r, i (r.id)}{i > 0 ? "," : ""} <a href={hashFor({ kind: "proposal", set: set.id, id: r.id })}>#{r.id}</a>{/each}</p>
      {/if}
      {#if proposal.minorityReport && rule && !rule.allowed}<p class="meta">Minority reports are not permitted ({rule.basis})</p>{/if}
    </div>
    <ProposalActivity set={set.id} id={proposal.id}
      wording={wordingNew ? wordingRev : undefined} comments={activityLabel("comment", proposal.comments.length, newComments.length)}
      suggestions={suggestionIds && activityLabel("wording suggestion", suggestionIds.length, newSuggestions.length)}
      amendments={activityLabel("amendment", children.length, newAmendments.length)} onOpen={(section) => void openActivity(section)} />
    {#if error}<p class="notice" role="alert">{error}</p>{/if}
    {#if uncertain}<p><button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Check the record</button> to see whether it was saved before trying again.</p>{/if}
    {#if refreshFailed}<p><button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Retry refresh</button> to show what was saved.</p>{/if}
    <div class="proposal">
      <div id="proposal-wording" tabindex="-1">
        <Seg label="Wording view" name="wording-view" options={[{ value: "proposed", label: "Proposed wording" }, { value: "redline", label: "Redline" }]} bind:value={wordingView} />
        {#if proposal.parentId}
          <Seg label="Compare against" name="comparison" options={[{ value: "parent", label: "vs parent" }, { value: "current", label: "vs current text" }]} bind:value={comparison} />
        {/if}
        {#each displayDocs as d (d.def.id)}
          <section data-doc-id={d.def.id}>
            <h2>{displayDocs.length > 1 ? titleOf(d.def.id) : "Wording"}</h2>
            <Redline
              base={d.base}
              segments={d.result.segments}
              mode="changes-only"
              blanks={proposal.blanks}
              picks={picks}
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
        <ReportRationale {set} {proposal} land={activity === "explanation"} toast={(text) => toaster?.show(text)} />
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
            <h2 id="proposal-amendments" tabindex="-1">Amendments ({children.length}){newAmendments.length ? ` · ${newAmendments.length} new` : ""}</h2>
            {#if newAmendments.length}<button type="button" class="btn is-plain" onclick={() => markSection("amendments")}>Mark amendments read</button>{/if}
            <ul class="rows">
              {#each children as c (c.id)}
                {@const cc = statusChipOf(set, c)}
                <li class="row no-check" id={`amendment-${c.number}`} tabindex="-1">
                  <span class="id">#{c.id}</span>
                  <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>{c.title}</a>
                  <span class="status"><StatusChip def={cc.def} id={c.status} entry={cc.entry} withdrawn={isWithdrawn(c)} placement={cc.placement} /></span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if proposal.alternatives.length > 0}
          <section>
            <h2>Alternatives</h2>
            <ul class="rows">
              {#each proposal.alternatives as a (a)}
                {@const ap = set.proposals.find((q) => q.id === a)}
                {@const ac = ap ? statusChipOf(set, ap) : null}
                <li class="row no-check">
                  <span class="id">#{a}</span>
                  {#if ap}
                    <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: a })}>{ap.title}</a>
                    <span class="status"><StatusChip def={ac?.def ?? null} id={ap.status} entry={ac?.entry} withdrawn={isWithdrawn(ap)} placement={ac?.placement} /></span>
                  {:else}
                    <span class="title">#{a}</span>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if privateDiscussion?.idea}
          <p class="note no-print"><a href={hashFor({ kind: "idea", set: set.id, ideaId: privateDiscussion.idea.ideaId })}>Committee passage discussion</a></p>
        {/if}
        {#if discussionError}
          <p role="status">Couldn’t load wording suggestions. <button type="button" class="btn is-plain" onclick={() => void readDiscussion().catch(() => {})}>Try again</button></p>
        {:else if discussionLoading}
          <p role="status">Loading wording suggestions…</p>
        {/if}
        {#if privateDiscussion}
          {#if newSuggestions.length}<button type="button" class="btn is-plain no-print" onclick={() => markSection("suggestions")}>Mark wording suggestions read</button>{/if}
          <PassageSuggestions unseen={newSuggestions.length} bind:this={suggestionPanel} {set} target={{ number: proposal.number }} record={privateDiscussion}
            proposalLabel={`#${proposal.id} · ${proposal.title}`}
            defaultSpan={privateDiscussion.canSuggest ? suggestionSpan(proposal) : undefined}
            read={async () => { await readDiscussion(); await tick(); }}
            returnToRange={(range) => {
              const section = document.querySelector<HTMLElement>(`[data-doc-id="${CSS.escape(range.docId)}"]`);
              const place = section?.querySelector<HTMLElement>(`[data-suggestion-line="${range.start}"]`)?.closest<HTMLElement>("p, h2, h3") ?? section;
              if (!place) return false;
              place.tabIndex = -1;
              place.focus();
              return true;
            }}
            updating={privateDiscussion.currentRevision !== proposal.revision}
            textOf={(docId) => suggestionText(proposal, docId)}
            onAmend={canAmend ? () => startEdit("amend") : undefined}
            onOffer={mayPropose($session, set.id) && proposal.depth < 2 ? offerWording : undefined}
            onPreview={isChair && proposal.state === "open" && !decided && privateDiscussion.revision === proposal.revision ? previewSuggestion : undefined} />
        {/if}
        {#if proposal.state === "open" && (mayComment($session, set.id) || $session?.admin === true)}
          <MachineReview set={set.id} number={proposal.number} revision={proposal.revision} canRun={proposing} />
        {/if}
        <section>
          <h2 id="proposal-comments" tabindex="-1">Discussion ({proposal.comments.length}){newComments.length ? ` · ${newComments.length} new` : ""}</h2>
          {#if newComments.length}<button type="button" class="btn is-plain no-print" onclick={() => markSection("comments")}>Mark comments read</button>{/if}
          {#if proposal.comments.length === 0}
            <p class="meta">No comments yet.</p>
          {:else}
            {#each proposal.comments as c, i (i)}
              <article class="comment" id={c.id === undefined ? undefined : `comment-${c.id}`} tabindex="-1">
                <header>
                  <span class="name">{c.by}</span>
                  <time datetime={c.createdAt} title={fmtDateTime(c.createdAt)}>{fmtRelative(c.createdAt)}</time>
                </header>
                {#if c.quote}
                  <blockquote>
                    <Markdown text={c.quote} />
                  </blockquote>
                {/if}
                <Markdown text={c.body} />
              </article>
            {/each}
          {/if}
          {#if !inCommittee}
            {#if $session}
              <p class="meta">You are not on this committee's list for this document set; ask the chair.</p>
            {:else}
              <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
            {/if}
          {:else}
            <div>
              <label class="field">
                Add a comment
                <textarea
                  id="comment-field"
                  aria-describedby="comment-support"
                  bind:this={commentField}
                  bind:value={commentBody}
                  oninput={(e) => {
                    getCommentForm(set.id, proposal.number).body = e.currentTarget.value;
                  }}
                  rows={3}
                ></textarea>
              </label>
              <p class="help" id="comment-support">A comment shows support or concern; it is not a proposal and can’t be voted on.</p>
              <button type="button" class="btn" class:is-primary={!dialogOpen && typing} disabled={busy || blocked || commentMode !== "idle" || !commentBody.trim()} onclick={() => submitComment(proposal.number)}>
                Post comment
              </button>
              <p class="help">Your name, proposals and comments are permanent and visible to everyone who can read this committee's proposals. Names in the change history stay after you leave the committee's list.{#if redacted} Names are hidden from the public on this site, but a name or email address you type here stays visible.{/if}</p>
              {#if commentMode === "uncertain"}
                <p class="notice" role="alert">The result could not be confirmed. Check the record above before trying again.</p>
              {/if}
              {#if commentRefreshPending}
                <p class="notice" role="status">Your comment was saved, but the page could not refresh.</p>
              {/if}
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
              <button type="button" class="btn is-plain" aria-label={e.date ? `View wording decided ${fmtDate(e.date)}` : "View decided wording"} onclick={() => viewWording(decidedTitle(e), e)}>View decided wording</button>
            {:else}
              <p class="meta">Exact wording not recorded</p>
            {/if}
          {:else if considered}
            {@const c = considered}
            <button type="button" class="btn is-plain" onclick={() => viewWording("Wording under consideration", c)}>View wording under consideration</button>
          {/if}
          <div class="actions">
            {#if inCommittee}
              {#each actions.filter((a) => a.zone === 1) as a (a.label)}
                <button type="button" class="btn" class:is-primary={a.primary && pagePrimary} class:is-danger={a.danger} disabled={busy || blocked} onclick={a.run}>
                  {a.label}
                </button>
              {/each}
            {/if}
          </div>
          {#if actions.some((a) => a.run === openStatus) && actions.some((a) => a.run === openDecision)}
            <p class="help">Set status only marks where this stands. Record the committee's decision keeps the outcome, how it was decided and the wording decided.</p>
          {/if}
        </section>
        <section class="zone" aria-label="Take part and read">
          <div class="actions">
            <a class="btn" href={readIn.href}>{readIn.label}</a>
            {#if inCommittee || $session?.admin}
              {#each actions.filter((a) => a.zone === 2) as a (a.label)}
                <button type="button" class="btn" class:is-primary={a.primary && pagePrimary} class:is-danger={a.danger} disabled={busy || blocked} onclick={a.run}>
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
            {#if minority.reconsidered}<p class="meta">The decision it answered was reconsidered</p>{/if}
          </section>
        {/if}
        {#if withdrawn}<p class="meta">Withdrawn.</p>{/if}
        {#if proposal.statusHistory.length > 0}
          <span class="label">History</span>
          <ol class="timeline">
            {#each proposal.statusHistory as s, i (i)}
              {@const meta = histMeta(s)}
              <li>
                <strong>{labelById(s.status)}</strong>{#if s.tally}{" · "}{s.tally.yes} yes, {s.tally.no} no, {s.tally.abstain} abstaining{/if}{#if s.consensus}{" · by consensus"}{/if}{#if s.withoutObjection}{" · without objection"}{/if}{#if s.asAmended}{" · as amended"}{/if}<br />
                {#if meta.length > 0}<span class="meta">{meta.join(" · ")}</span>{/if}
                {#if s.note}<br /><span class="meta">{s.note}</span>{/if}
                {#if s.roll}
                  <details>
                    <summary class="meta">Roll call</summary>
                    <ul>{#each s.roll as r, j (j)}<li>{r.member}: {r.vote}</li>{/each}</ul>
                  </details>
                {/if}
                {@render corrections(s, `${labelById(s.status)}${s.date ? `, ${fmtDate(s.date)}` : ""}`)}
                {#if s.boundRev !== undefined}
                  <button type="button" class="btn is-plain" aria-label={s.date ? `View wording decided ${fmtDate(s.date)}` : "View decided wording"} onclick={() => viewWording(decidedTitle(s), s)}>View decided wording</button>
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
                <strong>{v.question}</strong>{` · ${PLACEMENT_PHRASE[v.placement]} · ${v.carried ? "carried" : "did not carry"}`}{#if asRecorded}{` · ${asRecorded}`}{/if}<br />
                <span class="meta">{[v.by, v.date && fmtDate(v.date), v.ballot && `ballot ${v.ballot}`].filter(Boolean).join(" · ")}</span>
                {#if v.note}<br /><span class="meta">{v.note}</span>{/if}
                {#if v.roll}
                  <details>
                    <summary class="meta">Roll call</summary>
                    <ul>{#each v.roll as r, j (j)}<li>{r.member}: {r.vote}</li>{/each}</ul>
                  </details>
                {/if}
                {#if v.decision !== standing?.id}<p class="meta">Applied to a reconsidered decision</p>{/if}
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
                <strong>{c.action === "begin" ? `Under consideration · revision ${c.boundRev}` : c.action === "agree" ? `Wording agreed by consensus · revision ${c.fromRev} → ${c.boundRev}` : "Returned to drafting"}</strong><br />
                <span class="meta">{[c.by, fmtDate(c.date)].join(" · ")}</span>
                {#if c.authorization}<br /><span class="meta">{c.authorization}</span>{/if}
                {#if c.action !== "release"}
                  <button type="button" class="btn is-plain" aria-label={`View wording, revision ${c.boundRev}, ${fmtDate(c.date)}`} onclick={() => viewWording(c.action === "agree" ? `Wording agreed · revision ${c.boundRev}` : `Wording under consideration · revision ${c.boundRev}`, c)}>View wording</button>
                {/if}
                {#if c.action === "agree" && c.fromRev !== undefined}
                  <button type="button" class="btn is-plain" aria-label={`View earlier wording, revision ${c.fromRev}`} onclick={() => viewWording(`Earlier wording · revision ${c.fromRev}`, { action: "begin", by: c.by, date: c.date, boundRev: c.fromRev!, ...(c.fromWording && { wording: c.fromWording }) })}>View earlier wording</button>
                {/if}
              </li>
            {/each}
          </ol>
        {/if}
        {#if proposal.stateHistory.length > 0}
          <span class="label">Changes of state</span>
          <ol class="timeline">
            {#each proposal.stateHistory as e, i (i)}
              <li>
                <strong>{STATE_WORDS[e.event]}</strong><br />
                <span class="meta">{e.by} · {fmtDate(e.date)}</span>
                {#if e.note}<br /><span class="meta">{e.note}</span>{/if}
              </li>
            {/each}
          </ol>
        {/if}
      </aside>
    </div>
    <div class="tray action-bar">
      {#if inCommittee || primary}
        {#if primary}
          <button type="button" class="btn" class:is-primary={pagePrimary} bind:this={primaryBtn} disabled={busy || blocked} onclick={primary.run}>{primary.label}</button>
        {/if}
        <a class="btn" href={readIn.href}>{readIn.label}</a>
        {#if rest.length > 0}
          <button type="button" class="btn is-plain is-icon" popovertarget="proposal-actions" aria-label="More actions">
            <Icon name="more" />
          </button>
          <Popover id="proposal-actions">
            {#each rest as a (a.label)}
              <button type="button" popovertarget="proposal-actions" popovertargetaction="hide" disabled={busy || blocked} onclick={a.run}>{a.label}</button>
            {/each}
          </Popover>
        {/if}
      {:else if !$session}
        <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
      {/if}
    </div>
    {#snippet recordFields(dateLabel: string)}
      <label class="field">
        {dateLabel} <input class="input" type="date" max={today()} value={stDate} oninput={(e) => (stDate = e.currentTarget.value)} />
      </label>
      <label class="field">
        Note (optional) <input class="input" value={stNote} aria-describedby="rec-note-help" oninput={(e) => (stNote = e.currentTarget.value)} />
        <span class="help" id="rec-note-help" aria-hidden="true">Anything the record should keep: who moved it, conditions, how it was discussed.</span>
      </label>
      <label class="field">
        Ballot reference (optional) <input class="input" value={stBallot} aria-describedby="rec-ballot-help" oninput={(e) => (stBallot = e.currentTarget.value)} />
        <span class="help" id="rec-ballot-help" aria-hidden="true">Only for a vote taken outside a meeting, such as an email ballot's number.</span>
      </label>
    {/snippet}
    {#snippet corrections(e: { id: string; tally?: StatusEntry["tally"]; roll?: StatusEntry["roll"]; corrections?: Correction[] }, label: string)}
      {#each e.corrections ?? [] as c (c.id)}
        <p class="meta">Count corrected to {c.tally.yes} yes, {c.tally.no} no, {c.tally.abstain} abstaining · {c.reason} · source {c.source} · {c.by} · {fmtDate(c.date)}</p>
      {/each}
      {#if isChair && (e.tally || e.roll)}
        <button type="button" class="btn is-plain" aria-label={`Correct the count: ${label}`} onclick={() => openCorrection(e, label)}>Correct the count</button>
      {/if}
    {/snippet}
    {#snippet mannerFields()}
      {#if rollError}<p class="notice" role="alert">{rollError}</p>{/if}
      {#if noVotes}<p class="notice" role="alert">No votes are counted. Enter a count of yes, no and abstain, a roll call with at least one member present, or choose By consensus or Without objection.</p>{/if}
      {#if manner === "consensus"}
        <p class="help">The committee agreed. No count or roll call is recorded.</p>
      {:else if manner === ""}
        <p class="help">Choose how the committee decided. This stays off until you do.</p>
      {:else if manner === "tally"}
        <p class="help">A count needs yes and no, as whole numbers. Abstain left blank is 0. Otherwise choose By consensus, Roll call or Without objection.</p>
        {@render countFields()}
      {:else if manner === "roll"}
        {#each rollPeople as person (person.id)}
          <label class="field">
            {person.name}
            <select class="input" value={rollVotes[person.id] ?? "absent"} oninput={(e) => (rollVotes = { ...rollVotes, [person.id]: e.currentTarget.value as Vote })}>
              <option value="yes">Yes</option>
              <option value="no">No</option>
              <option value="abstain">Abstain</option>
              <option value="absent">Absent</option>
            </select>
          </label>
        {/each}
        {@const t = rollTally(rollNow)}
        <p class="meta">Counted from the roll: {t.yes} yes, {t.no} no, {t.abstain} abstaining.</p>
      {/if}
    {/snippet}
    {#snippet countFields()}
      <div class="trio" oninput={() => (countTouched = true)}>
        <label class="field">Yes <input class="input" id="count-yes" value={stYes} oninput={(e) => (stYes = e.currentTarget.value)} inputmode="numeric" size={3} aria-invalid={countErr.yes ? true : undefined} aria-describedby={countErr.yes ? "count-yes-error" : undefined} />{#if countErr.yes}<span class="error" id="count-yes-error" aria-hidden="true">{countErr.yes}</span>{/if}</label>
        <label class="field">No <input class="input" id="count-no" value={stNo} oninput={(e) => (stNo = e.currentTarget.value)} inputmode="numeric" size={3} aria-invalid={countErr.no ? true : undefined} aria-describedby={countErr.no ? "count-no-error" : undefined} />{#if countErr.no}<span class="error" id="count-no-error" aria-hidden="true">{countErr.no}</span>{/if}</label>
        <label class="field">Abstain <input class="input" id="count-abs" value={stAbs} oninput={(e) => (stAbs = e.currentTarget.value)} inputmode="numeric" size={3} aria-invalid={countErr.abs ? true : undefined} aria-describedby={countErr.abs ? "count-abs-error" : undefined} />{#if countErr.abs}<span class="error" id="count-abs-error" aria-hidden="true">{countErr.abs}</span>{/if}</label>
      </div>
    {/snippet}
    <Sheet bind:open={statusOpen} title="Set status" footer={statusFooter}>
      <div class="fields">
      <ChoicePicker label="Status" searchLabel="Find a status" value={statusId}
        options={eligible.map((s) => ({ value: s.id, label: s.label }))} nativeForShortList onChoose={(id) => (stId = id)} />
      {@render recordFields("Date")}
      {@render countFields()}
      </div>
    </Sheet>
    {#snippet statusFooter()}
      <button type="button" class="btn is-plain" onclick={() => (statusOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !statusId || !!(countErr.yes || countErr.no || countErr.abs)} onclick={() => submitStatus(proposal)}>Set status</button>
    {/snippet}
    <Sheet bind:open={decisionOpen} title="Record the committee's decision" footer={decisionFooter}>
      <div class="fields">
        {#each guidance.filter((g) => !g.isDefault) as g (g.title)}{@render guide(g)}{/each}
        {#if defaults.length}
          <details>
            <summary class="meta">Robert's Rules {defaults.length > 1 ? "defaults" : "default"}: {defaults.map((g) => g.title.toLowerCase()).join(" and ")}</summary>
            {#each defaults as g (g.title)}{@render guide(g)}{/each}
          </details>
        {/if}
        <p class="help">The outcome is the one you record. A count does not decide it, and does not show that there was a quorum. Count the vote on the question as put: yes is for the question as put, whichever way it is worded.</p>
        {#if foldError}<p class="notice" role="alert">{foldError}</p>{/if}
        <p class="meta" role="status">{foldNote}</p>
        {#if unfolded.length || undecidedChildren.length}
          <div>
            <p class="meta">Amendments not folded into #{proposal.id}. Its wording does not include them.</p>
            <ul>
              {#each [...unfolded, ...undecidedChildren] as c (c.id)}
                {@const ready = unfolded.includes(c)}
                <li>
                  <a href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>#{c.id}</a> {c.title}
                  <span class="meta" id={`fold-state-${c.number}`}>· {ready ? `${labelById(c.status)}, not folded` : "not decided, so it cannot be folded yet"}</span>
                  {#if isChair && !proposal.minorityReport}<button type="button" class="btn is-plain" aria-label={`Fold #${c.id}`} aria-describedby={`fold-state-${c.number}`} disabled={!ready || busy || blocked} onclick={() => askFold(c)}>Fold</button>{/if}
                </li>
              {/each}
            </ul>
          </div>
        {/if}
        <ChoicePicker label="Status" searchLabel="Find a status" value={statusId}
          options={eligibleDecided.map((s) => ({ value: s.id, label: s.label }))} nativeForShortList onChoose={(id) => (stId = id)} />
        {@render recordFields("Date decided")}
        <p class="meta" aria-hidden="true">How it was decided</p>
        <Seg
          label="How it was decided"
          name="manner"
          bind:value={manner}
          options={[{ value: "consensus", label: "By consensus" }, { value: "tally", label: "Count" }, ...(isChair ? [{ value: "roll" as const, label: "Roll call" }] : []), { value: "consent", label: "Without objection" }]}
        />
        {@render mannerFields()}
        <label class="field"><span><input type="checkbox" bind:this={amendedBox} checked={stAmended} aria-describedby="rec-amended-help" onchange={(e) => { stAmended = e.currentTarget.checked; amendedOk = false; }} /> As amended</span><span class="help" id="rec-amended-help" aria-hidden="true">Ticked when the committee adopted it with amendments folded in.</span></label>
        {#if amendedUnconfirmed}
          <p class="notice"><span role="alert">No amendment has been folded into #{proposal.id}, so ticking this changes no wording. Keep it only if the amended wording is already there or was agreed outside the app.</span>
            <button type="button" class="btn" onclick={() => { amendedOk = true; amendedBox?.focus(); }}>Keep As amended</button>
            <button type="button" class="btn is-plain" onclick={() => { stAmended = false; amendedBox?.focus(); }}>Clear it</button></p>
        {/if}
      </div>
    </Sheet>
    {#snippet decisionFooter()}
      <button type="button" class="btn is-plain" onclick={() => (decisionOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !statusId || !decisionOk || amendedUnconfirmed} onclick={() => submitDecision(proposal)}>Record decision</button>
    {/snippet}
    {#snippet guide(g: Guidance)}
      <p class="meta">
        <strong>{g.title}:</strong>
        {#if g.rule}{g.rule.label}{#if g.rule.detail}. {g.rule.detail}{/if}{#if g.rule.basis}{" "}({g.rule.basis}){/if}{:else}Rule not configured{/if}
      </p>
    {/snippet}
    <Sheet bind:open={foldOpen} title={folding ? `Fold #${folding.id} into #${folding.parentId}?` : "Fold"} footer={foldFooter} wide>
      {@const parent = folding && ownParent(set, folding)}
      {#if folding && parent}
        {@const moving = againstParent(folding, parent)}
        <p>This writes the wording below into #{parent.id} as a new revision and closes #{folding.id}. The earlier wording of #{parent.id} stays in the record.</p>
        {#if folding.behind}<p><BehindBadge onto={folding.behind.onto} result={folding.behind.result} /></p>{/if}
        {#each moving as d (d.def.id)}
          {#if moving.length > 1}<h3>{titleOf(d.def.id)}</h3>{/if}
          <Redline base={d.base} segments={d.result.segments} mode="changes-only" blanks={folding.blanks} picks={{}} onPick={() => {}} titles={{ [folding.id]: folding.title }} omitId={folding.id} proposalView={true} parentRelative={true} />
        {:else}
          <p class="meta">No wording differs from #{parent.id} as it is now.</p>
        {/each}
      {/if}
    </Sheet>
    {#snippet foldFooter()}
      <button type="button" class="btn is-plain" onclick={() => (foldOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !folding || !!ownParent(set, folding)?.minorityReport} onclick={() => void submitFold(folding!)}>Fold into #{folding?.parentId}</button>
    {/snippet}
    <Sheet bind:open={placeOpen} title="Record a placement vote" footer={placeFooter}>
      <div class="fields">
        <p class="help">Record the motion as put and its count as cast. Yes is for the motion, which may be to remove the item. State the result; it is not worked out from the count.</p>
        <label class="field">
          Question as put <input class="input" maxlength="500" value={placeQuestion} oninput={(e) => (placeQuestion = e.currentTarget.value)} />
        </label>
        <p class="meta" aria-hidden="true">If it carried, the item goes to</p>
        <Seg label="If it carried, the item goes to" name="placement-to" bind:value={placeTo}
          options={[{ value: "primary", label: "Main report" }, { value: "reserve", label: "If time permits" }, { value: "cut", label: "Removed from the report" }]} />
        <p class="meta" aria-hidden="true">Result</p>
        <Seg label="Result" name="placement-result" bind:value={placeResult} options={[{ value: "carried", label: "Carried" }, { value: "lost", label: "Did not carry" }]} />
        {@render recordFields("Date of the vote")}
        <Seg label="How it was decided" name="placement-manner" bind:value={manner}
          options={[{ value: "consensus", label: "By consensus" }, { value: "tally", label: "Count" }, { value: "roll", label: "Roll call" }, { value: "consent", label: "Without objection" }]} />
        {@render mannerFields()}
      </div>
    </Sheet>
    {#snippet placeFooter()}
      <button type="button" class="btn is-plain" onclick={() => (placeOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !placeQuestion.trim() || placeTo === "" || placeResult === "" || !decisionOk} onclick={() => submitPlacement(proposal)}>Record placement vote</button>
    {/snippet}
    <Sheet bind:open={correctOpen} title="Correct the count" footer={correctFooter}>
      <div class="fields">
        <p class="help">For a count or roll call that was copied wrongly. The original stays in the history. If the committee changed its decision, record that as new business instead.</p>
        {#if correcting}<p class="meta">{correcting.label}</p>{/if}
        {#if manner === "roll" && rollGone.length > 0}<p class="notice">Not on the committee's list now, so not in this roll: {rollGone.join(", ")}. A correction can name only current members.</p>{/if}
        <Seg label="Corrected record" name="correct-manner" bind:value={manner} options={[{ value: "tally", label: "Count" }, { value: "roll", label: "Roll call" }]} />
        {@render mannerFields()}
        <label class="field">
          Reason <input class="input" maxlength="500" value={corrReason} oninput={(e) => (corrReason = e.currentTarget.value)} />
        </label>
        <label class="field">
          Source <input class="input" maxlength="200" value={corrSource} aria-describedby="corr-source-help" oninput={(e) => (corrSource = e.currentTarget.value)} />
          <span class="help" id="corr-source-help" aria-hidden="true">Where the right count is recorded, such as the minutes or a ballot sheet.</span>
        </label>
        <label class="field">
          Date of the correction <input class="input" type="date" max={today()} value={stDate} oninput={(e) => (stDate = e.currentTarget.value)} />
        </label>
      </div>
    </Sheet>
    {#snippet correctFooter()}
      <button type="button" class="btn is-plain" onclick={() => (correctOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !corrReason.trim() || !corrSource.trim() || (manner !== "tally" && manner !== "roll") || !decisionOk} onclick={() => submitCorrection(proposal)}>Correct the count</button>
    {/snippet}
    <Sheet bind:open={reconsiderOpen} title="Reconsider #{proposal.id}?" footer={reconsiderFooter}>
      {#if reopenWhy}<p class="notice" role="alert">{reopenWhy}</p>{/if}
      <p>The decision no longer stands, and the question is before the committee again on the wording as it stood before the vote. The proposal does not go back to draft: amend it, decide it again, or choose Return to drafting when the committee agrees to reopen the wording.</p>
      {#if reopenShown.length}<p>This also reopens the decision on {reopenShown.map((x) => `#${x.id}`).join(" and ")}, since the wording it amends changes too.</p>{/if}
      {@render drops([...ownDrops, ...aboveDrops])}
      <p class="help">Reconsider only when the committee agrees to. Note how it agreed.</p>
      <label class="field">
        Note <input class="input" value={recNote} oninput={(e) => (recNote = e.currentTarget.value)} />
      </label>
    </Sheet>
    <Sheet bind:open={declareOpen} title="Declare #{proposal.id} a minority report" footer={declareFooter}>
      {#if mrChanged}<p class="notice" role="status">The wording changed. Close this form and read the proposal again.</p>{/if}
      <p>A minority report gives the views, in their own names, of committee members who do not concur with the committee's decision on another proposal. You sign it first; others may add their names.</p>
      <div class="fields">
        <ChoicePicker label="The committee's decision on" searchLabel="Find a proposal" value={mrFor}
          options={decisionChoices} placeholder="Choose a decision" onChoose={(id) => (mrFor = id)} />
        <label class="field">
          What you do not agree with in this report (optional) <input class="input" maxlength="500" value={mrNote} oninput={(e) => (mrNote = e.currentTarget.value)} />
        </label>
        {#if redacted}<p class="help">Names are hidden from the public on this site, but a name or email address you type here stays visible.</p>{/if}
      </div>
    </Sheet>
    {#snippet declareFooter()}
      <button type="button" class="btn is-plain" onclick={() => (declareOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || mrChanged || statusDef(proposal.status)?.in_package === true || !forChoices.some((choice) => choice.id === mrFor)} onclick={() => submitMinority("declare")}>Declare</button>
    {/snippet}
    <Sheet bind:open={signOpen} title={mySignature !== undefined ? "Change my note" : `Sign the minority report on #${mrSeen?.minorityReport?.for ?? ""}`} footer={signFooter}>
      {#if mrChanged}<p class="notice" role="status">The report changed. Close this form and read it again.</p>{/if}
      <p>You sign in your own name. Anyone who agrees with most of it may sign and say what they do not agree with.</p>
      {#if redacted}<p class="help">Names are hidden on this site, so your earlier note cannot be shown here. If you have signed already, signing again replaces your note with what you write below, or removes it if you leave this empty.</p>{/if}
      <label class="field">
        What you do not agree with (optional) <input class="input" maxlength="500" value={mrNote} oninput={(e) => (mrNote = e.currentTarget.value)} />
      </label>
      {#if redacted}<p class="help">Names are hidden from the public on this site, but a name or email address you type here stays visible.</p>{/if}
    </Sheet>
    {#snippet signFooter()}
      <button type="button" class="btn is-plain" onclick={() => (signOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || mrChanged || !minority} onclick={() => submitMinority("sign")}>{mySignature !== undefined ? "Save" : "Sign"}</button>
    {/snippet}
    <Sheet bind:open={considerOpen} title="Mark #{proposal.id} under consideration?" footer={considerFooter}>
      {#if reopenWhy}<p class="notice" role="alert">{reopenWhy}</p>{/if}
      <p>This also reopens the decision on {reopenShown.map((x) => `#${x.id}`).join(" and ")}, since the wording it amends changes too.</p>
      {@render drops(aboveDrops)}
      <p class="help">Note how the committee agreed to reopen it.</p>
      <label class="field">
        Note <input class="input" value={conNote} oninput={(e) => (conNote = e.currentTarget.value)} />
      </label>
    </Sheet>
    {#snippet drops(list: Array<{ id: string; drops: string[] }>)}
      {#each list as d (d.id)}<p role="note">Reopening #{d.id} drops {d.drops.join(", ")}. Record what still applies again after the new decision.</p>{/each}
    {/snippet}
    {#snippet considerFooter()}
      <button type="button" class="btn is-plain" onclick={() => (considerOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !conNote.trim()} onclick={() => void submitConsider(proposal, conNote.trim())}>Mark under consideration</button>
    {/snippet}
    {#snippet reconsiderFooter()}
      <button type="button" class="btn is-plain" onclick={() => (reconsiderOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !recNote.trim()} onclick={() => void submitReconsider(proposal)}>Reconsider</button>
    {/snippet}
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
              <Redline base={d.base} segments={result.segments} mode="changes-only" blanks={v.blanks} titles={{ [proposal.id]: proposal.title }} />
            </section>
          {/each}
          {#if Object.keys(v.blanks).length > 0}
            <section>
              <h3>Blanks</h3>
              <ul>{#each Object.values(v.blanks) as b (b.label)}<li>{b.label}: {b.candidates.join(", ")}</li>{/each}</ul>
            </section>
          {/if}
        {/if}
      {/if}
    </Sheet>
    {#snippet viewFooter()}
      <button type="button" class="btn is-primary" onclick={() => (viewingOpen = false)}>Close</button>
    {/snippet}
    <Sheet bind:open={withdrawOpen} title="{wdAction === 'restore' ? 'Restore' : 'Withdraw'} #{proposal.id}?" footer={withdrawFooter}>
      {#if wdAction === "withdraw"}<p>It stays in the record, marked withdrawn, and its amendments go with it.</p>{/if}
      {#if !isAuthor}
        <p class="help">Say why you are acting on someone else's draft.</p>
        <label class="field">
          Why <input class="input" value={wdNote} oninput={(e) => (wdNote = e.currentTarget.value)} />
        </label>
      {/if}
    </Sheet>
    {#snippet withdrawFooter()}
      <button type="button" class="btn is-plain" onclick={() => (withdrawOpen = false)}>{wdAction === "restore" ? "Cancel" : "Keep it"}</button>
      <button
        type="button"
        class={wdAction === "restore" ? "btn is-primary" : "btn is-danger"}
        disabled={busy || blocked || (!isAuthor && !wdNote.trim())}
        onclick={() => {
          withdrawOpen = false;
          void act(wdAction === "restore" ? "Restored." : "Withdrawn.", (post) => post(`/api/proposal/${proposal.number}/withdraw`, { set: set.id, action: wdAction, expectedRev: proposal.revision, ...(wdNote.trim() && { note: wdNote.trim() }) }));
        }}
      >
        {wdAction === "restore" ? "Restore" : "Withdraw"} #{proposal.id}
      </button>
    {/snippet}
    <Sheet bind:open={releaseOpen} title="Return #{proposal.id} to drafting?" footer={releaseFooter}>
      <p>Its wording can change again. Record that the committee agreed to reopen the wording.</p>
      <label class="field">
        How the committee agreed <input class="input" value={relNote} oninput={(e) => (relNote = e.currentTarget.value)} placeholder="Agreed at the meeting" />
      </label>
    </Sheet>
    {#snippet releaseFooter()}
      <button type="button" class="btn is-plain" onclick={() => (releaseOpen = false)}>Cancel</button>
      <button type="button" class="btn is-primary" disabled={busy || blocked || !relNote.trim()} onclick={() => submitRelease(proposal)}>Return to drafting</button>
    {/snippet}
    {#if fresh}
      <Editor {set} open={fresh} onClose={() => (fresh = null)} />
    {/if}
    {#if choosing}
      <Chooser sheet title={choosing === "edit" ? `Edit #${proposal.id}` : choosing === "agree" ? `Preview wording · #${proposal.id}` : `Amend #${proposal.id}`} {set} textOf={(d) => effectiveText(set, proposal, d)} onChoose={(seed) => { edit = { mode: choosing!, passages: [seed], ...(choosing === "agree" && { agree: {} }) }; choosing = null; }} onCancel={() => (choosing = null)} />
    {/if}
    {#if edit}
      <Editor
        {set}
        parent={edit.mode === "amend" ? edit.parent ?? proposal : undefined}
        proposal={edit.mode === "edit" || edit.mode === "agree" ? proposal : undefined}
        open={edit}
        onClose={() => {
          const fromSuggestion = edit?.suggestionOffer?.suggestionId ?? edit?.agree?.suggestion?.suggestionId;
          edit = null;
          if (fromSuggestion) void tick().then(() => document.getElementById(`wording-${fromSuggestion}`)?.focus());
        }}
      />
    {/if}
    <Sheet bind:open={comparisonOpen} title={`Wording changes · revisions ${comparisonFrom} to ${comparisonTo}`} wide>
      {#if comparisonRead}
        <p role="status">Loading both revisions…</p>
      {:else if comparisonFailure === "denied"}
        <p role="status">You need access to both revisions to compare their wording.</p>
      {:else if comparisonFailure === "read"}
        <p role="status">Couldn’t compare the two revisions. <button type="button" class="btn is-plain" onclick={() => void loadComparison(proposal.number)}>Retry</button></p>
        <button type="button" class="btn" onclick={() => {
          if (comparisonCurrent()) markActivity(owner, set.id, proposal.number, "wording", wordingRev);
          comparisonOpen = false;
          void tick().then(() => document.getElementById("proposal-wording")?.focus());
        }}>View current wording</button>
      {:else}
        {#each comparisonDocs as doc (doc.id)}
          <h3>{titleOf(doc.id)}</h3>
          <Redline base={doc.before} segments={editsOf(doc.before, doc.after).map(([start, end, lines]) => ({ kind: "edit", base: [start, end], lines, from: [] }))} mode="changes-only" blanks={{}} titles={{}} literalBlanks />
        {/each}
        {#if comparisonBlanks}<p>The options for the blanks changed.</p>{/if}
        {#if !comparisonDocs.length && !comparisonBlanks}<p>The wording is the same in both revisions.</p>{/if}
        <button type="button" class="btn" onclick={markComparison}>Mark wording read</button>
      {/if}
    </Sheet>
    <Toast bind:this={toaster} />
  </main>
{/if}

<style>
  .short {
    color: var(--warn);
  }
  .signers {
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
