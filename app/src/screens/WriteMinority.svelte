<script lang="ts">
  // Write a minority report on a decided proposal (SPEC §5): one that asks for no change is filed and declared here; other wording goes
  // through the editor, and asking for the proposal itself through the declare sheet.
  import { untrack } from "svelte";
  import { refusalText, saveWrite, type WriteRequest } from "../../core/client";
  import { standingDecision } from "../../core/decision";
  import { PROPOSAL_LIMITS } from "../../core/edit/draft";
  import { reasonLabel } from "../../core/edit/inline";
  import { refiledSeeds } from "../../core/edit/selection";
  import { answerable, declaredAgainst } from "../../core/minority";
  import { missingRequiredHeadings } from "../../core/report";
  import { hashFor } from "../../core/route";
  import { session, sessionEpoch } from "../../core/session";
  import type { SetSnapshot, SnapProposal } from "../../core/snapshot";
  import { commentRev, snapshot, writeRecovery } from "../../core/state";
  import ChoicePicker from "../ChoicePicker.svelte";
  import RecoveryBar from "../RecoveryBar.svelte";
  import Sheet from "../Sheet.svelte";
  import Chooser from "./Chooser.svelte";
  import DecidedWording from "./DecidedWording.svelte";
  import Editor, { justFiled, type EditOpen } from "./Editor.svelte";
  import MinoritySheets from "./MinoritySheets.svelte";

  let { set, target, onClose }: { set: SetSnapshot; target?: SnapProposal; onClose: () => void } = $props();

  const uid = $props.id();
  let open = $state(true);
  let step = $state<"ask" | "place" | "edit" | "adopt">("ask");
  let chosen = $state(untrack(() => target?.id ?? ""));
  let asks = $state<"keep" | "other" | "adopt">("keep");
  let typedTitle = $state<string>();
  let texts = $state<Record<string, string>>({});
  let edit = $state.raw<EditOpen | null>(null);
  let declareSheet = $state<ReturnType<typeof MinoritySheets>>();
  let busy = $state(false);
  let tried = $state(false);
  let error = $state<string | null>(null);
  let finished = false;
  // One key for this report: filing again after an unknown answer returns the first filing. The words stay as sent until it is confirmed: a
  // refusal in between can come before the Worker looks for that filing.
  const filingKey = crypto.randomUUID();
  let unsure = $state(false);
  const started = sessionEpoch();

  const choices = $derived(answerable(set));
  const about = $derived(choices.find((p) => p.id === chosen));
  const answered = $derived(about ? declaredAgainst(set, about) : []);
  const decision = $derived(about ? standingDecision(set, about) : null);
  const notRecommended = $derived(!!about && set.config.statuses.find((s) => s.id === about.status)?.in_package !== true);
  const mayAdopt = $derived(notRecommended && answered.length === 0);
  const title = $derived(typedTitle ?? (chosen ? `Minority report on #${chosen}` : ""));
  const headings = $derived(set.config.template.map((t) => t.heading));
  const sections = $derived(headings.map((heading) => ({ heading, text: (texts[heading] ?? "").trim() })).filter((s) => s.text));
  const missing = $derived(missingRequiredHeadings(set.config.template, sections));
  const typed = $derived(typedTitle !== undefined || Object.values(texts).some((t) => t.trim()));
  const away = $derived($session === null); // filed now, it would go to whoever is signed in at Access
  const blocked = $derived(busy || away || $writeRecovery !== null);

  const mayClose = () =>
    !busy &&
    (unsure
      ? window.confirm("This report may have been filed. Close this form and look for it in the list?")
      : !typed || window.confirm("Discard what you wrote?"));
  const finish = () => {
    if (finished) return;
    finished = true;
    onClose();
  };
  // What one person typed is not left on screen for the next: a sign-out or another person closes the form. A session check that failed or
  // ran out leaves it, but nothing is filed until the same person is back. The words are not stored: a lost record or a reload drops them. A sign-out with no session held is told by the forms' own store (forgetRecord).
  $effect(() => {
    void $session;
    void $commentRev;
    if (sessionEpoch() !== started) finish();
  });
  $effect(() => {
    if (step === "ask" && !open) finish();
    // The proposal asked for can no longer be answered, and its sheet went with it: the form comes back and says so.
    if (step === "adopt" && !about && !busy) {
      step = "ask";
      open = true;
    }
    if (step === "adopt" && declareSheet && !declareSheet.isOpen() && !busy) {
      if (error === null) finish();
      else {
        step = "ask";
        open = true;
      }
    }
  });
  $effect(() => {
    if (asks === "adopt" && !mayAdopt) asks = "keep";
  });

  let lastRefusal: string | null = null; // the declare sheet answers a changed group itself
  const act = async (label: string, request: WriteRequest, confirmed?: () => void, filing = false): Promise<boolean> => {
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
          error = refusalText(out.refusal);
          if (out.refusal.error === "signed-out") session.set(null);
          return false;
        case "uncertain":
          if (filing) unsure = true;
          error = "The result could not be confirmed. Check the record before trying again.";
          return false;
        default: {
          const id = filing ? String(out.data["id"]) : chosen;
          const to = hashFor({ kind: "proposal", set: set.id, id });
          justFiled.set({ hash: to, ...(!filing && { text: label }) }); // the proposal page says it: from Reports, this screen is left
          finish();
          window.location.hash = to;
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

  const file = () => {
    tried = true;
    const first = missing[0];
    if (first !== undefined) {
      document.getElementById(`${uid}-${headings.indexOf(first)}`)?.focus();
      return;
    }
    if (!about || !title.trim()) return;
    void act(
      "",
      (post) => post("/api/propose", { set: set.id, title: title.trim(), sections, changes: [], minorityFor: about.id, filingKey }),
      undefined,
      true,
    );
  };
  const adoptedText = (docId: string) => set.documents.find((d) => d.id === docId)?.base.text ?? "";
  const carryOn = () => {
    if (!about) return;
    if (typed && !window.confirm("Discard what you wrote?")) return;
    if (asks === "adopt") {
      step = "adopt";
      open = false;
      declareSheet?.openDeclare(about.id);
      return;
    }
    // The places it changes, as adopted; what it adds has no adopted words, so that opens on its own.
    const passages = set.documents.flatMap((d) =>
      refiledSeeds(set, about, d.id).map(({ text, ...seed }) => (seed.start === seed.end ? { ...seed, text } : seed)),
    ) as EditOpen["passages"];
    if (passages.length) edit = { passages };
    step = passages.length ? "edit" : "place";
    open = false;
  };
</script>

<Sheet bind:open title="Write a minority report" beforeClose={mayClose} {footer}>
  <RecoveryBar />
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  {#if away}<p class="notice" role="status">
      Your session ended. Sign in again in another tab, then return here. What you wrote stays while this form is open.
    </p>{/if}
  {#if chosen && !about}<p class="notice" role="status">
      {set.proposals.find((p) => p.id === chosen)?.minorityReport
        ? `#${chosen} is now a minority report itself.`
        : `#${chosen} no longer has a decision to answer.`}
    </p>{/if}
  <div class="fields">
    {#if target}
      <p>On the committee's decision on #{target.id} {target.title}.</p>
    {:else}
      <ChoicePicker
        label="Decision answered"
        searchLabel="Find a proposal"
        placeholder="Choose a proposal"
        value={chosen}
        options={choices.map((p) => ({
          value: p.id,
          label: `#${p.id} ${p.title}`,
          detail: set.config.statuses.find((s) => s.id === p.status)?.label ?? p.status,
        }))}
        onChoose={(id) => {
          if (!busy && !unsure) chosen = id;
        }}
      />
    {/if}
    <p class="help">Once filed, the wording cannot be changed; to change it, withdraw the report and file again.</p>
    {#if about && decision}
      <details>
        <summary>The wording decided</summary>
        <DecidedWording {set} proposal={about} entry={decision} />
      </details>
    {/if}
    <fieldset class="editor-choice" disabled={busy || unsure}>
      <legend>What do the signers ask for?</legend>
      <label><input type="radio" name={`${uid}-asks`} value="keep" bind:group={asks} /> Keep the text as it is</label>
      <label><input type="radio" name={`${uid}-asks`} value="other" bind:group={asks} /> Other wording</label>
      {#if mayAdopt}<label><input type="radio" name={`${uid}-asks`} value="adopt" bind:group={asks} /> Adopt #{chosen}</label>{/if}
      {#if notRecommended && answered[0]}<p class="help is-state">
          Adopt #{chosen} is not offered: #{answered[0].id} already answers this decision.
        </p>{/if}
    </fieldset>
    {#if asks === "keep"}
      <label class="field">
        Title <input
          class="input"
          maxlength={PROPOSAL_LIMITS.title}
          value={title}
          readonly={busy || unsure}
          oninput={(e) => (typedTitle = e.currentTarget.value)}
        />
      </label>
      {#each headings as heading, i (heading)}
        {@const problem = tried && missing.includes(heading)}
        <label class="field" for={`${uid}-${i}`}>
          <span>
            {reasonLabel(set, heading)}{#if set.config.template[i]?.required}{" "}<span class="help is-state">required</span>{/if}
          </span>
          <textarea
            id={`${uid}-${i}`}
            rows={3}
            maxlength={PROPOSAL_LIMITS.section}
            value={texts[heading] ?? ""}
            readonly={busy || unsure}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${uid}-${i}-error` : undefined}
            oninput={(e) => (texts[heading] = e.currentTarget.value)}></textarea>
          {#if problem}<span class="help is-state" id={`${uid}-${i}-error`}>Fill this in to file the report.</span>{/if}
        </label>
      {/each}
    {:else if asks === "other"}
      <p>Write your wording as a proposal, then choose Declare as minority report on it.</p>
    {/if}
  </div>
</Sheet>
{#snippet footer()}
  <button
    type="button"
    class="btn is-plain"
    disabled={busy}
    onclick={() => {
      if (mayClose()) open = false;
    }}
  >
    Cancel
  </button>
  {#if asks === "keep"}
    <button type="button" class="btn is-primary" disabled={blocked || !about || !title.trim()} onclick={file}>File the report</button>
  {:else}
    <button type="button" class="btn is-primary" disabled={blocked || unsure || !about} onclick={carryOn}>Continue</button>
  {/if}
{/snippet}

{#if about}
  <MinoritySheets
    bind:this={declareSheet}
    {set}
    proposal={about}
    redacted={$snapshot?.visibility === "redacted"}
    mySignature={undefined}
    signable={false}
    {act}
    lastRefusal={() => lastRefusal}
    {busy}
    blocked={$writeRecovery !== null}
    bind:error
  />
{/if}
{#if step === "place"}
  <Chooser
    sheet
    title="Write other wording"
    {set}
    textOf={adoptedText}
    onChoose={(seed) => {
      edit = { passages: [seed] };
      step = "edit";
    }}
    onCancel={() => {
      if (step === "place") finish();
    }}
  />
{:else if step === "edit" && edit}
  <Editor {set} open={edit} onClose={() => finish()} />
{/if}
