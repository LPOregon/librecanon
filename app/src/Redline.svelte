<script lang="ts">
  import {
    diffWithBlanks,
    bodyStart,
    groupHunks,
    mergedBlankValue,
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
  import { blocksOf, textBlocks, type TextBlock } from "./core/outline";
  import Icon from "./Icon.svelte";

  let {
    base,
    segments,
    mode,
    blanks = {},
    picks = {},
    onPick = undefined,
    onDrop,
    titles,
    linkFor = undefined,
    idPrefix = undefined,
    visibleRanges = undefined,
    focusBaseLine = undefined,
    scopedBlanks = undefined,
    scopedPicks = undefined,
    onScopedPick = undefined,
    literalBlanks = false,
  }: {
    base: string[];
    segments: Segment[];
    mode: RedlineMode;
    blanks?: Record<string, BlankDef>;
    picks?: Record<string, string>;
    onPick?: (name: string, candidate: string) => void;
    onDrop?: (id: string) => void;
    titles: Record<string, string>;
    linkFor?: (id: string) => string;
    idPrefix?: string;
    visibleRanges?: Array<[number, number]>;
    focusBaseLine?: number;
    scopedBlanks?: Record<string, Record<string, BlankDef>>;
    scopedPicks?: Record<string, Record<string, string>>;
    onScopedPick?: (id: string, name: string, candidate: string) => void;
    literalBlanks?: boolean;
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

  /** Base lines to print start here: none of the front matter, and `blocksOf` drops the `# ` title (the screen prints it itself). */
  const body = $derived(bodyStart(base));
  const isBlankRun = (start: number, end: number): boolean => base.slice(start, end).every((l) => l.trim() === "");

  /** Every base line of a paragraph to that whole paragraph's `[start, end)`: a base run drawn between two hunks may hold only part of it. */
  const paraOf = $derived(new Map(textBlocks(base).flatMap((b) => (b.kind === "para" ? b.lines.map((_, k): [number, [number, number]] => [b.start + k, [b.start, b.start + b.lines.length]]) : []))));

  const gapLabel = (start: number, end: number): string => {
    const n = base.slice(start, end).filter((l) => headingOf(l)).length;
    return n === 0 ? "unchanged text" : `${n} unchanged section${n === 1 ? "" : "s"}`;
  };

  type Piece = { kind: "base"; start: number; end: number } | { kind: "hunk"; hunk: Hunk; index: number };

  /** Changed runs (via tested `groupHunks`) with the base runs between them. */
  const pieces = $derived.by(() => {
    const hunks = groupHunks(segments);
    const out: Piece[] = [];
    let pos = 0;
    hunks.forEach((hunk, index) => {
      if (hunk.baseStart > pos) out.push({ kind: "base", start: pos, end: hunk.baseStart });
      out.push({ kind: "hunk", hunk, index });
      pos = hunk.baseEnd;
    });
    if (pos < base.length) out.push({ kind: "base", start: pos, end: base.length });
    if (!visibleRanges) return out;
    return out.flatMap((piece): Piece[] => {
      if (piece.kind === "hunk") return visibleRanges!.some(([a, b]) => piece.hunk.baseStart === piece.hunk.baseEnd ? a <= piece.hunk.baseStart && piece.hunk.baseStart <= b : a < piece.hunk.baseEnd && b > piece.hunk.baseStart) ? [piece] : [];
      return visibleRanges!.flatMap(([a, b]) => {
        const start = Math.max(a, piece.start), end = Math.min(b, piece.end);
        return start < end ? [{ kind: "base" as const, start, end }] : [];
      });
    });
  });

  const hunkIds = (h: Hunk): string[] => [
    ...new Set(h.segments.flatMap((s) => (s.kind === "conflict" ? s.sides.map((side) => side.id) : s.from))),
  ];
  const hunkBlanks = (h: Hunk): Array<{ id: string; name: string }> => {
    if (!scopedBlanks) {
      const names = h.segments.flatMap((s) => namesIn(s.kind === "conflict" ? s.sides.flatMap((side) => side.lines) : s.lines));
      return [...new Set(names)].map((name) => ({ id: "", name }));
    }
    const pairs = h.segments.flatMap((s) => s.kind === "conflict"
      ? s.sides.flatMap((side) => namesIn(side.lines).map((name) => ({ id: side.id, name })))
      : s.from.flatMap((id) => namesIn(s.lines).map((name) => ({ id, name }))));
    const seen = new Set<string>();
    return pairs.filter((pair) => {
      const key = JSON.stringify([pair.id, pair.name]);
      if (!Object.hasOwn(scopedBlanks?.[pair.id] ?? {}, pair.name) || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const valueFor = (name: string, owners: string[]) => scopedBlanks && scopedPicks
    ? mergedBlankValue(name, owners, scopedPicks, scopedBlanks)
    : Object.hasOwn(picks, name) ? picks[name] || undefined : undefined;
</script>

{#snippet marks(parts: BlankPart[], owners: string[] = [])}
  {#each parts as t, i (i)}
    {#if "blank" in t}
      {@const value = valueFor(t.blank, owners)}
      {#if literalBlanks || (scopedBlanks && owners.length === 0)}{`[[${t.blank}]]`}
      {:else if value !== undefined}<span class="blank">{value}</span>
      {:else}<span class="blank is-empty">{t.blank}</span>{/if}
    {:else}{t.text}{/if}
  {/each}
{/snippet}

{#snippet heading(b: Extract<TextBlock, { kind: "heading" }>, focus: boolean, owners: string[], source: boolean)}
  {@const anchor = source && idPrefix ? `${idPrefix}-h-${b.line}` : undefined}
  {#if b.level === 2}<h2 id={anchor} data-editor-preview-focus={focus ? "" : undefined}>{@render marks(lineParts(b.text), owners)}</h2>
  {:else}<h3 id={anchor} data-editor-preview-focus={focus ? "" : undefined}>{@render marks(lineParts(b.text), owners)}</h3>{/if}
{/snippet}

<!-- Consecutive sentence lines flow as one <p>, each sentence its own span; a base line carries its 0-based source line (SPEC §4, §9). -->
{#snippet flow(lines: string[], from: number, to: number, owners: string[], source: boolean, conflict = false, focusLine: number | undefined = undefined)}
  {#each blocksOf(lines, from, to) as b, i (i)}
    {#if b.kind === "heading"}
      {@render heading(b, focusLine === b.line, owners, source)}
    {:else}
      {@const whole = source ? paraOf.get(b.start) : undefined}
      <p class:text={conflict} data-para={whole ? `${whole[0]}-${whole[1]}` : undefined} data-editor-preview-focus={focusLine !== undefined && focusLine >= b.start && focusLine < b.start + b.lines.length ? "" : undefined}>
        {#each b.lines as l, k (k)}{#if k > 0}{" "}{/if}<span class="line" data-line={source ? b.start + k : undefined}>{@render marks(lineParts(l), owners)}</span>{/each}
      </p>
    {/if}
  {/each}
{/snippet}

{#snippet blankChip(id: string, name: string)}
  {@const defs = scopedBlanks && Object.hasOwn(scopedBlanks, id) ? scopedBlanks[id]! : scopedBlanks ? {} : blanks}
  {@const values = scopedPicks && Object.hasOwn(scopedPicks, id) ? scopedPicks[id]! : scopedPicks ? {} : picks}
  {@const b = Object.hasOwn(defs, name) ? defs[name] : undefined}
  {@const value = Object.hasOwn(values, name) ? values[name]! : ""}
  {@const options = (() => {
    const o = [...(b?.candidates ?? [])];
    if (value && !o.includes(value)) o.unshift(value);
    return o;
  })()}
  <select class="input blank-pick" aria-label={b?.label ?? name} title={b?.label ?? name} {value} onchange={(e) => scopedBlanks ? onScopedPick?.(id, name, e.currentTarget.value) : onPick?.(name, e.currentTarget.value)}>
    <option value="" disabled>{`[[${b?.label ?? name}]]`}</option>
    {#each options as c (c)}
      <option value={c}>{c}</option>
    {/each}
  </select>
{/snippet}

{#snippet note(ids: string[], names: Array<{ id: string; name: string }>)}
  {#if ids.length > 0 || names.length > 0}
    <div class="note">
      {#each ids as id (id)}
        {#if linkFor}<a class="id" href={linkFor(id)}>#{id}</a>{:else}<span class="id">#{id}</span>{/if}
        <span>{titles[id] ?? id}</span>
      {/each}
      {#each names as pair (JSON.stringify([pair.id, pair.name]))}
        {#if !literalBlanks && (onPick || onScopedPick)}{@render blankChip(pair.id, pair.name)}{/if}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet diffParts(parts: DiffPart[], owners: string[])}
  {#each parts as p, i (i)}
    {#if p.change === "ins"}<ins>{@render marks(p.tokens, owners)}</ins>
    {:else if p.change === "del"}<del>{@render marks(p.tokens, [])}</del>
    {:else}{@render marks(p.tokens, owners)}{/if}
  {/each}
{/snippet}

{#snippet editPara(s: Extract<Changed, { kind: "edit" }>)}
  {@const old = base.slice(s.base[0], s.base[1])}
  {@const blocks = passageBlocks(old, s.lines)}
  {#if blocks}
    {#each blocks as b, i (i)}
      {#if b.level === 2}<h2>{@render diffParts(b.parts, s.from)}</h2>
      {:else if b.level === 3}<h3>{@render diffParts(b.parts, s.from)}</h3>
      {:else}<p>{@render diffParts(b.parts, s.from)}</p>{/if}
    {/each}
  {:else}
    <p>{@render diffParts(diffWithBlanks(old, s.lines), s.from)}</p>
  {/if}
{/snippet}

{#snippet conflictBlock(s: Extract<Changed, { kind: "conflict" }>)}
  <div class="conflict" data-owners={s.sides.map((side) => side.id).join(" ")}>
    <div class="heading"><Icon name="conflict" />These proposals change the same text</div>
    {#each s.sides as side (side.id)}
      <div class="version">
        {#if linkFor}<a class="id" href={linkFor(side.id)}>#{side.id}</a>{:else}<span class="id">#{side.id}</span>{/if}
        {@render flow(side.lines, 0, side.lines.length, [side.id], false, true)}
        {#if onDrop}<button type="button" class="btn" onclick={() => onDrop(side.id)}>Drop #{side.id} from the selection</button>{/if}
      </div>
    {/each}
  </div>
{/snippet}

{#snippet hunkBlock(h: Hunk, index: number)}
  <div class="hunk" id={idPrefix ? `${idPrefix}-${index}` : undefined} data-base-start={h.baseStart} data-base-end={h.baseEnd} data-owners={hunkIds(h).join(" ")} data-editor-preview-focus={focusBaseLine !== undefined && h.baseStart <= focusBaseLine && focusBaseLine <= h.baseEnd ? "" : undefined}>
    {@render note(hunkIds(h), hunkBlanks(h))}
    {#each h.segments as s, j (s.kind + ":" + j)}
      {#if s.kind === "conflict"}{@render conflictBlock(s)}{:else}{@render editPara(s)}{/if}
    {/each}
  </div>
{/snippet}

<div class="doc">
  {#if mode === "clean"}
    {#each segments as s, i (i)}
      {#if s.kind === "edit"}
        <div class="changed" data-base-start={s.base[0]} data-base-end={s.base[1]} data-owners={s.from.join(" ")}>{@render flow(s.lines, 0, s.lines.length, s.from, false)}</div>
      {:else}
        <!-- A conflict is unresolved in the clean text: it reads as the adopted wording. -->
        {@render flow(base, Math.max(s.base[0], body), s.base[1], [], true)}
      {/if}
    {/each}
  {:else if mode === "changes-only"}
    {#each pieces as piece, i (piece.kind + ":" + i)}
      {#if piece.kind === "hunk"}
        {@render hunkBlock(piece.hunk, piece.index)}
      {:else if i > 0 && i < pieces.length - 1 && !isBlankRun(piece.start, piece.end)}
        {#if expanded.has(piece.start)}
          {@render flow(base, Math.max(piece.start, body), piece.end, [], true)}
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
        {@render flow(base, Math.max(piece.start, body), piece.end, [], true, false, focusBaseLine)}
      {/if}
    {/each}
  {/if}
</div>

<style>
  .blank-pick {
    max-width: 12em;
  }
</style>
