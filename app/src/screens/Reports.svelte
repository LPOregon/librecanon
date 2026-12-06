<script lang="ts">
  import PublishEdition from "./PublishEdition.svelte";
  import PublishedEdition from "./PublishedEdition.svelte";
  import { editionHistory } from "../core/edition";
  import { editionDesignation, editionPlacementText } from "../core/editionOutput";
  import UpdateAll from "./UpdateAll.svelte";
  import { combineSet } from "../core/compute";
  import { flushSync } from "svelte";
  import { fmtDate, fmtLocalDate } from "../core/format";
  import { buildInterimRecord, buildInterimReport } from "../core/interim";
  import { hashFor } from "../core/route";
  import { mayComment, session } from "../core/session";
  import { behindInPackage, docTitle as docTitleOf, packageEntries, packageParts, publicationFieldProblems, illustratedReport, type ReportPassage } from "../core/report";
  import type { SetSnapshot, Snapshot } from "../core/snapshot";
  import { splitlines } from "../core/merge/merge";
  import { numberedSegments } from "../core/structuralNumbering";
  import type { Selection } from "../core/select";
  import CitationWarnings from "./CitationWarnings.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Redline from "../Redline.svelte";
  import Seg from "../Seg.svelte";
  import StatusChip from "../StatusChip.svelte";

  let { set, snapshot, illustration, edition, complete, compare, canPublish }: {
    set: SetSnapshot; snapshot: Snapshot; illustration?: Selection | undefined;
    edition?: string | undefined; complete?: boolean | undefined; compare?: [string, string] | undefined; canPublish: boolean;
  } = $props();
  const history = $derived(editionHistory(set.editions));
  let compareOlder = $state("");
  let compareNewer = $state("");

  let printedAt = $state(new Date());
  let view = $state<"report" | "notice" | "composite">("report");
  const illustrated = $derived(illustration ? illustratedReport(set, illustration) : undefined);
  const choices = $derived(Object.fromEntries(set.proposals.map(p => [p.id, p.blanks])));
  let downloading = $state(false);
  let downloadError = $state(false);
  const views = $derived([
    { value: "report" as const, label: "Report" },
    { value: "notice" as const, label: "Notice" },
    ...(illustrated ? [{ value: "composite" as const, label: "Composite" }] : []),
  ]);
  const shown = $derived(view === "composite" && !illustrated ? "report" : view);

  const entries = $derived(packageEntries(set));
  const noticedIds = $derived(entries.filter(({ wordingProblem }) => !wordingProblem).map(({ p }) => `#${p.id}`));
  const missingFields = $derived(publicationFieldProblems(set));
  // The proposal page's Report explanation offers only rationale headings, and only to a reader with a role: link there when it can fix
  // every missing heading, otherwise to the proposal itself.
  const fixable = (headings: string[]) => mayComment($session, set.id)
    && headings.every((h) => set.config.template.some((t) => t.heading === h && t.role === "rationale"));
  const behind = $derived(behindInPackage(set));
  const titles = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.title])));
  const statusDef = $derived(new Map(set.config.statuses.map((s) => [s.id, s])));
  // Items to ratify come first under their own heading when the package also has new ones (SPEC §5, R12).
  const parts = $derived(packageParts(entries.map(({ p }) => p), (p) => statusDef.get(p.status)?.label ?? p.status));
  const packageLabels = $derived(set.config.statuses.filter((s) => s.in_package).map((s) => s.label));
  // Dates on screen read as "9 Nov 2026"; editions and the interim record keep date-only values as recorded.
  const reportDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? fmtDate(date) : fmtLocalDate(date);
  const docTitle = (id: string) => docTitleOf(set, id);
  const docsOf = (passages: { doc: string }[]) => [...new Set(passages.map((x) => x.doc))];

  async function downloadInterim(kind: "zip" | "docx") {
    downloading = true;
    downloadError = false;
    const generatedAt = new Date();
    const setId = set.id;
    try {
      const blob = kind === "zip"
        ? new Blob([await buildInterimRecord(snapshot, setId, window.location.origin, generatedAt)], { type: "application/zip" })
        : new Blob([buildInterimReport(snapshot, setId, generatedAt)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        const pad = (n: number) => String(n).padStart(2, "0");
        const date = `${generatedAt.getFullYear()}-${pad(generatedAt.getMonth() + 1)}-${pad(generatedAt.getDate())}`;
        link.download = kind === "zip" ? `${setId}-interim-record-${date}.zip` : `${setId}-interim-report-${date}.docx`;
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      downloadError = true;
    } finally {
      downloading = false;
    }
  }
</script>

{#snippet wording(x: ReportPassage)}
  {#if x.insertionContext}
    <p>Unchanged context:</p>
    <p class="insertion-context">{x.insertionContext.join(" ")}</p>
  {:else}
    <p>Current:</p>
    {#each (x.current.length > 0 ? x.current : ["(insertion point)"]) as l, k (k)}<p>{l}</p>{/each}
  {/if}
  <p>Proposed:</p>
  {#each (x.proposed.length > 0 ? x.proposed : ["(deletion)"]) as l, k (k)}<p>{l}</p>{/each}
{/snippet}

<svelte:window onbeforeprint={() => flushSync(() => { printedAt = new Date(); })} />

{#if edition || compare}
  <PublishedEdition {set} {edition} {complete} {compare} visibility={snapshot.visibility} revision={snapshot.revision} />
{:else}
<main class:print-composite={shown === "composite" && !illustrated?.problem && behind.length === 0}>
  <h1 class="no-print">Reports</h1>
  <p class="meta">Live draft from the current record — not a published edition.</p>
  <p class="meta print-only">Record revision {snapshot.revision} · Printed {fmtLocalDate(printedAt.toISOString())}</p>
  {#if canPublish}<div class="no-print"><PublishEdition {set} {snapshot} {illustration} /></div>{/if}
  {#if history.length}
    <section class="no-print" aria-label="Published editions">
      <h2>Published editions</h2>
      <p><a href={hashFor({ kind: "reports", set: set.id, edition: "latest" })}>Latest edition</a></p>
      <ul>
        {#each history as item (item.slug)}
          <li><a href={hashFor({ kind: "reports", set: set.id, edition: item.slug })}>{item.name}</a> · {editionDesignation(item)} · published {reportDate(item.date)}</li>
        {/each}
      </ul>
      {#if history.length > 1}
        <div class="toolbar">
          <label>Older edition <select bind:value={compareOlder}>
            <option value="">Choose edition</option>
            {#each history as item (item.slug)}<option value={item.slug}>{item.name} · {editionDesignation(item)}</option>{/each}
          </select></label>
          <label>Newer edition <select bind:value={compareNewer}>
            <option value="">Choose edition</option>
            {#each history as item (item.slug)}<option value={item.slug}>{item.name} · {editionDesignation(item)}</option>{/each}
          </select></label>
          {#if compareOlder && compareNewer && compareOlder !== compareNewer}
            <a href={hashFor({ kind: "reports", set: set.id, compare: [compareOlder, compareNewer] })}>Compare editions</a>
          {/if}
        </div>
      {/if}
    </section>
  {/if}

  <p class="no-print">
    <button type="button" class="btn is-wrap" disabled={downloading} onclick={() => downloadInterim("docx")}>
      {downloading ? "Preparing interim report…" : "Download interim report (.docx)"}
    </button>
    <button type="button" class="btn is-wrap" disabled={downloading} onclick={() => downloadInterim("zip")}>
      Download full record (.zip)
    </button>
  </p>
  <p class="meta no-print">{entries.length ? "The DOCX includes the package wording and an index of proposals and amendments outside the package." : "The DOCX is an index of proposals and amendments; none is in the package yet."} See <a href={hashFor({ kind: "set", set: set.id, filter: "pending" })}>pending proposals</a> for their wording.</p>
  {#if shown === "report"}<p class="meta no-print">Proposals outside the package are left out of the Report.</p>{/if}
  {#if downloadError}
    <p class="notice no-print" role="alert">Couldn’t prepare the interim record. Try downloading it again.</p>
  {/if}

  <UpdateAll {set} scope="package" />
  {#if missingFields.length}
    <section class="no-print" aria-label="Fields needed for publication">
      <h2>Fields needed for publication</h2>
      <ul>
        {#each missingFields as { id, headings } (id)}
          <li><a href={hashFor({ kind: "proposal", set: set.id, id, ...(fixable(headings) && { activity: "explanation" as const }) })}>#{id} {titles[id]}</a> · {headings.join(", ")}</li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if entries.length === 0 && !illustrated}
    <div class="empty">
      <p class="lead">Nothing is in the committee’s package yet.</p>
      <p>
        {#if packageLabels.length > 0}
          A proposal joins it when its status is {packageLabels.join(" or ")}.
        {:else}
          No status in this set’s configuration puts a proposal in the package.
        {/if}
      </p>
      <a class="btn" href={`#/${set.id}`}>Go to proposals</a>
    </div>
  {:else}
    {#if behind.length === 0}
      <div class="toolbar no-print">
        <Seg label="Document" name="reports-view" options={views} bind:value={view} />
        <span class="spacer"></span>
        <button type="button" class="btn is-plain" disabled={shown === "composite" && !!illustrated?.problem} onclick={() => window.print()}>Print</button>
      </div>
    {/if}

    {#if behind.length > 0}
      <section>
        <h2>Behind the current text</h2>
        <p>
          {behind.length === 1 ? "1 package proposal is" : `${behind.length} package proposals are`} behind the current text. The Report and Notice show only saved wording, so update {behind.length === 1 ? "it" : "them"} first:
        </p>
        <ul>
          {#each behind as p (p.id)}
            <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a></li>
          {/each}
        </ul>
      </section>
    {:else if shown === "composite" && illustrated && illustration}
      <section aria-label="Unofficial composite">
        <h2>Unofficial composite — not adopted text</h2>
        <p>Illustrated selection · {illustrated.ids.map(id => "#" + id).join(", ")}</p>
        {#if illustrated.problem}
          <p class="notice" role="status">{illustrated.problem}</p>
          {#each illustrated.documents as d (d.id)}
            {#each d.diagnostics as issue, i (i)}<p class="notice">{issue.message}</p>{/each}
          {/each}
        {:else}
          <CitationWarnings {set} warnings={illustrated.citations} />
          {#each illustrated.documents as d (d.id)}
            <section aria-label={docTitle(d.id)}>
              <h2>{docTitle(d.id)}</h2>
              <Redline base={d.base} segments={d.segments} mode="clean" {titles} scopedBlanks={choices} scopedPicks={illustration.blanks} />
            </section>
          {/each}
        {/if}
      </section>
    {:else if shown === "report"}
      <section id="report">
        <h2>Committee Report</h2>
        <p>Each proposal is shown against the current text alone; it does not account for other proposals.</p>
        {#if illustrated}
          <section aria-label="Illustrated locations">
            <h3>Illustrated locations</h3>
            <p>Selection · {illustrated.ids.map(id => "#" + id).join(", ")}</p>
            {#each illustrated.documents as d (d.id)}
              {#each d.locations.filter(loc => loc.adopted !== loc.projected) as loc (`${loc.id}:${loc.line}`)}
                <p><a href={hashFor({ kind: "proposal", set: set.id, id: loc.id })}>Proposal {loc.id}</a> · <span>adopted {loc.adopted} → projected {loc.projected}</span></p>
              {/each}
            {/each}
            <CitationWarnings {set} warnings={illustrated.citations} />
          </section>
        {/if}
        {#each entries as { p, decision, placement, wordingProblem, passages, numberingProblems, citations }, position (p.id)}
          {#if parts.has(position)}<h2>{parts.get(position)}</h2>{/if}
          <article>
            <h3>#{p.id} — {p.title}</h3>
            {#if placement?.placement === "reserve"}<p class="meta">If time permits</p>{/if}
            {#if p.passedFirst}<p class="meta">Passed first in {p.passedFirst}: up for ratification as it stands</p>{/if}
            {#each numberingProblems ?? [] as problem, i (i)}<p class="notice">Numbering review required. {problem}</p>{/each}
            <CitationWarnings {set} warnings={citations ?? []} />
            <p>Report position {position + 1} ·
              <StatusChip def={statusDef.get(p.status) ?? null} id={p.status} entry={decision} placement={placement?.placement} />{#if decision?.date} · {reportDate(decision.date)}{/if}
            </p>
            {#if placement?.vote}<p class="meta">{editionPlacementText({ ...placement.vote, ...(placement.vote.date && { date: reportDate(placement.vote.date) }) })}</p>{/if}
            {#if wordingProblem}<p class="meta">{wordingProblem}</p>{/if}
            {#each passages as x, i (i)}
              <div>
                <h4>{docTitle(x.doc)}</h4>
                {@render wording(x)}
                {#if x.consequential}<p>{x.consequential}</p>{/if}
              </div>
            {/each}
          </article>
        {/each}
      </section>
    {:else}
      <section id="notice">
        <h2>Notice of proposed amendments</h2>
        {#if noticedIds.length}
          <p>
            Scope of notice: {noticedIds.join(", ")}. An amendment offered on the floor to a noticed bylaw amendment cannot go beyond the scope of this notice, so any range or alternative the committee wants available on the floor must appear here.
          </p>
        {:else}
          <p>No package item has verified wording for notice.</p>
        {/if}
        {#each entries as { p, placement, procedure, wordingProblem, passages, numberingProblems, citations }, position (p.id)}
          {#if parts.has(position)}<h2>{parts.get(position)}</h2>{/if}
          {@const single = wordingProblem ? undefined : combineSet(set, [p.id])}
          <article>
            <h3>#{p.id} — {p.title}</h3>
            {#if placement?.placement === "reserve"}<p class="meta">If time permits</p>{/if}
            {#if p.passedFirst}<p class="meta">Passed first in {p.passedFirst}: up for ratification as it stands</p>{/if}
            {#if wordingProblem}<p class="meta">{wordingProblem}</p>{/if}
            {#each numberingProblems ?? [] as problem, i (i)}<p class="notice">Numbering review required. {problem}</p>{/each}
            <CitationWarnings {set} warnings={citations ?? []} />
            {#each passages as x, i (i)}
              <div>
                <p>{x.statement}</p>
                {@render wording(x)}
              </div>
            {/each}
            {#if procedure}<ProcBadge label={procedure.label} detail={procedure.detail} />{/if}
            {#if p.alternatives.length > 0}
              <p>
                Alternatives:
                {#each p.alternatives as alt, i (alt)}<span>{#if i > 0}, {/if}<a href={`#/${set.id}/p/${alt}`}>#{alt}</a></span>{/each}
              </p>
            {/if}
            {#each docsOf(passages) as docId (docId)}
              {@const doc = set.documents.find((d) => d.id === docId)}
              {@const r = single?.perDoc[docId]}
              {#if r && doc && single}
                <h4>{docTitle(docId)}</h4>
                <Redline
                  base={splitlines(doc.base.text)}
                  segments={numberedSegments(r.segments, single.numbering[docId]!)}
                  mode="redline"
                  literalBlanks={true}
                  titles={titles}
                  linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
                />
              {/if}
            {/each}
            {#if !wordingProblem && Object.keys(p.blanks).length > 0}
              <div>
                <h4>Blanks</h4>
                <ul>
                  {#each Object.entries(p.blanks) as [bname, b] (bname)}
                    <li>{bname} ({b.label}): options: {b.candidates.join(" / ") || "(none)"}</li>
                  {/each}
                </ul>
              </div>
            {/if}
          </article>
        {/each}
      </section>
    {/if}
  {/if}
</main>
{/if}

<style>
  @media screen {
    .print-only { display: none; }
  }
  .insertion-context { color: var(--ink-2); }
  @media print {
    main.print-composite {
      page: composite;
    }
  }

  @page composite {
    margin-top: 16mm;
    @top-center {
      content: "Unofficial composite — not adopted text";
    }
  }

  article {
    margin-top: var(--s-6);
  }
</style>
