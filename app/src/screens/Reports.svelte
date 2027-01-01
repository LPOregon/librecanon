<script lang="ts">
  import { chosenLine } from "../../core/chosen";
  import PublishEdition from "./PublishEdition.svelte";
  import PublishedEdition from "./PublishedEdition.svelte";
  import { onEarlierText } from "../../core/earlierText";
  import { editionHistory, previousYears, publishableMinority, yearEditions } from "../../core/edition";
  import { plainLine } from "../../core/outline";
  import { blankWords, plainBlanks } from "../../core/redline";
  import { editionDesignation, editionPlacementText, NOTHING_REPLACED } from "../../core/editionOutput";
  import UpdateAll from "./UpdateAll.svelte";
  import { combineSet, statusChipOf } from "../../core/compute";
  import { DOT, fmtDate, recordHeader, unbroken } from "../../core/format";
  import { installPageRules } from "../print";
  import { buildInterimRecord, buildInterimReport, recordToDownload } from "../../core/interim";
  import { watchPassage } from "../../core/passageUpdates";
  import { readPassively, snapshot as record } from "../../core/state";
  import { notedProposals } from "../../core/edit/inline";
  import { hashFor } from "../../core/route";
  import DependsLine from "../DependsLine.svelte";
  import { goesWithLine } from "../../core/goesWith";
  import { mayComment, mayPropose, session } from "../../core/session";
  import Markdown from "../Markdown.svelte";
  import { blockAlsoLine, minorityPointer, rationaleFor } from "../../core/editionOutput";
  import {
    appliedRationales,
    behindInPackage,
    conflictGroups,
    docTitle as docTitleOf,
    notRecommended,
    packageEntries,
    proposalEntry,
    reserveLine,
    packageList,
    packageParts,
    publicationFieldProblems,
    publishChecklist,
    standingOf,
    heldByDate,
    illustratedReport,
    leftOut,
    type ReportPassage,
  } from "../../core/report";
  import { isWorkerSnapshot, type SetSnapshot, type SnapProposal, type Snapshot } from "../../core/snapshot";
  import { splitlines } from "../../core/merge/merge";
  import { numberedSegments } from "../../core/structuralNumbering";
  import { competingIds, undecidedIds, type Selection } from "../../core/select";
  import CitationWarnings from "./CitationWarnings.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Redline from "../Redline.svelte";
  import Seg from "../Seg.svelte";
  import WriteMinority from "./WriteMinority.svelte";
  import StatusChip from "../StatusChip.svelte";
  import { answerable, isNoChange, moreSigners, NO_CHANGE_ASK, ruleFor, signerLine, waitingForSigners } from "../../core/minority";
  import { askedSentence, asksAdoption, ASKS_ADOPTION, recordedBy, standingDecision } from "../../core/decision";
  import { toDecide } from "../../core/meeting";
  import { BEHIND } from "../../core/interim";

  let {
    set,
    snapshot,
    illustration,
    edition,
    complete,
    compare,
    canPublish,
  }: {
    set: SetSnapshot;
    snapshot: Snapshot;
    illustration?: Selection | undefined;
    edition?: string | undefined;
    complete?: boolean | undefined;
    compare?: [string, string] | undefined;
    canPublish: boolean;
  } = $props();
  const history = $derived(editionHistory(yearEditions(set)));
  const earlierYears = $derived(previousYears(set));
  const waiting = $derived(waitingForSigners(snapshot, set));
  const toEditions = (event: MouseEvent) => toSection(event, history.length ? "published-editions" : "previous-years");
  // The live draft prints with whose record it is and a page count on every page; a published edition does the same in PublishedEdition.
  // The full text's warning shares the header's one box: in a box of its own beside it, the two broke into ragged columns.
  $effect(() => {
    const header = recordHeader(snapshot.organization?.name, set.config);
    const bottom = "Live draft — not a published edition";
    const warning = "Unofficial full text as amended — not adopted text";
    const removers = [
      installPageRules(["draft"], header, bottom),
      installPageRules(["composite"], [header, warning].filter(Boolean).join(" · "), bottom),
    ];
    return () => removers.forEach((remove) => remove());
  });
  const listed = (slug: string) => history.some((e) => e.slug === slug);
  let writing = $state(false);
  const mayWriteMinority = $derived(mayPropose($session, set.id) && ruleFor(snapshot, set).allowed && answerable(set).length > 0);
  let compareOlder = $state("");
  let compareNewer = $state("");

  let view = $state<"report" | "notice" | "composite">("report");
  // The full text shows the whole package until someone chooses an illustration in Combined. Publish edition still gets only a chosen one.
  const packageSel = $derived<Selection>({ ids: packageList(set).map((p) => p.id), blanks: {} });
  const packaged = $derived(illustratedReport(set, packageSel));
  const shownSel = $derived(illustration ?? packageSel);
  const illustrated = $derived(illustration ? illustratedReport(set, illustration) : packaged);
  const withheld = $derived(conflictGroups(set, illustrated));
  const combineHref = $derived(hashFor({ kind: "combine", set: set.id, sel: shownSel }));
  const choices = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.blanks])));
  let downloading = $state<"zip" | "docx" | null>(null);
  let downloadError = $state<"read" | "build" | null>(null);
  const liveRecord = $derived(isWorkerSnapshot(snapshot));
  // A page left open follows the record, as the Proposals list does.
  $effect(() => {
    if (!liveRecord) return;
    let mounted = true;
    const read = (alive = () => mounted) => readPassively(undefined, () => mounted && alive());
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => {
      mounted = false;
      stop();
    };
  });
  const TITLES = { report: "Committee Report", notice: "Notice of proposed amendments", composite: "Full text as amended (unofficial)" };
  const views = $derived([
    { value: "report" as const, label: "Report" },
    { value: "notice" as const, label: "Notice" },
    { value: "composite" as const, label: "Full text as amended (unofficial)" },
  ]);

  const entries = $derived(packageEntries(set));
  const declined = $derived(notRecommended(set));
  const noticedIds = $derived(entries.filter(({ wordingProblem }) => !wordingProblem).map(({ p }) => `#${p.id}`));
  const noticed = $derived(new Set(entries.filter(({ wordingProblem }) => !wordingProblem).map(({ p }) => p.id)));
  const missingFields = $derived(publicationFieldProblems(set));
  // The proposal page's Report explanation offers only rationale headings, and only to a reader with a role: link there when it can fix
  // every missing heading, otherwise to the proposal itself.
  const fixable = (headings: string[]) =>
    mayComment($session, set.id) && headings.every((h) => set.config.template.some((t) => t.heading === h && t.role === "rationale"));
  const behind = $derived(behindInPackage(set));
  const earlier = $derived(onEarlierText(set, behind));
  const out = $derived(leftOut(set));
  const todo = $derived(publishChecklist(set, entries, packaged, illustration?.blanks ?? {}, illustration?.ids, snapshot));
  const blockers = $derived(behind.length + missingFields.length + todo.wording.length);
  const todoCount = $derived(
    behind.length +
      missingFields.length +
      todo.wording.length +
      todo.overlaps.length +
      todo.alternatives.length +
      todo.unsettled.length +
      todo.undecided.length +
      todo.heldOver.length +
      todo.blanks.length +
      todo.citations.length,
  );
  const standing = $derived(standingOf(set, undefined, snapshot));
  // The designation comes first, so drafts with one long title are told apart; a name that begins with it does not print it twice.
  const editionLabel = (e: (typeof history)[number]) => {
    const designation = editionDesignation(e);
    return e.name.toLowerCase().startsWith(designation.toLowerCase()) ? e.name : `${designation} · ${e.name}`;
  };
  // Once the Final is out, an interim report has nothing left to say.
  const hasFinal = $derived(history.some((e) => e.designation === "final"));
  const amendmentWords = $derived(`${standing.amendments.length} ${standing.amendments.length === 1 ? "amendment" : "amendments"}`);
  // With nothing left to count. An item held over is named before this.
  const nothingWords = $derived.by(() => {
    if (set.proposals.length === 0) return "no proposals yet";
    return standing.held.length ? "nothing else to decide" : "nothing left to decide";
  });
  const unsettledText = $derived(todo.blanks.length + todo.alternatives.length + todo.overlaps.length > 0);
  // A decision reopened with no result recorded since: the item left the report with no one having decided against it (SPEC §5 Reconsider).
  // One held over is listed as that.
  const reopened = $derived(
    set.proposals.flatMap((p) => {
      if (!toDecide(set, p) || standingDecision(set, p) || standing.held.some((h) => h.p === p)) return [];
      const reopening = p.statusHistory.findLast((e) => e.reconsiders !== undefined);
      const was = reopening && p.statusHistory.find((e) => e.id === reopening.reconsiders);
      if (!reopening || !was) return [];
      const def = set.config.statuses.find((s) => s.id === was.status);
      const agreed = (p.parentId ? def?.enables_fold : def?.in_package) === true;
      return [{ p, agreed, label: def?.label ?? was.status, date: was.date, why: reopening.note?.replace(/\.$/, "") }];
    }),
  );
  const agreedAgain = $derived(reopened.filter((r) => r.agreed).map((r) => r.p.id));
  // Listed under "Reopened, not decided again", and so in neither list of what was never decided.
  const reopenedIds = $derived(new Set(reopened.map((r) => r.p.id)));
  const neverDecided = $derived(todo.undecided.filter((p) => !reopenedIds.has(p.id)));
  const unsettled = $derived(todo.unsettled.filter(({ p }) => !reopenedIds.has(p.id)));
  // Amendments to an item of the report that have no decision: the wording it shows can still change.
  const waitingOn = (id: string) => todo.unsettled.filter((x) => !x.folds && x.parent === id).map((x) => x.p.id);
  // Where "N amendments" leads: the chair's lists where there is one, else the line under the first item that has one.
  const amendmentsAt = $derived.by(() => {
    if (canPublish && entries.length > 0) {
      if (unsettled.length) return "amendments-to-settle";
      if (neverDecided.some((p) => p.parentId)) return "undecided-proposals";
    }
    const item = view === "report" && behind.length === 0 ? entries.find(({ p }) => waitingOn(p.id).length) : undefined;
    return item && `amendment-waiting-${item.p.id}`;
  });
  // A hash link would be read as a route: move by hand.
  const toSection = (event: MouseEvent, id: string | undefined) => {
    event.preventDefault();
    const at = id ? document.getElementById(id) : null;
    at?.scrollIntoView({ block: "start" });
    at?.focus({ preventScroll: true });
  };
  // A number in the standing opens the proposal's note in the text, where the chair's step is; an amendment, or a proposal that changes no text, has none.
  // By proposal, the document that draws its note: the link must open that one.
  const noted = $derived(new Map(set.documents.flatMap((d) => notedProposals(set, d.id).map((p) => [p.id, d.id] as const)).reverse()));
  const noteHref = (id: string) => {
    const doc = noted.get(id);
    if (!doc) return hashFor({ kind: "proposal", set: set.id, id });
    return hashFor({ kind: "text", set: set.id, note: id, ...(doc !== set.documents[0]!.id && { doc }) });
  };
  const titles = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.title])));
  const statusDef = $derived(new Map(set.config.statuses.map((s) => [s.id, s])));
  // Items to ratify come first under their own heading when the package also has new ones (SPEC §5, R12).
  const parts = $derived(
    packageParts(
      entries.map(({ p }) => p),
      (p) => statusDef.get(p.status)?.label ?? p.status,
    ),
  );
  const packageLabels = $derived(set.config.statuses.filter((s) => s.in_package).map((s) => s.label));
  const docTitle = (id: string) => docTitleOf(set, id);
  /** What follows the status chip on a decision line. */
  const also = $derived(new Map(entries.map(({ p }) => [p.id, blockAlsoLine(set, p)])));
  // A passage can start or end on a blank line the merge kept; a blank is not wording, and would print as an empty paragraph after "Current:".
  const shown = (lines: string[], none: string) => {
    const text = lines.filter((l) => l.trim());
    return text.length > 0 ? text : [none];
  };
  const docsOf = (passages: { doc: string }[]) => [...new Set(passages.map((x) => x.doc))];

  async function downloadInterim(kind: "zip" | "docx") {
    if (downloading) return;
    downloading = kind;
    downloadError = null;
    const setId = set.id;
    try {
      const current = await recordToDownload(
        liveRecord,
        () => readPassively(),
        () => record.get() ?? (liveRecord ? null : snapshot),
      );
      if (!current) {
        downloadError = "read";
        return;
      }
      const generatedAt = new Date();
      const blob =
        kind === "zip"
          ? new Blob([await buildInterimRecord(current, setId, window.location.origin, generatedAt)], { type: "application/zip" })
          : new Blob([buildInterimReport(current, setId, generatedAt)], {
              type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            });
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
      downloadError = "build";
    } finally {
      downloading = null;
    }
  }
</script>

{#snippet reasons(p: SnapProposal)}
  {@const accepted = appliedRationales(set, p)}
  {@const answers = publishableMinority(snapshot, set, new Set([p.id])).filter((q) => q.id !== p.id && q.minorityReport?.for === p.id)}
  {#each p.body as part}
    {@const note = rationaleFor(accepted, part.heading)}
    <h4>{part.heading}</h4>
    <Markdown text={part.text} />
    {#if note}<p class="meta">{note}</p>{/if}
  {/each}
  {#if answers.length}<p>{minorityPointer(answers.map((q) => q.id))}</p>{/if}
{/snippet}

<!-- The signers' own views, after the package and apart from the committee's report (SPEC §18). -->
{#snippet minorityReports()}
  {@const answers = publishableMinority(snapshot, set, new Set(entries.map(({ p }) => p.id)))}
  {#if answers.length}
    <section class="part" aria-labelledby="minority-reports">
      <h2 id="minority-reports">Minority reports</h2>
      {#each answers as q (q.id)}
        {@const own = proposalEntry(set, q)}
        <section aria-label={`Minority report #${q.id}`}>
          <h3>Minority report #{q.id} — {q.title}</h3>
          {#if q.condition}<p><DependsLine {set} line={q.condition} /></p>{/if}
          <p>
            {#if asksAdoption(q)}
              {ASKS_ADOPTION}
              {askedSentence(q.id)}
            {:else}
              The undersigned, a minority of the committee, present their views on #{q.minorityReport?.for}.
            {/if}
            {#if isNoChange(q)}{NO_CHANGE_ASK}{/if}
          </p>
          <ul>
            {#each q.minorityReport?.signers ?? [] as x, i (i)}<li>{signerLine(x)}</li>{/each}
          </ul>
          {#if q.behind}<p class="meta">On an earlier text: {BEHIND[q.behind.result]}.</p>{/if}
          {#each own.numberingProblems ?? [] as problem, i (i)}<p class="notice">Numbering review required. {problem}</p>{/each}
          <CitationWarnings {set} warnings={own.citations ?? []} />
          {#if own.decision}
            <p>
              <StatusChip def={statusChipOf(set, q).def} id={q.status} entry={own.decision} />{@render decisionFacts(own.decision)}
            </p>
          {/if}
          {@render changes(q, own.passages)}
          {#each q.body as part}
            <h4>{part.heading}</h4>
            <Markdown text={part.text} />
          {/each}
        </section>
      {/each}
    </section>
  {/if}
{/snippet}

{#if writing}<WriteMinority {set} onClose={() => (writing = false)} />{/if}

<!-- A change prints as a redline; a proposal whose text no longer merges keeps its two passages. -->
{#snippet changes(p: SnapProposal, passages: ReportPassage[])}
  {@const single = p.behind ? undefined : combineSet(set, [p.id])}
  {#each docsOf(passages) as docId (docId)}
    {@const doc = set.documents.find((d) => d.id === docId)}
    {@const r = single?.perDoc[docId]}
    {@const own = passages.filter((x) => x.doc === docId)}
    <div>
      <h4>{docTitle(docId)}</h4>
      {#if r && doc && single}
        <Redline
          base={splitlines(doc.base.text)}
          structure={set.config.documents.find((c) => c.id === docId)?.structure}
          segments={numberedSegments(r.segments, single.numbering[docId]!)}
          mode="changes-only"
          proposalView={true}
          omitId={p.id}
          literalBlanks={true}
          blanks={p.blanks}
          {titles}
          linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
        />
      {:else}
        {#each own as x, i (i)}{@render wording(x, p.blanks)}{/each}
      {/if}
      {#each own.filter((x) => x.consequential) as x, i (i)}<p>{x.consequential}</p>{/each}
    </div>
  {/each}
{/snippet}

<!-- After the report's last list: under a heading of its own inside the report, the list that followed read as the minority reports. -->
{#snippet writeMinority()}
  {#if mayWriteMinority}<p class="part no-print">
      <button type="button" class="btn" onclick={() => (writing = true)}>Write a minority report</button>
    </p>{/if}
{/snippet}

{#snippet closingList()}
  {#if declined.length > 0}
    <section class="part" aria-labelledby="not-recommended">
      <h2 id="not-recommended">Not recommended</h2>
      <ul>
        {#each declined as { p, label, date, manner, reason, competes } (p.id)}
          {@const rival = competes && `competing version of ${competes.map((id) => `#${id}`).join(", ")}`}
          {@const facts = [label !== "Not recommended" && label, date && fmtDate(date), manner, rival, reason && `Reason: ${reason}`]}
          <li>
            <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} — {p.title}</a>{#if facts.some(Boolean)}{DOT}{unbroken(
                facts.filter(Boolean).join(" · "),
              )}{/if}
          </li>{/each}
      </ul>
    </section>
  {/if}
  {#if standing.held.length > 0}
    <section class="part" aria-labelledby="held-over">
      <h2 id="held-over">Held over</h2>
      <ul>
        {#each standing.held as { p, to, note } (p.id)}
          <li>
            <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} — {p.title}</a>{DOT}{unbroken(
              `until ${fmtDate(to)}`,
            )}{note ? `${DOT}Reason: ${note}` : ""}
          </li>{/each}
      </ul>
    </section>
  {/if}
{/snippet}

<!-- What follows the status chip on a decision line. A line can break after the chip, so the first dot is a wide screen's only. -->
{#snippet decisionFacts(
  e: { date?: string; by?: string } | null,
)}{#each [e?.date ? fmtDate(e.date) : "", recordedBy(e?.by)].filter((f) => !!f) as fact, i (i)}{#if i}{DOT}{:else}<span class="only-wide">
        &nbsp;·
      </span>{" "}{/if}{unbroken(fact!)}{/each}{/snippet}

{#snippet wording(x: ReportPassage, blanks: SnapProposal["blanks"])}
  {@const words = (l: string) => plainBlanks(plainLine(l), () => undefined, blanks)}
  {#if x.insertionContext}
    <p>Unchanged context:</p>
    <p class="insertion-context">{x.insertionContext.map(words).join(" ")}</p>
  {:else}
    <p>Current:</p>
    {#each shown(x.current, NOTHING_REPLACED) as l, k (k)}<p>{words(l)}</p>{/each}
  {/if}
  <p>Proposed:</p>
  {#each shown(x.proposed, "(deletion)") as l, k (k)}<p>{words(l)}</p>{/each}
{/snippet}

{#snippet ids(group: string[])}{#each group as id, i (id)}{#if i > 0}{i === group.length - 1 ? " and " : ", "}{/if}<a
      href={hashFor({ kind: "proposal", set: set.id, id })}
    >
      #{id}
    </a>{/each}{/snippet}

{#snippet editionRow(item: (typeof history)[number])}
  <li>
    <a href={hashFor({ kind: "reports", set: set.id, edition: item.slug })}>{editionLabel(item)}</a>{DOT}{unbroken(
      `published ${fmtDate(item.date)}`,
    )}
  </li>
{/snippet}
<!-- Where a reader who finds nothing in the report yet can go: this year's newest edition, else the newest of an earlier year. -->
{#snippet lastPublished()}
  {@const item = history[0] ?? earlierYears[0]?.editions[0]}
  {@const year = history.length ? "" : earlierYears[0]?.label}
  {#if item}<p class="no-print">
      Last published: <a href={hashFor({ kind: "reports", set: set.id, edition: item.slug })}>{item.name}</a>{year ? ` (${year})` : ""}
    </p>{/if}
{/snippet}

{#snippet amendmentCount()}{#if amendmentsAt}<a
      href={hashFor({ kind: "reports", set: set.id })}
      onclick={(event) => toSection(event, amendmentsAt)}
    >
      {amendmentWords}
    </a>{:else}{amendmentWords}{/if}{/snippet}

{#snippet note(id: string)}<a href={noteHref(id)}>#{id}</a>{/snippet}
{#snippet noteList(group: string[])}{#each group as id, i (id)}{i === 0 ? "" : i === group.length - 1 ? " and " : ", "}{@render note(
      id,
    )}{/each}{/snippet}

{#if edition || compare}
  <PublishedEdition {set} {edition} {complete} {compare} visibility={snapshot.visibility} revision={snapshot.revision} />
{:else}
  <main class:print-composite={view === "composite" && !illustrated.problem && behind.length === 0}>
    <h1 class="no-print">{set.config.name}: Reports</h1>
    <!-- Paper is headed by what is printed, not by the screen it came from. -->
    <h1 class="print-only">{set.config.name}: {TITLES[view]}</h1>
    <p class="meta">
      Live draft from the current record — not a published edition.
      {#if history.length}<span class="no-print">
          The published one is the <a href={hashFor({ kind: "reports", set: set.id, edition: "latest" })}>latest edition</a>.
        </span>{/if}
    </p>
    {#if history.length || earlierYears.length}
      <p class="no-print">
        <a href={hashFor({ kind: "reports", set: set.id })} onclick={toEditions}>Published editions</a>
      </p>
    {/if}
    <p class="no-print">
      {#if canPublish && entries.length > 0}First comes what to settle before publishing, then the downloads and published editions, then
        the draft itself.{/if}
    </p>
    <section class="no-print standing" aria-label="Where things stand">
      <p>
        <strong>Where things stand:</strong>
        {#each standing.inReport as g (g.id)}{`${g.proposals.length} ${g.label}, `}{/each}{#if out.adopted.length}{`${out.adopted.length} already in the adopted text, `}{/if}{#if declined.length}{`${declined.length} not recommended, `}{/if}{#if standing.held.length > 3}{`${standing.held.length} held over (`}{#each heldByDate(standing.held) as g, j (g.to)}{j
              ? "; "
              : ""}{#each g.items as { p }, i (p.id)}{i ? ", " : ""}{@render note(
                p.id,
              )}{/each}{` until ${fmtDate(g.to)}`}{/each}{`), `}{:else if standing.held.length}{`${standing.held.length} held over (`}{#each standing.held as { p, to }, i (p.id)}{i
              ? ", "
              : ""}{@render note(
              p.id,
            )}{` until ${fmtDate(to)}`}{/each}{`), `}{/if}{#if standing.undecided.length}{`${standing.undecided.length} still to decide`}{#if standing.amendments.length}{`, and `}{@render amendmentCount()}{/if}{:else if standing.amendments.length}{@render amendmentCount()}{` still to decide`}{:else}{nothingWords}{/if}{#if standing.voting.length}{` (${standing.voting.length} with the vote open)`}{/if}.{#if standing.minority.length}{` ${standing.minority.length} minority ${standing.minority.length === 1 ? "report" : "reports"}, signed.`}{/if}{#if waiting.length}{` ${waiting.length === 1 ? `1 minority report ${moreSigners(waiting[0]!.needs)}` : `${waiting.length} minority reports need more signers`}.`}{/if}
      </p>
      {#if entries.length === 0}
        {#if illustration}<p>Nothing is in the report yet. It fills in as the chair records decisions.</p>
          {@render lastPublished()}{/if}
      {:else}
        {#if blockers > 0}
          <p>
            The report cannot be published yet: {#each missingFields as { id, headings }, i (id)}{i ? "; " : ""}{@render note(id)} is missing
              {headings.join(", ")}{/each}{#if earlier.toUpdate.length}{missingFields.length ? "; " : ""}{@render ids(
                earlier.toUpdate.map((p) => p.id),
              )}
              {earlier.toUpdate.length === 1 ? "is" : "are"} on an earlier text{/if}{#if earlier.toFit.length}{missingFields.length ||
              earlier.toUpdate.length
                ? "; "
                : ""}{@render ids(earlier.toFit.map(({ p }) => p.id))}
              {earlier.toFit.length === 1 ? "was" : "were"} decided on the earlier text{/if}{#each todo.wording as { p, problem }, i (p.id)}{i ||
              missingFields.length ||
              behind.length
                ? "; "
                : ""}{@render note(p.id)}: {problem.replace(/\.$/, "")}{/each}.
          </p>
        {/if}
        {#if unsettledText}
          <p>
            {blockers > 0 ? "The text is not settled either" : "It can be published, but the text is not settled"}: {#each todo.blanks as { p, names }, i (p.id)}{i
                ? "; "
                : ""}{@render note(p.id)} leaves {names.length === 1 ? "a blank" : `${names.length} blanks`} to fill{/each}{#each todo.alternatives as group, i (i)}{i ||
              todo.blanks.length
                ? "; "
                : ""}{@render noteList(group)} compete and are {group.length === 2 ? "both" : "all"} in the report{/each}{#each todo.overlaps as group, i (i)}{i ||
              todo.blanks.length ||
              todo.alternatives.length
                ? "; "
                : ""}{@render noteList(group)} change the same words{/each}.
          </p>
        {/if}
        {#if blockers === 0 && !unsettledText && !agreedAgain.length}<p>Nothing blocks publishing what is in the report so far.</p>{/if}
      {/if}
      {#if agreedAgain.length}
        <p>
          {agreedAgain.length === 1 ? "1 item agreed earlier is open again" : `${agreedAgain.length} items agreed earlier are open again`}: {@render noteList(
            agreedAgain,
          )}.
        </p>
      {/if}
    </section>
    {#if out.adopted.length}
      <p class="meta no-print">Left out, already in the adopted text: {out.adopted.map((p) => `#${p.id} ${p.title}`).join(", ")}.</p>
    {/if}
    {#if out.withParent.length}
      <p class="meta no-print">
        Left out with the proposal each amends, though its own change is not in the adopted text: {out.withParent
          .map(({ p, parent }) => `#${p.id} ${p.title} (amends #${parent})`)
          .join(", ")}.
      </p>
    {/if}
    {#if entries.length === 0 && !illustration}
      <div class="empty">
        <p class="lead">No proposal is recommended yet.</p>
        <p>
          The report fills in as the chair records decisions.
          {#if packageLabels.length > 0}
            A proposal is recommended when its status is {packageLabels.join(" or ")}.
          {:else}
            No status in this set’s configuration makes a proposal recommended.
          {/if}
        </p>
        {@render lastPublished()}
        <a class="btn" href={`#/${set.id}`}>Go to proposals</a>
      </div>
    {/if}
    {#if entries.length > 0 && canPublish}
      <section class="no-print todo" aria-label="Before you publish">
        <h2>Before you publish</h2>
        {#if todoCount === 0}<p>Nothing here stops publication or leaves the delegate text open.</p>{/if}
        {#if blockers > 0}
          <h3>Stops publication</h3>
          {#if behind.length > 0}
            <section aria-label="On an earlier text">
              <h4>On an earlier text</h4>
              <p>
                {behind.length === 1 ? "1 recommended proposal is" : `${behind.length} recommended proposals are`} on an earlier text. The Report
                and Notice show only saved wording, so {earlier.toFit.length ? "deal with" : "update"}
                {behind.length === 1 ? "it" : "them"} first:
              </p>
              <ul>
                {#each behind as p (p.id)}
                  {@const fit = earlier.toFit.find((x) => x.p === p)}
                  <li>
                    <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{#if fit}{DOT}Decided on the earlier
                      text. Next: {fit.next}{/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
          <UpdateAll {set} scope="package" />
          {#if missingFields.length}
            <section aria-label="Fields needed for publication">
              <h4>Fields needed for publication</h4>
              <ul>
                {#each missingFields as { id, headings } (id)}
                  <li>
                    <a
                      href={hashFor({ kind: "proposal", set: set.id, id, ...(fixable(headings) && { activity: "explanation" as const }) })}
                    >
                      #{id}
                      {titles[id]}
                    </a>{DOT}{headings.join(", ")}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
          {#if todo.wording.length}
            <section aria-label="Decisions without verified wording">
              <h4>Decisions without verified wording</h4>
              <p>These appear in the Report without wording and fall outside the Notice’s scope.</p>
              <ul>
                {#each todo.wording as { p, problem } (p.id)}
                  <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{DOT}{problem}</li>
                {/each}
              </ul>
            </section>
          {/if}
        {/if}
        {#if todo.unsigned.length}
          <section aria-label="Minority reports short of signers">
            <h3>Will be left out</h3>
            <ul>
              {#each todo.unsigned as { p, needs } (p.id)}
                <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{DOT}{moreSigners(needs)}</li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if todoCount > blockers}
          <h3>Can publish, but the full text is not settled</h3>
          {#if todo.overlaps.length}
            <section aria-label="Overlapping changes">
              <h4>Overlapping changes</h4>
              <p>
                {illustration
                  ? "The recommended proposals’ full text is withheld while these change the same words; an illustration that leaves one out resolves it."
                  : "The full text is withheld while these change the same words."} <a href={combineHref}>See them in Combined</a>.
              </p>
              <ul>
                {#each todo.overlaps as group, i (i)}<li>{@render ids(group)}</li>{/each}
              </ul>
            </section>
          {/if}
          {#if todo.alternatives.length}
            <section aria-label="Competing versions selected together">
              <h4>Competing versions selected together</h4>
              <p>The Report and Notice keep both. The full text needs <a href={combineHref}>an illustration chosen in Combined</a>.</p>
              <ul>
                {#each todo.alternatives as group, i (i)}<li>{@render ids(group)}</li>{/each}
              </ul>
            </section>
          {/if}
          {#if unsettled.length}
            <section aria-label="Amendments still to settle">
              <h4 id="amendments-to-settle" tabindex="-1">Amendments still to settle</h4>
              <p>The recommended wording can still change.</p>
              <ul>
                {#each unsettled as { p, parent, folds } (p.id)}
                  <li>
                    <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{DOT}{folds
                      ? "adopted, not yet folded into"
                      : "not yet decided, amends"} #{parent}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
          {#if reopened.length}
            <section aria-label="Reopened, not decided again">
              <h4>Reopened, not decided again</h4>
              <ul>
                {#each reopened as { p, label, date, why } (p.id)}
                  <li>
                    <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{DOT}was {label}{date
                      ? ` on ${fmtDate(date)}`
                      : ""}, reopened{why ? ` (${why})` : ""}, not decided again
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
          {#if neverDecided.length}
            <section aria-label="Proposals with no recorded decision">
              <h4 id="undecided-proposals" tabindex="-1">Proposals with no recorded decision</h4>
              <p>
                Open, and not among the recommended proposals or the amendments to them. <a
                  href={hashFor({ kind: "set", set: set.id, filter: "pending" })}
                >
                  See the awaiting-decision list
                </a>.
              </p>
              <ul>
                {#each neverDecided as p (p.id)}
                  <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a></li>
                {/each}
              </ul>
            </section>
          {/if}
          {#if todo.heldOver.length}
            <section aria-label="Held over">
              <h4>Held over</h4>
              <p>The committee put these off to a later date. They stay open and not among the recommended proposals until then.</p>
              <ul>
                {#each todo.heldOver as { p, to } (p.id)}
                  <li>
                    <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{DOT}held over to {fmtDate(to)}
                  </li>
                {/each}
              </ul>
            </section>
          {/if}
          {#if todo.blanks.length}
            <section aria-label="Blanks without a value">
              <h4>Blanks without a value</h4>
              <p>The full text prints these unfilled. <a href={combineHref}>Fill them in Combined</a>.</p>
              <ul>
                {#each todo.blanks as { p, names } (p.id)}
                  <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{DOT}{names.join(", ")}</li>
                {/each}
              </ul>
            </section>
          {/if}
          {#if todo.citations.length}
            <h4>Citations to review</h4>
            <CitationWarnings {set} warnings={todo.citations} />
          {/if}
        {/if}
      </section>
    {/if}
    {#if waiting.length}
      <section class="no-print group" aria-labelledby="waiting-signers">
        <h2 id="waiting-signers">Minority reports waiting for signers</h2>
        <p>Not printed as minority reports until enough members sign.</p>
        <ul>
          {#each waiting as { p, needs } (p.id)}
            <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a>{DOT}{moreSigners(needs)}</li>
          {/each}
        </ul>
      </section>
    {/if}
    <!-- What acts on this year's draft, kept apart from the lists of what was published. -->
    <div class="no-print group">
      <!-- The one reading is marked busy, not disabled: a disabled button drops focus. A second press makes no second file. -->
      <div class="no-print toolbar">
        {#if canPublish}<PublishEdition
            {set}
            {snapshot}
            {illustration}
            amendments={todo.unsettled.filter((x) => !x.folds).map((x) => x.p.id)}
          />{/if}
        {#if !hasFinal}<button
            type="button"
            class="btn is-wrap"
            title={`Download ${entries.length ? "the recommended wording and an index of the other proposals and amendments" : "an index of proposals and amendments"}, without comments.`}
            aria-busy={downloading === "docx"}
            disabled={downloading === "zip"}
            onclick={() => downloadInterim("docx")}
          >
            Download interim report (.docx)
          </button>{/if}
        <button
          type="button"
          class="btn is-wrap"
          title="Download the report with the comments on every proposal, the committee’s record as data, and a list of the files. Notes on the adopted text and suggested wordings are not in it."
          aria-busy={downloading === "zip"}
          disabled={downloading === "docx"}
          onclick={() => downloadInterim("zip")}
        >
          Download full record (.zip)
        </button>
        {#if !hasFinal}<a
            href={hashFor({ kind: "set", set: set.id, filter: "pending" })}
            title="Read the wording of proposals not in the interim report."
          >
            Pending proposals
          </a>{/if}
      </div>
      {#if downloadError}
        <p class="notice no-print" role="alert">
          {downloadError === "read"
            ? "Couldn’t read the current record, so no file was made. Try again when you are connected."
            : "Couldn’t prepare the interim record. Try downloading it again."}
        </p>
      {/if}
    </div>
    {#if history.length}
      <section class="no-print group" aria-label="Published editions">
        <h2 id="published-editions" tabindex="-1">Published editions</h2>
        {#if set.config.cycle}<h3>{set.config.cycle}</h3>{/if}
        <p><a href={hashFor({ kind: "reports", set: set.id, edition: "latest" })}>Latest edition</a></p>
        <ul>
          {#each history as item (item.slug)}{@render editionRow(item)}{/each}
        </ul>
        {#if history.length > 1}
          <div class="toolbar compare">
            <label>
              Older edition <select bind:value={compareOlder}>
                <option value="">Choose edition</option>
                {#each history as item (item.slug)}<option value={item.slug}>{editionLabel(item)}</option>{/each}
              </select>
            </label>
            <label>
              Newer edition <select bind:value={compareNewer}>
                <option value="">Choose edition</option>
                {#each history as item (item.slug)}<option value={item.slug}>{editionLabel(item)}</option>{/each}
              </select>
            </label>
            {#if listed(compareOlder) && listed(compareNewer) && compareOlder !== compareNewer}
              <a href={hashFor({ kind: "reports", set: set.id, compare: [compareOlder, compareNewer] })}>Compare editions</a>
            {/if}
          </div>
        {/if}
      </section>
    {/if}
    {#if earlierYears.length}
      <section class="no-print group" aria-label="Previous years">
        <h2 id="previous-years" tabindex="-1">Previous years</h2>
        <p>What the committee reported in earlier years. They are not the adopted text.</p>
        {#each earlierYears as { year, label, editions } (year)}
          <h3>{label || "Earlier"}</h3>
          <ul>
            {#each editions as item (item.slug)}{@render editionRow(item)}{/each}
          </ul>
        {/each}
      </section>
    {/if}

    {#if entries.length === 0 && !illustration}
      {#if view === "report"}
        {@render minorityReports()}
        {@render closingList()}
        {@render writeMinority()}
      {/if}
    {:else}
      {#if behind.length === 0}
        <div class="toolbar no-print views">
          <Seg label="Document" name="reports-view" options={views} bind:value={view} />
          <span class="spacer"></span>
          <button
            type="button"
            class="btn is-plain"
            disabled={view === "composite" && !!illustrated.problem}
            onclick={() => window.print()}
          >
            Print
          </button>
        </div>
      {/if}

      {#if behind.length > 0}
        <p class="no-print">
          The Report, Notice and full text show only saved wording, so they wait until {canPublish
            ? "the proposals above are"
            : `the chair or an admin brings ${behind.length === 1 ? "this proposal" : "these proposals"} up to date`}{canPublish
            ? " updated"
            : ""}. The chair first reopens a decided proposal that no longer fits the adopted text.
        </p>
        {#if !canPublish}
          <ul class="no-print">
            {#each behind as p (p.id)}
              <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a></li>
            {/each}
          </ul>
        {/if}
      {:else if view === "composite"}
        <section aria-label="Full text as amended">
          <h2 class="no-print">{TITLES.composite}</h2>
          <p>
            {illustration
              ? "Each document in full, as it would read under the selection chosen in Combined."
              : "Each document in full, as it would read if every recommended change is adopted."} For reading only: the Notice is what members
            vote on.
          </p>
          <p class="meta">
            Unofficial full text as amended — not adopted text · {illustration ? "Selection from Combined" : "Recommended proposals"}
          </p>
          {#if illustrated.problem}
            <p class="notice" role="status">{illustrated.problem}</p>
            {#each withheld.overlaps as group, i (i)}<p>{@render ids(group)} change the same words.</p>{/each}
            {#each withheld.alternatives as group, i (i)}<p>{@render ids(group)} are competing versions.</p>{/each}
            {#if withheld.overlaps.length || withheld.alternatives.length}
              <p>
                Choose an illustration in <a href={combineHref}>Combined</a>, or publish without the full text as amended: the Report and
                Notice still carry every recommendation.
              </p>
            {/if}
            {#each illustrated.documents as d (d.id)}
              {#each d.diagnostics as issue, i (i)}<p class="notice">{issue.message}</p>{/each}
            {/each}
          {:else}
            {#if illustration}<CitationWarnings {set} warnings={illustrated.citations} />{/if}
            {#each illustrated.documents as d (d.id)}
              <section aria-label={docTitle(d.id)}>
                <h2>{docTitle(d.id)}</h2>
                <Redline base={d.base} segments={d.segments} mode="clean" {titles} scopedBlanks={choices} scopedPicks={shownSel.blanks} />
              </section>
            {/each}
          {/if}
          <!-- The full text carries no proposal ids, so the ones it is built from are listed after it. -->
          <p class="meta">Built from {@render ids(illustrated.ids)}.</p>
        </section>
      {:else if view === "report"}
        <section id="report">
          <h2 class="no-print">{TITLES.report}</h2>
          <p>Each proposal is shown against the current text alone; it does not account for other proposals.</p>
          {#if illustration}
            <section aria-label="Illustrated locations">
              <h3>Illustrated locations</h3>
              <p>Selection · {illustrated.ids.map((id) => "#" + id).join(", ")}</p>
              {#each illustrated.documents as d (d.id)}
                {#each d.locations.filter((loc) => loc.adopted !== loc.projected) as loc (`${loc.id}:${loc.line}`)}
                  <p>
                    <a href={hashFor({ kind: "proposal", set: set.id, id: loc.id })}>Proposal {loc.id}</a> ·
                    <span>adopted {loc.adopted} → projected {loc.projected}</span>
                  </p>
                {/each}
              {/each}
              <CitationWarnings {set} warnings={illustrated.citations} />
            </section>
          {/if}
          {#each entries as { p, decision, placement, procedure, wordingProblem, passages, numberingProblems, citations }, position (p.id)}
            {#if parts.has(position)}<h2>{parts.get(position)}</h2>{/if}
            <article>
              <h3>#{p.id} — {p.title}</h3>
              {#if p.condition}<p><DependsLine {set} line={p.condition} /></p>{/if}
              {#if p.goesWith}<p><DependsLine {set} line={goesWithLine(p)} goes /></p>{/if}
              {#if placement?.placement === "reserve" && !placement.vote}<p class="meta">If time permits</p>{/if}
              {#if p.passedFirst}<p class="meta">Passed first in {p.passedFirst}: up for ratification as it stands</p>{/if}
              {#each numberingProblems ?? [] as problem, i (i)}<p class="notice">Numbering review required. {problem}</p>{/each}
              <CitationWarnings {set} warnings={citations ?? []} />
              <p>
                Report item {position + 1}<span class="only-wide">&nbsp;·</span>
                <StatusChip
                  def={statusChipOf(set, p).def}
                  id={p.status}
                  entry={decision}
                  placement={placement?.placement}
                />{@render decisionFacts(decision)}
              </p>
              {#if placement?.vote}<p class="meta">
                  {placement.placement === "reserve"
                    ? unbroken(`${reserveLine(placement.vote)} · Motion: ${placement.vote.question}`)
                    : unbroken(
                        editionPlacementText({ ...placement.vote, ...(placement.vote.date && { date: fmtDate(placement.vote.date) }) }),
                      )}
                </p>{/if}
              {#if waitingOn(p.id).length}
                {@const pending = waitingOn(p.id)}
                <p class="meta" id={`amendment-waiting-${p.id}`} tabindex="-1">
                  {pending.length > 1 ? "Amendments are" : "An amendment is"} not yet decided: {#each pending as amendment, i (amendment)}{i
                      ? ", "
                      : ""}<a href={hashFor({ kind: "proposal", set: set.id, id: amendment })}>#{amendment}</a>{/each}.
                </p>
              {/if}
              {#if procedure}<ProcBadge label={procedure.label} detail={procedure.detail} />{/if}
              {#if wordingProblem}<p class="meta">{wordingProblem}</p>{/if}
              {@render changes(p, passages)}
              {#if also.get(p.id)}<p>{also.get(p.id)}</p>{/if}
              {#if chosenLine(p)}<p>{chosenLine(p)}</p>{/if}
              {@render reasons(p)}
            </article>
          {/each}
          {@render minorityReports()}
          {@render closingList()}
          {@render writeMinority()}
        </section>
      {:else}
        <section id="notice">
          <h2 class="no-print">{TITLES.notice}</h2>
          {#if noticedIds.length}
            <p>
              This notice covers: {noticedIds.join(", ")}. An amendment offered on the floor to a noticed bylaw amendment cannot go beyond
              what this notice covers, so any range or competing version the committee wants available on the floor must appear here.
            </p>
          {:else}
            <p>No recommended proposal has verified wording for notice.</p>
          {/if}
          {#each entries as { p, placement, procedure, wordingProblem, passages, numberingProblems, citations }, position (p.id)}
            {#if parts.has(position)}<h2>{parts.get(position)}</h2>{/if}
            {@const competing = competingIds(set.proposals, p)}
            {@const single = wordingProblem ? undefined : combineSet(set, [p.id])}
            <article>
              <h3>#{p.id} — {p.title}</h3>
              {#if p.condition}<p><DependsLine {set} line={p.condition} /></p>{/if}
              {#if p.goesWith}<p><DependsLine {set} line={goesWithLine(p)} goes /></p>{/if}
              {#if placement?.placement === "reserve"}<p class="meta">If time permits</p>{/if}
              {#if p.passedFirst}<p class="meta">Passed first in {p.passedFirst}: up for ratification as it stands</p>{/if}
              {#if wordingProblem}<p class="meta">{wordingProblem}</p>{/if}
              {#each numberingProblems ?? [] as problem, i (i)}<p class="notice">Numbering review required. {problem}</p>{/each}
              <CitationWarnings {set} warnings={citations ?? []} />
              {#each passages as x, i (i)}
                <div>
                  <p>{x.statement}</p>
                  <!-- Paper shows each change once, in the redline below. -->
                  <div class="no-print">{@render wording(x, p.blanks)}</div>
                </div>
              {/each}
              {#if procedure}<ProcBadge label={procedure.label} detail={procedure.detail} />{/if}
              {#each publishableMinority(snapshot, set, new Set( [p.id] )).filter((q) => q.minorityReport?.for === p.id && q.id !== p.id) as q (q.id)}
                <p class="meta">A minority report, #{q.id}, answers this item. It is printed in the Report, not in this Notice.</p>
              {/each}
              {#each [{ lead: "Competing versions in this notice:", ids: competing.filter( (a) => noticed.has(a) ) }, { lead: "Competing versions not in this notice:", ids: undecidedIds( set, competing.filter((a) => !noticed.has(a)) ) }] as group (group.lead)}
                {#if group.ids.length > 0}
                  <p>
                    {group.lead}
                    {#each group.ids as alt, i (alt)}<span>
                        {#if i > 0},
                        {/if}<a href={`#/${set.id}/p/${alt}`}>#{alt}</a>
                      </span>{/each}
                  </p>
                {/if}
              {/each}
              {#each docsOf(passages) as docId (docId)}
                {@const doc = set.documents.find((d) => d.id === docId)}
                {@const r = single?.perDoc[docId]}
                {#if r && doc && single}
                  <h4>{docTitle(docId)}</h4>
                  <Redline
                    base={splitlines(doc.base.text)}
                    structure={set.config.documents.find((c) => c.id === docId)?.structure}
                    segments={numberedSegments(r.segments, single.numbering[docId]!)}
                    mode="changes-only"
                    literalBlanks={true}
                    blanks={p.blanks}
                    {titles}
                    linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
                  />
                {/if}
              {/each}
              {#if !wordingProblem && Object.keys(p.blanks).length > 0}
                <div>
                  <h4>Blanks</h4>
                  <ul>
                    {#each Object.entries(p.blanks) as [bname, b] (bname)}
                      <li>{blankWords(bname, b)}: options: {b.candidates.join(" / ") || "(none)"}</li>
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
    .print-only {
      display: none;
    }
  }
  .insertion-context {
    color: var(--ink-2);
  }
  /* A proposal's letter alone is too small a target: at least 24px each way. */
  .standing a {
    display: inline-block;
    min-inline-size: var(--s-5);
    min-block-size: var(--s-5);
    text-align: center;
  }
  /* The gap to the downloads under an empty report was as tall as a missing section. */
  .empty {
    padding-bottom: var(--s-4);
  }
  /* The lists after the items are parts of their own, apart from the text above. */
  .part {
    margin-top: var(--s-6);
  }
  .part h2 {
    margin-bottom: var(--s-3);
  }
  /* A part's heading ("Problem") and a document's context headings sit under the item's h3, so they are never larger than it. */
  #report h4,
  #report :global(.doc :is(h2, h3)) {
    font-size: var(--t-body);
  }
  #report :global(.context-head) {
    margin: var(--s-3) 0 var(--s-2);
    padding: 0;
    border: 0;
  }
  /* The count is part of the report: a phone, or a narrow sheet, keeps it. */
  #report :global(.chip > .vote) {
    display: inline;
  }
  /* Headings carry no margin of their own (tokens.css). */
  .todo {
    margin-top: var(--s-6);
  }
  .todo h3 {
    margin: var(--s-4) 0 var(--s-2);
  }
  .group {
    margin-top: var(--s-7);
  }
  .group h2,
  .group h3 {
    margin-bottom: var(--s-3);
  }
  .group h3 {
    margin-top: var(--s-5);
  }
  .views {
    margin: var(--s-5) 0;
  }
  /* Three long names wrapped to two rows on a phone did not read as one choice: one to a row. */
  @media screen and (width < 42rem) {
    .views :global(.seg) {
      display: grid;
    }
    .views :global(.seg label) {
      justify-content: center;
    }
  }
  .compare {
    margin-top: var(--s-4);
  }
  @media print {
    main {
      page: draft;
    }
    main.print-composite {
      page: composite;
    }
    /* A count of unchanged sections opens nothing on paper, and the last one can take a page to itself. */
    #notice :global(.gap),
    #report :global(.gap) {
      display: none;
    }
    /* On paper a result is words, not a coloured block, and nothing is a link. */
    main :global(.chip) {
      background: none;
      border: 0;
      padding: 0;
      color: inherit;
    }
    main :global(a) {
      color: inherit;
      text-decoration: none;
    }
    /* An item's heading, and the lines under it, stay with its first change; so does a document's name. */
    article > h3,
    article > p,
    #notice h4,
    #report h4 {
      break-after: avoid;
    }
  }

  article {
    margin-top: var(--s-6);
  }
</style>
