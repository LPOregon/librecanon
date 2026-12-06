<script lang="ts">
  import RecoveryBar from "../RecoveryBar.svelte";
  import { flushSync, onDestroy, tick } from "svelte";
  import { mergeEdits, splitlines, statusOf } from "../core/merge/merge";
  import { isDecided } from "../core/decision";
  import { fmtLocalDate } from "../core/format";
  import { textBlocks, tocOf, touchedHeadings } from "../core/outline";
  import { hashFor } from "../core/route";
  import type { SetSnapshot } from "../core/snapshot";
  import { mayComment, mayPropose, session } from "../core/session";
  import { selectionActions } from "../popoverActions";
  import type { Seed } from "../core/edit/selection";
  import type { IdeaSummary } from "../core/passageIdeas";
  import { loadPassages, savePassage } from "../core/passageClient";
  import { watchPassage } from "../core/passageUpdates";
  import { checkWriteRecord, navigate, snapshot, writeRecovery } from "../core/state";
  import Porcupine from "../Porcupine.svelte";
  import NewProposal from "./NewProposal.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";
  import Contents from "../Contents.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";

  let { set, doc, line }: { set: SetSnapshot; doc?: string; line?: number } = $props();
  const porcupineVisit = Math.random() < 0.25;

  let edit = $state<EditOpen | null>(null);
  let printedAt = $state(new Date());
  const titleOf = (id: string): string => {
    const docDef = set.config.documents.find((d) => d.id === id);
    return docDef ? docDef.title : id;
  };
  const cur = $derived(set.documents.find((d) => d.id === doc) ?? set.documents[0]!);
  const base = $derived(splitlines(cur.base.text));
  const blocks = $derived(textBlocks(base));
  const toc = $derived(tocOf(blocks));
  const headLines = $derived(blocks.flatMap((b) => b.kind === "heading" ? [b.line] : []));
  const openHere = $derived(set.proposals.filter((p) => p.state === "open" && (p.edits[cur.id] ?? []).length > 0));
  const editsOf = (list: typeof openHere) => list.map((p) => [p.id, [...p.edits[cur.id]!]] as [string, typeof p.edits[string]]);
  const touched = $derived(touchedHeadings(base, editsOf(openHere))); // the margin links every open one
  // The status line counts the proposals still to be decided: not amendments, not decided items (#116).
  const openEdits = $derived(editsOf(openHere.filter((p) => !p.parentId && !isDecided(set, p))));
  const titles = $derived(new Map(set.proposals.map((p) => [p.id, p.title])));
  const statusLine = $derived.by(() => {
    const n = openEdits.length;
    // A quiet reminder for proposers that selecting text is how a comment or a change starts. Commenters get none: Comment is offered only on text an open proposal touches.
    const hint = mayPropose($session, set.id) ? " Select text to comment or suggest wording." : "";
    if (n === 0) return `No open proposals change this document.${hint}`;
    const status = statusOf(mergeEdits(base, openEdits));
    const lead = n === 1 ? "1 open proposal changes this document." : `${n} open proposals change this document.`;
    if (n === 1) return `${lead}${hint}`;
    if (status === "conflict") return `${lead} Some of them change the same text.${hint}`;
    if (status === "clean-ordered") return `${lead} They combine in automatic order.${hint}`;
    return `${lead} They combine cleanly.${hint}`;
  });
  // Text's Propose a change opens where the passage sat (#25): the document is cut around the blocks the selection touches.
  // shortcut: only the seed's lines are hidden; if ticked sources grow the span past them, neighbouring paragraphs show twice. Pass the span up if that matters.
  const cut = $derived.by(() => {
    const seed = edit?.passages[0];
    return seed && seed.docId === cur.id && seed.start < seed.end ? seed : null;
  });
  const spanOf = (b: (typeof blocks)[number]): [number, number] => b.kind === "heading" ? [b.line, b.line + 1] : [b.start, b.start + b.lines.length];
  const before = $derived(cut ? blocks.filter((b) => spanOf(b)[1] <= cut.start) : blocks);
  const after = $derived(cut ? blocks.filter((b) => spanOf(b)[0] >= cut.end) : []);
  const covered = $derived(cut ? blocks.filter((b) => spanOf(b)[1] > cut.start && spanOf(b)[0] < cut.end) : []);
  /** Close the editor; from in place, focus goes back to the first block it covered. */
  const closeEditor = async () => {
    const first = cut ? blocks.find((b) => spanOf(b)[1] > cut.start) : undefined;
    edit = null;
    if (!first) return;
    await tick();
    const target = first.kind === "heading" ? document.getElementById(`h-${first.line}`) : document.querySelector<HTMLElement>(`p[data-para^="${first.start}-"]`);
    if (!target) return;
    target.tabIndex = -1;
    target.focus();
  };
  // A document switch from outside (the back button) closes the editor; the typed wording stays as the draft.
  $effect(() => {
    if (edit && edit.passages[0] && edit.passages[0].docId !== cur.id) edit = null;
  });
  const showDoc = (id: string) => {
    window.location.hash = hashFor({ kind: "text", set: set.id, doc: id });
  };

  let ideas = $state.raw<IdeaSummary[]>([]);
  let showResolved = $state(false);
  let mounted = true;
  onDestroy(() => { mounted = false; });

  $effect(() => {
    const who = $session;
    const setId = set.id;
    const docId = cur.id;
    ideas = [];
    if (!mayComment(who, setId)) return;
    let mounted = true;
    let version = -1;
    let issued = 0;
    const read = async (alive = () => mounted) => {
      const request = ++issued;
      const current = () => mounted && alive() && request === issued && session.get() === who;
      const fresh = await loadPassages(setId, { docId }, current);
      if (!current()) return;
      if (!fresh) { ideas = []; clearCapture(); return; }
      if (fresh.dataVersion < version) return;
      version = fresh.dataVersion;
      ideas = fresh.ideas;
    };
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => { mounted = false; stop(); };
  });

  let ask = $state<Seed | null>(null);
  let captureOpen = $state(false);
  let captureId = $state("");
  let captureTitle = $state("");
  let question = $state("");
  let captureMessage = $state("");
  function askAt(seed: Seed) {
    if (!seed.baseSha || seed.start >= seed.end) return;
    ask = seed;
    captureId = crypto.randomUUID();
    captureTitle = "";
    question = "";
    captureMessage = "";
    captureOpen = true;
  }
  async function saveQuestion() {
    if (!ask?.baseSha) return;
    const setId = set.id;
    const id = captureId;
    const docId = cur.id;
    const who = session.get();
    captureMessage = await savePassage("/api/passage-ideas", {
      set: setId, ideaId: id, title: captureTitle, question,
      anchor: { docId: ask.docId, sha: ask.baseSha, start: ask.start, end: ask.end },
    }, async () => {
      const current = () => mounted && cur.id === docId && who === session.get() && captureId === id;
      const found = !!(await loadPassages(setId, { ideaId: id }, current));
      if (found && current()) {
        captureOpen = false;
        navigate({ kind: "idea", set: setId, ideaId: id });
      }
    });
  }
  function clearCapture() {
    captureOpen = false;
    ask = null;
    captureId = "";
    question = "";
    captureTitle = "";
  }
  $effect(() => {
    const who = $session, docId = cur.id;
    if (!mayPropose(who, set.id) || (ask && ask.docId !== docId)) clearCapture();
  });
  const visibleIdeas = $derived(ideas.filter((idea) => showResolved || !idea.resolvedAt));
  const currentSha = $derived(set.documents.find((d) => d.id === cur.id)?.base.sha);
  const atPassage = (start: number, end: number) => visibleIdeas.filter((idea) =>
    idea.anchor.sha === currentSha && start <= idea.anchor.start && idea.anchor.start < end);

  let sheetOpen = $state(false);
  let current = $state(-1);

  // A heading is current once it reaches the landing line: html's scroll padding plus its own scroll
  // margin (where scrollIntoView puts it). At the bottom of the page the marker stays: a short last
  // section can never reach the line, and this keeps the entry the reader chose.
  // shortcut: reads layout on every scroll event; fine for a hundred headings, throttle if a document has many more.
  const track = () => {
    if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) return;
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    let at = -1;
    for (const line of headLines) {
      const el = document.getElementById(`h-${line}`);
      if (el && el.getBoundingClientRect().top <= pad + parseFloat(getComputedStyle(el).scrollMarginTop) + 1) at = line;
    }
    current = at;
  };
  $effect(() => {
    void headLines; // re-run when the document changes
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

  const go = async (line: number) => {
    if (sheetOpen) {
      sheetOpen = false;
      await tick();
    }
    const heading = document.getElementById(`h-${line}`);
    // A heading inside the passage being edited in place is hidden: go to the editor that stands in for it.
    if (!heading) return document.querySelector<HTMLElement>(".editor-in-place")?.scrollIntoView({ block: "start" });
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
    current = line;
  };

  $effect(() => {
    const at = line;
    const docId = cur.id;
    if (at === undefined) return;
    let alive = true;
    void tick().then(() => {
      if (!alive) return;
      const target = document.getElementById(`h-${at}`) ?? document.querySelector<HTMLElement>(`[data-line="${at}"]`);
      if (!target || target.closest("[data-doc-id]")?.getAttribute("data-doc-id") !== docId) return;
      target.tabIndex = -1;
      target.scrollIntoView({ block: "center" });
      target.focus({ preventScroll: true });
    });
    return () => { alive = false; };
  });

  $effect(() => {
    const line = current;
    if (line < 0) return;
    let alive = true;
    void tick().then(() => {
      if (!alive) return;
      const entry = document.querySelector<HTMLElement>('.rail .toc [aria-current="location"]');
      const list = entry?.closest<HTMLElement>(".rail-list");
      if (!entry || !list) return;
      const entryRect = entry.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      // Round outward: browsers can quantize scrollTop and leave a fractional edge clipped.
      if (entryRect.top < listRect.top) list.scrollTop -= Math.ceil(listRect.top - entryRect.top);
      else if (entryRect.bottom > listRect.bottom) list.scrollTop += Math.ceil(entryRect.bottom - listRect.bottom);
    });
    return () => { alive = false; };
  });
</script>

{#snippet contents(inRail: boolean)}
  <div class="rail-body">
    <div class="rail-list">
      {#if inRail}<div class="label"><span>Contents</span></div>{/if}
      {#if toc.length === 0}
        <p class="meta">This document has no headings.</p>
      {:else}
        <Contents {toc} {current} {go} />
      {/if}
    </div>
  </div>
{/snippet}

{#snippet block(b: (typeof blocks)[number], printing = false)}
  {#if b.kind === "heading"}
    {@const headingId = printing ? undefined : `h-${b.line}`}
    <div class="sec-head">
      {#if b.level === 2}<h2 id={headingId} tabindex="-1">{b.text}</h2>
      {:else}<h3 id={headingId} tabindex="-1">{b.text}</h3>{/if}
      {#if !printing && mayPropose($session, set.id)}
        <button type="button" class="btn is-plain no-print" aria-label={`Ask about ${b.text}`} onclick={() => askAt({ docId: cur.id, baseSha: currentSha, start: b.line, end: b.line + 1 })}>Ask about this section</button>
      {/if}
      {#if !printing}{@render ideaLinks(atPassage(b.line, b.line + 1))}{/if}
      {#if !printing && touched.get(b.line)?.length}
        <p class="note no-print"><span class="label">Proposals</span>
          {#each touched.get(b.line)! as id (id)}<a class="id" href={hashFor({ kind: "proposal", set: set.id, id })} title={titles.get(id)}>#{id}</a>{/each}
        </p>
      {/if}
    </div>
  {:else if printing}
    <p>{b.lines.join(" ")}</p>
  {:else}
    <p data-para={`${b.start}-${b.start + b.lines.length}`}>{#each b.lines as l, k (k)}{#if k > 0}{" "}{/if}<span class="line" data-line={b.start + k}>{l}</span>{/each}</p>
    {@render ideaLinks(atPassage(b.start, b.start + b.lines.length))}
  {/if}
{/snippet}

{#snippet ideaLinks(items: IdeaSummary[])}
  {#if items.length > 0}
    <ul class="no-print">
      {#each items as idea (idea.ideaId)}
        <li><a href={hashFor({ kind: "idea", set: set.id, ideaId: idea.ideaId })}>{idea.title}</a> <span class="meta">· {idea.author}{idea.resolvedAt ? " · Resolved" : ""}</span>
          {#if idea.earlierExcerpt}<blockquote>{idea.earlierExcerpt}</blockquote>{/if}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<svelte:window onbeforeprint={() => flushSync(() => { printedAt = new Date(); })} />

<main>
  <div class="no-print"><RecoveryBar /></div>
  {#if !edit}
    <EditPopover {set} resolve={(pick) => selectionActions({ set, who: $session, pick, docId: cur.id, propose: (seed) => { edit = { passages: [seed] }; }, amend: () => {}, ask: askAt })} />
  {:else if !cut && edit.passages[0]?.docId === cur.id}
    <Editor {set} open={edit} onClose={closeEditor} />
  {/if}
  <div class="workspace">
    <nav class="rail no-print" aria-label="Contents">{@render contents(true)}</nav>
    <div>
      {#if !edit && set.documents.length >= 2 && set.documents.length <= 4}
        <div class="scroll-x doc-switch no-print">
          <Seg label="Document" name="doc" options={set.documents.map((d) => ({ value: d.id, label: titleOf(d.id) }))} bind:value={() => cur.id, showDoc} />
        </div>
      {:else if !edit && set.documents.length > 4}
        <div class="doc-switch no-print">
          <ChoicePicker label="Document" searchLabel="Find a document" value={cur.id}
            options={set.documents.map((d) => ({ value: d.id, label: titleOf(d.id) }))} nativeForShortList onChoose={showDoc} />
        </div>
      {/if}
      <div class="head">
        <p class="label">Adopted text</p>
        <h1>{titleOf(cur.id)}</h1>
        <p class="meta print-only">Edition {cur.base.sha.slice(0, 12)} · Printed {fmtLocalDate(printedAt.toISOString())}</p>
        <p class="meta no-print">{statusLine}</p>
        {#if !edit}<div class="new-proposal no-print"><NewProposal {set} docId={cur.id} /></div>{/if}
        {#if ideas.some((idea) => idea.resolvedAt)}
          <button type="button" class="btn is-plain no-print" aria-pressed={showResolved} onclick={() => (showResolved = !showResolved)}>{showResolved ? "Hide resolved" : "Show resolved"}</button>
        {/if}
        {@render ideaLinks(visibleIdeas.filter((idea) => idea.anchor.sha !== currentSha))}
      </div>
      {#if before.length > 0 || !cut}
        <article class="doc" data-doc-id={cur.id}>
          {#each before as b, i (i)}{@render block(b)}{/each}
        </article>
      {/if}
      {#if cut && edit}
        <Editor {set} inPlace open={edit} onClose={closeEditor} />
        <div class="doc print-only">
          {#each covered as b, i (i)}{@render block(b, true)}{/each}
        </div>
        <article class="doc" data-doc-id={cur.id}>
          {#each after as b, i (i)}{@render block(b)}{/each}
        </article>
      {/if}
      {#if porcupineVisit && $snapshot?.easterEggs !== false}<Porcupine />{/if}
    </div>
  </div>
  {#if !edit}<button type="button" class="btn sel-btn no-print" onclick={() => (sheetOpen = true)}>Contents</button>{/if}
  <Sheet bind:open={sheetOpen} title="Contents">{@render contents(false)}</Sheet>
  <Sheet bind:open={captureOpen} title="Ask a question">
    <p class="help">Visible only to people with a role in {set.config.name}.</p>
    <form onsubmit={(event) => { event.preventDefault(); void saveQuestion(); }}>
      <label class="field">Title<input bind:value={captureTitle} maxlength={120} required /></label>
      <label class="field">Question<textarea bind:value={question} maxlength={20000} required rows={4}></textarea></label>
      {#if captureMessage}<p role="status" class="notice">{captureMessage}</p>{/if}
      <button type="submit" class="btn is-primary" disabled={!!$writeRecovery}>Save question</button>
      {#if $writeRecovery === "uncertain" || $writeRecovery === "refresh"}
        <button class="btn" type="button" onclick={() => void checkWriteRecord().catch(() => { captureMessage = "Couldn’t read the record. Try again."; })}>Check the record</button>
      {/if}
    </form>
  </Sheet>
</main>

<style>
  .doc-switch {
    margin-bottom: var(--s-5);
  }
  @media screen {
    .print-only { display: none; }
  }
  @media print {
    main :global(dialog) { display: none; }
  }
</style>
