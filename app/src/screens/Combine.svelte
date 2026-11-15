<script lang="ts">
  import { tick, untrack } from "svelte";
  import { accessChanged, getAccess } from "../core/access";
  import { articlesTouched, combineSet, procedureFor, wordDelta } from "../core/compute";
  import { mergedLines, splitlines, type Edit } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import { fillBlanks, groupHunks, type RedlineMode } from "../core/redline";
  import { closeSelection, dropWithdrawn, isWithdrawn, type Selection, withdrawnNoteFor } from "../core/select";
  import { selection, snapshot } from "../core/state";
  import { hashFor } from "../core/route";
  import type { Proposal, SetSnap } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";

  const quoteDoc = (set: SetSnap, quote: string) => {
    const first = quote.trim().split("\n")[0] ?? "";
    return set.documents.find((d) => first !== "" && d.base.text.includes(first));
  };

  const behindOf = (p: { behind?: { onto: string; result: "rebased" | "conflict" | "empty" } } | undefined) => p?.behind;
  const docTitle = (set: SetSnap, docId: string): string =>
    set.config.documents.find((d) => d.id === docId)?.title ?? docId;

  const PRINT_CSS = `@media print {
  .no-print, .easter-egg { display: none !important; }
  body, main, div, span, p, li, sup, del, ins { color: #000 !important; background: #fff !important; }
}`;

  const VIEWS: { value: RedlineMode; label: string }[] = [
    { value: "redline", label: "Redline" },
    { value: "clean", label: "Clean" },
    { value: "changes-only", label: "Changes only" },
  ];

  let { set, sel, onSignIn, resume, onResumeDone }: { set: SetSnap; sel: Selection; onSignIn: (docId: string, quote: string) => void; resume: { docId: string; quote: string } | null; onResumeDone: () => void } = $props();
  const cur = $derived($selection);
  let mode = $state<RedlineMode>("redline");
  let notice = $state(false);
  let withdrawnNote = $state<string[]>([]);
  let edit = $state<EditOpen | null>(untrack(() => resume ? { quote: resume.quote } : null));
  let editDocId = $state<string | undefined>(untrack(() => resume?.docId));
  let sheetOpen = $state(false);
  let railQuery = $state("");
  let current = $state(-1); // index of the change the reader is at; -1 before the first
  let toaster: { show: (text: string) => void } | undefined = $state();

  /** Easter eggs are on unless the instance says `easter_eggs: false` (absent means on). */
  const eggs = $derived(($snapshot?.easterEggs ?? true) !== false);

  // Back/forward navigation re-parses the URL (source of truth); pick it up.
  // Withdrawn PRs cannot be selected (SPEC.md §5): a shared link naming one
  // drops it with a "#x was withdrawn" notice.
  $effect(() => {
    const bySel = new Map(set.proposals.map((p) => [p.id, p]));
    const { ids: kept, dropped } = dropWithdrawn(bySel, sel.ids);
    withdrawnNote = withdrawnNoteFor(dropped);
    if (dropped.length > 0) {
      const cleaned = { ...sel, ids: kept };
      selection.set(cleaned);
      window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: cleaned }));
    } else {
      const c = selection.get();
      if (JSON.stringify(c) !== JSON.stringify(sel)) selection.set(sel);
    }
  });

  const write = (next: Selection) => {
    selection.set(next);
    window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: next }));
  };

  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  const titles = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.title])));
  const statusLabel = $derived(new Map(set.config.statuses.map((s) => [s.id, s.label])));

  // Withdrawn PRs never merge and never surface conflicts: excluded before closeSelection.
  const effIds = $derived(closeSelection(byId, dropWithdrawn(byId, cur.ids).ids));
  // Conflict-behind proposals are excluded from Combine (SPEC.md §5); their stored edits are empty.
  const conflictedIds = $derived(effIds.filter((id) => behindOf(byId.get(id))?.result === "conflict"));
  const mergeIds = $derived(effIds.filter((id) => behindOf(byId.get(id))?.result !== "conflict"));

  const combined = $derived(combineSet(set, mergeIds, cur.order));
  const altWarnings = $derived(combined.warnings.filter((w) => w.startsWith("Declared alternatives")));

  const blanks = $derived.by(() => {
    const out: Record<string, { label: string; candidates: string[] }> = {};
    for (const id of mergeIds) Object.assign(out, byId.get(id)?.blanks ?? {});
    return out;
  });
  const picks = $derived.by(() => {
    const out: Record<string, string> = {};
    for (const id of mergeIds) Object.assign(out, cur.blanks[id] ?? {});
    return out;
  });

  const pick = (name: string, candidate: string) => {
    const owner = mergeIds.find((id) => byId.get(id)?.blanks[name]) ?? mergeIds[0];
    if (!owner) return;
    write({ ...cur, blanks: { ...cur.blanks, [owner]: { ...cur.blanks[owner], [name]: candidate } } });
  };
  const toggle = (id: string) => {
    const target = byId.get(id);
    if (target && isWithdrawn(target)) return;
    const next = cur.ids.includes(id) ? cur.ids.filter((x) => x !== id) : [...cur.ids, id];
    const ordered = set.proposals.map((p) => p.id).filter((pid) => next.includes(pid));
    write({ ...cur, ids: ordered });
  };
  /** A toggled row moves between groups (a DOM move drops focus): put focus back on the same checkbox. */
  const toggleKeep = async (el: HTMLInputElement, id: string) => {
    const root = el.closest(".rail-body");
    toggle(id);
    await tick();
    root?.querySelector<HTMLInputElement>(`input[data-id="${CSS.escape(id)}"]`)?.focus();
  };
  const drop = (id: string) => write({ ...cur, ids: cur.ids.filter((x) => x !== id) });

  // Rail: the explicit selection first, then the rest (filtered). The filter shows above 12 proposals.
  const showFilter = $derived(set.proposals.length > 12);
  const needle = $derived(railQuery.trim().replace(/^#/, "").toLowerCase());
  const selectedRows = $derived(set.proposals.filter((p) => cur.ids.includes(p.id)));
  const otherRows = $derived(
    set.proposals.filter(
      (p) =>
        !cur.ids.includes(p.id) &&
        (needle === "" || p.id.toLowerCase().includes(needle) || p.title.toLowerCase().includes(needle)),
    ),
  );

  // Per-doc derived data.
  const docs = $derived(
    set.documents.map((d) => {
      const base = splitlines(d.base.text);
      const r = combined.perDoc[d.id]!;
      const merged = mergedLines(base, r);
      const edits: Edit[] = mergeIds.flatMap((id) => (byId.get(id)?.edits[d.id] ?? []) as unknown as Edit[]);
      const touched = articlesTouched(base, edits);
      return { def: d, base, result: r, merged, touched, proc: procedureFor(set, d.id, touched) };
    }),
  );
  const ruleIndex = (label: string) => {
    const all = set.config.documents.flatMap((d) => (d.amendment_rules ?? []).map((r) => r.label));
    const i = all.indexOf(label);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const worst = $derived(docs.map((d) => d.proc).sort((a, b) => ruleIndex(a.label) - ruleIndex(b.label))[0]);
  const baseAll = $derived(docs.map((d) => d.def.base.text).join("\n"));
  const mergedAll = $derived(
    docs.every((d) => d.merged) ? docs.map((d) => fillBlanks(d.merged!, picks).join("\n")).join("\n") : null,
  );
  const delta = $derived(mergedAll === null ? null : wordDelta(baseAll, mergedAll));

  // Summary line.
  const nConflicts = $derived(
    docs.reduce((n, d) => n + d.result.segments.filter((s) => s.kind === "conflict").length, 0),
  );
  const deltaText = $derived(
    delta === null
      ? ""
      : `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${Math.abs(delta)} ${Math.abs(delta) === 1 ? "word" : "words"}`,
  );
  const stateText = $derived(
    mergeIds.length === 0
      ? "Nothing combined"
      : combined.status === "conflict"
        ? "Combined with conflicts"
        : combined.status === "clean-ordered"
          ? "Combined in automatic order"
          : eggs && mergeIds.length >= 5
            ? "Combined cleanly: no coercion required"
            : "Combined cleanly",
  );
  const toFirstConflict = () =>
    document.querySelector(".workspace .conflict, main .conflict")?.scrollIntoView({ block: "start" });

  // Present-mode hunk anchors: hunk-{docId}-{i}. The jumper uses the real hunks only.
  const hunkIds = $derived.by(() => {
    const out: string[] = [];
    for (const d of docs) {
      const hunks = groupHunks(d.base, d.result.segments);
      hunks.forEach((_, i) => out.push(`hunk-${d.def.id}-${i}`));
      if (hunks.length === 0) out.push(`doc-${d.def.id}`);
    }
    return out;
  });
  const changeIds = $derived(hunkIds.filter((id) => id.startsWith("hunk-")));

  const present = $derived(!!cur.present);
  const jumpable = $derived(!present && mode !== "clean" && changeIds.length > 0);

  // Change jumper. A hunk is "current" once it has reached the landing line, which is the page's scroll padding plus its own scroll margin.
  // shortcut: reads layout on every scroll event; fine for tens of hunks, throttle if a document gets hundreds.
  const track = () => {
    if (!jumpable) return;
    const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    // scrollIntoView lands a hunk at the page's scroll padding plus its own scroll margin.
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    let idx = -1;
    changeIds.forEach((id, i) => {
      const el = document.getElementById(id);
      if (el && el.getBoundingClientRect().top <= pad + parseFloat(getComputedStyle(el).scrollMarginTop) + 1) idx = i;
    });
    current = atEnd ? changeIds.length - 1 : idx;
  };
  const jump = (dir: 1 | -1) => {
    if (!jumpable) return;
    const next = Math.min(Math.max(current + dir, 0), changeIds.length - 1);
    document.getElementById(changeIds[next]!)?.scrollIntoView({ block: "start" });
    current = next;
  };

  $effect(() => {
    if (!jumpable) {
      current = -1;
      return;
    }
    void changeIds.length; // re-run when the hunks change
    let alive = true;
    void tick().then(() => alive && track());
    const on = () => track();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    return () => {
      alive = false;
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
    };
  });

  const typing = (e: KeyboardEvent): boolean => {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    if (t.tagName === "INPUT") return !["checkbox", "radio", "button"].includes((t as HTMLInputElement).type);
    return t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
  };
  $effect(() => {
    if (present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      if (e.key === "n") jump(1);
      else if (e.key === "p") jump(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  $effect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" && e.key !== "p") return;
      const cur2 = hunkIds.findIndex((id) => {
        const el = document.getElementById(id);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.top >= -2 && r.top < window.innerHeight / 2;
      });
      const next = e.key === "n" ? (cur2 < 0 ? 0 : cur2 + 1) : cur2 - 1;
      const el = document.getElementById(hunkIds[Math.min(Math.max(next, 0), hunkIds.length - 1)]!);
      el?.scrollIntoView({ block: "start" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // TANSTAAFL easter egg: disabled in Present and when the instance turns eggs off.
  $effect(() => {
    if (present || !eggs) return;
    let buf = "";
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!/^[a-zA-Z]$/.test(e.key)) return;
      buf = (buf + e.key.toLowerCase()).slice(-9);
      if (buf.endsWith("tanstaafl")) {
        buf = "";
        toaster?.show("There ain't no such thing as a free lunch. (This software is, though: public domain.)");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const cleanText = () =>
    docs
      .map((d) => {
        const head = `# ${docTitle(set, d.def.id)}`;
        const body = d.merged ? fillBlanks(d.merged, picks).join("\n") : "(conflict — resolve first)";
        return `${head}\n\n${body}`;
      })
      .join("\n\n");
  const markdown = () =>
    `# Combined text — ${set.config.name}\n\nSelection: ${effIds.map((id) => `#${id}`).join(", ")}\n\n${cleanText()}\n`;
  const downloadMd = () => {
    const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "combine.md";
    a.click();
    URL.revokeObjectURL(url);
  };
  const copy = async (text: string, done: string, failed: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toaster?.show(done);
    } catch {
      toaster?.show(failed);
    }
  };
  const share = () => copy(window.location.href, "Link copied", "Couldn’t copy the link");
  const copyText = () => copy(cleanText(), "Text copied", "Couldn’t copy the text");
  const togglePresent = () => write({ ...cur, present: present ? undefined : true });
  const toggleNotice = async () => {
    notice = !notice;
    if (!notice) return;
    await tick();
    document.getElementById("notice")?.scrollIntoView({ block: "start" });
  };

  // Notice print view: committed text only (SPEC.md §8). A behind package member blocks it.
  const pkgStatuses = $derived(new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id)));
  const pkg = $derived(set.proposals.filter((p) => pkgStatuses.has(p.status) && !isWithdrawn(p)));
  const behind = $derived(pkg.filter((p) => behindOf(p)));
  const singleOf = (id: string) => combineSet(set, [id]);
</script>

{#snippet porcupine()}
  <svg
    class="easter-egg"
    width="20"
    height="20"
    viewBox="0 0 20 20"
    role="img"
    aria-label="Net reduction in rules. The porcupine approves."
  >
    <title>Net reduction in rules. The porcupine approves.</title>
    <ellipse cx="10" cy="12" rx="7" ry="5" fill="none" stroke="currentColor" stroke-width="1.4" />
    {#each [[4, 9, 6, 4], [7, 8, 8, 3], [10, 8, 11, 3], [13, 8, 14, 4], [16, 9, 17, 5]] as line, i (i)}
      <line x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} stroke="currentColor" stroke-width="1.2" />
    {/each}
    <circle cx="15.5" cy="11" r="0.9" fill="currentColor" />
  </svg>
{/snippet}

{#snippet railRow(p: Proposal)}
  {@const w = isWithdrawn(p)}
  {@const b = behindOf(p)}
  <li class="row is-compact" class:is-withdrawn={w}>
    <label class="check-cell">
      <input
        class="check"
        type="checkbox"
        data-id={p.id}
        checked={cur.ids.includes(p.id)}
        disabled={w}
        onchange={(e) => toggleKeep(e.currentTarget, p.id)}
      />
      <span class="visually-hidden">Select #{p.id}</span>
    </label>
    <a class="id" href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id}</a>
    <span class="title" title={p.title}>{p.title}</span>
    <span class="meta">{w ? "Withdrawn" : (statusLabel.get(p.status) ?? p.status)}{#if b} <BehindBadge short onto={b.onto} result={b.result} />{/if}</span>
  </li>
{/snippet}

{#snippet warnings()}
  {#if withdrawnNote.length > 0}
    <p class="meta">{withdrawnNote.map((id) => `#${id} was withdrawn`).join("; ")}.</p>
  {/if}
  {#if conflictedIds.length > 0}
    <p class="notice">{`Left out of the combination (behind the current text and in conflict with it): ${conflictedIds.map((id) => `#${id}`).join(", ")}. Update before combining.`}</p>
  {/if}
  {#each altWarnings as w, i (i)}
    <p class="notice">{w}</p>
  {/each}
{/snippet}

{#snippet railBody()}
  {@const hasFoot = !!worst?.label || effIds.length > 0 || withdrawnNote.length > 0 || conflictedIds.length > 0 || altWarnings.length > 0}
  <div class="rail-body">
    <div class="rail-list">
      {#if showFilter}
        <input class="input" type="search" placeholder="Filter by title or number" aria-label="Filter proposals" bind:value={railQuery} />
      {/if}
      {#if selectedRows.length > 0}
        <div class="label"><span>Selected</span><span>{selectedRows.length}</span></div>
        <ul class="rows">
          {#each selectedRows as p (p.id)}{@render railRow(p)}{/each}
        </ul>
      {/if}
      <div class="label"><span>Not selected</span><span>{otherRows.length}</span></div>
      <ul class="rows">
        {#each otherRows as p (p.id)}{@render railRow(p)}{/each}
      </ul>
    </div>
    {#if hasFoot}
      <div class="rail-foot">
        {#if worst?.label}
          <div class="label"><span>Procedure</span></div>
          <p><ProcBadge label={worst.label} detail={worst.detail} warn={!!worst.exceptional} /></p>
          {#if worst.detail}<p class="meta">{worst.detail}</p>{/if}
        {/if}
        {#if effIds.length > 0}<p class="meta">Combining: {effIds.map((id) => `#${id}`).join(", ")}</p>{/if}
        {@render warnings()}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet summaryLine()}
  <div class="summary-line">
    {#if delta !== null}
      <span class="chip" title="Change in word count against the current text">{deltaText}</span>
      {#if eggs && !present && delta < 0}{@render porcupine()}{/if}
    {/if}
    <span class="chip">{stateText}</span>
    {#if nConflicts > 0}
      <button type="button" class="btn is-plain" onclick={toFirstConflict}>{nConflicts} {nConflicts === 1 ? "conflict" : "conflicts"}</button>
    {/if}
  </div>
{/snippet}

{#snippet orderNotes()}
  {#each combined.orderSwaps as s, i (i)}
    <p class="meta">
      Soft conflict in {s.doc}: #{s.a} auto-ordered before #{s.b}.
      <button type="button" class="btn is-plain no-print" onclick={() => write({ ...cur, order: [s.a, s.b] })}>Swap order</button>
    </p>
  {/each}
{/snippet}

{#snippet emptyState()}
  <div class="empty">
    <p class="lead">Nothing selected yet.</p>
    <p>Choose proposals to read the rules as they would be with those changes made.</p>
    <a class="btn" href={`#/${set.id}`}>Go to proposals</a>
  </div>
{/snippet}

{#snippet exportItems(menu: string)}
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={downloadMd}>Markdown</button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={copyText}>Copy as plain text</button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={() => window.print()}>Print</button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={toggleNotice}>{notice ? "Hide notice" : "Notice"}</button>
{/snippet}

{#snippet documents()}
  {#each docs as d (d.def.id)}
    <section id={`doc-${d.def.id}`} data-doc-id={d.def.id}>
      <h2 class="doc-title">{docTitle(set, d.def.id)}</h2>
      {#if d.proc.label}
        <p class="meta"><ProcBadge label={d.proc.label} detail={d.proc.detail} warn={!!d.proc.exceptional} /></p>
      {/if}
      {#if present}
        {@const hunks = groupHunks(d.base, d.result.segments)}
        {#if hunks.length === 0}
          <p>(no changes)</p>
        {:else}
          <Redline
            base={d.base}
            segments={d.result.segments}
            mode="changes-only"
            blanks={blanks}
            picks={picks}
            onPick={pick}
            onDrop={drop}
            titles={titles}
            linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
            idPrefix={`hunk-${d.def.id}`}
          />
        {/if}
      {:else}
        <Redline
          base={d.base}
          segments={d.result.segments}
          mode={mode}
          blanks={blanks}
          picks={picks}
          onPick={pick}
          onDrop={drop}
          titles={titles}
          linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
          idPrefix={`hunk-${d.def.id}`}
        />
      {/if}
    </section>
  {/each}
{/snippet}

{#snippet noticeView()}
  {#if behind.length > 0}
    <section id="notice">
      <h2>Notice — behind package members</h2>
      <p>
        {behind.length} package {behind.length === 1 ? "proposal is" : "proposals are"} behind and must be updated first: {behind.map((p) => `#${p.id}`).join(", ")}.
      </p>
      <button type="button" class="btn" onclick={() => write({ ...cur, ids: pkg.map((p) => p.id) })}>Update all</button>
    </section>
  {:else}
    <section id="notice">
      <h2>Notice of proposed amendments</h2>
      <p>
        Scope of notice: exactly the adopted package below ({pkg.map((p) => `#${p.id}`).join(", ")}); text is the committed snapshot text as-is.
      </p>
      {#each pkg as p (p.id)}
        {@const single = singleOf(p.id)}
        {@const procs = Object.entries(p.edits).flatMap(([docId, tuples]) => {
          const doc = set.documents.find((x) => x.id === docId);
          if (!doc) return [];
          const touched = articlesTouched(splitlines(doc.base.text), tuples as unknown as Edit[]);
          return [procedureFor(set, docId, touched)];
        })}
        {@const top = procs.sort((a, b) => ruleIndex(a.label) - ruleIndex(b.label))[0]}
        <article>
          <h3>
            #{p.id} — {p.title}
          </h3>
          {#if top?.label}<ProcBadge label={top.label} detail={top.detail} />{/if}
          {#if p.alternatives.length > 0}
            <p>
              Alternatives:
              {#each p.alternatives as alt, i (alt)}
                <span>
                  {#if i > 0}, {/if}
                  <a href={`#/${set.id}/p/${alt}`}>#{alt}</a>
                </span>
              {/each}
            </p>
          {/if}
          {#each Object.entries(p.edits) as [docId, tuples] (docId)}
            {@const doc = set.documents.find((x) => x.id === docId)}
            {#if doc}
              {@const r = single.perDoc[docId]}
              {@const b = splitlines(doc.base.text)}
              <div>
                <h4>{docId}</h4>
                {#each (tuples as unknown as Edit[]) as t, i (i)}
                  <div>
                    <p>Current:</p>
                    {#each (splitlines(doc.base.text).slice(t[0], t[1]).join("\n") || "(insertion point)").split("\n") as l, k (k)}
                      <p>{l}</p>
                    {/each}
                    <p>Proposed:</p>
                    {#each (t[2].join("\n") || "(deletion)").split("\n") as l, k (k)}
                      <p>{l}</p>
                    {/each}
                  </div>
                {/each}
                {#if r}
                  <Redline
                    base={b}
                    segments={r.segments}
                    mode="redline"
                    blanks={p.blanks}
                    picks={cur.blanks[p.id] ?? {}}
                    onPick={(name, cand) =>
                      write({
                        ...cur,
                        blanks: { ...cur.blanks, [p.id]: { ...cur.blanks[p.id], [name]: cand } },
                      })}
                    titles={titles}
                    linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
                  />
                {/if}
              </div>
            {/if}
          {/each}
          {#if Object.keys(p.blanks).length > 0}
            <div>
              <h4>Blanks</h4>
              <ul>
                {#each Object.entries(p.blanks) as [bname, b] (bname)}
                  <li>
                    {bname} ({b.label}): every candidate: {b.candidates.join(" / ") || "(none)"}
                    {cur.blanks[p.id]?.[bname] ? ` — picked: ${cur.blanks[p.id]![bname]}` : ""}
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        </article>
      {/each}
    </section>
  {/if}
{/snippet}

<main style={present ? "font-size: 1.4em; line-height: 1.6" : undefined}>
  <style>{PRINT_CSS}</style>
  <EditPopover enabled={$snapshot?.access === "personal-token"} signedIn={($accessChanged, getAccess(set.id) !== null)} onPropose={(quote, docId) => { const id = docId ?? quoteDoc(set, quote)?.id ?? set.documents[0]!.id; if (getAccess(set.id)) { editDocId = id; edit = { quote }; } else onSignIn(id, quote); }} />
  {#if edit}
    {@const first = set.documents.find((d) => d.id === editDocId) ?? set.documents[0]!}
    <Editor
      {set}
      docId={first.id}
      baseText={first.base.text}
      baseSha={first.base.sha}
      open={edit}
      onClose={() => { edit = null; onResumeDone(); }}
    />
  {/if}
  <h1 class="visually-hidden">Combined text</h1>

  {#if present}
    <div class="toolbar no-print">
      <button type="button" class="btn" onclick={togglePresent}>Exit present</button>
    </div>
    {#if effIds.length === 0}
      {@render emptyState()}
    {:else}
      {@render summaryLine()}
    {/if}
    {@render warnings()}
    {@render orderNotes()}
    {#if effIds.length > 0}{@render documents()}{/if}
    {#if notice}{@render noticeView()}{/if}
  {:else}
    <div class="workspace">
      <aside class="rail no-print" aria-label="Selection">
        {@render railBody()}
      </aside>
      <div>
        {#if effIds.length === 0}
          {@render emptyState()}
          <div class="only-narrow">{@render warnings()}</div>
        {:else}
          <div class="sticky-tools no-print">
            <div class="toolbar">
              <Seg label="View" name="view" options={VIEWS} bind:value={mode} />
              <span class="spacer"></span>
              <button type="button" class="btn is-plain only-wide" onclick={share}>Share</button>
              <button type="button" class="btn is-plain only-wide" popovertarget="export-menu">Export</button>
              <button type="button" class="btn is-plain only-wide" onclick={togglePresent}>Present</button>
              <button type="button" class="btn is-plain is-icon only-narrow" popovertarget="more-menu" aria-label="More actions">
                <Icon name="more" />
              </button>
            </div>
            <Popover id="export-menu">{@render exportItems("export-menu")}</Popover>
            <Popover id="more-menu">
              <button type="button" popovertarget="more-menu" popovertargetaction="hide" onclick={share}>Share</button>
              {@render exportItems("more-menu")}
              <button type="button" popovertarget="more-menu" popovertargetaction="hide" onclick={togglePresent}>Present</button>
            </Popover>
            {@render summaryLine()}
          </div>
          <div class="only-narrow">{@render warnings()}</div>
          {@render orderNotes()}
          {@render documents()}
          {#if notice}{@render noticeView()}{/if}
        {/if}
      </div>
    </div>

    <button type="button" class="btn sel-btn no-print" onclick={() => (sheetOpen = true)}>Selection · {cur.ids.length}</button>
    <Sheet bind:open={sheetOpen} title="Selection">
      {@render railBody()}
    </Sheet>

    {#if jumpable}
      <div class="jumper no-print" role="group" aria-label="Changes">
        <button type="button" class="btn is-plain is-icon" aria-label="Previous change" onclick={() => jump(-1)}>
          <Icon name="up" />
        </button>
        <span>{current < 0 ? "–" : current + 1} / {changeIds.length}</span>
        <button type="button" class="btn is-plain is-icon" aria-label="Next change" onclick={() => jump(1)}>
          <Icon name="down" />
        </button>
      </div>
    {/if}
  {/if}

  <Toast bind:this={toaster} />
</main>

<style>
  .doc-title {
    margin: var(--s-6) 0 var(--s-2);
  }
  .toolbar > .only-narrow {
    margin-left: auto;
  }
  #notice {
    scroll-margin-top: var(--tools-h);
  }
</style>
