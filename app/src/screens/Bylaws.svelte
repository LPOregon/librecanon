<script lang="ts">
  import RecoveryBar from "../RecoveryBar.svelte";
  import { tick } from "svelte";
  import { mergeEdits, splitlines, statusOf } from "../core/merge/merge";
  import { textBlocks, tocOf, touchedHeadings } from "../core/outline";
  import { hashFor } from "../core/route";
  import type { SetSnapshot } from "../core/snapshot";
  import { mayPropose, pendingResume, session } from "../core/session";
  import { selectionActions } from "../popoverActions";
  import NewProposal from "./NewProposal.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";

  let { set, doc }: { set: SetSnapshot; doc?: string } = $props();

  let edit = $state<EditOpen | null>(null);
  // Back from the sign-in trip with a selection: reopen the editor on it.
  $effect(() => {
    const r = $pendingResume;
    if (!r?.seed || r.set !== set.id || !$session) return;
    pendingResume.set(null);
    if (mayPropose($session, set.id)) edit = { passages: [r.seed] };
  });
  const titleOf = (id: string): string => {
    const docDef = set.config.documents.find((d) => d.id === id);
    return docDef ? docDef.title : id;
  };
  const cur = $derived(set.documents.find((d) => d.id === doc) ?? set.documents[0]!);
  const base = $derived(splitlines(cur.base.text));
  const blocks = $derived(textBlocks(base));
  const toc = $derived(tocOf(blocks));
  const headLines = $derived(blocks.flatMap((b) => b.kind === "heading" ? [b.line] : []));
  const openEdits = $derived(set.proposals
    .filter((p) => p.state === "open" && (p.edits[cur.id] ?? []).length > 0)
    .map((p) => [p.id, [...p.edits[cur.id]!]] as [string, typeof p.edits[string]]));
  const touched = $derived(touchedHeadings(base, openEdits));
  const titles = $derived(new Map(set.proposals.map((p) => [p.id, p.title])));
  const statusLine = $derived.by(() => {
    const n = openEdits.length;
    // A quiet reminder for proposers that selecting text is how a change starts.
    const hint = mayPropose($session, set.id) ? " Select text to propose a change." : "";
    if (n === 0) return `No open proposals change this document.${hint}`;
    const status = statusOf(mergeEdits(base, openEdits));
    const lead = n === 1 ? "1 open proposal changes this document." : `${n} open proposals change this document.`;
    if (n === 1) return `${lead}${hint}`;
    if (status === "conflict") return `${lead} Some of them change the same text.${hint}`;
    if (status === "clean-ordered") return `${lead} They combine in automatic order.${hint}`;
    return `${lead} They combine cleanly.${hint}`;
  });
  const showDoc = (id: string) => {
    window.location.hash = hashFor({ kind: "text", set: set.id, doc: id });
  };

  let sheetOpen = $state(false);
  let current = $state(-1);
  const openArticle = $derived(toc.find((a) => a.line === current || a.sections.some((s) => s.line === current))?.line ?? -1);
  // The reader's own toggles hold until the current article changes (then the current one opens again).
  let toggled = $derived.by(() => { void openArticle; return new Map<number, boolean>(); });
  const isOpen = (line: number) => toggled.get(line) ?? line === openArticle;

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
    if (!heading) return;
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
    current = line;
  };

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
        <ol class="toc">
          {#each toc as a (a.line)}
            <li>
              <button type="button" aria-current={current === a.line ? "location" : undefined} onclick={() => go(a.line)}>{a.text}</button>
              {#if a.sections.length > 0}
                <details
                  open={isOpen(a.line)}
                  ontoggle={(e) => {
                    const open = e.currentTarget.open;
                    if (open !== isOpen(a.line)) toggled = new Map(toggled).set(a.line, open);
                  }}
                >
                  <summary><span class="visually-hidden">Sections of {a.text}</span></summary>
                  <ol>
                    {#each a.sections as s (s.line)}
                      <li><button type="button" aria-current={current === s.line ? "location" : undefined} onclick={() => go(s.line)}>{s.text}</button></li>
                    {/each}
                  </ol>
                </details>
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
    </div>
  </div>
{/snippet}

<main>
  <RecoveryBar />
  <EditPopover resolve={(pick) => selectionActions({ set, who: $session, pick, docId: cur.id, propose: (seed) => { edit = { passages: [seed] }; }, amend: () => {} })} />
  {#if edit}
    <Editor {set} open={edit} onClose={() => { edit = null; }} />
  {/if}
  <div class="workspace">
    <nav class="rail no-print" aria-label="Contents">{@render contents(true)}</nav>
    <div>
      {#if set.documents.length >= 2 && set.documents.length <= 4}
        <div class="scroll-x doc-switch">
          <Seg label="Document" name="doc" options={set.documents.map((d) => ({ value: d.id, label: titleOf(d.id) }))} bind:value={() => cur.id, showDoc} />
        </div>
      {:else if set.documents.length > 4}
        <label class="field doc-switch">Document <select value={cur.id} oninput={(e) => showDoc(e.currentTarget.value)}>
          {#each set.documents as d (d.id)}<option value={d.id}>{titleOf(d.id)}</option>{/each}
        </select></label>
      {/if}
      <div class="head">
        <p class="label">Adopted text</p>
        <h1>{titleOf(cur.id)}</h1>
        <p class="meta">{statusLine}</p>
        <div class="new-proposal"><NewProposal {set} docId={cur.id} /></div>
      </div>
      <article class="doc" data-doc-id={cur.id}>
        {#each blocks as b, i (i)}
          {#if b.kind === "heading"}
            <div class="sec-head">
              {#if b.level === 2}<h2 id={`h-${b.line}`} tabindex="-1">{b.text}</h2>
              {:else}<h3 id={`h-${b.line}`} tabindex="-1">{b.text}</h3>{/if}
              {#if touched.get(b.line)?.length}
                <p class="note"><span class="label">Proposals</span>
                  {#each touched.get(b.line)! as id (id)}<a class="id" href={hashFor({ kind: "proposal", set: set.id, id })} title={titles.get(id)}>#{id}</a>{/each}
                </p>
              {/if}
            </div>
          {:else}
            <p data-para={`${b.start}-${b.start + b.lines.length}`}>{#each b.lines as l, k (k)}{#if k > 0}{" "}{/if}<span class="line" data-line={b.start + k}>{l}</span>{/each}</p>
          {/if}
        {/each}
      </article>
    </div>
  </div>
  <button type="button" class="btn sel-btn no-print" onclick={() => (sheetOpen = true)}>Contents</button>
  <Sheet bind:open={sheetOpen} title="Contents">{@render contents(false)}</Sheet>
</main>

<style>
  .doc-switch {
    margin-bottom: var(--s-5);
  }
</style>
