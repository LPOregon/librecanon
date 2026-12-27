<script lang="ts">
  import { asksAdoption } from "../../core/decision";
  import { keptPicks } from "../../core/edit/passageSources";
  import { editionDesignation, editionIllustrationText, editionOutput } from "../../core/editionOutput";
  import Sheet from "../Sheet.svelte";
  import { refusalText, saveWrite } from "../../core/client";
  import { freezeEdition, nextEditionSlug, recordChanges, yearEditions, type PublishEditionInput } from "../../core/edition";
  import { hashFor } from "../../core/route";
  import { restrictTo, selectionForMerge, type Selection } from "../../core/select";
  import type { EditionDoc, SetSnapshot, Snapshot } from "../../core/snapshot";
  import { refreshSnapshot, writeRecovery } from "../../core/state";

  let { set, snapshot, illustration }: { set: SetSnapshot; snapshot: Snapshot; illustration?: Selection | undefined } = $props();
  let open = $state(false);
  let pending = $state(false);
  let designation = $state<PublishEditionInput["designation"]>("draft");
  let title = $state("");
  let date = $state("");
  let today = $state("");
  let notes = $state("");
  let includeComposite = $state(true);
  let reason = $state("");
  let useIllustration = $state(false);
  let message = $state("");
  let diagnostics = $state<string[]>([]);
  let reviewRevision = $state(0);
  let attemptedLink = $state("");
  let opening = $state(false);
  // The record as last reviewed, to say what a later change to it changed here.
  let seen: Snapshot | undefined = $state.raw();
  // The year the designation and title were chosen for.
  let year: string | undefined;
  const hasFinal = $derived(yearEditions(set).some((e) => e.designation === "final"));
  const slug = $derived(nextEditionSlug(set, designation) ?? "");
  const suggested = $derived(slug ? editionDesignation({ slug, designation }) : "");
  /** A link can carry blank values for proposals outside the selection, or values none offers: the edition leaves both out, as the screen does. */
  function offered(selection: Selection) {
    const byId = new Map(set.proposals.map((p) => [p.id, p]));
    const picks = restrictTo(selection, selectionForMerge(byId, selection.ids)).blanks;
    return Object.fromEntries(
      Object.entries(picks)
        .map(([id, values]) => [id, keptPicks(values, byId.get(id)?.blanks ?? {})] as const)
        .filter(([, values]) => Object.keys(values).length > 0),
    );
  }
  const request = $derived<PublishEditionInput>({
    set: set.id,
    expectedRevision: reviewRevision,
    slug,
    title: title.trim() || suggested,
    date,
    today,
    designation,
    notes: notes.trim(),
    composite: includeComposite
      ? {
          included: true,
          ...(useIllustration && illustration
            ? { ids: illustration.ids, blanks: offered(illustration), ...(illustration.order && { order: illustration.order }) }
            : {}),
        }
      : { included: false, reason: reason.trim() },
  });
  const preview = $derived.by(() => {
    if (!open) return undefined;
    try {
      return freezeEdition(snapshot, request);
    } catch {
      return undefined;
    }
  });

  // The preview as the edition it would be published as; nobody has published it yet.
  const previewed = $derived<EditionDoc | undefined>(
    preview?.ok
      ? { ...preview.payload, set: set.id, slug, name: request.title, designation, publishedBy: "", publishedAt: date }
      : undefined,
  );
  const changes = $derived.by(() => {
    if (!open || !seen || reviewRevision === snapshot.revision) return [];
    const lines = recordChanges(seen, snapshot, request);
    return lines.join() === "No report changes" ? ["Nothing in this edition changed."] : lines;
  });
  const localDay = () => new Date().toLocaleDateString("en-CA");
  /** The year the record is now in may have gained its Final, or be a new one: a Final or a title meant for one year never passes to the next. A typed
   *  cover note stays: it is in view, and clearing it would lose work. */
  function fitDesignation() {
    if (year !== set.config.cycle) {
      year = set.config.cycle;
      designation = "draft";
      title = "";
    }
    if (hasFinal) designation = "supplement";
    else if (designation !== "final") designation = "draft";
  }
  function review() {
    fitDesignation();
    // A dialog can stay open for days; the Worker takes only a day next to its own.
    today = localDay();
    reviewRevision = snapshot.revision;
    seen = snapshot;
  }

  async function begin() {
    if (opening) return;
    opening = true;
    // An open tab does not re-read by itself: without this the first Confirm can be refused for a change made before it opened.
    await refreshSnapshot().catch(() => {});
    opening = false;
    today = localDay();
    designation = "draft";
    fitDesignation();
    if (!date) date = new Date().toLocaleDateString("sv-SE");
    message = "";
    diagnostics = [];
    reviewRevision = snapshot.revision;
    attemptedLink = "";
    seen = snapshot;
    open = true;
  }

  async function confirm() {
    if (pending || $writeRecovery || reviewRevision !== snapshot.revision || !preview?.ok || (!includeComposite && !reason.trim())) return;
    pending = true;
    message = "";
    diagnostics = [];
    const reviewed = request;
    const link = hashFor({ kind: "reports", set: reviewed.set, edition: reviewed.slug });
    attemptedLink = link;
    try {
      const result = await saveWrite(
        (post) => post("/api/editions", reviewed),
        () => {
          open = false;
          window.location.hash = link;
        },
      );
      if (result.kind === "refused") {
        diagnostics = result.refusal.problems ?? [];
        message =
          result.refusal.error === "edition-too-large"
            ? "This edition is too large to store. Ask an admin to review its size."
            : result.refusal.status === 409
              ? "The record changed. Review the refreshed recommended proposals before confirming."
              : result.refusal.error === "publication-problems"
                ? "Resolve the publication problems below."
                : refusalText(result.refusal);
        if (result.refusal.error === "bad-date") today = localDay();
        if (result.refusal.status === 409) {
          await refreshSnapshot().catch(() => {
            message = "Couldn’t refresh the recommended proposals. Reload Reports before confirming.";
          });
          fitDesignation();
        }
      } else if (result.kind === "uncertain") message = "Publication could not be confirmed. Check the permanent link before trying again.";
      else if (result.kind === "preflight-failed") message = result.message;
    } finally {
      pending = false;
    }
  }
</script>

<!-- Not disabled while it reads: a disabled button drops focus, and the closed dialog would have nowhere to return it. -->
<button type="button" class="btn" aria-busy={opening} onclick={() => void begin()}>Publish edition…</button>
<Sheet bind:open title="Publish edition" beforeClose={() => !pending}>
  <form
    id="publish-edition"
    class="fields"
    onsubmit={(event) => {
      event.preventDefault();
      void confirm();
    }}
  >
    <p class="help">Final is published once in {set.config.cycle}.</p>
    <label>
      Designation
      <select bind:value={designation}>
        {#if hasFinal}<option value="supplement">Supplement</option>
        {:else}<option value="draft">Draft</option><option value="final">Final</option>{/if}
      </select>
    </label>
    <label>Title <input bind:value={title} placeholder={suggested} maxlength="250" /></label>
    <label>Date <input type="date" bind:value={date} required /></label>
    <label>Cover note (printed at the top of the report) <textarea bind:value={notes} maxlength="12000"></textarea></label>
    <p>Included outputs: Committee Report and Notice.</p>
    <label><input type="checkbox" bind:checked={includeComposite} /> Include the full text as amended (unofficial)</label>
    {#if includeComposite && illustration}
      <label><input type="checkbox" bind:checked={useIllustration} /> Use the current illustrative selection</label>
    {:else if !includeComposite}
      <label>Reason for omitting the full text as amended <input bind:value={reason} required maxlength="1000" /></label>
    {/if}
    {#if preview?.ok}
      {#if preview.payload.composite.included}
        <p>{editionIllustrationText(preview.payload.composite)}.</p>
      {:else if includeComposite}
        <p>{preview.payload.composite.reason} Publication will include Report and Notice.</p>
      {/if}
      {@const recommended = preview.payload.package}
      {@const reports = preview.payload.proposals.filter((p) => !recommended.includes(p.id))}
      <h3>Recommended proposals in report order</h3>
      <p class="meta">The proposals the committee put in the Report and Notice.</p>
      <ol>
        {#each preview.payload.proposals.filter((p) => recommended.includes(p.id)) as p (p.id)}<li>#{p.id} {p.title}</li>{/each}
      </ol>
      {#if reports.length}
        <h3>Minority reports</h3>
        <ul>
          {#each reports as p (p.id)}<li>
              #{p.id}
              {p.title}
              <span class="meta">
                {asksAdoption(p) ? "(minority report asking for adoption)" : `(minority report on #${p.minorityReport?.for})`}
              </span>
            </li>{/each}
        </ul>
      {/if}
    {:else if preview}
      <ul>
        {#each preview.problems as problem}
          {@const minority = set.proposals.find((p) => p.id === problem.id)?.minorityReport}
          <li>
            {#if problem.id}<a href={hashFor({ kind: "proposal", set: set.id, id: problem.id })}>#{problem.id}</a>{/if}
            {#if problem.code === "missing-fields"}
              Complete {problem.headings?.join(", ")}.
            {:else if problem.code === "behind"}
              Update it to the current text.
            {:else if problem.code === "unavailable-wording"}
              Exact wording could not be verified.
            {:else if problem.code === "empty-package"}
              No proposal is recommended yet.
            {:else}
              Review the choices for the full text as amended.{/if}
            {#if minority}<span class="meta">(minority report)</span>{/if}
            {#if minority && (problem.code === "missing-fields" || problem.code === "behind")}
              Its wording is frozen while it is a minority report: withdraw the declaration first.
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <p role="alert">Couldn’t prepare the publication preview.</p>
    {/if}
    {#if reviewRevision !== snapshot.revision}
      <p class="notice">The record changed while you were reviewing it.</p>
      {#if changes.length}<ul>
          {#each changes as line}<li>{line}</li>{/each}
        </ul>{/if}
      <button type="button" class="btn is-plain" onclick={review}> Use the refreshed list </button>
    {/if}
    {#if previewed}
      <details>
        <summary>Read the report as it will be published</summary>
        <pre class="preview-report">{editionOutput(previewed, "report", false)}</pre>
      </details>
    {/if}
    <p>The edition gets a permanent link. Later changes require a new edition.</p>
    {#if message}<p class="notice" role="alert">{message}</p>{/if}
    {#if diagnostics.length}<ul>
        {#each diagnostics as problem}<li>{problem}</li>{/each}
      </ul>{/if}
    {#if $writeRecovery === "uncertain" && attemptedLink}
      <a href={attemptedLink}>Check the permanent link</a>
    {/if}
  </form>
  {#snippet footer()}
    <button
      type="button"
      class="btn is-plain"
      disabled={pending}
      onclick={() => {
        open = false;
      }}
    >
      Cancel
    </button>
    <button
      type="submit"
      form="publish-edition"
      class="btn"
      disabled={pending || $writeRecovery !== null || reviewRevision !== snapshot.revision || !preview?.ok || !slug}
    >
      Confirm publication
    </button>
  {/snippet}
</Sheet>

<style>
  .preview-report {
    max-block-size: var(--measure);
    overflow: auto;
    white-space: pre-wrap;
  }
</style>
