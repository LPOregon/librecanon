<script lang="ts">
  import { tick } from "svelte";
  import { diffLines } from "diff";
  import { wordDiff } from "../../core/wordDiff";
  import Contents from "../Contents.svelte";
  import Markdown from "../Markdown.svelte";
  import Seg from "../Seg.svelte";
  import { cycleSlug } from "../../core/admin";
  import { textLabel } from "../../core/docLabel";
  import { shownCarried } from "../../core/proposalView";
  import { editionHistory, editionYear, yearEditions, type EditionExtras } from "../../core/edition";
  import { unitWords } from "../../core/edit/sections";
  import { plainLine, textBlocks, tocOf, type TocEntry } from "../../core/outline";
  import { blankWords, plainBlanks, type BlankDef, type BlankPart } from "../../core/redline";
  import { fmtDate, unbroken } from "../../core/format";
  import { copyLink } from "../copyLink";
  import Toast from "../Toast.svelte";
  import LinkField from "../LinkField.svelte";
  import { isNoChange, NO_CHANGE_ASK, signerLine } from "../../core/minority";
  import { askedSentence, asksAdoption, ASKS_ADOPTION, restatedWords } from "../../core/decision";
  import {
    rationaleFor,
    editionAmendment,
    editionAnswersLine,
    editionBlankCandidates,
    editionClosingLists,
    editionComposite,
    editionEarlierWording,
    editionRestated,
    editionItemHeading,
    editionCutIds,
    editionCutItems,
    editionCutLines,
    editionDecisions,
    editionDecisionLines,
    editionDesignation,
    editionPlacementLabel,
    editionPlacementLabelOf,
    editionPlacementLines,
    editionDocumentTitle,
    editionIllustrationText,
    editionItems,
    editionKey,
    editionLinks,
    editionMasthead,
    editionDocx,
    editionGoesWith,
    editionOutput,
    editionPlaced,
    editionPlaces,
    type PlacedPassage,
    editionWarning,
    type EditionView,
    idParts,
    NOTHING_REPLACED,
    pastYearLine,
  } from "../../core/editionOutput";
  import { changeLines, diffEditions } from "../../core/report";
  import { hashFor } from "../../core/route";
  import { publicRead } from "../../core/sample";
  import type { EditionDoc, FrozenProposal, SetConfig, SetSnapshot, Visibility } from "../../core/snapshot";

  type Edition = EditionDoc & EditionExtras;
  let {
    set,
    edition,
    complete,
    compare,
    visibility,
    revision,
  }: {
    set: SetSnapshot;
    edition?: string | undefined;
    complete?: boolean | undefined;
    compare?: [string, string] | undefined;
    visibility: Visibility;
    revision: number;
  } = $props();
  const selected = $derived(edition === "latest" ? editionHistory(yearEditions(set))[0]?.slug : edition);
  // The edition before it in its own year: an earlier year's report is never what a new year's first draft changed.
  const predecessor = $derived.by(() => {
    const year = editionYear(selected ?? "");
    const history = editionHistory(set.editions.filter((e) => editionYear(e.slug) === year));
    const index = history.findIndex((e) => e.slug === selected);
    return index >= 0 ? history[index + 1]?.slug : undefined;
  });
  let current = $state<Edition>();
  let older = $state<Edition>();
  let view = $state<EditionView>("report");
  let error = $state("");
  let refresh = $state(0);
  let packetDiffOpen = $state(false);
  let loadedSelection = "";
  let main: HTMLElement | undefined = $state();
  // The newest edition of the same year, when the one open is not it.
  const later = $derived.by(() => {
    const year = editionYear(selected ?? "");
    const history = editionHistory(set.editions.filter((e) => editionYear(e.slug) === year));
    return history.findIndex((e) => e.slug === selected) > 0 ? history[0] : undefined;
  });
  const live = $derived(hashFor({ kind: "reports", set: set.id }));
  const comparison = $derived(current && older ? diffEditions(older, current) : undefined);
  const canShowComposite = $derived(!!current?.composite.included && !!current.compositeTexts);
  const supplement = $derived(current?.supplement);
  const viewOptions = $derived([
    ...(supplement ? [{ value: "supplement" as const, label: "Supplement" }] : []),
    { value: "report" as const, label: supplement ? "Complete report" : "Report" },
    { value: "notice" as const, label: "Notice" },
    ...(canShowComposite ? [{ value: "composite" as const, label: "Full text as amended" }] : []),
  ]);
  const items = $derived(current ? editionItems(current, view) : []);
  const cutItems = $derived(current ? editionCutItems(current, view) : []);
  const explained = $derived(current ? editionCutIds(current) : new Set<string>());
  const packetDiff = $derived(
    packetDiffOpen && older && current
      ? diffLines(editionOutput(older, "report", false), editionOutput(current, "report", false), { timeout: 250 })
      : undefined,
  );

  /** The full text shows one document or, with "", all of them; so do its files and its print. */
  let picked = $state("");
  const only = $derived(current?.documents.some((d) => d.id === picked) ? picked : "");
  const shownDocs = $derived(current?.documents.filter((d) => !only || d.id === only) ?? []);
  const known = $derived(new Set(set.proposals.map((p) => p.id)));

  // A contents entry's `line` numbers the headings of the view it is in; each heading carries the same number.
  const sectionLine = (heading: string) =>
    ["Minority reports", "Interactions", "Removed from the report", "Not recommended", "Held over"].indexOf(heading);
  const SECTIONS = 1000;
  const reportToc = $derived.by((): TocEntry[] => {
    if (!current) return [];
    const [own, minority] = [items.filter((p) => !p.minorityReport), items.filter((p) => p.minorityReport)];
    const entry = (p: FrozenProposal): TocEntry => ({
      line: items.indexOf(p),
      text: [editionItemHeading(current!, p), editionPlacementLabel(p) && `(${editionPlacementLabel(p).toLowerCase()})`]
        .filter(Boolean)
        .join(" "),
      sections: [],
    });
    const section = (text: string, sections: TocEntry["sections"] = []): TocEntry => ({
      line: SECTIONS + sectionLine(text),
      text,
      sections,
    });
    return [
      ...own.map(entry),
      ...(view !== "notice" && minority.length ? [section("Minority reports", minority.map(entry))] : []),
      ...(view !== "notice" && current.interactions?.length ? [section("Interactions")] : []),
      ...(view !== "notice" && cutItems.length ? [section("Removed from the report")] : []),
      ...(view === "report" ? editionClosingLists(current).map((list) => section(list.heading)) : []),
    ];
  });
  async function goTo(key: string) {
    const heading = main?.querySelector<HTMLElement>(`[data-contents="${key}"]`);
    heading?.scrollIntoView();
    heading?.focus({ preventScroll: true });
  }

  const link = (slug: string) => hashFor({ kind: "reports", set: set.id, edition: slug });
  const compareLink = (a: string, b: string) => hashFor({ kind: "reports", set: set.id, compare: [a, b] });

  async function readEdition(setId: string, slug: string, signal: AbortSignal): Promise<Edition> {
    const response = await fetch(publicRead(`/api/editions/${encodeURIComponent(setId)}/${encodeURIComponent(slug)}`), {
      cache: "no-cache",
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    if (response.status === 404) throw new Error("Edition not found.");
    if (response.status === 401 || response.status === 403 || response.type === "opaqueredirect")
      throw new Error("Sign in with access to this edition.");
    if (!response.ok || !response.headers.get("content-type")?.includes("application/json"))
      throw new Error("Couldn’t load the edition. Try again.");
    const doc: Edition = await response.json();
    if (doc.v !== 2 || doc.set !== setId || doc.slug !== slug) throw new Error("This edition could not be read.");
    return doc;
  }

  $effect(() => {
    // Revalidate the audience projection whenever the shared record changes.
    void visibility;
    void revision;
    void refresh;
    const setId = set.id;
    const slug = compare?.[1] ?? selected;
    const prior = compare?.[0] ?? (selected && predecessor);
    const comparing = !!compare;
    const showComplete = complete;
    const selection = JSON.stringify([setId, slug, compare?.[0], showComplete]);
    const changedRoute = selection !== loadedSelection;
    const controller = new AbortController();
    current = undefined;
    older = undefined;
    error = "";
    if (changedRoute) packetDiffOpen = false;
    if (!slug) {
      error = `No edition has been published in ${set.config.cycle}.`;
      return;
    }
    void (async () => {
      try {
        const doc = await readEdition(setId, slug, controller.signal);
        if (controller.signal.aborted) return;
        if (!comparing) {
          current = doc;
          if (changedRoute) {
            loadedSelection = selection;
            view = !showComplete && doc.supplement ? "supplement" : "report";
            await tick();
            if (!controller.signal.aborted) main?.focus();
          }
        }
        const previous =
          prior && prior !== slug
            ? await readEdition(setId, prior, controller.signal).catch((cause: unknown) => {
                if (comparing) throw cause;
                return undefined;
              })
            : comparing
              ? doc
              : undefined;
        if (controller.signal.aborted) return;
        older = previous;
        current = doc;
        loadedSelection = selection;
        await tick();
        if (comparing && changedRoute && !controller.signal.aborted) main?.focus();
      } catch (cause) {
        if (!controller.signal.aborted) error = cause instanceof Error ? cause.message : "Couldn’t load the edition.";
      }
    })();
    return () => controller.abort();
  });

  // Escape every CSS string delimiter and line break before putting a published title in a page margin.
  const cssString = (text: string) =>
    '"' + text.replace(/["\\\u0000-\u001f\u007f]/g, (c) => "\\" + c.codePointAt(0)!.toString(16) + " ") + '"';
  // The running head is one line on paper: a long title ends in an ellipsis, and the whole of it heads the first page.
  const cut = (text: string, room: number) => {
    const letters = [...text];
    return letters.length <= room
      ? text
      : `${letters
          .slice(0, room - 1)
          .join("")
          .trimEnd()}…`;
  };
  $effect(() => {
    if (!current || compare) return;
    const warning = editionWarning(current, view);
    // About 115 characters of 9pt stand across the page; the warning is never cut.
    const header = [cut(current.name, Math.max(24, 112 - warning.length)), warning].filter(Boolean).join(" · ");
    const style = document.createElement("style");
    style.textContent = `@page published-edition {
      @top-left { content: ${cssString(header)}; font-size: 9pt; }
      @bottom-left { content: ${cssString(editionMasthead(current))}; font-size: 9pt; }
    }`;
    document.head.append(style);
    return () => style.remove();
  });

  const proposalText = (p?: FrozenProposal) =>
    p
      ? [
          p.title,
          ...p.body.map((part) => `${part.heading}\n${part.text}`),
          ...(p.passages ?? []).map((passage) =>
            [passage.statement, ...passage.proposed.map(plainLine)].map((l) => plainBlanks(l, () => undefined, p.blanks)).join("\n"),
          ),
        ].join("\n\n")
      : "";

  const closedSince = (doc: Edition) => editionYear(doc.slug) !== cycleSlug(set.config.cycle ?? "");
  const options = (e: Edition) => ({ pastYear: closedSince(e), doc: only || undefined });
  const FORMATS = {
    md: { type: "text/markdown", build: (e: Edition) => editionOutput(e, view, true, window.location.href, options(e)) },
    txt: { type: "text/plain", build: (e: Edition) => editionOutput(e, view, false, window.location.href, options(e)) },
    docx: {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      build: (e: Edition) => editionDocx(e, view, window.location.href, options(e)),
    },
  };
  let toaster: Toast | undefined = $state();
  let manualLink = $state("");
  async function copyPermanentLink(slug: string) {
    const url = new URL(link(slug), window.location.href).href;
    manualLink = (await copyLink(url)) ? "" : url;
    if (!manualLink) toaster?.show("Link copied.");
  }
  function download(ext: keyof typeof FORMATS) {
    if (!current) return;
    const format = FORMATS[ext];
    const data = new Blob([format.build(current)], { type: format.type });
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url;
    const doc = view === "composite" && only ? `-${only}` : "";
    a.download = `${current.set}-${current.slug}-${view}${doc}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
</script>

<!-- Every proposal's id leads to its page; an id no longer in the set stays text. -->
{#snippet linked(text: string)}{#each idParts(text, known) as part, i (i)}{#if "id" in part}<a
        href={hashFor({ kind: "proposal", set: set.id, id: part.id })}
      >
        #{part.id}
      </a>{:else}{part.text}{/if}{/each}{/snippet}

{#snippet ids(list: string[])}{@render linked(list.map((id) => "#" + id).join(" "))}{/snippet}

{#snippet wording(tokens: BlankPart[], blanks: Record<string, BlankDef>)}{#each tokens as t, i (i)}{#if "blank" in t}<span
        class="blank is-empty"
      >
        {blankWords(t.blank, Object.hasOwn(blanks, t.blank) ? blanks[t.blank] : undefined)}
      </span>{:else}{t.text}{/if}{/each}{/snippet}

{#snippet passage(doc: Edition, item: PlacedPassage, notice: boolean, blanks: Record<string, BlankDef>)}
  {@const words = (l: string) => plainBlanks(plainLine(l), () => undefined, blanks)}
  <div class="edition-passage">
    <h4>{unbroken(item.place ?? editionDocumentTitle(doc, item.doc))}</h4>
    {#if item.also}<p>{@render linked(item.also)}</p>{/if}
    {#if notice}<p>{words(item.statement)}</p>{/if}
    <div class="edition-columns">
      <div>
        {#if item.insertionContext}<h5>{item.contextLabel ?? "Unchanged context"}</h5>
          <pre class="insertion-context">{item.insertionContext.map(words).join(" ")}</pre>
        {:else}<h5>Current wording</h5>
          <pre>{item.current.map(words).join("\n") || NOTHING_REPLACED}</pre>{/if}
      </div>
      <div>
        <h5>Will read</h5>
        <pre>{item.proposed.map(words).join("\n") || "(deletion)"}</pre>
      </div>
    </div>
    <h5>Proposed amendment</h5>
    {#each editionAmendment(item) as parts, i (i)}
      <pre>{#each parts as part, k (k)}{#if part.change === "del"}<del>{@render wording(part.tokens, blanks)}</del
            >{:else if part.change === "ins"}<ins>{@render wording(part.tokens, blanks)}</ins>{:else}{@render wording(
              part.tokens,
              blanks,
            )}{/if}{/each}</pre>
    {/each}
    {#if !notice && item.consequential}<p>{words(item.consequential)}</p>{/if}
  </div>
{/snippet}

{#snippet proposal(doc: Edition, p: FrozenProposal, notice: boolean)}
  {@const answers = editionAnswersLine(doc, p)}
  {@const placed = editionPlaced(doc, p)}
  <article>
    <h3 tabindex="-1" data-contents={items.indexOf(p)}>{@render linked(editionItemHeading(doc, p))}</h3>
    {#if editionPlacementLabel(p)}<p class="meta">{editionPlacementLabel(p)}</p>{/if}
    {#if p.origin}<p>Origin: {shownCarried(p.origin)}</p>{/if}
    {#if p.locations?.length}<p class="meta">{unbroken(editionPlaces(doc, p))}</p>{/if}
    {#if p.procedure}<p>{unbroken([p.procedure.label, p.procedure.detail].filter(Boolean).join(" · "))}</p>{/if}
    {#if p.condition}<p>Depends on: {p.condition}</p>{/if}
    {#if p.goesWith}<p>{@render linked(editionGoesWith(p))}</p>{/if}
    {#if p.alternatives?.length}<p>{@render linked(`Competing versions: ${p.alternatives.map((id) => "#" + id).join(", ")}`)}</p>{/if}
    {#if placed.also}<p>{@render linked(placed.also)}</p>{/if}
    {#if p.chose}<p>{p.chose}</p>{/if}
    {#if p.minorityReport}
      {#if asksAdoption(p)}
        <p>{ASKS_ADOPTION}</p>
        <p>{@render linked(askedSentence(p.id))}</p>
      {:else}
        <p>{@render linked(`The undersigned, a minority of the committee, present their views on #${p.minorityReport.for}.`)}</p>
      {/if}
      {#if isNoChange(p)}<p>{NO_CHANGE_ASK}</p>{/if}
      <ul>
        {#each p.minorityReport.signers as s, i (i)}<li>{signerLine(s)}</li>{/each}
      </ul>
    {/if}
    {#if !notice}
      {#if answers}<p>{@render linked(answers)}</p>{/if}
      {#each p.body as part}
        {@const note = rationaleFor(p.rationales, part.heading)}
        <h4>{part.heading}</h4>
        <div class="edition-prose"><Markdown text={part.text} /></div>
        {#if note}<p class="meta">{note}</p>{/if}
      {/each}
      {#each editionDecisions(p) as decision}
        {#each editionDecisionLines(p, decision, doc.statusLabels) as line}<p>{unbroken(line)}</p>{/each}
        {#if editionRestated(doc, p, decision)}<p>{restatedWords(decision.wording!.boundRev)}</p>{/if}
        {@const earlier = editionEarlierWording(doc, p, decision)}
        {#if earlier}
          <h4>Wording as decided then: revision {earlier.rev}</h4>
          {#if earlier.passages}{#each earlier.passages as item}{@render passage(doc, item, false, decision.wording?.blanks ?? {})}{/each}
          {:else}<p>Historical wording is unavailable.</p>{/if}
          {#each earlier.blanks as line}<p>{line}</p>{/each}
        {/if}
      {/each}
      {#each p.placementHistory ?? [] as vote (vote.id)}
        {#each editionPlacementLines(vote, editionPlacementLabelOf(p, vote)) as line}<p>{unbroken(line)}</p>{/each}
      {/each}
    {/if}
    {#each placed.passages as item}{@render passage(doc, item, notice, p.blanks ?? {})}{/each}
    {#each editionBlankCandidates(p.blanks ?? {}) as line}<p>{line}</p>{/each}
  </article>
{/snippet}

<!-- Said on the page and in a file made from it, from the live record: never in the frozen edition. -->
{#snippet pastYear(doc: Edition)}
  {#if closedSince(doc)}
    <p class="notice is-info">
      <span class="past-year">
        {pastYearLine(doc)} The text in force is on
        <a href={hashFor({ kind: "text", set: set.id })}>{textLabel(set.config.documents)}</a>.
      </span>
    </p>
  {/if}
{/snippet}

{#snippet section(heading: string)}
  <h2 tabindex="-1" data-contents={SECTIONS + sectionLine(heading)}>{heading}</h2>
{/snippet}

{#snippet coverNote(doc: Edition)}
  {#if doc.notes}<div class="edition-prose"><Markdown text={doc.notes} /></div>{/if}
{/snippet}

{#snippet changelog(diff: ReturnType<typeof diffEditions>)}
  <ul>
    {#each changeLines(diff) as line}<li>{@render linked(line)}</li>{/each}
  </ul>
{/snippet}

<main class="published-edition" class:edition-supplement={view === "supplement"} tabindex="-1" bind:this={main}>
  <p class="no-print"><a href={live}>Reports and edition history</a></p>
  {#if error}
    <h1>Published edition</h1>
    <p class="notice" role="alert">{error}</p>
    <button
      type="button"
      class="btn"
      onclick={() => {
        refresh += 1;
      }}
    >
      Try again
    </button>
  {:else if !current}
    <div role="status" aria-label="Loading">
      <span class="visually-hidden">Loading…</span>
      <span class="skeleton is-title" aria-hidden="true"></span>
      <span class="skeleton is-row" aria-hidden="true"></span>
      <span class="skeleton is-row" aria-hidden="true"></span>
    </div>
  {:else if compare && older && comparison}
    <h1>Compare editions</h1>
    <p>
      <a href={link(older.slug)}>{unbroken(`${editionDesignation(older)} · ${fmtDate(older.date)}`)}</a> →
      <a href={link(current.slug)}>{unbroken(`${editionDesignation(current)} · ${fmtDate(current.date)}`)}</a>
    </p>
    {@render changelog(comparison)}
    <button
      type="button"
      class="btn is-plain"
      aria-expanded={packetDiffOpen}
      onclick={() => {
        packetDiffOpen = !packetDiffOpen;
      }}
    >
      Whole report redline
    </button>
    {#if packetDiffOpen}
      {#if packetDiff}
        <pre>{#each packetDiff as part}{#if part.removed}<del>{part.value}</del>{:else if part.added}<ins>{part.value}</ins
              >{:else}{part.value}{/if}{/each}</pre>
      {:else}<p>This report is too large to compare as a whole. Compare each proposal below instead.</p>{/if}
    {/if}
    <div class="edition-columns">
      <section>
        <h2>{older.name}</h2>
        <p>{unbroken(editionMasthead(older))}</p>
        {@render pastYear(older)}
        {#if older.notes}<Markdown text={older.notes} />{/if}
      </section>
      <section>
        <h2>{current.name}</h2>
        <p>{unbroken(editionMasthead(current))}</p>
        {@render pastYear(current)}
        {#if current.notes}<Markdown text={current.notes} />{/if}
      </section>
    </div>
    {#each [...new Set([...current.proposals, ...older.proposals].map((p) => p.id))] as id (id)}
      {@const before = older.proposals.find((p) => p.id === id)}
      {@const after = current.proposals.find((p) => p.id === id)}
      {@const changes = wordDiff(proposalText(before), proposalText(after), { timeout: 100 })}
      <section class="edition-compare-item">
        <h2>{@render linked(`#${id} — ${after?.title ?? before?.title}`)}</h2>
        {#if changes?.some((part) => part.added || part.removed)}
          <h3>Changes to wording and report sections</h3>
          <pre>{#each changes as part}{#if part.removed}<del>{part.value}</del>{:else if part.added}<ins>{part.value}</ins
                >{:else}{part.value}{/if}{/each}</pre>
        {/if}
        <div class="edition-columns">
          <div>
            {#if before}{@render proposal(older, before, false)}{:else}<p>Absent from {editionDesignation(older)}.</p>{/if}
          </div>
          <div>
            {#if after}{@render proposal(current, after, false)}{:else}<p>Absent from {editionDesignation(current)}.</p>{/if}
          </div>
        </div>
      </section>
    {/each}
  {:else}
    <header>
      <!-- A title that already carries the year does not repeat it. -->
      <h1>
        {current.cycle ? (current.name.includes(current.cycle) ? "Report: " : `Report ${current.cycle}: `) : ""}{unbroken(current.name)}
      </h1>
      <p>{unbroken(editionMasthead(current))}</p>
    </header>
    {@render pastYear(current)}
    {#if later}
      <p class="meta no-print">A later edition exists: <a href={link(later.slug)}>{editionDesignation(later)}</a></p>
    {/if}
    {#if current.designation === "draft"}<p class="no-print">DRAFT — not for adoption</p>{/if}
    <p class="no-print toolbar">
      <span>Published by {current.publishedBy}</span>
      <button type="button" class="btn is-plain" onclick={() => copyPermanentLink(current!.slug)}>Copy permanent link</button>
    </p>
    {#if manualLink}<LinkField url={manualLink} onDone={() => (manualLink = "")} />{/if}
    {#if supplement}
      {@const links = editionLinks(current, window.location.href)}
      <p><a href={links.final}>Final edition</a> · <a href={links.complete}>Complete edition</a></p>
    {/if}
    <div class="toolbar no-print">
      <Seg label="Published document" name="edition-view" options={viewOptions} bind:value={view} />
      <button type="button" class="btn is-plain" onclick={() => window.print()}>Print</button>
      <button type="button" class="btn is-plain" onclick={() => download("md")}>Markdown</button>
      <button type="button" class="btn is-plain" onclick={() => download("txt")}>Plain text</button>
      <button type="button" class="btn is-plain" onclick={() => download("docx")}>Word</button>
    </div>
    {#if !current.composite.included}<p class="meta">Full text as amended omitted. {current.composite.reason}</p>{/if}
    {#if comparison && older}
      <details class="no-print">
        <summary>Changes since {editionDesignation(older)}</summary>
        {@render changelog(comparison)}
        <p><a href={compareLink(older.slug, current.slug)}>Compare editions</a></p>
      </details>
    {/if}
    {#if view === "composite" && current.composite.included && current.compositeTexts}
      {@render coverNote(current)}
      <h2>Unofficial full text as amended — not adopted text</h2>
      {#if current.documents.length > 1}
        <div class="no-print">
          <Seg
            label="Document"
            name="edition-document"
            options={[{ value: "", label: "All documents" }, ...current.documents.map((d) => ({ value: d.id, label: d.title }))]}
            bind:value={picked}
          />
        </div>
      {/if}
      <p>{@render linked(editionIllustrationText(current.composite))}</p>
      <details class="no-print">
        <summary>Contents</summary>
        {#each shownDocs as d (d.id)}
          {#if shownDocs.length > 1}<p class="label">{d.title}</p>{/if}
          <Contents
            toc={tocOf(textBlocks((current.compositeTexts[d.id] ?? "").split("\n")))}
            word={unitWords(d.structure as SetConfig["documents"][number]["structure"]).sub}
            go={(line) => goTo(`${d.id}-${line}`)}
          />
        {/each}
      </details>
      {#each shownDocs as d (d.id)}
        {@const text = editionComposite(current, d.id)}
        <h3>
          {d.title}{#if text.titleIds.length}{" "}<span class="meta">{@render ids(text.titleIds)}</span>{/if}
        </h3>
        <div class="edition-composite">
          {#each text.blocks as b (b.at)}
            <div>
              {#if b.level}<svelte:element this={`h${b.level + 2}`} tabindex="-1" data-contents={`${d.id}-${b.at}`}>
                  {b.text}
                </svelte:element>{:else}<p class:item={b.item}>{b.text}</p>{/if}<span class="meta">{@render ids(b.ids)}</span>
            </div>
          {/each}
        </div>
      {/each}
    {:else}
      <h2>{view === "notice" ? "Notice of proposed amendments" : view === "supplement" ? "Supplement changes" : "Committee Report"}</h2>
      {@render coverNote(current)}
      {#if view === "notice"}<p>This notice covers: the committee’s proposed amendments and competing versions listed below.</p>
      {:else}<p>Each proposal is shown against the current text at publication.</p>{/if}
      <p>{editionKey(current, view)}</p>
      {#if reportToc.length > 1}
        <details class="no-print">
          <summary>Contents</summary>
          <Contents toc={reportToc} word="report" go={(line) => goTo(String(line))} />
        </details>
      {/if}
      {#each items.filter((p) => !p.minorityReport) as p (p.id)}{@render proposal(current, p, view === "notice")}{/each}
      {#if view !== "notice"}
        {#if items.some((p) => p.minorityReport)}
          {@render section("Minority reports")}
          {#each items.filter((p) => p.minorityReport) as p (p.id)}{@render proposal(current, p, false)}{/each}
        {/if}
        {#if view === "supplement" && supplement}
          {@const removed = supplement.removed.filter((id) => !explained.has(id))}
          {#if removed.length}<p>
              {@render linked(`Removed from the recommended proposals: ${removed.map((id) => "#" + id).join(", ")}`)}
            </p>{/if}
          {#if !supplement.changed.length}<p>No recommendations changed since the preceding edition.</p>{/if}
        {/if}
        {#if current.interactions?.length}
          {@render section("Interactions")}
          <ul>
            {#each current.interactions as text}<li>{@render linked(text)}</li>{/each}
          </ul>
        {/if}
        {#if cutItems.length}
          {@render section("Removed from the report")}
          {#each cutItems as item (item.id)}
            <h3>{@render linked(`#${item.id} — ${item.title}`)}</h3>
            {#each editionCutLines(item) as line}<p>{@render linked(line)}</p>{/each}
          {/each}
        {/if}
        {#if view === "report"}
          {#each editionClosingLists(current) as list (list.heading)}
            {@render section(list.heading)}
            <ul>
              {#each list.lines as line}<li>{@render linked(line)}</li>{/each}
            </ul>
          {/each}
        {/if}
      {/if}
    {/if}
  {/if}
  <Toast bind:this={toaster} />
</main>

<style>
  details {
    margin-block-end: var(--s-4);
  }
  .insertion-context {
    color: var(--ink-2);
  }
  .past-year {
    min-width: 0;
  }
  article + article {
    margin-block-start: var(--s-6);
    border-block-start: 1px solid var(--line);
    padding-block-start: var(--s-4);
  }
  /* The full text is drawn as paragraphs, not as the stored lines. */
  .edition-composite {
    white-space: normal;
  }
  .edition-composite p {
    margin-block: 0 var(--s-3);
  }
  .edition-composite :is(h4, h5) {
    margin-block: var(--s-3) var(--s-2);
  }
  .edition-composite .item {
    padding-inline-start: var(--s-5);
    text-indent: calc(-1 * var(--s-5));
  }
  @media print {
    article > h3 ~ .meta {
      break-after: avoid;
    }
  }
</style>
