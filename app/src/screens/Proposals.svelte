<script lang="ts">
  import { tick } from "svelte";
  import { activityChanged, activityLabel, activityOwner, forgetPrivateActivity, readActivity, unseenItems } from "../core/proposalActivity";
  import { mayComment, session } from "../core/session";
  import { watchPassage } from "../core/passageUpdates";
  import { loadSuggestionActivity, SuggestionActivityDenied } from "../core/passageClient";
  import ProposalActivity from "./ProposalActivity.svelte";
  import UpdateAll from "./UpdateAll.svelte";
  import NewProposal from "./NewProposal.svelte";
  import ReportOrder from "./ReportOrder.svelte";
  import { conflictMap, conflictPairs, conflictsWith } from "../core/report";
  import { splitlines } from "../core/merge/merge";
  import { articlesTouched, articleToken, procedureFor, shortCite, statusChipOf, type Touched } from "../core/compute";
  import { placementOf } from "../core/decision";
  import { hashFor } from "../core/route";
  import { navigate, readPassively, snapshot } from "../core/state";
  import { ruleFor } from "../core/minority";
  import { cycleProposals, cyclesOf, dropWithdrawn, isWithdrawn, NO_PACKAGE, packageIds, restrictTo, visibleProposals, type Selection } from "../core/select";
  import { isWorkerSnapshot, type SnapProposal, type SetSnapshot } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import ChoicePicker, { SEARCHABLE_LIST_SIZE } from "../ChoicePicker.svelte";
  import Icon from "../Icon.svelte";
  import IdChip from "../IdChip.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import StatusChip from "../StatusChip.svelte";

  type TouchedDoc = { docId: string; touched: Touched[] };
  type RowItem = { p: SnapProposal; child: boolean };

  function touchedOf(set: SetSnapshot, linesByDoc: Map<string, string[]>, p: SnapProposal): TouchedDoc[] {
    const out: TouchedDoc[] = [];
    for (const doc of set.documents) {
      const edits = p.edits[doc.id] ?? [];
      const touched = articlesTouched(linesByDoc.get(doc.id) ?? [], edits);
      if (touched.length > 0) out.push({ docId: doc.id, touched });
    }
    return out;
  }

  // The accepted Proposals route owns the selection (SPEC §8); every change goes through navigate().
  let { set, sel }: { set: SetSnapshot; sel: Selection } = $props();
  // A set that bars minority reports lists a declared one as an ordinary proposal (SPEC §5).
  const minorityAllowed = $derived($snapshot ? ruleFor($snapshot, set).allowed : true);

  const linesByDoc = $derived.by(() => {
    const m = new Map<string, string[]>();
    for (const doc of set.documents) m.set(doc.id, splitlines(doc.base.text));
    return m;
  });
  // One cycle at a time (SPEC §11): the current one unless the reader chose an earlier one for this set.
  let chosenCycle = $state<{ set: string; cycle: string } | null>(null);
  const cycle = $derived(chosenCycle?.set === set.id ? chosenCycle.cycle : set.config.cycle);
  const cycles = $derived(cyclesOf(set));
  const inView = $derived(cycleProposals(set, cycle));
  let filter = $state("all");
  let query = $state("");
  let section = $state("");
  const ids = $derived(sel.ids);

  const proposalStatuses = $derived(set.config.statuses.filter((s) => s.applies_to.includes("proposal")));

  const pick = (next: string[]) => navigate({ kind: "set", set: set.id, sel: restrictTo(sel, next) }, "replace");
  // A shared link naming a withdrawn proposal drops it and cleans the URL in place (SPEC §5); Combined says so in words.
  $effect(() => {
    const { ids: kept, dropped } = dropWithdrawn(new Map(set.proposals.map((p) => [p.id, p])), sel.ids);
    if (dropped.length > 0) pick(kept);
  });
  const toggle = (id: string) => {
    if (set.proposals.some((p) => p.id === id && isWithdrawn(p))) return;
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    pick(set.proposals.map((p) => p.id).filter((pid) => next.has(pid)));
  };
  const recommendedIds = $derived(packageIds(set));
  const selectPackage = () => pick(recommendedIds);
  const clearSelection = () => pick([]);
  const hasPackage = $derived(recommendedIds.length > 0);
  const clearFilters = () => {
    filter = "all";
    query = "";
    section = "";
  };

  // Touched articles for every proposal, once per set: filters never recompute them.
  const docsById = $derived.by(() => {
    const m = new Map<string, TouchedDoc[]>();
    for (const p of set.proposals) m.set(p.id, touchedOf(set, linesByDoc, p));
    return m;
  });
  const keyOf = (p: SnapProposal): string => {
    const d = docsById.get(p.id)?.[0];
    return d?.touched[0]?.article ? `${d.docId}|${d.touched[0].article}` : "—";
  };
  const sectionLabel = (key: string): string => {
    if (key === "—") return "No text changes";
    const [docId, token] = key.split("|") as [string, string];
    const head = (linesByDoc.get(docId) ?? []).find((l) => l.startsWith("## ") && articleToken(l) === token)?.slice(3).replace(/^(\S+ \S+) +[–—-] +/, "$1 · ") ?? token;
    const title = set.config.documents.find((d) => d.id === docId)?.title;
    return set.config.documents.length > 1 && title ? `${title} · ${head}` : head;
  };
  const sections = $derived([...new Set(inView.map(keyOf))]);

  // Once per snapshot: filters and search never recompute the pairwise merges.
  const conflicts = $derived(conflictMap(set));
  const pairs = $derived(conflictPairs(conflicts));
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  const countOf = (f: string): number => visibleProposals(inView, f).length;
  const summary = $derived.by(() => {
    const total = inView.filter((p) => !p.parentId && !isWithdrawn(p)).length;
    const parts = [`${total} ${total === 1 ? "proposal" : "proposals"}`];
    for (const s of set.config.statuses) {
      if (!s.in_package || !s.applies_to.includes("proposal")) continue;
      const n = countOf(s.id);
      if (n > 0) parts.push(`${n} ${s.label.toLowerCase()}`);
    }
    const removed = inView.filter((p) => p.state === "open" && !isWithdrawn(p) && placementOf(set, p)?.placement === "cut").length;
    if (removed > 0) parts.push(`${removed} removed from report`);
    if (pairs > 0) parts.push(plural(pairs, "conflict"));
    return parts.join(" · ");
  });

  const needle = $derived(query.trim().replace(/^#/, "").toLowerCase());
  const matches = (p: SnapProposal): boolean =>
    needle === "" ||
    p.id.toLowerCase().includes(needle) ||
    p.title.toLowerCase().includes(needle) ||
    p.author.toLowerCase().includes(needle);
  const shown = $derived(
    visibleProposals(inView, filter).filter((p) => matches(p) && (section === "" || keyOf(p) === section)),
  );
  const shownIds = $derived(new Set(shown.map((p) => p.id)));

  // An amendment nests under its parent only when the parent is shown; otherwise it is a top-level row.
  const childrenOf = $derived.by(() => {
    const m = new Map<string, SnapProposal[]>();
    for (const p of shown) {
      if (!p.parentId || !shownIds.has(p.parentId)) continue;
      const list = m.get(p.parentId) ?? [];
      list.push(p);
      m.set(p.parentId, list);
    }
    return m;
  });
  // Group top-level rows by first touched article, in first-appearance order.
  const groups = $derived.by(() => {
    const order: string[] = [];
    const members = new Map<string, RowItem[]>();
    const walk = (p: SnapProposal, child: boolean, into: RowItem[]) => {
      into.push({ p, child });
      for (const c of childrenOf.get(p.id) ?? []) walk(c, true, into);
    };
    for (const p of shown) {
      if (p.parentId && shownIds.has(p.parentId)) continue;
      const key = keyOf(p);
      if (!members.has(key)) {
        members.set(key, []);
        order.push(key);
      }
      walk(p, false, members.get(key)!);
    }
    return order.map((key) => ({ key, rows: members.get(key)! }));
  });

  let owner = $state<string>();
  let privateActivity = $state.raw<{ who: typeof $session; byNumber: Map<number, string[]> }>();
  let privateError = $state(false);
  let reloadActivity = $state(0);
  const visibleNumbers = $derived(groups.flatMap((group) => group.rows.map((row) => row.p.number)).join(","));
  $effect(() => {
    const who = $session;
    owner = undefined;
    let alive = true;
    void activityOwner(who).then((value) => { if (alive && session.get() === who) owner = value; });
    return () => { alive = false; };
  });
  const liveRecord = $derived(isWorkerSnapshot($snapshot));
  $effect(() => {
    if (!liveRecord) return;
    let mounted = true;
    const read = (alive = () => mounted) => readPassively(undefined, () => mounted && alive());
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => { mounted = false; stop(); };
  });
  $effect(() => {
    const who = $session;
    const setId = set.id;
    const numbers = visibleNumbers ? visibleNumbers.split(",").map(Number) : [];
    void reloadActivity;
    privateActivity = undefined;
    privateError = false;
    if (!mayComment(who, setId) || !numbers.length) return;
    const controller = new AbortController();
    let issued = 0;
    const read = async () => {
      const sequence = ++issued;
      const current = () => sequence === issued && !controller.signal.aborted && session.get() === who;
      try {
        const result = await loadSuggestionActivity(setId, numbers, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (result && current()) {
          privateActivity = { who, byNumber: result };
          privateError = false;
        }
      } catch (error) {
        if (current()) {
          if (who && error instanceof SuggestionActivityDenied) void forgetPrivateActivity(who, setId, current);
          privateActivity = undefined;
          // A removed role is not a load failure: there is nothing to retry.
          privateError = !(error instanceof SuggestionActivityDenied);
        }
      }
    };
    void read();
    const stop = watchPassage(read);
    return () => { controller.abort(); stop(); };
  });
  $effect(() => {
    const setId = set.id;
    try {
      const last = sessionStorage.getItem("librecanon:return-to-proposal");
      if (!last?.startsWith(`${setId}/`)) return;
      sessionStorage.removeItem("librecanon:return-to-proposal");
      void tick().then(() => document.getElementById(`proposal-row-${last.split("/")[1]}`)?.focus());
    } catch { /* Browsers can disable session storage. */ }
  });

  function activityFor(proposal: SnapProposal) {
    void $activityChanged;
    const seen = readActivity(owner, set.id, proposal.number);
    const suggestionIds = privateActivity && privateActivity.who === $session ? privateActivity.byNumber.get(proposal.number) : undefined;
    const commentIds = proposal.comments.flatMap((comment) => comment.id === undefined ? [] : [comment.id]);
    const children = set.proposals.filter((p) => p.parentId === proposal.id).map((p) => p.number);
    const wording = proposal.wordingRevision ?? proposal.revision;
    return {
      wording: seen.wording !== undefined && seen.wording < wording ? wording : undefined,
      comments: activityLabel("comment", proposal.comments.length, commentIds.length === proposal.comments.length ? unseenItems(commentIds, seen.comments).length : 0),
      suggestions: suggestionIds && activityLabel("wording suggestion", suggestionIds.length, unseenItems(suggestionIds, seen.suggestions).length),
      amendments: activityLabel("amendment", children.length, unseenItems(children, seen.amendments).length),
    };
  }

  const checked = $derived(new Set(ids));
  const combineHref = $derived(hashFor({ kind: "combine", set: set.id, sel }));
</script>

{#snippet row(p: SnapProposal, child: boolean)}
  {@const docs = docsById.get(p.id) ?? []}
  {@const first = docs[0]}
  {@const proc = first ? procedureFor(set, first.docId, first.touched) : { label: "" }}
  {@const { def, entry, placement } = statusChipOf(set, p)}
  {@const withdrawn = isWithdrawn(p)}
  {@const touchedText = docs.flatMap((d) => d.touched.map((t) => shortCite(t))).join("; ")}
  {@const location = touchedText || (p.behind ? "" : "No changes")}
  {@const blanks = Object.keys(p.blanks)}
  {@const blankWord = `${blanks.length} ${blanks.length === 1 ? "blank" : "blanks"}`}
  {@const behindWord = !p.behind ? "" : p.behind.result === "empty" ? "already in the adopted text" : p.behind.result === "conflict" ? "behind: conflict" : "behind"}
  {@const nConflicts = conflicts.get(p.id)?.length ?? 0}
  {@const conflictWord = nConflicts > 0 ? plural(nConflicts, "conflict") : ""}
  {@const selWord = conflictsWith(conflicts, p.id, ids) ? "conflicts with your selection" : ""}
  {@const words = [blanks.length > 0 ? blankWord : "", behindWord, conflictWord, selWord].filter(Boolean).join(", ")}
  <li class="row" class:is-child={child} class:is-withdrawn={withdrawn}>
    <label class="check-cell">
      <input class="check" type="checkbox" checked={checked.has(p.id)} disabled={withdrawn} onchange={() => toggle(p.id)} />
      <span class="visually-hidden">Select #{p.id}</span>
    </label>
    <IdChip id={p.id} href={`#/${set.id}/p/${p.id}`} />
    <div class="proposal-row-content">
      <a class="title" id={`proposal-row-${p.id}`} href={`#/${set.id}/p/${p.id}`} title={p.title}>{p.title}</a>
      <ProposalActivity set={set.id} id={p.id} {...activityFor(p)} />
    </div>
    <span class="status"><StatusChip {def} id={p.status} {entry} {withdrawn} {placement} /></span>
    {#if words}
      <span class="marks">
        {#if blanks.length > 0}
          <span title={blanks.map((b) => `[[${b}]]`).join(", ")}>{blankWord}</span>
        {/if}
        {#if p.behind}<BehindBadge short onto={p.behind.onto} result={p.behind.result} />{/if}
        {#if conflictWord || selWord}<span class="is-conflict"><Icon name="conflict" />{[conflictWord, selWord].filter(Boolean).join(", ")}</span>{/if}
      </span>
    {/if}
    <span class="meta">
      {#if p.minorityReport && minorityAllowed}<span class="item">Minority report on <a href={`#/${set.id}/p/${p.minorityReport.for}`}>#{p.minorityReport.for}</a></span>{/if}
      {#if location}<span class="item">{location}</span>{/if}
      <span class="item">{p.author}</span>
      {#if p.state === "closed"}<span class="item">{p.folded ? "folded" : "closed with the cycle"}</span>{/if}
      {#if p.parentId}
        <span class="item">amends <a href={`#/${set.id}/p/${p.parentId}`}>#{p.parentId}</a></span>
      {/if}
      {#if p.alternatives.length > 0}
        <span class="item">alternative to {#each p.alternatives as a, i (a)}{i > 0 ? ", " : ""}<a href={`#/${set.id}/p/${a}`}>#{a}</a>{/each}</span>
      {/if}
      {#if proc.exceptional}
        <span class="item"><ProcBadge label={proc.label} detail={proc.detail} warn /></span>
      {/if}
      {#if words}<span class="item narrow">{words}</span>{/if}
    </span>
  </li>
{/snippet}

<main>
  <div class="head">
    <h1>{set.config.name}</h1>
    <p class="meta">{summary}</p>
  </div>

  <div class="toolbar">
    {#if cycles.length > 1}
      <ChoicePicker label="Cycle" searchLabel="Find a cycle" value={cycle} nativeForShortList onChoose={(c) => { chosenCycle = { set: set.id, cycle: c }; section = ""; }}
        options={cycles.map((c) => ({ value: c, label: c === set.config.cycle ? `${c} (current)` : c }))} />
    {/if}
    {#if proposalStatuses.length > SEARCHABLE_LIST_SIZE}
      <ChoicePicker label="Filter by status" searchLabel="Find a status" value={filter} compact onChoose={(id) => (filter = id)}
        options={[
          { value: "all", label: `All ${countOf("all")}`, pinned: true },
          ...proposalStatuses.filter((s) => s.id !== "all" && s.id !== "withdrawn").map((s) => ({ value: s.id, label: `${s.label} ${countOf(s.id)}` })),
          { value: "withdrawn", label: `Withdrawn ${countOf("withdrawn")}` },
        ]} />
    {:else}
      <div class="scroll-x" role="group" aria-label="Filter by status">
        <button type="button" class="chip" aria-pressed={filter === "all"} onclick={() => (filter = "all")}>
          All {countOf("all")}
        </button>
        {#each proposalStatuses as s (s.id)}
          <button type="button" class="chip" aria-pressed={filter === s.id} onclick={() => (filter = filter === s.id ? "all" : s.id)}>
            {s.label} {countOf(s.id)}
          </button>
        {/each}
        <button type="button" class="chip" aria-pressed={filter === "withdrawn"} onclick={() => (filter = filter === "withdrawn" ? "all" : "withdrawn")}>
          Withdrawn {countOf("withdrawn")}
        </button>
      </div>
    {/if}
    <span class="spacer"></span>
    <input class="input" type="search" placeholder="Find by title, number or person" aria-label="Find a proposal" bind:value={query} />
    <div class="article-filter">
      <ChoicePicker label="Filter by article" searchLabel="Find an article" value={section} compact onChoose={(key) => (section = key)}
        options={[{ value: "", label: "All articles", pinned: true }, ...sections.map((key) => ({ value: key, label: sectionLabel(key) }))]} />
    </div>
    <button type="button" class="btn" onclick={selectPackage} disabled={!hasPackage} title={hasPackage ? undefined : NO_PACKAGE}>Select package{#if !hasPackage}<span class="visually-hidden">: {NO_PACKAGE}</span>{/if}</button>
    <UpdateAll {set} scope="all" />
    <ReportOrder {set} />
    <NewProposal {set} />
  </div>

  {#if shown.length === 0}
    <div class="empty">
      {#if inView.length === 0}
        <p class="lead">Nothing has been proposed {cycle === set.config.cycle ? "yet" : `in ${cycle}`}.</p>
      {:else}
        <p class="lead">No proposals match these filters.</p>
        <p>Try another status, article or search.</p>
        <button type="button" class="btn" onclick={clearFilters}>Clear filters</button>
      {/if}
    </div>
  {/if}

  {#if privateError}<p role="status">Couldn’t load wording suggestion activity. <button type="button" class="btn is-plain" onclick={() => { reloadActivity++; }}>Retry</button></p>{/if}
  {#each groups as g (g.key)}
    <section>
      <h2 class="group-head"><span class="label">{sectionLabel(g.key)}</span><span class="label">{g.rows.length}</span></h2>
      <ul class="rows">
        {#each g.rows as r (r.p.id)}
          {@render row(r.p, r.child)}
        {/each}
      </ul>
    </section>
  {/each}

  {#if ids.length > 0}
    <div class="tray" role="region" aria-label="Selection">
      <span class="summary"><strong>{ids.length} selected</strong> · {ids.map((id) => `#${id}`).join(" ")}</span>
      <button type="button" class="btn is-plain" onclick={clearSelection}>Clear</button>
      <a class="btn is-primary" href={combineHref}>{ids.length === 1 ? "Read in context" : `Combine ${ids.length} proposals`}</a>
    </div>
  {/if}
</main>

<style>
  .head {
    margin-bottom: var(--s-6);
  }
  .head > .meta {
    margin: var(--s-2) 0 0;
  }
  /* The search field takes the toolbar's free width; the article filter stays its natural size. */
  .article-filter {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 11rem;
  }
  /* Phone: the article filter and Select package share the second row. */
  @media (width < 48rem) {
    .article-filter {
      flex: 1 1 0;
      max-width: none;
    }
  }
  .row > .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--s-1);
  }
  .item + .item::before {
    content: "·";
    margin-inline-end: var(--s-1);
  }
  /* Below 40rem of list width `.marks` is hidden by ui.css, so its facts are repeated here as words. */
  .narrow {
    display: none;
  }
  @container (width < 40rem) {
    .narrow {
      display: block;
    }
  }
</style>
