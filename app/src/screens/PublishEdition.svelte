<script lang="ts">
  import { asksAdoption } from "../../core/decision";
  import { editionIllustrationText } from "../../core/editionOutput";
  import Sheet from "../Sheet.svelte";
  import { refusalText, saveWrite } from "../../core/client";
  import { freezeEdition, nextEditionSlug, type PublishEditionInput } from "../../core/edition";
  import { hashFor } from "../../core/route";
  import type { Selection } from "../../core/select";
  import type { SetSnapshot, Snapshot } from "../../core/snapshot";
  import { refreshSnapshot, writeRecovery } from "../../core/state";

  let { set, snapshot, illustration }: { set: SetSnapshot; snapshot: Snapshot; illustration?: Selection | undefined } = $props();
  let open = $state(false);
  let pending = $state(false);
  let designation = $state<PublishEditionInput["designation"]>("draft");
  let title = $state("");
  let date = $state("");
  let notes = $state("");
  let includeComposite = $state(true);
  let reason = $state("");
  let useIllustration = $state(false);
  let message = $state("");
  let diagnostics = $state<string[]>([]);
  let reviewRevision = $state(0);
  let attemptedLink = $state("");
  const hasFinal = $derived(set.editions.some((e) => e.designation === "final"));
  const slug = $derived(nextEditionSlug(set.editions, designation) ?? "");
  const suggested = $derived(slug ? slug.replace(/^[a-z]/, (c) => c.toUpperCase()).replace("-", " ") : "");
  const request = $derived<PublishEditionInput>({
    set: set.id,
    expectedRevision: reviewRevision,
    slug,
    title: title.trim() || suggested,
    date,
    designation,
    notes: notes.trim(),
    composite: includeComposite
      ? {
          included: true,
          ...(useIllustration && illustration
            ? { ids: illustration.ids, blanks: illustration.blanks, ...(illustration.order && { order: illustration.order }) }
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

  function begin() {
    designation = hasFinal ? "supplement" : "draft";
    if (!date) date = new Date().toLocaleDateString("sv-SE");
    message = "";
    diagnostics = [];
    reviewRevision = snapshot.revision;
    attemptedLink = "";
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
        if (result.refusal.status === 409) {
          await refreshSnapshot().catch(() => {
            message = "Couldn’t refresh the recommended proposals. Reload Reports before confirming.";
          });
          if (set.editions.some((e) => e.designation === "final") && designation !== "supplement") designation = "supplement";
        }
      } else if (result.kind === "uncertain") message = "Publication could not be confirmed. Check the permanent link before trying again.";
      else if (result.kind === "preflight-failed") message = result.message;
    } finally {
      pending = false;
    }
  }
</script>

<button type="button" class="btn" onclick={begin}>Publish edition…</button>
<Sheet bind:open title="Publish edition" beforeClose={() => !pending}>
  <form
    id="publish-edition"
    class="fields"
    onsubmit={(event) => {
      event.preventDefault();
      void confirm();
    }}
  >
    <p class="help">Final is published once.</p>
    <label>
      Designation
      <select bind:value={designation}>
        {#if hasFinal}<option value="supplement">Supplement</option>
        {:else}<option value="draft">Draft</option><option value="final">Final</option>{/if}
      </select>
    </label>
    <label>Title <input bind:value={title} placeholder={suggested} maxlength="250" /></label>
    <label>Date <input type="date" bind:value={date} required /></label>
    <label>Committee notes and feedback route <textarea bind:value={notes} maxlength="12000"></textarea></label>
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
      <button
        type="button"
        class="btn is-plain"
        onclick={() => {
          reviewRevision = snapshot.revision;
        }}
      >
        Use the refreshed list
      </button>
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
