<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Snippet } from "svelte";
  import { loadReviewConfig, testReviewConnection } from "../../core/client";
  import type { FieldErrors } from "../../core/fieldProblems";
  import { MAX_INSTRUCTIONS, REVIEW_FAILURE, type ReviewConfig } from "../../core/review";
  import { snapshot } from "../../core/state";
  import type { Visibility } from "../../core/snapshot";
  import type { AdminContext } from "./adminContext";

  let {
    ctx,
    why,
    report,
  }: {
    ctx: AdminContext;
    why: Snippet<[string]>;
    report: Snippet<[string]>;
  } = $props();

  let mounted = true;
  onDestroy(() => (mounted = false));

  // Machine review (SPEC §15, §20). The endpoint and key are Cloudflare settings: this form shows only the host, never the key, and
  // turning review on (or keeping it on after the host changed) asks the admin to agree that committee text leaves for that host.
  let review = $state<{ config: ReviewConfig; visibility: Visibility } | null>(null);
  let reviewState = $state<"loading" | "failed" | "none" | "ok">("loading");
  let rvEnabled = $state(false);
  let rvModel = $state("");
  let rvInstructions = $state("");
  let rvMode = $state<"button" | "auto">("button");
  let rvHourly = $state("20");
  let rvPerson = $state("5");
  let rvConfirm = $state(false);
  let testing = $state(false);
  let testMessage = $state<string | null>(null);
  let reviewReads = 0;
  /**
   * `strict`: as a write's recovery read, a failure or a refusal throws, so the recovery is not reported done when this section was not
   * read. `keepTyping`: after a refused save, show what the Worker has now (host, visibility) and ask for consent again, keeping the form.
   */
  async function loadReviewSection(strict = false, keepTyping = false) {
    const mine = ++reviewReads;
    let out: Awaited<ReturnType<typeof loadReviewConfig>> | undefined;
    try {
      out = await loadReviewConfig();
    } catch (e) {
      out = undefined;
      if (strict) throw e;
    }
    if (!mounted || mine !== reviewReads) {
      if (strict) throw new Error("The machine review settings could not be read.");
      return;
    }
    reviewState = out === undefined ? "failed" : out === null ? "none" : "ok"; // none: signed out, or a Worker without review
    // A refusal (signed out, no longer an admin) takes the settings and the committee's instructions off the page.
    if (out === null) review = null;
    if (strict && !out) throw new Error("The machine review settings could not be read.");
    if (!out) return;
    review = out;
    rvConfirm = false;
    if (keepTyping) return;
    const c = out.config;
    rvEnabled = c.enabled;
    rvModel = c.model ?? "";
    rvInstructions = c.instructions ?? "";
    rvMode = c.mode;
    rvHourly = String(c.hourlyLimit);
    rvPerson = String(c.personHourlyLimit);
    rvConfirm = false;
  }
  $effect(() => {
    if (ctx.isAdmin) untrack(() => void loadReviewSection());
  });
  const rvConfigured = $derived(review?.config.configured === true);
  const rvHost = $derived(review?.config.endpointHost ?? "");
  const rvPaused = $derived(
    !!review && review.config.enabled && review.config.endpointHost !== null && review.config.confirmedHost !== review.config.endpointHost,
  );
  const rvNeedsConfirm = $derived(
    rvEnabled && !!review && (!review.config.enabled || review.config.confirmedHost !== review.config.endpointHost),
  );
  const rvOff = $derived(!rvConfigured || ctx.busy || ctx.blocked);
  const rvConfirmText = $derived(
    `${review?.visibility === "private" ? "This instance is private: its unpublished work will leave Cloudflare. " : ""}Proposal and adopted text will be sent to ${rvHost}. That service’s own terms decide what it keeps.`,
  );
  const saveReview = () =>
    ctx
      .run(
        "review",
        "Machine review settings saved.",
        (post) =>
          post("/api/admin/review-settings", {
            enabled: rvEnabled,
            model: rvModel.trim() === "" ? null : rvModel.trim(),
            instructions: rvInstructions,
            mode: rvMode,
            hourlyLimit: Number(rvHourly),
            personHourlyLimit: Number(rvPerson),
            // The consent names the host and the visibility the admin was shown: the Worker refuses it if either changed since.
            ...(rvNeedsConfirm ? { confirmThirdParty: rvConfirm, confirmHost: rvHost, confirmVisibility: review?.visibility } : {}),
          }),
        reviewFieldErrors,
        () => loadReviewSection(true),
      )
      .then((data) => {
        if (!data && !ctx.blocked && ctx.isAdmin && Object.keys(ctx.fieldErr).length === 0) void loadReviewSection(false, true);
        return data;
      });
  // The field each refusal of the settings is about (DESIGN §7).
  const REVIEW_FIELDS: Record<string, [string, string]> = {
    "model is not valid": ["review-model", "Enter the model name on one line, at most 200 characters."],
    "instructions is not valid": ["review-instructions", "Keep the instructions to 4,000 characters."],
    "hourlyLimit is not valid": ["review-hourly", "Enter a whole number from 1 to 500."],
    "personHourlyLimit is not valid": ["review-person", "Enter a whole number from 1 to 100."],
  };
  const reviewFieldErrors = (list: string[]): FieldErrors =>
    Object.fromEntries(list.flatMap((m) => (REVIEW_FIELDS[m] ? [REVIEW_FIELDS[m]] : [])));
  const testConnection = async () => {
    testing = true;
    testMessage = null;
    const out = await testReviewConnection(rvModel.trim());
    if (!mounted) return;
    testing = false;
    // Only the fixed words for the failure, and the HTTP status at most: never what the service said.
    testMessage = !out.ok
      ? out.message
      : out.connected
        ? `Connected to ${out.model}.`
        : `${REVIEW_FAILURE[out.reason]}${out.status ? ` (HTTP ${out.status})` : ""}`;
  };

  /** The section is shown unless this is a static preview without a Worker, or the person is no longer an admin. */
  export const listed = () => !!review || reviewState !== "none";
  export const loaded = () => review !== null;
  export const reload = () => loadReviewSection();
  /** The visibility moved under the form (a save or a restore): the consent to send text out follows it. */
  export const follow = () => {
    const now = snapshot.get();
    if (!now || !review || review.visibility === now.visibility) return;
    const closing = now.visibility === "private";
    review = { config: closing ? { ...review.config, enabled: false, confirmedHost: null } : review.config, visibility: now.visibility };
    if (closing) rvEnabled = false;
    rvConfirm = false;
  };
</script>

{#if listed()}
  <section class="admin-section">
    <h3 id="admin-review" tabindex="-1">Machine review</h3>
    <p class="help">
      Sends proposal wording and the adopted text it changes to a language-model service, and shows its reply to the committee as
      suggestions. It never changes anything. Off by default.
    </p>
    {#if reviewState === "failed"}<p role="alert">The machine review settings could not be loaded. Reload to try again.</p>{/if}
    {#if !review}
      {#if reviewState === "loading"}<p class="help">Loading the machine review settings…</p>{/if}
    {:else}
      {#if rvConfigured}
        <p class="meta">Service: {rvHost}</p>
      {:else}
        <p class="meta">
          Not set up. The Cloudflare account holder sets the <code>REVIEW_BASE_URL</code> and <code>REVIEW_API_KEY</code> secrets for this site.
        </p>
      {/if}
      {#if rvPaused}<p class="notice">The service changed to {rvHost}. Reviews are paused until you confirm it.</p>{/if}
      <div class="fields" oninput={ctx.unmark} onchange={ctx.unmark}>
        <label class="field">
          <span>
            <input type="checkbox" disabled={rvOff} checked={rvEnabled} onchange={(e) => (rvEnabled = e.currentTarget.checked)} /> Enable machine
            review
          </span>
        </label>
        {#if rvNeedsConfirm}
          <label class="field">
            <span>
              <input type="checkbox" disabled={rvOff} checked={rvConfirm} onchange={(e) => (rvConfirm = e.currentTarget.checked)} />
              {rvConfirmText}
            </span>
          </label>
        {/if}
        <label class="field">
          Model <input
            class="input"
            {...ctx.fa("review-model")}
            maxlength={200}
            disabled={rvOff}
            value={rvModel}
            oninput={(e) => (rvModel = e.currentTarget.value)}
          />{@render why("review-model")}
        </label>
        <label class="field">
          Committee instructions (optional)
          <textarea
            class="input"
            {...ctx.fa("review-instructions")}
            rows={4}
            maxlength={MAX_INSTRUCTIONS}
            disabled={rvOff}
            value={rvInstructions}
            oninput={(e) => (rvInstructions = e.currentTarget.value)}></textarea>{@render why("review-instructions")}
        </label>
        <fieldset class="field">
          <legend>When to run</legend>
          <div class="choice">
            <input
              id="review-mode-button"
              type="radio"
              name="review-mode"
              value="button"
              disabled={rvOff}
              checked={rvMode === "button"}
              onchange={() => (rvMode = "button")}
            /> <span><label for="review-mode-button">Review button only</label></span>
          </div>
          <div class="choice">
            <input
              id="review-mode-auto"
              type="radio"
              name="review-mode"
              value="auto"
              disabled={rvOff}
              checked={rvMode === "auto"}
              onchange={() => (rvMode = "auto")}
            /> <span><label for="review-mode-auto">Also review each draft save</label></span>
          </div>
        </fieldset>
        <label class="field">
          Reviews per hour, whole instance <input
            class="input"
            {...ctx.fa("review-hourly")}
            inputmode="numeric"
            size={4}
            disabled={rvOff}
            value={rvHourly}
            oninput={(e) => (rvHourly = e.currentTarget.value)}
          />{@render why("review-hourly")}
        </label>
        <label class="field">
          Reviews per hour, each person <input
            class="input"
            {...ctx.fa("review-person")}
            inputmode="numeric"
            size={4}
            disabled={rvOff}
            value={rvPerson}
            oninput={(e) => (rvPerson = e.currentTarget.value)}
          />{@render why("review-person")}
        </label>
      </div>
      <div class="actions">
        <button
          class="btn"
          disabled={rvOff || (rvNeedsConfirm && !rvConfirm) || (rvEnabled && !rvModel.trim())}
          onclick={() => void saveReview()}
        >
          Save review settings
        </button>
        <button class="btn" disabled={!rvConfigured || ctx.busy || testing || !rvModel.trim()} onclick={() => void testConnection()}>
          Test connection
        </button>
      </div>
      {#if testMessage}<p role="status">{testMessage}</p>{/if}
      {@render report("review")}
    {/if}
  </section>
{/if}
