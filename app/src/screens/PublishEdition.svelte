<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { asksAdoption } from "../../core/decision";
  import { keptPicks } from "../../core/edit/passageSources";
  import { moreSigners, waitingForSigners } from "../../core/minority";
  import { editionDesignation, editionIllustrationText, editionOutput } from "../../core/editionOutput";
  import Sheet from "../Sheet.svelte";
  import { refusalText, saveWrite } from "../../core/client";
  import { loadPrivateActivity } from "../../core/passageClient";
  import { reportTextWaiting } from "../../core/waiting";
  import { freezeEdition, nextEditionSlug, recordChanges, yearEditions, type PublishEditionInput } from "../../core/edition";
  import { hashFor } from "../../core/route";
  import { restrictTo, selectionForMerge, type Selection } from "../../core/select";
  import type { EditionDoc, SetSnapshot, Snapshot } from "../../core/snapshot";
  import { session } from "../../core/session";
  import { refreshSnapshot, writeRecovery } from "../../core/state";
  import { reasonsBeforeChange } from "../../core/report";

  const UNCHANGED = "The record changed, but this edition is as you reviewed it. Press Confirm publication again.";
  const NEW_DAY = "The day changed, but this edition is as you reviewed it. Press Confirm publication again.";
  const UNCONFIRMED = "Publication could not be confirmed. Check the permanent link before trying again.";
  let {
    set,
    snapshot,
    illustration,
    amendments = [],
  }: {
    set: SetSnapshot;
    snapshot: Snapshot;
    illustration?: Selection | undefined;
    /** Undecided amendments to what is in the report. */
    amendments?: string[];
  } = $props();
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
  // The day it was reviewed on: what is held over, and the meeting ahead, depend on it.
  let seenDay = $state("");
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
  // The designation picked while nothing stood in the way: what `seen` is read with. The fit below can move the select off it.
  let reviewed = $state<PublishEditionInput["designation"]>("draft");
  /** The year the record is now in may have gained its Final, or be a new one: a Final or a title meant for one year never passes to the next. */
  const fitted = (chosen: PublishEditionInput["designation"], cycle: string | undefined): PublishEditionInput["designation"] =>
    hasFinal ? "supplement" : cycle === set.config.cycle && chosen === "final" ? "final" : "draft";
  // Null while this edition is as it was reviewed: a record that moved on elsewhere asks for no second look. Otherwise what to say changed.
  const changes = $derived.by(() => {
    if (!open || !seen || (reviewRevision === snapshot.revision && seenDay === today)) return null;
    const then = seen.sets.find((s) => s.id === set.id)!;
    const next = fitted(reviewed, then.config.cycle);
    const nextSlug = nextEditionSlug(set, next) ?? "";
    const newYear = then.config.cycle === set.config.cycle ? "" : `${set.config.cycle} `;
    const renamed =
      nextSlug === nextEditionSlug(then, reviewed)
        ? []
        : [`This would now be ${newYear}${editionDesignation({ slug: nextSlug, designation: next })}`];
    const before = JSON.stringify(freezeEdition(seen, { ...request, today: seenDay }));
    if (before === JSON.stringify(freezeEdition(snapshot, request)) && !renamed.length) return null;
    const lines = [...renamed, ...recordChanges(seen, snapshot, request, seenDay).filter((line) => line !== "No report changes")];
    return lines.length ? lines : ["Something else in what would be published differs."];
  });
  // Once raised, the block stands until the list is refreshed, even if the record is put back: what was picked since was never reviewed.
  let latched = $state(false);
  $effect(() => {
    if (changes) latched = true;
  });
  const blocked = $derived(latched || changes !== null);
  const localDay = () => new Date().toLocaleDateString("en-CA");
  /** A typed cover note stays: it is in view, and clearing it would lose work. */
  function fitDesignation() {
    designation = fitted(designation, year);
    if (year !== set.config.cycle) {
      year = set.config.cycle;
      title = "";
    }
  }
  /** The warning that an edition may already be stored stays until the next Confirm: without it a second one can be published by mistake. */
  function forgetRefusal() {
    if (message !== UNCONFIRMED) message = "";
    diagnostics = [];
  }
  function review() {
    latched = false;
    fitDesignation();
    reviewed = designation;
    // A dialog can stay open for days; the Worker takes only a day next to its own.
    today = localDay();
    reviewRevision = snapshot.revision;
    seen = snapshot;
    seenDay = today;
    forgetRefusal();
  }

  // Committee-only (SPEC §20): shown to the chair it was read for, and to nobody who signs in after them.
  let textWaiting = $state.raw<{ owner: string; ids: string[] } | undefined>();
  const mayAccept = $derived($session?.roles[set.id] === "chair");
  const waitingText = $derived(mayAccept && textWaiting?.owner === $session?.activityOwner ? (textWaiting?.ids ?? []) : []);
  let asked = 0;
  /** A read that fails says nothing: it never stands in the way of publishing. */
  async function readWaitingText() {
    const seq = ++asked;
    textWaiting = undefined;
    const who = session.get();
    const owner = who?.activityOwner;
    if (!owner || who.roles[set.id] !== "chair") return;
    const numbers = set.proposals.filter((p) => p.state === "open" && p.parentId === undefined).map((p) => p.number);
    const read = await loadPrivateActivity(set.id, numbers, AbortSignal.timeout(15_000)).catch(() => undefined);
    if (read && seq === asked && !gone && session.get()?.activityOwner === owner)
      textWaiting = { owner, ids: reportTextWaiting(set, read.reportText) };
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
    reviewed = designation;
    if (!date) date = new Date().toLocaleDateString("sv-SE");
    message = "";
    diagnostics = [];
    reviewRevision = snapshot.revision;
    attemptedLink = "";
    latched = false;
    seen = snapshot;
    seenDay = today;
    open = true;
    void readWaitingText();
  }

  let form: HTMLFormElement | undefined = $state();
  // The screen left while a Confirm was still out: nothing is sent after it.
  let gone = false;
  onDestroy(() => (gone = true));
  /** What the form would send, without what a re-read renews. */
  const formNow = () => JSON.stringify({ ...request, expectedRevision: 0, today: "" });

  async function confirm() {
    if (pending || $writeRecovery || blocked || !preview?.ok || (!includeComposite && !reason.trim())) return;
    pending = true;
    message = "";
    diagnostics = [];
    const who = session.get()?.activityOwner;
    const pressed = formNow();
    let body = { ...request, expectedRevision: snapshot.revision };
    const link = hashFor({ kind: "reports", set: body.set, edition: body.slug });
    attemptedLink = link;
    try {
      for (let first = true; ; first = false) {
        const result = await saveWrite(
          (post) => post("/api/editions", body),
          () => {
            open = false;
            window.location.hash = link;
          },
        );
        if (result.kind === "refused") {
          diagnostics = result.refusal.problems ?? [];
          // Only these say the record moved on; another 409 (signed in as someone else) has its own words.
          if (result.refusal.error === "stale-preview" || result.refusal.error === "edition-sequence") {
            today = localDay();
            let unread = false;
            await refreshSnapshot().catch(() => (unread = true));
            fitDesignation();
            await tick();
            // One press is enough when the record moved and this edition did not: the same form, nothing in it that the chair has not
            // seen, the same person, a newer record. Once only.
            if (
              first &&
              !unread &&
              !gone &&
              !blocked &&
              preview?.ok &&
              formNow() === pressed &&
              session.get()?.activityOwner === who &&
              snapshot.revision !== body.expectedRevision
            ) {
              body = { ...request, expectedRevision: snapshot.revision };
              continue;
            }
            // Said only after the read: before it, nobody knows whether this edition is still what was reviewed.
            message = unread ? "Couldn’t refresh the recommended proposals. Reload Reports before confirming." : UNCHANGED;
          } else {
            // A dialog open past midnight, not a wrong clock: the renewed day is what the next Confirm sends.
            const newDay = result.refusal.error === "bad-date" && today !== localDay();
            if (newDay) today = localDay();
            message = newDay
              ? NEW_DAY
              : result.refusal.error === "edition-too-large"
                ? "This edition is too large to store. Ask an admin to review its size."
                : result.refusal.error === "publication-problems"
                  ? "Resolve the publication problems above."
                  : refusalText(result.refusal);
          }
        } else if (result.kind === "uncertain") message = UNCONFIRMED;
        else if (result.kind === "preflight-failed") message = result.message;
        break;
      }
    } finally {
      pending = false;
    }
    if (!open) return;
    // Why nothing was published is at the end of a form that scrolls, and the button that was pressed lost focus while it was off.
    await tick();
    const why = form?.querySelector<HTMLElement>('.notice[role="alert"]');
    why?.focus({ preventScroll: true });
    why?.scrollIntoView({ block: "center" });
  }
</script>

<!-- Not disabled while it reads: a disabled button drops focus, and the closed dialog would have nowhere to return it. -->
<button type="button" class="btn" aria-busy={opening} onclick={() => void begin()}>Publish edition…</button>
<Sheet bind:open title="Publish edition" beforeClose={() => !pending}>
  <form
    id="publish-edition"
    class="fields"
    bind:this={form}
    onsubmit={(event) => {
      event.preventDefault();
      void confirm();
    }}
  >
    <p class="help">Final is published once in {set.config.cycle}.</p>
    <label class="field">
      Designation
      <!-- A pick by hand while the block stands leaves it standing: only "Use the refreshed list" clears it. -->
      <select
        bind:value={designation}
        onchange={(event) => {
          if (!blocked) reviewed = event.currentTarget.value as PublishEditionInput["designation"];
          forgetRefusal();
        }}
      >
        {#if hasFinal}<option value="supplement">Supplement</option>
        {:else}<option value="draft">Draft</option><option value="final">Final</option>{/if}
      </select>
    </label>
    <label class="field">Title <input bind:value={title} placeholder={suggested} maxlength="250" /></label>
    <label class="field">Date <input type="date" bind:value={date} required /></label>
    <label class="field">
      Cover note (printed at the top of the report) <textarea bind:value={notes} maxlength="12000" rows="3"></textarea>
    </label>
    <p>Included outputs: Committee Report and Notice.</p>
    <label class="tick-row">
      <input class="check" type="checkbox" bind:checked={includeComposite} />
      <span>Include the full text as amended (unofficial)</span>
    </label>
    {#if includeComposite && illustration}
      <label class="tick-row">
        <input class="check" type="checkbox" bind:checked={useIllustration} />
        <span>Use the selection chosen on Combined</span>
      </label>
    {:else if !includeComposite}
      <label class="field">Reason for omitting the full text as amended <input bind:value={reason} required maxlength="1000" /></label>
    {/if}
    {#if preview?.ok}
      {#if preview.payload.composite.included}
        <p>{editionIllustrationText(preview.payload.composite)}.</p>
      {:else if includeComposite}
        <p>{preview.payload.composite.reason} Publication will include Report and Notice.</p>
      {/if}
      {@const recommended = preview.payload.package}
      {@const reports = preview.payload.proposals.filter((p) => !recommended.includes(p.id))}
      {@const short = waitingForSigners(snapshot, set).filter(({ p }) => !recommended.includes(p.id))}
      <h3>Recommended proposals in report order</h3>
      <ol>
        {#each preview.payload.proposals.filter((p) => recommended.includes(p.id)) as p (p.id)}<li>#{p.id} {p.title}</li>{/each}
      </ol>
      {#if amendments.length}
        <p>
          Amendments not yet decided: {#each amendments as id, i (id)}{i ? ", " : ""}<a
              href={hashFor({ kind: "proposal", set: set.id, id })}
            >
              #{id}
            </a>{/each}.
        </p>
      {/if}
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
      {#if short.length}
        <p class="help is-state">
          Not printed as minority reports: {short.map(({ p, needs }) => `#${p.id} ${moreSigners(needs)}`).join(", ")}.
        </p>
      {/if}
      {@const dated = reasonsBeforeChange(set)}
      {#if dated.length}
        <p>
          Reasons written before the committee changed the wording: {#each dated as p, i (p.id)}{i ? ", " : ""}<a
              href={hashFor({ kind: "proposal", set: set.id, id: p.id, activity: "explanation" })}
            >
              #{p.id}
            </a>{/each}. They print as written. Under Report explanation the chair can accept new text, or the same text again where the
          reason still holds.
        </p>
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
    {#if waitingText.length}
      <p>
        Report text waiting for you: {#each waitingText as id, i (id)}{i ? ", " : ""}<a
            href={hashFor({ kind: "proposal", set: set.id, id, activity: "explanation" })}
          >
            #{id}
          </a>{/each}.
      </p>
    {/if}
    {#if previewed}
      <details>
        <summary>Read the report as it will be published</summary>
        <pre class="preview-report">{editionOutput(previewed, "report", false)}</pre>
      </details>
    {/if}
    <p>The edition gets a permanent link. Later changes require a new edition.</p>
    {#if diagnostics.length}<ul>
        {#each diagnostics as problem}<li>{problem}</li>{/each}
      </ul>{/if}
    {#if message === UNCONFIRMED}
      <p class="notice" role="alert" tabindex="-1">{message} <a href={attemptedLink}>Check the permanent link</a></p>
    {/if}
    <!-- Last in the form: what stops the Confirm button stands right above it. -->
    {#if blocked}
      <p class="notice" role="alert" tabindex="-1">
        The {reviewRevision === snapshot.revision ? "day" : "record"} changed while you were reviewing it.
      </p>
      {#if changes}<ul>
          {#each changes as line}<li>{line}</li>{/each}
        </ul>{/if}
      <button type="button" class="btn is-plain" onclick={review}> Use the refreshed list </button>
    {/if}
    {#if message && message !== UNCONFIRMED && !(blocked && (message === UNCHANGED || message === NEW_DAY))}
      <p class="notice" role="alert" tabindex="-1">{message}</p>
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
      disabled={pending || $writeRecovery !== null || blocked || !preview?.ok || !slug}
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
