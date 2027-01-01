<script lang="ts">
  import {
    markedDiff,
    besideOf,
    editBlocks,
    composedLines,
    creditedAfter,
    paragraphsOf,
    bodyStart,
    groupHunks,
    joinedHunks,
    continuedBlocks,
    type RunChunk,
    insertionContexts,
    blankWords,
    mergedBlankValue,
    lineParts,
    peeled,
    cleanPieces,
    continuedParagraph,
    passageBlocks,
    proposedHunks,
    separated,
    contentStart,
    hunkContext,
    proposedWording,
    unchangedLabel,
    removedHeadingOf,
    renamedOnly,
    renumberedFrom,
    struckSentences,
    type BlankDef,
    type BlankPart,
    type Changed,
    type DiffPart,
    type Hunk,
    type RedlineMode,
  } from "../core/redline";
  import { composedText, conflictText } from "../core/compute";
  import { placedInsertion } from "../core/edit/workbench";
  import { tokens, type Edit, type Segment } from "../core/merge/merge";
  import { blocksOf, plainLine, paragraphAt, textBlocks, type TextBlock } from "../core/outline";
  import type { DocDef } from "../core/snapshot";
  import { flushSync, tick, type Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import Icon from "./Icon.svelte";

  let {
    base,
    segments,
    mode,
    structure = undefined,
    blanks = {},
    picks = {},
    onPick = undefined,
    onDrop,
    titles,
    linkFor = undefined,
    idLabel = (id) => `#${id}`,
    idPrefix = undefined,
    visibleRanges = undefined,
    focusBaseLine = undefined,
    scopedBlanks = undefined,
    scopedPicks = undefined,
    onScopedPick = undefined,
    literalBlanks = false,
    proposalView = false,
    proposed = false,
    omitId = undefined,
    named = undefined,
    parentRelative = false,
    conflictLabel = undefined,
    conflictActions = undefined,
    editorAnchor,
    coverage,
    editor,
    numbered = false,
    proposals = undefined,
  }: {
    base: string[];
    segments: Segment[];
    mode: RedlineMode;
    /** The document's, for its own words in the gap labels. */
    structure?: DocDef["structure"];
    blanks?: Record<string, BlankDef>;
    picks?: Record<string, string>;
    onPick?: (name: string, candidate: string) => void;
    /** Where shown changes conflict, each version offers "Show only #x": called with the other versions' ids to take out of the selection. */
    onDrop?: (ids: string[]) => void;
    titles: Record<string, string>;
    linkFor?: (id: string) => string;
    /** How an id reads in a note: `#id`, unless it is not a proposal's (a suggestion's own id is a uuid). */
    idLabel?: (id: string) => string;
    idPrefix?: string;
    visibleRanges?: Array<[number, number]>;
    focusBaseLine?: number;
    scopedBlanks?: Record<string, Record<string, BlankDef>>;
    scopedPicks?: Record<string, Record<string, string>>;
    onScopedPick?: (id: string, name: string, candidate: string) => void;
    /** Every blank unfilled, whatever is picked: what was filed. */
    literalBlanks?: boolean;
    proposalView?: boolean;
    proposed?: boolean;
    omitId?: string;
    /** Contributors that are not proposals (the member's own wording in the Editor): shown as this label, never as `#id`. */
    named?: Record<string, string>;
    parentRelative?: boolean;
    /** The words that head a conflict block (the editor says what is left to decide); defaults to the reason for the conflict. */
    conflictLabel?: (s: Extract<Changed, { kind: "conflict" }>) => string;
    /** What follows a conflict block's versions (the editor's choice of a version). */
    conflictActions?: Snippet<[Extract<Changed, { kind: "conflict" }>]>;
    editorAnchor?: [number, number];
    coverage?: [number, number];
    editor?: Snippet;
    /** Where two or more proposals mark one change, say whose each changed place is. */
    numbered?: boolean;
    /** Each proposal's own edits of this text: what credits the words of a sentence several of them compose. */
    proposals?: ReadonlyMap<string, readonly Edit[]>;
  } = $props();

  // On a phone a change's note follows its wording. It moves in the page, not only on screen, so that Tab and a screen reader
  // meet it where it is drawn; a printed page has it above, as a wide screen does.
  const phone = new MediaQuery("screen and (width < 48rem)");
  let printing = $state(false);
  const noteLast = $derived(phone.current && !printing);

  /** Sentences redrawn from several proposals whose own changes are listed open, keyed by line and proposals. */
  let opened = $state<Set<string>>(new Set());

  /** Expanded gaps (changes-only), keyed by the gap's first base line: reassigned, never mutated in place. */
  let expanded = $state<Set<number>>(new Set());

  const namesIn = (lines: string[]): string[] => lines.flatMap((l) => lineParts(l).flatMap((p) => ("blank" in p ? [p.blank] : [])));

  /** Base lines to print start here: none of the front matter, and `blocksOf` drops the `# ` title (the screen prints it itself). */
  const body = $derived(bodyStart(base));
  const isBlankRun = (start: number, end: number): boolean => base.slice(start, end).every((l) => l.trim() === "");

  /** Every base line of a paragraph to that whole paragraph's `[start, end)`: a base run drawn between two hunks may hold only part of it. */
  const paraOf = $derived(
    new Map(
      textBlocks(base).flatMap((b) =>
        b.kind === "para" ? b.lines.map((_, k): [number, [number, number]] => [b.start + k, [b.start, b.start + b.lines.length]]) : [],
      ),
    ),
  );

  type Piece = { kind: "base"; start: number; end: number } | { kind: "hunk"; hunk: Hunk; index: number };

  /** Editing in place keeps each change apart: the editor's slot sits between the adopted paragraphs. */
  const inPlace = $derived(!!(editor || coverage));
  /** The paragraph a change is drawn inside. Proposed wording needs it only for added words: any other change it prints whole, saying what it strikes. */
  const joinedTo = (h: Hunk): [number, number] | null =>
    inPlace || (proposed && (h.baseStart < h.baseEnd || h.segments.every((s) => s.kind === "edit" && !s.lines.some((l) => l.trim()))))
      ? null
      : continuedParagraph(base, segments, h);
  /** Changed runs (via tested `joinedHunks`) with the base runs between them. */
  const pieces = $derived.by(() => {
    const hunks = proposed ? proposedHunks(base, segments) : inPlace ? groupHunks(segments) : joinedHunks(base, segments);
    const out: Piece[] = [];
    let pos = 0;
    hunks.forEach((hunk, index) => {
      if (hunk.baseStart > pos) out.push({ kind: "base", start: pos, end: hunk.baseStart });
      out.push({ kind: "hunk", hunk, index });
      pos = hunk.baseEnd;
    });
    if (pos < base.length) out.push({ kind: "base", start: pos, end: base.length });
    const shown = !visibleRanges
      ? out
      : out.flatMap((piece): Piece[] => {
          if (piece.kind === "hunk")
            return visibleRanges!.some(([a, b]) =>
              piece.hunk.baseStart === piece.hunk.baseEnd
                ? a <= piece.hunk.baseStart && piece.hunk.baseStart <= b
                : a < piece.hunk.baseEnd && b > piece.hunk.baseStart,
            )
              ? [piece]
              : [];
          return visibleRanges!.flatMap(([a, b]) => {
            const start = Math.max(a, piece.start),
              end = Math.min(b, piece.end);
            return start < end ? [{ kind: "base" as const, start, end }] : [];
          });
        });
    // A paragraph drawn inside a change is not drawn a second time beside it.
    const inside = shown.flatMap((p) => (p.kind === "hunk" ? [joinedTo(p.hunk)].filter((para) => para !== null) : []));
    return shown.flatMap((piece): Piece[] => {
      if (piece.kind === "hunk") return [piece];
      let { start, end } = piece;
      for (const [from, to] of inside) {
        if (from >= end || to <= start) continue;
        if (start < from) end = from;
        else start = to;
      }
      return start < end ? [{ kind: "base", start, end }] : [];
    });
  });

  const shownHunks = $derived(pieces.flatMap((x) => (x.kind === "hunk" ? [x.hunk] : [])));
  /** Each change drawn to the change drawn before it. */
  const hunkAbove = $derived(new Map(shownHunks.map((h, k) => [h, shownHunks[k - 1]] as const)));
  /** The adopted paragraph printed beside each insertion to show where it goes. */
  const contexts = $derived.by(() => {
    const found = insertionContexts(base, segments, shownHunks, proposed);
    return new Map(shownHunks.map((h, k) => [h, found[k]!] as const));
  });

  /** Changes only: whether the run at `pieces[i]` is a gap with a button. The runs before the first and after the last change are left off the proposal's own views. */
  const isGap = (i: number): boolean => {
    const p = pieces[i];
    if (p?.kind !== "base" || proposed) return false;
    if ((i === 0 || i === pieces.length - 1) && (proposalView || visibleRanges)) return false;
    return base.slice(Math.max(p.start, body), p.end).some((l) => l.trim() !== "" && !l.startsWith("# "));
  };

  /** The next change may start on the blank line above its heading: the section before it is still whole. */
  const gapLabel = (i: number): string => {
    const gap = pieces[i] as Extract<Piece, { kind: "base" }>;
    const next = pieces[i + 1];
    const end = next?.kind === "hunk" && next.hunk.baseStart === gap.end ? contentStart(base, next.hunk) : gap.end;
    return unchangedLabel(base, Math.max(gap.start, body), end, structure);
  };

  /** Opens or closes a gap. Its button goes, so the focus is handed to what stands in its place. */
  const showGap = async (button: HTMLElement, start: number, open: boolean) => {
    const text = button.parentElement;
    const next = new Set(expanded);
    if (open) next.add(start);
    else next.delete(start);
    expanded = next;
    await tick();
    const mark = text?.querySelector<HTMLElement>(`[data-gap="${start}"]`);
    const to = open ? (mark?.nextElementSibling as HTMLElement | null) : mark;
    if (open) to?.setAttribute("tabindex", "-1");
    to?.focus({ preventScroll: open });
  };

  const gapOpen = (start: number, end: number): boolean =>
    expanded.has(start) || (focusBaseLine !== undefined && start <= focusBaseLine && focusBaseLine < end);
  const clean = $derived(mode === "clean" ? cleanPieces(base, segments) : []);
  // The slot follows the original base fragment. Only the surrounding blocks react to coverage changes.
  const editorAt = $derived.by(() => {
    if (!editor || !editorAnchor) return undefined;
    const [start, end] = editorAnchor;
    const runs =
      mode === "clean"
        ? clean.flatMap((s) => (s.kind === "base" ? [s.base] : []))
        : pieces.flatMap((p, i): Array<[number, number]> =>
            p.kind === "base" && (mode !== "changes-only" || (isGap(i) && gapOpen(p.start, p.end))) ? [[p.start, p.end]] : [],
          );
    for (const [from, to] of runs) {
      if (from >= end || to <= start) continue;
      const block = blocksOf(base, Math.max(from, body), to).find(
        (b) => b.kind === "para" && b.start < end && b.start + b.lines.length > start,
      );
      if (block?.kind === "para") return block.start;
    }
  });
  const covered = (start: number, end: number, insertion?: string[]): boolean =>
    !!coverage &&
    (start === end ? !!insertion && placedInsertion(base, start, insertion, coverage) !== null : start < coverage[1] && end > coverage[0]);

  const contextOf = (h: Hunk): string[] => hunkContext(base, segments, h);

  /** Changes only prints them once: not again for the next change under the same ones, nor under an expanded gap that has just shown them. */
  const needsHeadings = (i: number): boolean => {
    const here = pieces[i],
      above = pieces[i - 1];
    if (here?.kind !== "hunk" || (above?.kind === "base" && isGap(i - 1) && expanded.has(above.start))) return false;
    const before = above?.kind === "hunk" ? above : pieces[i - 2];
    return before?.kind !== "hunk" || contextOf(before.hunk).join("\n") !== contextOf(here.hunk).join("\n");
  };

  const hunkIds = (h: Hunk): string[] => [
    ...new Set(h.segments.flatMap((s) => (s.kind === "conflict" ? s.sides.map((side) => side.id) : s.from))),
  ];
  /** Two or more proposals make this change, so each changed place needs its proposal's number. */
  const several = (h: Hunk): boolean => numbered && hunkIds(h).length > 1;
  const byline = (ids: string[]) => ids.map((id) => named?.[id] ?? idLabel(id)).join(" ");
  /** The change's sentences redrawn from several proposals, each with what every one of them alone makes of it. */
  const combinedIn = (h: Hunk) =>
    !numbered || !proposals
      ? []
      : h.segments.flatMap((s) =>
          s.kind !== "edit"
            ? []
            : (composedLines(base.slice(...s.base), s, proposals) ?? []).flatMap((line, k) =>
                line.sides
                  ? [{ at: s.base[0] + k, sides: line.sides, key: `${s.base[0] + k} ${line.sides.map((x) => x.id).join(" ")}` }]
                  : [],
              ),
        );
  const toggleCombined = (key: string) => {
    const next = new Set(opened);
    if (!next.delete(key)) next.add(key);
    opened = next;
  };
  const possibleWords = (line: string, indices: number[]) => {
    const marked = new Set(indices);
    let word = 0;
    return tokens(line).map((token) => ({ token, marked: !token.startsWith(" ") && marked.has(word++) }));
  };
  const valueFor = (name: string, owners: string[]) =>
    scopedBlanks && scopedPicks
      ? mergedBlankValue(name, owners, scopedPicks, scopedBlanks)
      : Object.hasOwn(picks, name) && defFor(name, owners)?.candidates.includes(picks[name]!)
        ? picks[name]
        : undefined;
  const defFor = (name: string, owners: string[]): BlankDef | undefined => {
    const own = scopedBlanks ? owners.map((id) => scopedBlanks[id]) : [blanks];
    return own.find((defs) => defs && Object.hasOwn(defs, name))?.[name];
  };
  /** Whose blank of this name a reader can fill here: none in the clean text, in a filed wording, or where nothing takes a choice. */
  const choosersOf = (name: string, owners: string[]): string[] => {
    if (mode === "clean" || literalBlanks || !(onPick || onScopedPick)) return [];
    if (!scopedBlanks) return Object.hasOwn(blanks, name) ? [""] : [];
    return [...new Set(owners)].filter((id) => Object.hasOwn(scopedBlanks[id] ?? {}, name));
  };
  const participants = (s: Extract<Changed, { kind: "conflict" }>) =>
    s.sides.filter(({ id }) => !s.clash || s.clash.includes(id)).map(({ id }) => named?.[id] ?? idLabel(id));
</script>

<!-- Before the page is laid out for paper: the media query alone answers too late. -->
<svelte:window onbeforeprint={() => flushSync(() => (printing = true))} onafterprint={() => (printing = false)} />

{#snippet marks(parts: BlankPart[], owners: string[] = [], struck = false)}
  {#each parts as t, i (i)}
    {#if "blank" in t}
      {@const sources = t.owners ?? owners}
      {@const value = valueFor(t.blank, sources)}
      <!-- The chooser stands at the blank it fills, with no space of its own: a quote across it keeps the sentence as written. -->
      {@const choose = struck ? [] : choosersOf(t.blank, sources)}
      {#if value !== undefined && !literalBlanks}<span
          class={["blank", choose.length > 0 && "behind-choice"]}
          aria-hidden={choose.length > 0 || undefined}
        >
          {value}
        </span>
      {:else}<span class="blank is-empty">{blankWords(t.blank, defFor(t.blank, sources))}</span>{/if}{#each choose as id (id)}<span
          class="blank-choice"
        >
          {@render blankChip(id, t.blank)}
        </span>{/each}
    {:else}{t.text}{/if}
  {/each}
{/snippet}

{#snippet heading(
  b: Extract<TextBlock, { kind: "heading" }>,
  focus: boolean,
  owners: string[],
  source: boolean,
  blankOwners: string[][] | undefined = undefined,
  suggestionLine: number | undefined = undefined,
)}
  {@const anchor = source && idPrefix ? `${idPrefix}-h-${b.line}` : undefined}
  {#if b.level === 2}<h2
      class:editor-covered={source && covered(b.line, b.line + 1)}
      id={anchor}
      data-line={source ? b.line : undefined}
      data-suggestion-line={suggestionLine}
      data-line-prefix={3}
      data-editor-preview-focus={focus ? "" : undefined}
    >
      {@render marks(lineParts(b.text, blankOwners), owners)}
    </h2>
  {:else}<h3
      class:editor-covered={source && covered(b.line, b.line + 1)}
      id={anchor}
      data-line={source ? b.line : undefined}
      data-suggestion-line={suggestionLine}
      data-line-prefix={4}
      data-editor-preview-focus={focus ? "" : undefined}
    >
      {@render marks(lineParts(b.text, blankOwners), owners)}
    </h3>{/if}
{/snippet}

<!-- Consecutive sentence lines flow as one <p>, each sentence its own span; a base line carries its 0-based source line (SPEC §4, §9). -->
{#snippet flow(
  lines: string[],
  from: number,
  to: number,
  owners: string[],
  source: boolean,
  focusLine: number | undefined = undefined,
  blankOwners: string[][][] | undefined = undefined,
  suggestionStart: number | undefined = undefined,
)}
  {#each blocksOf(lines, from, to) as b, i (i)}
    {#if b.kind === "heading"}
      {@render heading(
        b,
        focusLine === b.line,
        owners,
        source,
        blankOwners?.[b.line],
        suggestionStart === undefined ? undefined : suggestionStart + b.line,
      )}
    {:else}
      {@const whole = source ? paraOf.get(b.start) : undefined}
      {#if source && editor && b.start === editorAt}{@render editor()}{/if}
      <p
        class:editor-covered={source && covered(b.start, b.start + b.lines.length)}
        data-para={whole ? `${whole[0]}-${whole[1]}` : undefined}
        data-editor-preview-focus={focusLine !== undefined && focusLine >= b.start && focusLine < b.start + b.lines.length ? "" : undefined}
      >
        {#each b.lines as l, k (k)}{#if k > 0}{" "}{/if}<span
            class="line"
            data-line={source ? b.start + k : undefined}
            data-suggestion-line={suggestionStart === undefined ? undefined : suggestionStart + b.start + k}
          >
            {@render marks(lineParts(l, blankOwners?.[b.start + k]), owners)}
          </span>{/each}
      </p>
    {/if}
  {/each}
{/snippet}

{#snippet blankChip(id: string, name: string)}
  {@const defs = scopedBlanks && Object.hasOwn(scopedBlanks, id) ? scopedBlanks[id]! : scopedBlanks ? {} : blanks}
  {@const values = scopedPicks && Object.hasOwn(scopedPicks, id) ? scopedPicks[id]! : scopedPicks ? {} : picks}
  {@const b = Object.hasOwn(defs, name) ? defs[name] : undefined}
  {@const picked = Object.hasOwn(values, name) ? values[name]! : ""}
  {@const options = b?.candidates ?? []}
  <!-- A value that is not an option leaves a select showing nothing, not "Choose an option". -->
  {@const value = options.includes(picked) ? picked : ""}
  <select
    class="input blank-pick"
    aria-label={b?.label ?? name}
    title={b?.label ?? name}
    {value}
    onchange={(e) => (scopedBlanks ? onScopedPick?.(id, name, e.currentTarget.value) : onPick?.(name, e.currentTarget.value))}
  >
    <option value="" disabled>Choose an option</option>
    {#each options as c (c)}
      <option value={c}>{c}</option>
    {/each}
  </select>
{/snippet}

{#snippet note(ids: string[], reviews: string[][])}
  {#if reviews.length || ids.some((id) => id !== omitId)}
    <div class="note">
      {#each ids.filter((id) => id !== omitId) as id (id)}
        {#if named?.[id] !== undefined}<span class="id">{named[id]}</span>
        {:else}
          {#if linkFor}<a class="id" href={linkFor(id)}>{idLabel(id)}</a>{:else}<span class="id">{idLabel(id)}</span>{/if}
          <span>{titles[id] ?? id}</span>
        {/if}
      {/each}
      {#each reviews as review, i (i)}<span>{composedText(review, named)}</span>{/each}
    </div>
  {/if}
{/snippet}

<!-- Whose a changed place is: drawn by CSS from the attribute, so no selection, quote or copy holds it. -->
{#snippet by(ids: string[] | null | undefined)}{#if ids}<span class="by" data-by={byline(ids)}></span>{/if}{/snippet}

{#snippet diffParts(parts: DiffPart[], owners: string[], number = false)}
  {@const shown = separated(parts)}
  {@const markOwners = (p: DiffPart) => (number ? (p.owners ?? owners).join(" ") : undefined)}
  {@const credit = number ? creditedAfter(shown.map((p) => (p.change === "same" ? p : { ...p, owners: p.owners ?? owners }))) : []}
  {#each shown as p, i (i)}
    {@const [lead, run, tail] = peeled(shown, i)}
    {#if p.change === "ins"}{lead}<ins data-owners={markOwners(p)}>{@render marks(run, owners)}</ins>{@render by(credit[i])}{tail}
    {:else if p.change === "del"}{lead}<del data-owners={markOwners(p)}>{@render marks(run, [], true)}</del>{@render by(credit[i])}{tail}
    {:else}{@render marks(p.tokens, owners)}{/if}
  {/each}
{/snippet}

{#snippet editPara(s: Extract<Changed, { kind: "edit" }>, number: boolean)}
  {#each editBlocks(base.slice(...s.base), s, true, besideOf(base, s.base), proposals).flatMap( (b) => (b.level ? [b] : paragraphsOf(b.parts)) ) as b, i (i)}
    {#if b.level === 2}<h2>{@render diffParts(b.parts, s.from, number)}</h2>
    {:else if b.level === 3}<h3>{@render diffParts(b.parts, s.from, number)}</h3>
    {:else}<p>{@render diffParts(b.parts, s.from, number)}</p>{/if}
  {/each}
{/snippet}

{#snippet conflictBlock(s: Extract<Changed, { kind: "conflict" }>, hidden = false)}
  {@const reason = conflictText(s.reason, participants(s))}
  {@const label = conflictLabel ? conflictLabel(s) : reason}
  <div
    class="conflict"
    class:editor-covered={hidden}
    role="group"
    aria-label={label}
    tabindex="-1"
    data-owners={s.sides.map((side) => side.id).join(" ")}
  >
    <div class="heading"><Icon name="conflict" />{label}</div>
    {#if label !== reason}<p class="meta">{reason}</p>{/if}
    {#each s.ambiguous ?? [] as location (location.line)}
      <p class="text" aria-label="Possible locations in the adopted sentence">
        {#each possibleWords(base[location.line] ?? "", location.words) as part, i (i)}{#if part.marked}<mark>
              {part.token}
            </mark>{:else}{part.token}{/if}{/each}
      </p>
    {/each}
    {#each s.sides as side (side.id)}
      {@const blocks = passageBlocks(base.slice(...s.base), side.lines)}
      <div class="version">
        {#if named?.[side.id] !== undefined}<span class="id">{named[side.id]}</span>
        {:else if linkFor}<a class="id" href={linkFor(side.id)}>{idLabel(side.id)}</a>{:else}<span class="id">{idLabel(side.id)}</span>{/if}
        {#if blocks}
          {#each blocks as b, i (i)}
            {#if b.level === 2}<h2>{@render diffParts(b.parts, [side.id])}</h2>
            {:else if b.level === 3}<h3>{@render diffParts(b.parts, [side.id])}</h3>
            {:else}<p class="text">{@render diffParts(b.parts, [side.id])}</p>{/if}
          {/each}
        {:else}<p class="text">
            {@render diffParts(markedDiff(base.slice(...s.base), side.lines, besideOf(base, s.base)), [side.id])}
          </p>{/if}
        {#if onDrop && named?.[side.id] === undefined}<button
            type="button"
            class="btn no-print"
            onclick={() => onDrop(s.sides.map(({ id }) => id).filter((id) => id !== side.id))}
          >
            Show only {idLabel(side.id)}
          </button>{/if}
      </div>
    {/each}
    {#if onDrop}<p class="meta no-print">
        These proposals cannot both be adopted as written. Pick the one to read on its own, or ask a proposer to amend theirs.
      </p>{/if}
    {#if conflictActions}{@render conflictActions(s)}{/if}
  </div>
{/snippet}

<!-- The adopted paragraph and what changes that add to it do, broken where the stored lines would be. -->
{#snippet continued(h: Hunk, para: [number, number])}
  <!-- Where an added line sits in the proposed wording, which "Suggest wording" counts in. -->
  {@const wordingLine = (s: Changed, index: number) =>
    segments
      .slice(0, segments.indexOf(s))
      .reduce((n, x) => (x.kind === "edit" ? n + x.lines.length - (x.base[1] - x.base[0]) : n), s.base[0] + index)}
  {#each continuedBlocks( base, para, h.segments.filter((s) => s.kind === "edit"), proposals ) as b, i (i)}
    {#if b.level}
      {@const head = b.chunks[0]!}
      <svelte:element
        this={b.level === 2 ? "h2" : "h3"}
        data-suggestion-line={proposed && head.kind === "added" ? wordingLine(head.segment, head.index) : undefined}
        data-line-prefix={b.level + 1}
      >
        {@render chunk(head, several(h), several(h))}
      </svelte:element>
    {:else}
      <p data-para={!proposalView && b.chunks.some((c) => c.kind !== "added") ? `${para[0]}-${para[1]}` : undefined}>
        {#each b.chunks as c, k (k)}
          {@const after = b.chunks[k + 1]}
          <!-- Lines one change adds in a row are one place: the last of them names it. -->
          {@const number = several(h) && !(c.kind === "added" && after?.kind === "added" && after.segment === c.segment)}
          <!-- data-kept: adopted words redrawn inside a change; a selection of them alone is a selection of adopted text (EditPopover). -->
          {#if k > 0}{" "}{/if}{#if c.kind === "added"}<span
              class="line"
              data-suggestion-line={proposed ? wordingLine(c.segment, c.index) : undefined}
            >
              {@render chunk(c, number, several(h))}
            </span>{:else if c.kind === "adopted"}<span
              class={["line", proposalView && "insertion-context"]}
              data-line={c.line}
              data-kept={proposalView ? undefined : ""}
            >
              {@render chunk(c)}
            </span>{:else}{@render chunk(c, number, several(h))}{/if}
        {/each}
      </p>
    {/if}
  {/each}
{/snippet}

{#snippet chunk(c: RunChunk, number = false, owned = false)}
  {#if c.kind === "adopted"}{@render marks(lineParts(base[c.line]!))}
  {:else if c.kind === "diff"}{@render diffParts(c.parts, c.segment.from, number)}
  {:else if proposed}{@render marks(lineParts(c.text, c.segment.blankOwners?.[c.index]), c.segment.from)}
  {:else}<ins data-owners={owned ? c.segment.from.join(" ") : undefined}>
      {@render marks(lineParts(c.text, c.segment.blankOwners?.[c.index]), c.segment.from)}
    </ins>{@render by(number ? c.segment.from : null)}{/if}
{/snippet}

{#snippet hunkBlock(h: Hunk, index: number, headed = proposalView)}
  {@const joined = joinedTo(h)}
  {@const [drawnFrom, drawnTo] = joined ?? [h.baseStart, h.baseEnd]}
  {@const wording = proposed && h.segments.every((s) => s.kind === "edit") ? proposedWording(base, h, proposalView) : null}
  {@const insertion = wording ? wording.insertion : proposalView && h.baseStart === h.baseEnd && h.segments.every((s) => s.kind === "edit")}
  {@const context = insertion && !joined ? contexts.get(h) : null}
  {@const hidden = h.segments.some((s) => covered(...s.base, s.kind === "edit" ? s.lines : undefined))}
  {@const composed = h.segments.flatMap((s) => (s.kind === "edit" && s.composed ? [s.from] : []))}
  {#if headed}
    <!-- A heading the change before this one has just shown as renamed is not printed a second time above the next change. -->
    {@const above = hunkAbove.get(h)}
    {@const articleOf = (x: Hunk) => contextOf(x).filter((line) => line.startsWith("## "))}
    <!-- Only under the same article: another article's section of the same name is a different heading. -->
    {@const renamed = above && renumberedFrom(base, above).length ? above.segments.flatMap((s) => (s.kind === "edit" ? s.lines : [])) : []}
    <!-- An article's own name is its alone, and a renamed article heading has no article above it to compare. -->
    {@const said =
      renamed.length && articleOf(above!).join("\n") !== articleOf(h).join("\n") ? renamed.filter((l) => l.startsWith("## ")) : renamed}
    <!-- Changes only: the article the change before this one stands under is not printed again above its next section. -->
    {@const article = mode === "changes-only" && above ? articleOf(above) : []}
    {#each contextOf(h).filter((line) => !said.includes(line) && !article.includes(line)) as line, i (i)}
      {#if line.startsWith("### ")}<h3 class="context-head" class:editor-covered={hidden}>{line.slice(4)}</h3>
      {:else}<h2 class="context-head" class:editor-covered={hidden}>{line.slice(3)}</h2>{/if}
    {/each}
  {/if}
  <div
    class="hunk"
    class:editor-covered={hidden}
    data-composed={h.segments.some((s) => s.kind === "edit" && s.composed) ? "" : undefined}
    class:conflict-only={h.segments.every((s) => s.kind === "conflict")}
    id={idPrefix ? `${idPrefix}-${index}` : undefined}
    data-base-start={h.baseStart}
    data-base-end={h.baseEnd}
    data-parent-relative={parentRelative ? "" : undefined}
    data-owners={hunkIds(h).join(" ")}
    data-editor-preview-focus={focusBaseLine !== undefined && drawnFrom <= focusBaseLine && focusBaseLine <= drawnTo ? "" : undefined}
  >
    {#if !noteLast}{@render note(hunkIds(h), composed)}{/if}
    {#if context && context[0] < h.baseStart}<p class="insertion-context">
        {base.slice(context[0], Math.min(context[1], h.baseStart)).join(" ")}
      </p>{/if}
    {#if joined}
      {@render continued(h, joined)}
    {:else if wording}
      {@const removedHeading = removedHeadingOf(base, h)}
      {@const paragraphStart = insertion ? h.baseStart : (paragraphAt(base, h.baseStart)?.[0] ?? h.baseStart)}
      {@const preceding = segments.slice(0, segments.indexOf(h.segments[0]!))}
      {@const safeOffset = preceding.every((segment) => segment.kind !== "edit" || segment.base[1] <= paragraphStart)}
      {@const offset = preceding.reduce(
        (delta, segment) => (segment.kind === "edit" ? delta + segment.lines.length - (segment.base[1] - segment.base[0]) : delta),
        0,
      )}
      {#if !wording.removed}{@render flow(
          wording.lines,
          0,
          wording.lines.length,
          hunkIds(h),
          false,
          undefined,
          undefined,
          safeOffset ? paragraphStart + offset : undefined,
        )}
      {:else}<p>
          Passage removed{removedHeading ? `: ${removedHeading}` : ""}.
        </p>{/if}
      {#each struckSentences(base, h.segments) as line, i (i)}<p class="meta">Strikes: “{line}”</p>{/each}
      {@const was = renumberedFrom(base, h)}
      {@const renamed = renamedOnly(base, h)}
      {#if was.length}<p class="meta">{renamed ? "Renamed" : "Renumbered"} (was {was.join("; ")}).</p>{/if}
    {:else}
      {#each h.segments as s, j (s.kind + ":" + j)}
        {#if s.kind === "conflict"}{@render conflictBlock(s)}{:else}{@render editPara(s, several(h))}{/if}
      {/each}
    {/if}
    {#if !wording}{@render combinedLists(h)}{/if}
    {#if context && context[1] > h.baseStart}<p class="insertion-context">
        {base.slice(Math.max(context[0], h.baseStart), context[1]).join(" ")}
      </p>{/if}
    {#if noteLast}{@render note(hunkIds(h), composed)}{/if}
  </div>
{/snippet}

<!-- A sentence redrawn whole no longer shows whose words are whose: each proposal's own change to it, open on request and in print. -->
{#snippet combinedLists(h: Hunk)}
  {#each combinedIn(h) as c (c.key)}
    {@const old = plainLine(base[c.at]!)}
    <p class="versions-menu no-print">
      <button type="button" class="btn is-plain" aria-expanded={opened.has(c.key)} onclick={() => toggleCombined(c.key)}>
        {c.sides.length} changes combined here · {byline(c.sides.map((s) => s.id))}
      </button>
    </p>
    <div class={["versions", !opened.has(c.key) && "is-closed"]}>
      {#each c.sides as side (side.id)}
        <div class="version">
          {#if named?.[side.id] !== undefined}<span class="id">{named[side.id]}</span>
          {:else if linkFor}<a class="id" href={linkFor(side.id)}>{idLabel(side.id)}</a>{:else}<span class="id">
              {idLabel(side.id)}
            </span>{/if}
          <p class="text">{@render diffParts(markedDiff([old], [side.line], besideOf(base, [c.at, c.at + 1])), [side.id])}</p>
          {#if onDrop && named?.[side.id] === undefined}<button
              type="button"
              class="btn no-print"
              onclick={() => onDrop(c.sides.map((s) => s.id).filter((id) => id !== side.id))}
            >
              Show only {idLabel(side.id)}
            </button>{/if}
        </div>
      {/each}
    </div>
  {/each}
{/snippet}

<div class="doc">
  {#if editor && editorAt === undefined}{@render editor()}{/if}
  {#if mode === "clean"}
    {#each clean as s, i (i)}
      {#if s.kind === "changed"}
        <div
          class="changed"
          class:editor-covered={covered(...s.base, s.lines)}
          data-composed={s.composed ? "" : undefined}
          data-base-start={s.base[0]}
          data-base-end={s.base[1]}
          data-owners={s.from.join(" ")}
        >
          {@render flow(s.lines, 0, s.lines.length, s.from, false, undefined, s.blankOwners)}
        </div>
      {:else if s.kind === "conflict"}
        <!-- One conflict display in every view: an unmarked clean passage would read as the outcome. -->
        {@render conflictBlock(s, covered(...s.base))}
      {:else}
        {@render flow(base, Math.max(s.base[0], body), s.base[1], [], true)}
      {/if}
    {/each}
  {:else if mode === "changes-only"}
    {#each pieces as piece, i (piece.kind + ":" + i)}
      {#if piece.kind === "hunk"}
        {@render hunkBlock(piece.hunk, piece.index, needsHeadings(i))}
      {:else if isGap(i)}
        {#if gapOpen(piece.start, piece.end)}
          <span hidden data-gap={piece.start}></span>
          {@render flow(base, Math.max(piece.start, body), piece.end, [], true)}
          {#if expanded.has(piece.start)}
            <button
              type="button"
              class="gap gap-hide btn is-plain no-print"
              disabled={!!editor}
              onclick={(e) => void showGap(e.currentTarget, piece.start, false)}
            >
              · Hide {gapLabel(i)} ·
            </button>
          {/if}
        {:else}
          <button
            type="button"
            class="gap btn is-plain"
            disabled={!!editor}
            data-gap={piece.start}
            onclick={(e) => void showGap(e.currentTarget, piece.start, true)}
          >
            · {gapLabel(i)} ·
          </button>
        {/if}
      {/if}
    {/each}
  {:else}
    {#each pieces as piece, i (piece.kind + ":" + i)}
      {#if piece.kind === "hunk"}
        {@render hunkBlock(piece.hunk, piece.index)}
      {:else}
        {@render flow(base, Math.max(piece.start, body), piece.end, [], true, focusBaseLine)}
      {/if}
    {/each}
  {/if}
</div>

<style>
  @media screen {
    .editor-covered {
      display: none;
    }
  }

  .insertion-context {
    color: var(--ink-2);
  }

  mark {
    color: var(--warn);
    background: var(--warn-bg);
  }

  .blank-pick {
    max-width: 12em;
  }
  .blank-choice {
    margin-inline-start: var(--s-1);
  }
  /* The chooser shows what was picked; the words stay for a copied or quoted passage, and for print. */
  @media screen {
    .behind-choice {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  @media print {
    .blank-choice {
      display: none;
    }
  }
</style>
