<script lang="ts">
  // Minority reports (SPEC §5; RONR 51:64-71): declare this proposal for a decided one, or sign it with an optional note: what you add or do
  // not agree with. The screen opens a sheet by name and reads `isOpen()` for its one-gold-button rule (DESIGN §3).
  import { tick } from "svelte";
  import type { WriteRequest } from "../../core/client";
  import { asksAdoption, standingDecision } from "../../core/decision";
  import { fmtDate } from "../../core/format";
  import { goesWithLine, lastTie } from "../../core/goesWith";
  import { declarable, declarablePick } from "../../core/minority";
  import { session } from "../../core/session";
  import { refreshSnapshot, writeRecovery } from "../../core/state";
  import type { SetSnapshot, SnapProposal } from "../../core/snapshot";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Sheet from "../Sheet.svelte";

  let {
    set,
    proposal,
    redacted,
    mySignature,
    signable,
    act,
    lastRefusal,
    busy,
    blocked,
    error = $bindable(),
  }: {
    set: SetSnapshot;
    proposal: SnapProposal;
    redacted: boolean;
    /** The signature the signed-in person already has on this report, if any. */
    mySignature: { note?: string } | undefined;
    /** The set's rule allows a report here and one is declared. */
    signable: boolean;
    act: (label: string, request: WriteRequest, confirmed?: () => void) => Promise<boolean>;
    /** The code of the last write the Worker refused. */
    lastRefusal: () => string | null;
    busy: boolean;
    blocked: boolean;
    error: string | null;
  } = $props();

  let declareOpen = $state(false);
  let signOpen = $state(false);
  let mrFor = $state("");
  let mrSeen = $state.raw<SnapProposal>();
  let mrNote = $state("");
  let seenNote: string | null = null;
  let mrOwner: string | undefined;
  /** What was typed in a form that was sent and not saved: the same person finds it when they open that form again. */
  let kept: { owner: string | undefined; number: number; action: "declare" | "sign"; note: string } | null = null;
  const keptFor = (action: "declare" | "sign") =>
    kept && mrOwner && kept.owner === mrOwner && kept.number === proposal.number && kept.action === action ? kept : null;

  export const isOpen = () => declareOpen || signOpen;

  const statusDef = (sid: string) => set.config.statuses.find((x) => x.id === sid);
  const forChoices = $derived(declarable(set, proposal));
  const decisionChoices = $derived(
    forChoices.map((choice) => {
      const date = standingDecision(set, choice)?.date;
      return {
        value: choice.id,
        label: choice.id === proposal.id ? "The committee's decision on this proposal" : `#${choice.id} ${choice.title}`,
        detail: [statusDef(choice.status)?.label, date && fmtDate(date), choice.author].filter(Boolean).join(" · "),
      };
    }),
  );
  // What the person read when they opened the form: a change underneath means they must read again.
  const mrChanged = $derived(
    !mrSeen ||
      mrSeen.number !== proposal.number ||
      mrSeen.revision !== proposal.revision ||
      mrSeen.minorityReport?.for !== proposal.minorityReport?.for,
  );

  /** Why a declaration was refused because what it goes with changed, said on the sheet that stays open with what was typed. */
  let tieProblem = $state<string | null>(null);
  let declaring = $state(false); // until a refusal has been read out: the record is read again after the answer, and the write is over by then
  let tieNote = $state<HTMLElement>();
  export const openDeclare = (target = declarablePick(set, proposal)) => {
    tieProblem = null;
    mrSeen = proposal;
    mrOwner = session.get()?.activityOwner;
    mrFor = target;
    mrNote = keptFor("declare")?.note ?? "";
    declareOpen = true;
  };
  export const openSign = () => {
    mrSeen = proposal;
    mrOwner = session.get()?.activityOwner;
    mrNote = keptFor("sign")?.note ?? mySignature?.note ?? "";
    seenNote = mySignature?.note ?? null;
    signOpen = true;
  };

  const submit = async (action: "declare" | "sign") => {
    const seen = mrSeen;
    const target = action === "declare" ? mrFor : seen?.minorityReport?.for;
    if (mrChanged || !seen || !target) return;
    const note = mrNote.trim();
    const typed = { owner: mrOwner, number: seen.number, action, note: mrNote };
    // Declaring takes it out of its group (SPEC §5), so the Worker is told which change of the group the sheet was drawn from.
    const body = {
      set: set.id,
      action,
      for: target,
      rev: seen.revision,
      ...(note && { note }),
      // The note as read when the form opened: one changed meanwhile (another tab) is refused, not overwritten.
      ...(action === "sign" && { was: seenNote }),
      ...(action === "declare" && { seen: lastTie(proposal) }),
    };
    // A declaration can be refused because what it goes with changed, tied meanwhile included, and the sheet is then needed again: it
    // stays until the answer. A signature's sheet goes at the press.
    tieProblem = null;
    signOpen = false;
    const declared = target === seen.id ? "Minority report declared." : `Minority report for #${target} declared.`;
    const saved = await act(
      action === "declare" ? declared : mySignature !== undefined ? "Note saved." : "Your name is added.",
      (post) => post(`/api/proposal/${seen.number}/minority-report`, body),
      // Closed before the record is read again, or the sheet would say its own write had changed the proposal.
      () => (declareOpen = false),
    );
    kept = saved ? null : typed;
    if (action === "sign" || !declareOpen) return;
    if ($writeRecovery !== null || lastRefusal() !== "tie-changed") {
      declareOpen = false; // any other answer is said by the screen under the sheet
      return;
    }
    try {
      await refreshSnapshot();
    } catch {
      error = "The record could not be read again. Reload the page before trying again.";
    }
    await tick();
    if (!declareOpen) return; // closed meanwhile: the page keeps the refusal
    tieProblem = error;
    error = null;
    await tick();
    tieNote?.focus();
  };
  const declare = async () => {
    declaring = true;
    try {
      await submit("declare");
    } finally {
      declaring = false;
    }
  };
</script>

<Sheet bind:open={declareOpen} title="Declare #{proposal.id} a minority report" footer={declareFooter}>
  {#if tieProblem}<p class="notice" role="alert" tabindex="-1" bind:this={tieNote}>{tieProblem}</p>{/if}
  {#if mrChanged}<p class="notice" role="status">The wording changed. Close this form and read the proposal again.</p>{/if}
  {#if !redacted && proposal.author}<p>{proposal.author} wrote #{proposal.id}.</p>{/if}
  <p>
    A minority report gives the views, in their own names, of committee members who do not concur with the committee's decision on a
    proposal. The proposal's text is the dissent statement. You sign first and others may add their names. You can withdraw your declaration
    only while no one else's signature is on it. If someone else wrote this proposal, they can withdraw the declaration and remove all
    signatures.
  </p>
  <div class="fields">
    <ChoicePicker
      label="Decision answered"
      searchLabel="Find a proposal"
      value={mrFor}
      options={decisionChoices}
      placeholder="Choose a decision"
      onChoose={(id) => (mrFor = id)}
    />
    <label class="field">
      Anything you want to add, or do not agree with (optional, printed beside your name) <input
        class="input"
        maxlength="500"
        value={mrNote}
        oninput={(e) => (mrNote = e.currentTarget.value)}
      />
    </label>
    {#if redacted}<p class="help">Names are hidden on this site, but a name or email address you type here stays visible.</p>{/if}
    {#if proposal.goesWith}<p class="help is-state">
        Declaring takes #{proposal.id} out of its group: it will no longer go with {goesWithLine(proposal)}.
      </p>{/if}
  </div>
</Sheet>
{#snippet declareFooter()}
  <button type="button" class="btn is-plain" onclick={() => (declareOpen = false)}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy ||
      declaring ||
      blocked ||
      mrChanged ||
      statusDef(proposal.status)?.in_package === true ||
      !forChoices.some((choice) => choice.id === mrFor)}
    onclick={() => void declare()}
  >
    Declare
  </button>
{/snippet}
<Sheet
  bind:open={signOpen}
  title={mySignature !== undefined
    ? "Change my note"
    : mrSeen && asksAdoption(mrSeen)
      ? "Add your name to the minority report"
      : `Add your name to the minority report on #${mrSeen?.minorityReport?.for ?? ""}`}
  footer={signFooter}
>
  {#if mrChanged}<p class="notice" role="status">The report changed. Close this form and read it again.</p>{/if}
  <p>You sign in your own name. Anyone who agrees with most of it may sign, and add a note of their own.</p>
  {#if redacted}<p class="help">
      Names are hidden on this site, so your earlier note cannot be shown here. If you have signed already, signing again replaces your note
      with what you write below, or removes it if you leave this empty.
    </p>{/if}
  <label class="field">
    Anything you want to add, or do not agree with (optional, printed beside your name) <input
      class="input"
      maxlength="500"
      value={mrNote}
      oninput={(e) => (mrNote = e.currentTarget.value)}
    />
  </label>
  {#if redacted}<p class="help">Names are hidden on this site, but a name or email address you type here stays visible.</p>{/if}
</Sheet>
{#snippet signFooter()}
  <button type="button" class="btn is-plain" onclick={() => (signOpen = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || blocked || mrChanged || !signable} onclick={() => void submit("sign")}>
    {mySignature !== undefined ? "Save" : "Add my name"}
  </button>
{/snippet}
