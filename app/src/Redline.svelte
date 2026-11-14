<script lang="ts">
  import {
    diffWithBlanks,
    bodyStart,
    groupHunks,
    lineParts,
    passageBlocks,
    type BlankDef,
    type BlankPart,
    type Changed,
    type DiffPart,
    type Hunk,
    type RedlineMode,
  } from "./core/redline";
  import type { Segment } from "./core/merge/merge";
  import Icon from "./Icon.svelte";

  let {
    base,
    segments,
    mode,
    blanks,
    picks,
    onPick,
    onDrop,
    titles,
    linkFor = undefined,
    idPrefix = undefined,
  }: {
    base: string[];
    segments: Segment[];
    mode: RedlineMode;
    blanks: Record<string, BlankDef>;
    picks: Record<string, string>;
    onPick: (name: string, candidate: string) => void;
    onDrop?: (id: string) => void;
    titles: Record<string, string>;
    linkFor?: (id: string) => string;
    idPrefix?: string;
  } = $props();

  /** Expanded gaps (changes-only), keyed by the gap's first base line: reassigned, never mutated in place. */
  let expanded = $state<Set<number>>(new Set());

  /** `## ` / `### ` base lines render as headings, marker stripped. */
  const headingOf = (l: string): { level: 2 | 3; text: string } | null => {
    const m = /^(#{2,3}) (.*)$/.exec(l);
    return m ? { level: m[1]!.length === 2 ? 2 : 3, text: m[2]! } : null;
  };

  const namesIn = (lines: string[]): string[] =>
    lines.flatMap((l) => lineParts(l).flatMap((p) => ("blank" in p ? [p.blank] : [])));

  /** Base lines to print: none of the front matter, no `# ` title (the screen prints the title itself). */
  const body = $derived(bodyStart(base));
  const shown = (start: number, end: number): string[] =>
    base.slice(Math.max(start, body), end).filter((l) => !l.startsWith("# "));

  const isBlankRun = (start: number, end: number): boolean => base.slice(start, end).every((l) => l.trim() === "");

  const gapLabel = (start: number, end: number): string => {
    const n = base.slice(start, end).filter((l) => headingOf(l)).length;
    return n === 0 ? "unchanged text" : `${n} unchanged section${n === 1 ? "" : "s"}`;
  };

  type Piece = { kind: "base"; start: number; end: number } | { kind: "hunk"; hunk: Hunk; index: number };

  /** Changed runs (via tested `groupHunks`) with the base runs between them. */
  const pieces = $derived.by(() => {
    const hunks = groupHunks(base, segments);
    const out: Piece[] = [];
    let pos = 0;
    hunks.forEach((hunk, index) => {
      if (hunk.baseStart > pos) out.push({ kind: "base", start: pos, end: hunk.baseStart });
      out.push({ kind: "hunk", hunk, index });
      pos = hunk.baseEnd;
    });
    if (pos < base.length) out.push({ kind: "base", start: pos, end: base.length });
    return out;
  });

  const hunkIds = (h: Hunk): string[] => [
    ...new Set(h.segments.flatMap((s) => (s.kind === "conflict" ? s.sides.map((side) => side.id) : s.from))),
  ];
  const hunkBlanks = (h: Hunk): string[] => [
    ...new Set(h.segments.flatMap((s) => namesIn(s.kind === "conflict" ? s.sides.flatMap((side) => side.lines) : s.lines))),
  ];
</script>

{#snippet marks(parts: BlankPart[])}
  {#each parts as t, i (i)}
    {#if "blank" in t}
      {#if picks[t.blank]}<span class="blank">{picks[t.blank]}</span>{:else}<span class="blank is-empty">{t.blank}</span>{/if}
    {:else}{t.text}{/if}
  {/each}
{/snippet}

{#snippet baseLine(l: string, conflict = false)}
  {@const h = headingOf(l)}
  {#if h?.level === 2}
    <h2>{@render marks(lineParts(h.text))}</h2>
  {:else if h?.level === 3}
    <h3>{@render marks(lineParts(h.text))}</h3>
  {:else if l.trim() !== "" || conflict}
    <p class:text={conflict}>{@render marks(lineParts(l))}</p>
  {/if}
{/snippet}

{#snippet blankChip(name: string)}
  {@const b = blanks[name]}
  {@const value = picks[name] ?? ""}
  {@const options = (() => {
    const o = [...(b?.candidates ?? [])];
    if (value && !o.includes(value)) o.unshift(value);
    return o;
  })()}
  <select class="input blank-pick" aria-label={b?.label ?? name} title={b?.label ?? name} {value} onchange={(e) => onPick(name, e.currentTarget.value)}>
    <option value="" disabled>{`[[${b?.label ?? name}]]`}</option>
    {#each options as c (c)}
      <option value={c}>{c}</option>
    {/each}
  </select>
{/snippet}

{#snippet note(ids: string[], names: string[])}
  {#if ids.length > 0 || names.length > 0}
    <div class="note">
      {#each ids as id (id)}
        {#if linkFor}<a class="id" href={linkFor(id)}>#{id}</a>{:else}<span class="id">#{id}</span>{/if}
        <span>{titles[id] ?? id}</span>
      {/each}
      {#each names as name (name)}
        {@render blankChip(name)}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet diffParts(parts: DiffPart[])}
  {#each parts as p, i (i)}
    {#if p.change === "ins"}<ins>{@render marks(p.tokens)}</ins>
    {:else if p.change === "del"}<del>{@render marks(p.tokens)}</del>
    {:else}{@render marks(p.tokens)}{/if}
  {/each}
{/snippet}

{#snippet editPara(s: Extract<Changed, { kind: "edit" }>)}
  {@const old = base.slice(s.base[0], s.base[1])}
  {@const blocks = passageBlocks(old, s.lines)}
  {#if blocks}
    {#each blocks as b, i (i)}
      {#if b.level === 2}<h2>{@render diffParts(b.parts)}</h2>
      {:else if b.level === 3}<h3>{@render diffParts(b.parts)}</h3>
      {:else}<p>{@render diffParts(b.parts)}</p>{/if}
    {/each}
  {:else}
    <p>{@render diffParts(diffWithBlanks(old, s.lines))}</p>
  {/if}
{/snippet}

{#snippet conflictBlock(s: Extract<Changed, { kind: "conflict" }>)}
  <div class="conflict">
    <div class="heading"><Icon name="conflict" />These proposals change the same text</div>
    {#each s.sides as side (side.id)}
      <div class="version">
        {#if linkFor}<a class="id" href={linkFor(side.id)}>#{side.id}</a>{:else}<span class="id">#{side.id}</span>{/if}
        {#each side.lines as l, k (k)}
          {@render baseLine(l, true)}
        {/each}
        {#if onDrop}<button type="button" class="btn" onclick={() => onDrop(side.id)}>Drop #{side.id} from the selection</button>{/if}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet hunkBlock(h: Hunk, index: number)}
  <div class="hunk" id={idPrefix ? `${idPrefix}-${index}` : undefined}>
    {@render note(hunkIds(h), hunkBlanks(h))}
    {#each h.segments as s, j (s.kind + ":" + j)}
      {#if s.kind === "conflict"}{@render conflictBlock(s)}{:else}{@render editPara(s)}{/if}
    {/each}
  </div>
{/snippet}

<div class="doc">
  {#if mode === "clean"}
    {@const lines = (() => {
      const out: string[] = [];
      for (const s of segments) {
        if (s.kind === "base") out.push(...shown(s.base[0], s.base[1]));
        else if (s.kind === "edit") out.push(...s.lines);
        else out.push(...shown(s.base[0], s.base[1]));
      }
      return out;
    })()}
    {#each lines as l, i (i)}
      {@render baseLine(l)}
    {/each}
  {:else if mode === "changes-only"}
    {#each pieces as piece, i (piece.kind + ":" + i)}
      {#if piece.kind === "hunk"}
        {@render hunkBlock(piece.hunk, piece.index)}
      {:else if i > 0 && i < pieces.length - 1 && !isBlankRun(piece.start, piece.end)}
        {#if expanded.has(piece.start)}
          {#each shown(piece.start, piece.end) as l, k (k)}
            {@render baseLine(l)}
          {/each}
        {:else}
          <button type="button" class="gap btn is-plain" onclick={() => (expanded = new Set(expanded).add(piece.start))}>
            · {gapLabel(piece.start, piece.end)} ·
          </button>
        {/if}
      {/if}
    {/each}
  {:else}
    {#each pieces as piece, i (piece.kind + ":" + i)}
      {#if piece.kind === "hunk"}
        {@render hunkBlock(piece.hunk, piece.index)}
      {:else}
        {#each shown(piece.start, piece.end) as l, k (k)}
          {@render baseLine(l)}
        {/each}
      {/if}
    {/each}
  {/if}
</div>

<style>
  .blank-pick {
    max-width: 12em;
  }
</style>
