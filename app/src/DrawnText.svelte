<script lang="ts">
  // Draws `drawnBlocks` (core/drawn): adopted text with every proposed change in place, one paragraph per block.
  import type { Snippet } from "svelte";
  import { versionBlocks, withItem, type DrawnBlock, type DrawnPiece, type OwnedPart } from "../core/drawn";
  import { versionsText } from "../core/edit/inline";
  import type { Edit } from "../core/merge/merge";
  import { plainLine } from "../core/outline";
  import { openVersions, toggleVersions } from "./openVersions";
  import {
    blankWords,
    creditedAfter,
    lineParts,
    markedDiff,
    besideOf,
    peeled,
    separated,
    type BlankDef,
    type BlankPart,
  } from "../core/redline";

  let {
    blocks,
    base,
    edits,
    authorOf,
    onShowOnly,
    extras,
    after,
    idPrefix = "",
    current,
    blankDefs = {},
    keptAs,
    numbered = false,
  }: {
    blocks: DrawnBlock[];
    base: string[];
    edits: ReadonlyMap<string, readonly Edit[]>;
    authorOf: (id: string) => string;
    /** Hide every id in `others`. */
    onShowOnly?: (others: string[]) => void;
    extras?: Snippet<[number]>;
    /** Controls under a paragraph, keyed by its first adopted line. */
    after?: Snippet<[number]>;
    /** Set when this draws somewhere other than the document itself: no heading anchors or text ranges. */
    idPrefix?: string;
    /** The meeting's item: where versions compete, its own is drawn. */
    current?: string;
    /** Each proposal's own blanks, for their labels. */
    blankDefs?: Record<string, Record<string, BlankDef>>;
    /** Names the passage: which of its versions are open is then kept while the tab lives. Without it, while this is drawn. */
    keptAs?: string;
    /** Where two or more proposals mark one paragraph, say whose each changed place is (the proposals' numbers are the owners). */
    numbered?: boolean;
  } = $props();

  const uid = $props.id();
  /** The sentence whose "N proposed versions" is pointed at: a paragraph can have two of them under it. */
  let lit = $state("");
  const passage = $derived(keptAs ?? uid);
  const openStacks = $derived($openVersions[passage] ?? new Set<string>());
  const toggle = (key: string) => toggleVersions(passage, key);
  const owners = (p: DrawnPiece): string[] =>
    p.kind === "versions" ? p.sides.map((s) => s.id) : [...new Set(p.parts.flatMap((x) => x.owners))];
  /** Whether two or more proposals mark this paragraph, so that each changed place needs its proposal's number. */
  const shared = (b: DrawnBlock) => numbered && new Set(b.pieces.flatMap(owners)).size > 1;
  const byline = (ids: string[]) => ids.map((id) => `#${id}`).join(" ");
  const paraOf = (b: DrawnBlock) =>
    b.line === null || idPrefix ? undefined : `${b.line}-${Math.max(b.line + 1, ...b.pieces.map((p) => p.base[1]))}`;
  const inBase = (p: DrawnPiece) => !idPrefix && p.base[1] > p.base[0];
  /** The edits of `id` that fall on the piece's lines, so a version is compared on this sentence only. */
  const here = (id: string, [lo, hi]: [number, number]): Edit[] =>
    (edits.get(id) ?? []).filter((e) => (e[0] === e[1] ? e[0] >= lo && e[0] <= hi : e[0] < hi && e[1] > lo)) as Edit[];
  const gapBefore = (parts: OwnedPart[], i: number) => parts[i]!.change === "ins" && parts[i - 1]?.change === "del";
  const defFor = (name: string, ids: string[]): BlankDef | undefined =>
    ids.map((id) => blankDefs[id]).find((defs) => defs && Object.hasOwn(defs, name))?.[name];
  const drawn = $derived(withItem(blocks, base, current));
</script>

{#snippet words(tokens: BlankPart[], from: string[] = [])}{#each tokens as t, i (i)}{#if "blank" in t}<span class="blank is-empty">
        {blankWords(t.blank, defFor(t.blank, t.owners ?? from))}
      </span>{:else}{t.text}{/if}{/each}{/snippet}

{#snippet version(piece: DrawnPiece, side: { id: string; lines: string[] }, old: string[] = base.slice(...piece.base))}{@const shown =
    separated(markedDiff(old, side.lines, besideOf(base, piece.base)))}{#each shown as part, k (k)}{@const [lead, run, tail] = peeled(
      shown,
      k,
    )}{#if part.change === "del"}{lead}<del>
        {@render words(run)}
      </del>{tail}{:else if part.change === "ins"}{lead}<ins>{@render words(run, [side.id])}</ins>{tail}{:else}{@render words(part.tokens, [
        side.id,
      ])}{/if}{/each}{/snippet}

{#snippet marked(parts: OwnedPart[], number = false)}
  {@const credit = number ? creditedAfter(parts) : []}
  {#each parts as part, k (k)}{@const [lead, run, tail] = peeled(
      parts,
      k,
    )}{#if gapBefore(parts, k)}{" "}{/if}{#if part.change === "del"}{lead}<del
        class:is-space={part.tokens.every((t) => !("blank" in t) && t.text.trim() === "")}
        data-owners={part.owners.join(" ")}
      >
        {@render words(run)}
      </del>{#if credit[k]}<span class="by" data-by={byline(credit[k])}></span>{/if}{tail}{:else if part.change === "ins"}{lead}<ins
        data-owners={part.owners.join(" ")}
      >
        {@render words(run, part.owners)}
      </ins>{#if credit[k]}<span class="by" data-by={byline(credit[k])}></span>{/if}{tail}{:else}{@render words(part.tokens)}{/if}{/each}
{/snippet}

{#snippet pieces(b: DrawnBlock, key: number)}
  <!-- No stray whitespace between these: the paragraph's textContent is what a selection quotes and counts occurrences in. -->
  {#each b.pieces as piece, i (i)}{@const ids = owners(piece)}{#if i > 0}{" "}{/if}<span
      class={b.level ? undefined : "line"}
      data-line={!b.level && inBase(piece) ? piece.base[0] : undefined}
      data-owners={ids.length ? ids.join(" ") : undefined}
      data-base-start={ids.length && !idPrefix ? piece.base[0] : undefined}
      data-base-end={ids.length && !idPrefix ? piece.base[1] : undefined}
    >
      {#if piece.kind === "parts"}
        {@render marked(piece.parts, shared(b))}
      {:else}
        {@const stack = `${key}:${i}`}
        {@const now = piece.of ? undefined : piece.sides.find((s) => s.id === current)}
        <span class="contested" class:is-lit={lit === stack} data-owners={now?.id ?? (piece.shows ? current : ids.join(" "))}>
          {#if piece.shows}{@render marked(piece.shows)}{:else if now}{@render version(piece, now)}{:else}{@render words(
              lineParts(
                base
                  .slice(...piece.base)
                  .map(plainLine)
                  .join(" "),
              ),
            )}{/if}
        </span>
      {/if}
    </span>{/each}
{/snippet}

<!-- Under the paragraph, never inside it: a button and a list between two sentences broke the reading of both. -->
{#snippet versions(b: DrawnBlock, key: number)}
  {#each b.pieces as piece, i (i)}
    {#if piece.kind === "parts" && piece.sides && numbered}
      {@const stack = `combined:${key}:${i}`}
      {@const sides = piece.sides}
      <!-- A sentence redrawn whole no longer shows whose words are whose: each proposal's own change to it is listed on request. -->
      <span class="versions-menu no-print">
        <button type="button" class="btn is-plain" aria-expanded={openStacks.has(stack)} onclick={() => toggle(stack)}>
          {sides.length} changes combined here · {byline(sides.map((s) => s.id))}
        </button>
      </span>
      {#if openStacks.has(stack)}
        <span class="versions no-print">
          {#each sides as side (side.id)}
            <span class="version" data-owners={side.id}>
              <span class="meta">{authorOf(side.id)} · <span class="id">#{side.id}</span></span>
              <span class="version-text">
                {@render version(piece, { id: side.id, lines: [side.line] }, base.slice(...piece.base).map(plainLine))}
              </span>
              {#if onShowOnly}
                <button
                  type="button"
                  class="btn is-plain"
                  onclick={() => onShowOnly(sides.map((s) => s.id).filter((id) => id !== side.id))}
                >
                  Show only this
                </button>
              {/if}
            </span>
          {/each}
        </span>
      {/if}
    {:else if piece.kind === "versions"}
      {@const stack = `${key}:${i}`}
      {@const ids = owners(piece)}
      {#if !piece.quiet}<span class="versions-menu no-print">
          <button
            type="button"
            class="btn is-plain"
            aria-expanded={openStacks.has(stack)}
            onclick={() => toggle(stack)}
            onpointerenter={() => (lit = stack)}
            onpointerleave={() => (lit = "")}
            onfocus={() => (lit = stack)}
            onblur={() => (lit = "")}
          >
            {piece.sides.length} proposed versions · {piece.sides.map((s) => `#${s.id}`).join(" ")}
          </button>
        </span>{/if}
      {#if openStacks.has(stack)}
        <span class="versions no-print">
          {#each piece.sides as side (side.id)}
            <span class="version" data-owners={side.id}>
              <span class="meta">{authorOf(side.id)} · <span class="id">#{side.id}</span></span>
              {#if piece.of}
                {#each versionBlocks(base, piece.of, side) as v, j (j)}
                  <span class="version-text">
                    {#if v.level}<strong>{@render marked(v.parts)}</strong>{:else}{@render marked(v.parts)}{/if}
                  </span>
                {/each}
              {:else}
                <span class="version-text">
                  {@render version(piece, side)}
                </span>
              {/if}
              {#if onShowOnly}
                <button
                  type="button"
                  class="btn is-plain"
                  onclick={() => onShowOnly(piece.sides.map((s) => s.id).filter((id) => id !== side.id))}
                >
                  Show only this
                </button>
              {/if}
            </span>
          {/each}
          {#each versionsText( base, piece.sides.map((s) => [s.id, here(s.id, piece.of ?? piece.base)]) ) as sentence (sentence)}
            <span class="meta" data-owners={ids.join(" ")}>{sentence}</span>
          {/each}
        </span>
      {/if}
    {/if}
  {/each}
{/snippet}

{#each drawn as b, n (n)}
  {#if b.level === 0}
    <p data-para={paraOf(b)}>{@render pieces(b, n)}</p>
    <!-- The paragraph's own tools stay next to it, for the keyboard; the versions follow them. -->
    {#if b.line !== null}{@render after?.(b.line)}{/if}
    {@render versions(b, n)}
  {:else}
    <div class="sec-head">
      <svelte:element this={b.level === 2 ? "h2" : "h3"} id={b.line === null || idPrefix ? undefined : `h-${b.line}`} tabindex="-1">
        {@render pieces(b, n)}
      </svelte:element>
      {#if b.line !== null}{@render extras?.(b.line)}{/if}
    </div>
    {@render versions(b, n)}
  {/if}
{/each}
