<script lang="ts">
  // The sheets that write a status that decides nothing, a placement vote, a placement vote's corrected count, competing versions and a
  // withdrawal on one proposal (SPEC §5); the committee's decision is recorded in NoteChair.svelte. The screen opens one by name through
  // the exports below and reads `isOpen()` for its one-gold-button rule (DESIGN §3); every write goes through the screen's `act`, so its
  // busy, error and recovery handling stay in one place.
  import { tick, untrack } from "svelte";
  import { loadRoster, refusalText, type Person, type WriteRequest } from "../../core/client";
  import { countOf, otherSide, rollTally, standingDecision, tallyWords } from "../../core/decision";
  import { loadSuggestionActivity } from "../../core/passageClient";
  import { markOwnActivity } from "../../core/proposalActivity";
  import { goesWith, withdrawWarning } from "../../core/waiting";
  import { session } from "../../core/session";
  import { refreshSnapshot, writeRecovery } from "../../core/state";
  import { competingChoices, eligibleStatuses, parentIncludes } from "../../core/proposalView";
  import { countOk as countOkOf, countReason, noVotes as noVotesOf, voteCount as voteCountOf, dateProblem } from "../../core/voteForm";
  import type { Correction, Placement, SetSnapshot, SnapProposal, StatusEntry } from "../../core/snapshot";
  import ChoicePicker from "../ChoicePicker.svelte";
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
    act: (label: string, request: WriteRequest, confirmed?: () => void) => Promise<boolean>;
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
  // What the Worker accepts too, so a date it would refuse is never sent: it names the field here instead of closing the sheet on a bare refusal.
  const dateError = $derived(stDate === "" ? null : dateProblem(stDate, today()));
  const dateInvalid = $derived(dateError !== null);
  let altPicked = $state<string[]>([]);
  let altOpen = $state(false);
  let altRev = 0; // the revision the ticks were read from: a change made since refuses the save
  let altProblem = $state<string | null>(null); // why the last save was refused, said on the sheet that keeps the ticks
  let altSaving = $state(false); // until a refusal has been read out: a second press before that would send ticks nobody checked
  let altNote = $state<HTMLElement>();
  // The manner of a placement vote, and the roll call from the roster (SPEC §5).
  type Vote = "yes" | "no" | "abstain" | "absent";
  // Empty until chosen: the record holds how the committee actually decided, so nothing is preselected (SPEC §5).
  let manner = $state<"" | "consensus" | "tally" | "roll" | "consent">("");
  let rollPeople = $state<Person[]>([]);
  let rollVotes = $state<Record<number, Vote>>({});
  let rollError = $state<string | null>(null);
  let rollSet = "";
  // A placement vote and a count correction (SPEC §5): the chair records them; they share the record, count and roll fields.
  let placeOpen = $state(false);
  let placeQuestion = $state("");
  let placeTo = $state<Placement | "">(""); // no default: where the motion moves the item is what was moved, never assumed
  let placeResult = $state<"carried" | "lost" | "">("");
  // What the placement sheet was opened on: the vote applies to that decision, wording and placement history, or is refused (SPEC §5).
  let placeTarget = { decision: 0, revision: 0, expected: 0 };
  let correctOpen = $state(false);
  let correcting = $state<{ id: string; label: string; expected: number; was: Parameters<typeof otherSide>[0] } | null>(null);
  let corrReason = $state("");
  let corrSource = $state("");
  // A refusal keeps the sheet's draft for the next open of the same sheet (and, for a correction, the same record).
  let keptVote: string | null = null;
  // A correction of a roll call starts from the roll as recorded, matched to the roster by name once it is read.
  let rollSeed = $state(new Map<string, "yes" | "no" | "abstain" | "absent">());
  const role = $derived($session?.roles[set.id]);
  const eligible = $derived(eligibleStatuses(set, proposal, role).eligible);
  const standing = $derived(standingDecision(set, proposal));
  const statusId = $derived(
    stId === null ? (eligible.find((s) => s.id === proposal.status) ?? eligible[0])?.id : eligible.find((s) => s.id === stId)?.id,
  );
  // Reset on open, not on close: the submit closes the sheet before its write reads these fields.
  // A refusal keeps the draft for the next open, as the rest of this screen does.
  let keepStatusDraft = false;
  export const openStatus = () => {
    if (!keepStatusDraft) {
      stId = null;
      stNote = stBallot = stYes = stNo = stAbs = "";
      stDate = today();
      countTouched = false;
    }
    keepStatusDraft = false;
    keptVote = null; // the sheets share their fields: a kept placement or correction draft is gone once these are reset
    statusOpen = true;
  };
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
  // A vote records how it was decided: a count needs yes and no; abstain left blank is 0.
  const counts = $derived({ yes: stYes, no: stNo, abs: stAbs });
  const countErr = $derived({
    yes: countReason(stYes, placeOpen || correctOpen, countTouched),
    no: countReason(stNo, placeOpen || correctOpen, countTouched),
    abs: countReason(stAbs, false, countTouched),
  });
  const countOk = $derived(countOkOf(counts));
  // Names a recorded roll holds that the roster no longer has: a correction can name only current members (the Worker checks it).
  const rollGone = $derived(
    correctOpen && rollPeople.length > 0 ? [...rollSeed.keys()].filter((name) => !rollPeople.some((x) => x.name === name)) : [],
  );
  const rollNow = $derived(rollPeople.map((x) => ({ member: x.name, vote: rollVotes[x.id] ?? "absent" })));
  const noVotes = $derived(noVotesOf(manner, counts, rollNow));
  // The typed count turns the result round from the one recorded: the warning is up, and the next press sends it (SPEC §5).
  let crossing = $state(false);
  let crossingNote = $state<HTMLElement>();
  const typedCount = $derived(JSON.stringify(voteCountOf(manner, counts, rollNow)));
  $effect(() => {
    void [typedCount, correcting];
    untrack(() => (crossing = false));
  });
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
    keepStatusDraft = false; // a kept status draft is gone once the shared fields are reset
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
    correcting = { id: e.id, label, expected: Number(e.corrections?.at(-1)?.id ?? 0), was: e };
    correctOpen = true;
  };
  export const openAlternatives = () => {
    altPicked = [...proposal.alternatives];
    altRev = proposal.revision;
    altProblem = null;
    altOpen = true;
  };
  const submitAlternatives = async () => {
    altSaving = true;
    try {
      await saveAlternatives();
    } finally {
      altSaving = false;
    }
  };
  const saveAlternatives = async () => {
    altProblem = null;
    // Read now: the write waits its turn, and what it sends must be what was on the sheet at the press.
    const body = { set: set.id, expectedRev: altRev, alternatives: altPicked };
    const saved = await act("Competing versions saved.", (post) => post(`/api/proposal/${proposal.number}/alternatives`, body));
    // An unknown result is settled by the page's own "Check the record", which an open sheet would cover.
    if (saved || $writeRecovery !== null) altOpen = false;
    if (!altOpen) return;
    if (lastRefusal() === "stale-revision" && (await reread())) {
      altRev = proposal.revision;
      const now = proposal.alternatives.map((id) => `#${id}`).join(", ") || "none";
      altProblem = `Someone changed #${proposal.id} since you opened this. Your ticks are kept. Recorded now: ${now}. Check your ticks, then save again.`;
    } else altProblem = error;
    if (!altOpen) return; // closed meanwhile: the page keeps the refusal
    error = null;
    await tick();
    altNote?.focus();
  };
  let statusOpen = $state(false);
  let withdrawOpen = $state(false);
  let wdAction = $state<"withdraw" | "restore">("withdraw");
  let wdRev = 0; // the revision the person was looking at when the sheet opened
  let wdKept: "withdraw" | "restore" | null = null; // a refused sheet's reason is there again when the same sheet is reopened
  let wdNote = $state(""); // why someone other than the author acts on their draft
  const wdTakes = $derived(withdrawOpen && wdAction === "withdraw" ? goesWith(set, proposal) : []);
  let wdReplacedBy = $state(""); // kept with the reason
  /** What may be named as the replacement: open proposals, and an amendment's siblings, that do not go with this one. */
  const wdReplacements = $derived(
    set.proposals.filter(
      (q) =>
        q.state === "open" &&
        q.id !== proposal.id &&
        (q.parentId === undefined || q.parentId === proposal.parentId) &&
        !wdTakes.some((c) => c.id === q.id),
    ),
  );
  /** The one chosen, while it can still be named. */
  const wdReplacement = $derived(wdReplacements.some((q) => q.id === wdReplacedBy) ? wdReplacedBy : "");
  /** Open suggestions that go too; undefined while they are being read, null when they could not be. */
  let wdSuggestions = $state<number | null | undefined>();
  async function countSuggestions() {
    const [setId, number] = [set.id, proposal.number];
    wdSuggestions = undefined;
    let count: number | null = null;
    try {
      const rows = await loadSuggestionActivity(
        setId,
        [number, ...goesWith(set, proposal).map((c) => c.number)],
        AbortSignal.timeout(15000),
      );
      if (rows) count = [...rows.values()].flat().filter((s) => s.open).length;
    } catch {
      /* Said on the sheet. */
    }
    if (proposal.number === number) wdSuggestions = count;
  }
  /**
   * The opener was disabled while the write ran, so the dialog's own focus return found nothing: look it up fresh (the list re-rendered).
   * An unknown outcome leaves focus to the recovery notice; with no enabled opener it goes to the "More actions" button, then the page.
   */
  const refocus = async (saved: boolean) => {
    keepStatusDraft = !saved;
    if ($writeRecovery !== null) return;
    await tick();
    const opener = [...document.querySelectorAll<HTMLButtonElement>('main [data-action="status"]')].find(
      (b) => b.offsetParent !== null && !b.disabled,
    );
    (
      opener ??
      [...document.querySelectorAll<HTMLElement>('main [aria-label="More actions"]')].find((b) => b.offsetParent !== null) ??
      document.querySelector<HTMLElement>("main")
    )?.focus();
  };
  const submitStatus = (proposal: { number: number; revision: number; status: string }) => {
    const status = statusId;
    const was = proposal.status;
    if (!status) return;
    statusOpen = false;
    const tally =
      stYes.trim() !== "" || stNo.trim() !== "" || stAbs.trim() !== ""
        ? { yes: Number(stYes) || 0, no: Number(stNo) || 0, abstain: Number(stAbs) || 0 }
        : undefined;
    void act(
      "Status recorded.",
      (post) =>
        post("/api/status", {
          set: set.id,
          number: proposal.number,
          event: "status",
          status,
          date: stDate.trim() || today(), // never left to the Worker's UTC day: that reads as tomorrow in the evening
          ...(stNote.trim() && { note: stNote.trim() }),
          ...(stBallot.trim() && { ballot: stBallot.trim() }),
          ...(tally && { tally }),
        }),
      () => void markOwnActivity(set.id, proposal.number, "status", status, was),
    ).then((saved) => refocus(saved));
  };

  const voteCount = () => voteCountOf(manner, counts, rollNow);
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
      if (["stale-decision", "stale-revision", "stale-placement", "not-decided", "not-in-package"].includes(lastRefusal() ?? ""))
        await reread();
    });
  };
  const submitCorrection = (proposal: SnapProposal) => {
    const target = correcting!;
    const count = voteCount();
    if (!crossing && otherSide(target.was, "roll" in count ? rollTally(count.roll!) : count.tally!)) {
      crossing = true;
      void tick().then(() => crossingNote?.focus());
      return;
    }
    correctOpen = false;
    void act(`Count on #${proposal.id} corrected. The placement is unchanged.`, (post) =>
      post(`/api/proposal/${proposal.number}/correction`, {
        set: set.id,
        corrects: Number(target.id),
        expected: target.expected,
        reason: corrReason.trim(),
        source: corrSource.trim(),
        date: stDate.trim() || today(), // never left to the Worker's UTC day: that reads as tomorrow in the evening
        ...count,
      }),
    ).then(async (saved) => {
      keptVote = saved ? null : `correction ${target.id}`;
      // Someone else's correction came first: read it, so the next open compares with the count that stands.
      if (["stale-correction", "count-unchanged"].includes(lastRefusal() ?? "")) await reread();
    });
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

  /** True while any sheet this component owns is open (the screen reads it for its one gold button). */
  export const isOpen = () => statusOpen || withdrawOpen || altOpen || placeOpen || correctOpen;
  export const openWithdraw = (action: "withdraw" | "restore") => {
    wdAction = action;
    if (wdKept !== action) wdNote = wdReplacedBy = "";
    wdKept = null;
    wdRev = proposal.revision;
    withdrawOpen = true;
    if (action === "withdraw") void countSuggestions();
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
    />{#if dateInvalid}<span class="error" id="rec-date-error" aria-hidden="true">{dateLabel} {dateError}.</span>{/if}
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
    <p class="help">Leave anyone who was not there as Absent.</p>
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
      the committee's result is recorded under Stage and decision, with how it was decided and the wording decided.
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
<Sheet bind:open={placeOpen} title="Record a placement vote" footer={placeFooter}>
  <div class="fields">
    <p class="help">
      Type the motion as the members voted on it and its count. Yes is for the motion, which may be to remove the item. State the result; it
      is not worked out from the count.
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
      />{#if dateInvalid}<span class="error" id="corr-date-error" aria-hidden="true">Date of the correction {dateError}.</span>{/if}
    </label>
    {#if crossing}<p class="notice" role="alert" tabindex="-1" bind:this={crossingNote}>
        This count gives the opposite result to the one recorded. Correcting the count leaves the placement as it is. If the placement is
        wrong, record a new placement vote.
      </p>{/if}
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
    onclick={(e) => e.detail < 2 && submitCorrection(proposal)}
  >
    {crossing ? "Correct the count anyway" : "Correct the count"}
  </button>
{/snippet}
<Sheet bind:open={withdrawOpen} title="{wdAction === 'restore' ? 'Restore' : 'Withdraw'} #{proposal.id}?" footer={withdrawFooter}>
  {#if wdAction === "withdraw"}
    {@const warning = withdrawWarning(
      proposal.id,
      wdTakes.map((c) => c.id),
      wdSuggestions ?? 0,
    )}
    <p>It stays in the record, marked withdrawn. You can restore it later in this cycle.</p>
    {@const holder = parentIncludes(set, proposal)}
    {#if holder}<p class="notice">#{holder} already includes this wording; withdrawing does not take it out.</p>{/if}
    {#if warning}<p class="notice">{warning}</p>{/if}
    {#if wdSuggestions === undefined}<p class="meta">Checking for suggested wording…</p>{/if}
    {#if wdSuggestions === null}<p class="meta">Couldn’t check for suggested wording.</p>{/if}
  {:else}<p>It returns to the list with the status and wording it had when it was withdrawn. Its history shows both steps.</p>{/if}
  {#if !isAuthor}
    <p class="help">Say why you are acting on someone else's draft.</p>
    <label class="field">
      Why <input class="input" value={wdNote} oninput={(e) => (wdNote = e.currentTarget.value)} />
    </label>
  {/if}
  {#if wdAction === "withdraw" && wdReplacements.length}
    <ChoicePicker
      label="Replaced by (optional)"
      searchLabel="Search proposals"
      value={wdReplacement}
      options={[
        { value: "", label: "None", pinned: true },
        ...wdReplacements.map((q) => ({ value: q.id, label: `#${q.id} ${q.title}`, detail: q.author })),
      ]}
      onChoose={(id) => (wdReplacedBy = id)}
    />
  {/if}
  {#if wdAction === "withdraw" && wdReplacedBy && !wdReplacement}
    <p class="help" role="status">#{wdReplacedBy} can no longer be named as the replacement.</p>
  {/if}
</Sheet>
{#snippet withdrawFooter()}
  <button type="button" class="btn is-plain" onclick={() => (withdrawOpen = false)}>
    {wdAction === "restore" ? "Cancel" : "Keep it"}
  </button>
  <button
    type="button"
    class={wdAction === "restore" ? "btn is-primary" : "btn is-danger"}
    disabled={busy || blocked || (!isAuthor && !wdNote.trim()) || (wdAction === "withdraw" && wdSuggestions === undefined)}
    onclick={() => {
      const replacedBy = wdAction === "withdraw" && wdReplacement;
      withdrawOpen = false;
      void act(wdAction === "restore" ? "Restored." : "Withdrawn.", (post) =>
        post(`/api/proposal/${proposal.number}/withdraw`, {
          set: set.id,
          action: wdAction,
          expectedRev: wdRev,
          date: today(),
          ...(wdNote.trim() && { note: wdNote.trim() }),
          ...(replacedBy && { replacedBy }),
        }),
      ).then(async (saved) => {
        wdKept = saved ? null : wdAction;
        if (lastRefusal() === "stale-revision") await reread();
        await tick();
        // The button that opened this can leave with the redraw (More goes when one action is left).
        if (document.activeElement === document.body) document.querySelector<HTMLElement>("main")?.focus();
      });
    }}
  >
    {wdAction === "restore" ? "Restore" : "Withdraw"} #{proposal.id}
  </button>
{/snippet}
<Sheet bind:open={altOpen} title="Competing versions of #{proposal.id}" footer={altFooter}>
  {#if altProblem}<p class="notice" role="alert" tabindex="-1" bind:this={altNote}>{altProblem}</p>{/if}
  <p class="help">Each of these is a separate proposal for the same place in the text. To change a proposal's wording, amend it.</p>
  {#each competingChoices(set, proposal, [...proposal.alternatives, ...altPicked]) as x (x.id)}
    <label class="tick-row">
      <input
        class="check"
        type="checkbox"
        checked={altPicked.includes(x.id)}
        onchange={(e) => (altPicked = e.currentTarget.checked ? [...altPicked, x.id] : altPicked.filter((a) => a !== x.id))}
      />
      <span>#{x.id} {x.title}</span>
    </label>
  {/each}
</Sheet>
{#snippet altFooter()}
  <button type="button" class="btn is-plain" onclick={() => (altOpen = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || blocked || altSaving} onclick={() => void submitAlternatives()}>
    Save
  </button>
{/snippet}
