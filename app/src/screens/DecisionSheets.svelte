<script lang="ts">
  // The sheets that write a status, decision, placement vote, count correction, reconsideration, consideration, withdrawal, release or
  // fold on one proposal (SPEC §5). The screen opens one by name through the exports below and reads `isOpen()` for its one-gold-button
  // rule (DESIGN §3); every write goes through the screen's `act`, so its busy, error and recovery handling stay in one place.
  import { tick, untrack } from "svelte";
  import { loadRoster, refusalText, type Person, type WriteRequest } from "../../core/client";
  import { countOf, guidanceOf, rollTally, standingDecision, tallyWords, type Guidance } from "../../core/decision";
  import { conflictMap } from "../../core/report";
  import { ownParent } from "../../core/edit/draft";
  import { hashFor } from "../../core/route";
  import { session } from "../../core/session";
  import { refreshSnapshot, writeRecovery } from "../../core/state";
  import {
    againstParent as againstParentOf,
    docTitle,
    dropsOf as dropsOfIn,
    eligibleStatuses,
    foldState,
    reopensAbove as reopensAboveOf,
  } from "../../core/proposalView";
  import { countOk as countOkOf, countReason, noVotes as noVotesOf, voteCount as voteCountOf } from "../../core/voteForm";
  import type { Correction, Placement, SetSnapshot, SnapProposal, StatusEntry } from "../../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Redline from "../Redline.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";

  let {
    set,
    proposal,
    isChair,
    isAuthor,
    act,
    lastRefusal,
    busy,
    blocked,
    error = $bindable(),
  }: {
    set: SetSnapshot;
    proposal: SnapProposal;
    isChair: boolean;
    isAuthor: boolean;
    act: (label: string, request: WriteRequest) => Promise<boolean>;
    /** The code of the last write the Worker refused, for the sheets that answer one refusal themselves. */
    lastRefusal: () => string | null;
    busy: boolean;
    blocked: boolean;
    error: string | null;
  } = $props();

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
  const dateInvalid = $derived(stDate !== "" && (stDate < "2000-01-01" || stDate > today() || stDate.length !== 10));
  // What the Worker accepts too, so a date it would refuse is never sent: it names the field here instead of closing the sheet on a bare refusal.
  const dateProblem = "must be between 2000-01-01 and today";
  let relNote = $state("");
  let holdTo = $state("");
  let altPicked = $state<string[]>([]);
  let altOpen = $state(false);
  let holdNote = $state("");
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
  let decisionOpen = $state(false);
  const role = $derived($session?.roles[set.id]);
  const statuses = $derived(eligibleStatuses(set, proposal, role));
  const eligible = $derived(statuses.eligible);
  const eligibleDecided = $derived(statuses.decided);
  const standing = $derived(standingDecision(set, proposal));
  // Decisions above this amendment that reconsidering it reopens too, nearest first (SPEC §5).
  const reopensAbove = $derived(reopensAboveOf(set, proposal));
  // What each reopened decision stops counting for, so the chair sees it before confirming: this item's own, then those above.
  const dropsOf = (ids: string[]) => dropsOfIn(set, ids);
  const aboveDrops = $derived(dropsOf(reopenShown.map((x) => x.id)));
  const ownDrops = $derived(dropsOf([proposal.id]));
  const children = $derived(set.proposals.filter((q) => q.parentId === proposal.id));
  const anyFolded = $derived(children.some((c) => c.folded === true));
  // Amendments the wording does not yet hold (SPEC §5): adopted ones still to fold, and those not decided.
  const folding_ = $derived(foldState(set, children));
  const unfolded = $derived(folding_.unfolded);
  const undecidedChildren = $derived(folding_.undecided);
  const guidance = $derived(guidanceOf(set));
  const defaults = $derived(guidance.filter((g) => g.isDefault));
  const amendedUnconfirmed = $derived(stAmended && !anyFolded && !amendedOk);
  const statusDef = (sid: string) => set.config.statuses.find((x) => x.id === sid);
  const statusOptions = $derived(decisionOpen ? eligibleDecided : eligible);
  const statusId = $derived(
    stId === null
      ? !decisionOpen && eligible.some((s) => s.id === proposal.status)
        ? proposal.status
        : decisionOpen
          ? undefined // the record holds how the committee decided, so the chair chooses; nothing is preselected (SPEC §5)
          : statusOptions[0]?.id
      : statusOptions.find((s) => s.id === stId)?.id,
  );
  const labelById = $derived.by(() => {
    const m = new Map(set.config.statuses.map((s) => [s.id, s.label]));
    return (sid: string) => m.get(sid) ?? sid;
  });
  // Reset on open, not on close: the submit closes the sheet before its write reads these fields.
  // A refusal keeps the draft for the next open, as the rest of this screen does.
  let keepStatusDraft = false;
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
  export const openStatus = () => openSheet(false);
  export const openDecision = () => openSheet(true);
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
  const counts = $derived({ yes: stYes, no: stNo, abs: stAbs });
  const countErr = $derived({
    yes: countReason(stYes, decisionOpen || placeOpen || correctOpen, countTouched),
    no: countReason(stNo, decisionOpen || placeOpen || correctOpen, countTouched),
    abs: countReason(stAbs, false, countTouched),
  });
  const countOk = $derived(countOkOf(counts));
  // Names a recorded roll holds that the roster no longer has: a correction can name only current members (the Worker checks it).
  const rollGone = $derived(
    correctOpen && rollPeople.length > 0 ? [...rollSeed.keys()].filter((name) => !rollPeople.some((x) => x.name === name)) : [],
  );
  const rollNow = $derived(rollPeople.map((x) => ({ member: x.name, vote: rollVotes[x.id] ?? "absent" })));
  const noVotes = $derived(noVotesOf(manner, counts, rollNow));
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
  export const openPlacement = () => {
    if (!standing) return;
    // A kept draft belongs to the decision it was opened on: a vote on a replaced decision is not a draft for the new one.
    if (!openVote(`placement ${standing.id}`, "")) {
      placeQuestion = "";
      placeTo = "";
      placeResult = "";
    }
    placeTarget = {
      decision: Number(standing.id),
      revision: proposal.revision,
      expected: Number(proposal.placementHistory?.filter((e) => e.decision === standing!.id).at(-1)?.id ?? 0),
    };
    placeOpen = true;
  };
  export const openCorrection = (
    e: { id: string; tally?: StatusEntry["tally"]; roll?: StatusEntry["roll"]; corrections?: Correction[] },
    label: string,
  ) => {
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
  export const openReconsider = () => {
    recNote = "";
    reopenWhy = null;
    reopenShown = reopensAbove;
    recTarget = Number(standing?.id ?? 0);
    reconsiderOpen = true;
  };
  export const openAlternatives = () => {
    altPicked = [...proposal.alternatives];
    altOpen = true;
  };
  const submitAlternatives = (proposal: SnapProposal) => {
    altOpen = false;
    void act("Competing versions saved.", (post) =>
      post(`/api/proposal/${proposal.number}/alternatives`, { set: set.id, expectedRev: proposal.revision, alternatives: altPicked }),
    );
  };
  export const openHoldOver = () => {
    holdTo = "";
    holdNote = "";
    holdOpen = true;
  };
  export const openRelease = () => {
    relNote = "";
    releaseOpen = true;
  };
  let statusOpen = $state(false);
  // Open proposals this one clashes with: the decision is not blocked, but the chair should know (read only while the sheet is open: it merges pairs).
  const clashes = $derived(
    decisionOpen
      ? (conflictMap(set, proposal.id).get(proposal.id) ?? [])
          .map((id) => set.proposals.find((q) => q.id === id))
          .filter((q) => q !== undefined)
      : [],
  );
  let withdrawOpen = $state(false);
  let wdAction = $state<"withdraw" | "restore">("withdraw");
  let wdNote = $state(""); // why someone other than the author acts on their draft
  let releaseOpen = $state(false);
  let holdOpen = $state(false);
  // Folding rewrites the parent's wording, so it asks first and shows what moves (SPEC §5). Opened from the amendment or from the decision sheet.
  let foldOpen = $state(false);
  let foldId = $state("");
  let foldError = $state<string | null>(null);
  let foldNote = $state(""); // the page's toast sits behind the decision sheet
  const folding = $derived(set.proposals.find((q) => q.id === foldId));
  export const askFold = (child: SnapProposal) => {
    foldError = null;
    foldNote = "";
    foldId = child.id;
    foldOpen = true;
  };
  let reconsiderOpen = $state(false);
  /**
   * The opener was disabled while the write ran, so the dialog's own focus return found nothing: look it up fresh (the list re-rendered).
   * An unknown outcome leaves focus to the recovery notice; with no enabled opener it goes to the "Other actions" or "More actions" button, then the page.
   */
  const refocus = async (saved: boolean, action: "status" | "decision") => {
    keepStatusDraft = !saved;
    if ($writeRecovery !== null) return;
    await tick();
    const opener = [...document.querySelectorAll<HTMLButtonElement>(`main [data-action="${action}"]`)].find(
      (b) => b.offsetParent !== null && !b.disabled,
    );
    (
      opener ??
      [...document.querySelectorAll<HTMLElement>('main [data-menu="stage"], main [aria-label="More actions"]')].find(
        (b) => b.offsetParent !== null,
      ) ??
      document.querySelector<HTMLElement>("main")
    )?.focus();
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
        date: stDate.trim() || today(), // never left to the Worker's UTC day: that reads as tomorrow in the evening
        ...(stNote.trim() && { note: stNote.trim() }),
        ...(stBallot.trim() && { ballot: stBallot.trim() }),
        ...(tally && { tally }),
      }),
    ).then((saved) => refocus(saved, "status"));
  };

  const voteCount = () => voteCountOf(manner, counts, rollNow);
  const submitFold = async (child: SnapProposal) => {
    foldOpen = false;
    const ok = await act(`Folded into #${child.parentId}.`, (post) =>
      post(`/api/proposal/${child.number}/fold`, { set: set.id, expectedRev: child.revision, date: today() }),
    );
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
        date: stDate.trim() || today(), // never left to the Worker's UTC day: that reads as tomorrow in the evening
        ...(stNote.trim() && { note: stNote.trim() }),
        ...(stBallot.trim() && { ballot: stBallot.trim() }),
        ...count,
      }),
    ).then((saved) => refocus(saved, "decision"));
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
        date: stDate.trim() || today(), // never left to the Worker's UTC day: that reads as tomorrow in the evening
        ...(stNote.trim() && { note: stNote.trim() }),
        ...(stBallot.trim() && { ballot: stBallot.trim() }),
        ...voteCount(),
      }),
    ).then(async (saved) => {
      keptVote = saved ? null : `placement ${target.decision}`;
      // What the sheet was opened on moved: read the record again, so the next open binds what stands now.
      if (["stale-decision", "stale-placement", "not-decided", "not-in-package"].includes(lastRefusal() ?? "")) await reread();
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
        date: stDate.trim() || today(), // never left to the Worker's UTC day: that reads as tomorrow in the evening
        ...voteCount(),
      }),
    ).then((saved) => {
      keptVote = saved ? null : `correction ${target.id}`;
    });
  };

  const submitConsider = async (clicked: { number: number; revision: number }, note?: string) => {
    considerOpen = false;
    const reopens = reopenShown.map((x) => x.decision);
    const ok = await act("Marked under consideration.", (post) =>
      post("/api/status", {
        set: set.id,
        number: clicked.number,
        event: "consider",
        expectedRev: clicked.revision,
        date: today(),
        ...(note !== undefined && { note }),
        reopens,
      }),
    );
    if (ok) conNote = "";
    // A decision above landed, or was replaced, after this page was read: show the decisions it reopens now and ask again. Any other refusal keeps its own message.
    else if ((note === undefined && lastRefusal() === "parent-decided") || lastRefusal() === "reopen-changed") {
      const why = lastRefusal() === "reopen-changed" ? error : null;
      if (!(await reread())) return;
      error = null;
      reopenShown = reopensAbove;
      if (proposal.locked) error = "It is already under consideration or decided.";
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
    await act("Decision undone.", (post) =>
      post("/api/status", {
        set: set.id,
        number: proposal.number,
        event: "status",
        reconsidersEventId: target,
        date: today(),
        note: recNote.trim(),
        reopens,
      }),
    );
    if (lastRefusal() !== "reopen-changed") return;
    // Show the decisions that stand now for a fresh confirmation; the note is kept.
    const why = error;
    if (!(await reread())) return;
    error = null;
    if (!standing) {
      error = "Its decision no longer stands, so there is nothing to undo.";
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

  const submitRelease = (proposal: { number: number }) => {
    releaseOpen = false;
    void act("Returned to drafting.", (post) =>
      post("/api/status", { set: set.id, number: proposal.number, event: "return_to_drafting", date: today(), note: relNote.trim() }),
    );
  };

  const submitHoldOver = (proposal: { number: number }) => {
    holdOpen = false;
    void act("Held over.", (post) =>
      post(`/api/proposal/${proposal.number}/hold-over`, { set: set.id, to: holdTo, note: holdNote.trim(), date: today() }),
    );
  };

  /** True while any sheet this component owns is open (the screen reads it for its one gold button). */
  export const isOpen = () =>
    statusOpen ||
    decisionOpen ||
    foldOpen ||
    reconsiderOpen ||
    considerOpen ||
    withdrawOpen ||
    releaseOpen ||
    holdOpen ||
    altOpen ||
    placeOpen ||
    correctOpen;
  export const openWithdraw = (action: "withdraw" | "restore") => {
    wdAction = action;
    wdNote = "";
    withdrawOpen = true;
  };
  /** Mark under consideration: asks first when it reopens decisions above, otherwise writes at once. */
  export const consider = () => {
    reopenWhy = null;
    reopenShown = reopensAbove;
    if (reopenShown.length) considerOpen = true;
    else void submitConsider(proposal);
  };
</script>

{#snippet recordFields(dateLabel: string)}
  <label class="field">
    {dateLabel}
    <input
      class="input"
      type="date"
      min="2000-01-01"
      max={today()}
      aria-invalid={dateInvalid ? true : undefined}
      aria-describedby={dateInvalid ? "rec-date-error" : undefined}
      value={stDate}
      oninput={(e) => (stDate = e.currentTarget.value)}
    />{#if dateInvalid}<span class="error" id="rec-date-error" aria-hidden="true">{dateLabel} {dateProblem}.</span>{/if}
  </label>
  <label class="field">
    Note (optional) <input
      class="input"
      value={stNote}
      aria-describedby="rec-note-help"
      oninput={(e) => (stNote = e.currentTarget.value)}
    />
    <span class="help" id="rec-note-help" aria-hidden="true">
      Anything the record should keep: who moved it, conditions, how it was discussed.
    </span>
  </label>
  <label class="field">
    Ballot reference (optional) <input
      class="input"
      value={stBallot}
      aria-describedby="rec-ballot-help"
      oninput={(e) => (stBallot = e.currentTarget.value)}
    />
    <span class="help" id="rec-ballot-help" aria-hidden="true">
      A number or name that identifies a vote taken outside a meeting, such as an email ballot's number.
    </span>
  </label>
{/snippet}
{#snippet mannerFields()}
  {#if rollError}<p class="notice" role="alert">{rollError}</p>{/if}
  {#if noVotes}<p class="notice" role="alert">
      No votes are counted. Enter a count of yes, no and abstain, a roll call with at least one member present, or choose By consensus or
      Without objection.
    </p>{/if}
  {#if manner === "consensus"}
    <p class="help">The committee agreed. No count or roll call is recorded.</p>
  {:else if manner === ""}
    <p class="help">Choose how the committee decided. This stays off until you do.</p>
  {:else if manner === "tally"}
    <p class="help">
      A count needs yes and no, as whole numbers. Abstain left blank is 0. Otherwise choose By consensus, Roll call or Without objection.
    </p>
    {@render countFields()}
  {:else if manner === "roll"}
    <p class="help">A roll call records each member's vote by name. Leave anyone who was not there as Absent.</p>
    {#each rollPeople as person (person.id)}
      <label class="field">
        {person.name}
        <select
          class="input"
          value={rollVotes[person.id] ?? "absent"}
          oninput={(e) => (rollVotes = { ...rollVotes, [person.id]: e.currentTarget.value as Vote })}
        >
          <option value="yes">Yes</option>
          <option value="no">No</option>
          <option value="abstain">Abstain</option>
          <option value="absent">Absent</option>
        </select>
      </label>
    {/each}
    {@const t = rollTally(rollNow)}
    <p class="meta">Counted from the roll: {tallyWords(t)}.</p>
  {/if}
{/snippet}
{#snippet countFields()}
  <div class="trio" oninput={() => (countTouched = true)}>
    <label class="field">
      Yes votes <input
        class="input"
        id="count-yes"
        value={stYes}
        oninput={(e) => (stYes = e.currentTarget.value)}
        inputmode="numeric"
        size={3}
        aria-invalid={countErr.yes ? true : undefined}
        aria-describedby={countErr.yes ? "count-yes-error" : undefined}
      />{#if countErr.yes}<span class="error" id="count-yes-error" aria-hidden="true">{countErr.yes}</span>{/if}
    </label>
    <label class="field">
      No votes <input
        class="input"
        id="count-no"
        value={stNo}
        oninput={(e) => (stNo = e.currentTarget.value)}
        inputmode="numeric"
        size={3}
        aria-invalid={countErr.no ? true : undefined}
        aria-describedby={countErr.no ? "count-no-error" : undefined}
      />{#if countErr.no}<span class="error" id="count-no-error" aria-hidden="true">{countErr.no}</span>{/if}
    </label>
    <label class="field">
      Abstentions <input
        class="input"
        id="count-abs"
        value={stAbs}
        oninput={(e) => (stAbs = e.currentTarget.value)}
        inputmode="numeric"
        size={3}
        aria-invalid={countErr.abs ? true : undefined}
        aria-describedby={countErr.abs ? "count-abs-error" : undefined}
      />{#if countErr.abs}<span class="error" id="count-abs-error" aria-hidden="true">{countErr.abs}</span>{/if}
    </label>
  </div>
{/snippet}
<Sheet bind:open={statusOpen} title="Set status" footer={statusFooter}>
  <div class="fields">
    <ChoicePicker
      label="Status"
      searchLabel="Find a status"
      placeholder="Choose a status"
      value={statusId}
      options={eligible.map((s) => ({ value: s.id, label: s.label }))}
      nativeForShortList
      onChoose={(id) => (stId = id)}
    />
    <p class="help">
      It shows to the whole committee with your name in this proposal's history, and can be changed again. It only marks where this stands:
      the outcome, how it was decided and the wording decided are kept by Record the committee's decision.
    </p>
    {@render recordFields("Date")}
    {@render countFields()}
  </div>
</Sheet>
{#snippet statusFooter()}
  <button type="button" class="btn is-plain" onclick={() => (statusOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy || blocked || dateInvalid || !statusId || !!(countErr.yes || countErr.no || countErr.abs)}
    onclick={() => submitStatus(proposal)}
  >
    Set status
  </button>
{/snippet}
<Sheet bind:open={decisionOpen} title="Record the committee's decision" footer={decisionFooter}>
  <div class="fields">
    {#if clashes.length}<p class="notice" role="status">
        #{proposal.id} conflicts with {clashes.map((q) => `#${q.id} ${q.title}`).join("; ")}: both change the same words. You can still
        record this decision.
      </p>{/if}
    {#each guidance.filter((g) => !g.isDefault) as g (g.title)}{@render guide(g)}{/each}
    {#if defaults.length}
      <details>
        <summary class="meta">
          Robert's Rules {defaults.length > 1 ? "defaults" : "default"}: {defaults.map((g) => g.title.toLowerCase()).join(" and ")}
        </summary>
        <p class="help">
          Shown because this committee has no rule of its own. Robert's Rules of Order is a standard book of meeting procedure; follow it
          only if your bylaws adopt it.
        </p>
        {#each defaults as g (g.title)}{@render guide(g)}{/each}
      </details>
    {/if}
    <p class="help">
      The outcome is the one you record. A count does not decide it, and does not show that there was a quorum. Count the vote on the motion
      as it was put to the members: yes is for that motion, whichever way it is worded.
    </p>
    {#if foldError}<p class="notice" role="alert">{foldError}</p>{/if}
    <p class="meta" role="status">{foldNote}</p>
    {#if unfolded.length || undecidedChildren.length}
      <div>
        <p class="meta">Amendments not folded into #{proposal.id}. Its wording does not include them.</p>
        <ul>
          {#each [...unfolded, ...undecidedChildren] as c (c.id)}
            {@const ready = unfolded.includes(c)}
            <li>
              <a href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>#{c.id}</a>
              {c.title}
              <span class="meta" id={`fold-state-${c.number}`}>
                · {ready ? `${labelById(c.status)}, not folded` : "not decided, so it cannot be folded yet"}
              </span>
              {#if isChair && !proposal.minorityReport}<button
                  type="button"
                  class="btn is-plain"
                  aria-label={`Fold #${c.id}`}
                  aria-describedby={`fold-state-${c.number}`}
                  disabled={!ready || busy || blocked}
                  onclick={() => askFold(c)}
                >
                  Fold
                </button>{/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    <ChoicePicker
      label="Status"
      searchLabel="Find a status"
      placeholder="Choose a status"
      value={statusId}
      options={eligibleDecided.map((s) => ({ value: s.id, label: s.label }))}
      nativeForShortList
      onChoose={(id) => (stId = id)}
    />
    <p class="meta" aria-hidden="true">How it was decided</p>
    <Seg
      label="How it was decided"
      name="manner"
      bind:value={manner}
      options={[
        { value: "consensus", label: "By consensus" },
        { value: "tally", label: "Count" },
        ...(isChair ? [{ value: "roll" as const, label: "Roll call" }] : []),
        { value: "consent", label: "Without objection" },
      ]}
    />
    {@render mannerFields()}
    {@render recordFields("Date decided")}
    <label class="field">
      <span>
        <input
          type="checkbox"
          bind:this={amendedBox}
          checked={stAmended}
          aria-describedby="rec-amended-help"
          onchange={(e) => {
            stAmended = e.currentTarget.checked;
            amendedOk = false;
          }}
        /> As amended
      </span><span class="help" id="rec-amended-help" aria-hidden="true">
        Tick when the committee decided on the proposal with its amendments folded in, not as first written.
      </span>
    </label>
    {#if amendedUnconfirmed}
      <p class="notice">
        <span role="alert">
          No amendment has been folded into #{proposal.id}, so ticking this changes no wording. Keep it only if the amended wording is
          already there or was agreed outside the app.
        </span>
        <button
          type="button"
          class="btn"
          onclick={() => {
            amendedOk = true;
            amendedBox?.focus();
          }}
        >
          Keep As amended
        </button>
        <button
          type="button"
          class="btn is-plain"
          onclick={() => {
            stAmended = false;
            amendedBox?.focus();
          }}
        >
          Clear it
        </button>
      </p>
    {/if}
  </div>
</Sheet>
{#snippet decisionFooter()}
  <!-- The one reason the button is off, in the order the fields come, beside the button and named by it (the sheet scrolls, the fields may be out of sight). -->
  {@const why = !statusId
    ? "Choose a status."
    : !decisionOk
      ? manner === ""
        ? "Choose how it was decided."
        : noVotes
          ? "No votes are counted."
          : "Complete the vote count or roll call."
      : dateInvalid
        ? `Date decided ${dateProblem}.`
        : amendedUnconfirmed
          ? unfolded.length
            ? `Fold ${unfolded.map((c) => "#" + c.id).join(", ")} first, or keep As amended.`
            : "Keep or clear As amended."
          : ""}
  {#if why}<span class="meta" id="decision-why">{why}</span>{/if}
  <button type="button" class="btn is-plain" onclick={() => (decisionOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    aria-describedby={why ? "decision-why" : undefined}
    disabled={busy || blocked || dateInvalid || !statusId || !decisionOk || amendedUnconfirmed}
    onclick={() => submitDecision(proposal)}
  >
    Record decision
  </button>
{/snippet}
{#snippet guide(g: Guidance)}
  <p class="meta">
    <strong>{g.title}:</strong>
    {#if g.rule}{g.rule.label}{#if g.rule.detail}. {g.rule.detail}{/if}{#if g.rule.basis}{" "}({g.rule.basis}){/if}{:else}Rule not
      configured{/if}
  </p>
{/snippet}
<Sheet bind:open={foldOpen} title={folding ? `Fold #${folding.id} into #${folding.parentId}?` : "Fold"} footer={foldFooter} wide>
  {@const parent = folding && ownParent(set, folding)}
  {#if folding && parent}
    {@const moving = againstParentOf(set, folding, parent)}
    <p>
      This writes the wording below into #{parent.id} as a new revision and closes #{folding.id}. The earlier wording of #{parent.id} stays in
      the record.
    </p>
    {#if folding.behind}<p><BehindBadge onto={folding.behind.onto} result={folding.behind.result} /></p>{/if}
    {#each moving as d (d.def.id)}
      {#if moving.length > 1}<h3>{docTitle(set, d.def.id)}</h3>{/if}
      <Redline
        base={d.base}
        segments={d.result.segments}
        mode="changes-only"
        blanks={folding.blanks}
        picks={{}}
        onPick={() => {}}
        titles={{ [folding.id]: folding.title }}
        omitId={folding.id}
        proposalView={true}
        parentRelative={true}
      />
    {:else}
      <p class="meta">No wording differs from #{parent.id} as it is now.</p>
    {/each}
  {/if}
</Sheet>
{#snippet foldFooter()}
  <button type="button" class="btn is-plain" onclick={() => (foldOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy || blocked || !folding || !!ownParent(set, folding)?.minorityReport}
    onclick={() => void submitFold(folding!)}
  >
    Fold into #{folding?.parentId}
  </button>
{/snippet}
<Sheet bind:open={placeOpen} title="Record a placement vote" footer={placeFooter}>
  <div class="fields">
    <p class="help">
      A placement vote is a vote on where a recommended item sits in the report: the main report, the if-time-permits list, or out. Type the
      motion as the members voted on it and its count. Yes is for the motion, which may be to remove the item. State the result; it is not
      worked out from the count.
    </p>
    <label class="field">
      Question as put <input
        class="input"
        maxlength="500"
        value={placeQuestion}
        aria-describedby="place-question-help"
        oninput={(e) => (placeQuestion = e.currentTarget.value)}
      /><span class="help" id="place-question-help" aria-hidden="true">
        The motion in the words the members voted on, such as “Move #2 to the reserve list”.
      </span>
    </label>
    <p class="meta" aria-hidden="true">If it carried, the item goes to</p>
    <Seg
      label="If it carried, the item goes to"
      name="placement-to"
      bind:value={placeTo}
      options={[
        { value: "primary", label: "Main report" },
        { value: "reserve", label: "If time permits" },
        { value: "cut", label: "Removed from the report" },
      ]}
    />
    <p class="meta" aria-hidden="true">Result</p>
    <Seg
      label="Result"
      name="placement-result"
      bind:value={placeResult}
      options={[
        { value: "carried", label: "Carried" },
        { value: "lost", label: "Did not carry" },
      ]}
    />
    <Seg
      label="How it was decided"
      name="placement-manner"
      bind:value={manner}
      options={[
        { value: "consensus", label: "By consensus" },
        { value: "tally", label: "Count" },
        { value: "roll", label: "Roll call" },
        { value: "consent", label: "Without objection" },
      ]}
    />
    {@render mannerFields()}
    {@render recordFields("Date of the vote")}
  </div>
</Sheet>
{#snippet placeFooter()}
  <button type="button" class="btn is-plain" onclick={() => (placeOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy || blocked || dateInvalid || !placeQuestion.trim() || placeTo === "" || placeResult === "" || !decisionOk}
    onclick={() => submitPlacement(proposal)}
  >
    Record placement vote
  </button>
{/snippet}
<Sheet bind:open={correctOpen} title="Correct the count" footer={correctFooter}>
  <div class="fields">
    <p class="help">
      For a count or roll call that was copied wrongly. The original stays in the history. If the committee changed its decision, record
      that as new business instead.
    </p>
    {#if correcting}<p class="meta">{correcting.label}</p>{/if}
    {#if manner === "roll" && rollGone.length > 0}<p class="notice">
        Not on the committee's list now, so not in this roll: {rollGone.join(", ")}. A correction can name only current members.
      </p>{/if}
    <Seg
      label="Corrected record"
      name="correct-manner"
      bind:value={manner}
      options={[
        { value: "tally", label: "Count" },
        { value: "roll", label: "Roll call" },
      ]}
    />
    {@render mannerFields()}
    <label class="field">
      Reason <input class="input" maxlength="500" value={corrReason} oninput={(e) => (corrReason = e.currentTarget.value)} />
    </label>
    <label class="field">
      Source <input
        class="input"
        maxlength="200"
        value={corrSource}
        aria-describedby="corr-source-help"
        oninput={(e) => (corrSource = e.currentTarget.value)}
      />
      <span class="help" id="corr-source-help" aria-hidden="true">
        Where the right count is recorded, such as the minutes or a ballot sheet.
      </span>
    </label>
    <label class="field">
      Date of the correction <input
        class="input"
        type="date"
        min="2000-01-01"
        max={today()}
        aria-invalid={dateInvalid ? true : undefined}
        aria-describedby={dateInvalid ? "corr-date-error" : undefined}
        value={stDate}
        oninput={(e) => (stDate = e.currentTarget.value)}
      />{#if dateInvalid}<span class="error" id="corr-date-error" aria-hidden="true">Date of the correction {dateProblem}.</span>{/if}
    </label>
  </div>
</Sheet>
{#snippet correctFooter()}
  <button type="button" class="btn is-plain" onclick={() => (correctOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy ||
      blocked ||
      dateInvalid ||
      !corrReason.trim() ||
      !corrSource.trim() ||
      (manner !== "tally" && manner !== "roll") ||
      !decisionOk}
    onclick={() => submitCorrection(proposal)}
  >
    Correct the count
  </button>
{/snippet}
<Sheet bind:open={reconsiderOpen} title="Undo the decision on #{proposal.id}?" footer={reconsiderFooter}>
  {#if reopenWhy}<p class="notice" role="alert">{reopenWhy}</p>{/if}
  <p>
    The decision no longer stands, and the question is before the committee again on the wording as it stood before the vote. The proposal
    does not go back to draft: amend it, decide it again, or choose Return to drafting when the committee agrees to reopen the wording.
  </p>
  {#if reopenShown.length}<p>
      This also reopens the decision on {reopenShown.map((x) => `#${x.id}`).join(" and ")}, since the wording it amends changes too.
    </p>{/if}
  {@render drops([...ownDrops, ...aboveDrops])}
  <p class="help">Undo a decision only when the committee agrees to. Note how it agreed.</p>
  <label class="field">
    Note <input class="input" value={recNote} oninput={(e) => (recNote = e.currentTarget.value)} />
  </label>
</Sheet>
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
  {#each list as d (d.id)}<p role="note">
      Reopening #{d.id} drops {d.drops.join(", ")}. Record what still applies again after the new decision.
    </p>{/each}
{/snippet}
{#snippet considerFooter()}
  <button type="button" class="btn is-plain" onclick={() => (considerOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy || blocked || !conNote.trim()}
    onclick={() => void submitConsider(proposal, conNote.trim())}
  >
    Mark under consideration
  </button>
{/snippet}
{#snippet reconsiderFooter()}
  <button type="button" class="btn is-plain" onclick={() => (reconsiderOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy || blocked || !recNote.trim()}
    onclick={() => void submitReconsider(proposal)}
  >
    Undo this decision
  </button>
{/snippet}
<Sheet bind:open={withdrawOpen} title="{wdAction === 'restore' ? 'Restore' : 'Withdraw'} #{proposal.id}?" footer={withdrawFooter}>
  {#if wdAction === "withdraw"}<p>It stays in the record, marked withdrawn, and its amendments go with it.</p>
  {:else}<p>It returns to the list with the status and wording it had when it was withdrawn. Its history shows both steps.</p>{/if}
  {#if !isAuthor}
    <p class="help">Say why you are acting on someone else's draft.</p>
    <label class="field">
      Why <input class="input" value={wdNote} oninput={(e) => (wdNote = e.currentTarget.value)} />
    </label>
  {/if}
</Sheet>
{#snippet withdrawFooter()}
  <button type="button" class="btn is-plain" onclick={() => (withdrawOpen = false)}>
    {wdAction === "restore" ? "Cancel" : "Keep it"}
  </button>
  <button
    type="button"
    class={wdAction === "restore" ? "btn is-primary" : "btn is-danger"}
    disabled={busy || blocked || (!isAuthor && !wdNote.trim())}
    onclick={() => {
      withdrawOpen = false;
      void act(wdAction === "restore" ? "Restored." : "Withdrawn.", (post) =>
        post(`/api/proposal/${proposal.number}/withdraw`, {
          set: set.id,
          action: wdAction,
          expectedRev: proposal.revision,
          date: today(),
          ...(wdNote.trim() && { note: wdNote.trim() }),
        }),
      );
    }}
  >
    {wdAction === "restore" ? "Restore" : "Withdraw"} #{proposal.id}
  </button>
{/snippet}
<Sheet bind:open={releaseOpen} title="Return #{proposal.id} to drafting?" footer={releaseFooter}>
  <p>Its wording can change again. Record that the committee agreed to reopen the wording.</p>
  <label class="field">
    How the committee agreed <input
      class="input"
      value={relNote}
      oninput={(e) => (relNote = e.currentTarget.value)}
      placeholder="Agreed at the meeting"
    />
  </label>
</Sheet>
{#snippet releaseFooter()}
  <button type="button" class="btn is-plain" onclick={() => (releaseOpen = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || blocked || !relNote.trim()} onclick={() => submitRelease(proposal)}>
    Return to drafting
  </button>
{/snippet}

<Sheet bind:open={holdOpen} title="Hold #{proposal.id} over?" footer={holdFooter}>
  <p>The committee puts it off without deciding it. It stays open, and its history and the list show the date.</p>
  <label class="field">
    Held over to <input class="input" type="date" min={today()} value={holdTo} oninput={(e) => (holdTo = e.currentTarget.value)} />
  </label>
  <label class="field">
    Why <input
      class="input"
      maxlength="500"
      value={holdNote}
      oninput={(e) => (holdNote = e.currentTarget.value)}
      placeholder="Out of time at the meeting"
    />
  </label>
</Sheet>
{#snippet holdFooter()}
  <button type="button" class="btn is-plain" onclick={() => (holdOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy || blocked || !holdNote.trim() || !holdTo || holdTo < today()}
    onclick={() => submitHoldOver(proposal)}
  >
    Hold over
  </button>
{/snippet}

<Sheet bind:open={altOpen} title="Competing versions of #{proposal.id}" footer={altFooter}>
  <p>
    A competing version is a separate proposal the committee chooses between, one or the other. Amending changes a proposal's wording
    instead.
  </p>
  {#each set.proposals.filter((x) => x.id !== proposal.id && !x.parentId && (x.state === "open" || altPicked.includes(x.id))) as x (x.id)}
    <label class="field">
      <span>
        <input
          type="checkbox"
          checked={altPicked.includes(x.id)}
          onchange={(e) => (altPicked = e.currentTarget.checked ? [...altPicked, x.id] : altPicked.filter((a) => a !== x.id))}
        />
        #{x.id}
        {x.title}
      </span>
    </label>
  {/each}
</Sheet>
{#snippet altFooter()}
  <button type="button" class="btn is-plain" onclick={() => (altOpen = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || blocked} onclick={() => submitAlternatives(proposal)}>Save</button>
{/snippet}
