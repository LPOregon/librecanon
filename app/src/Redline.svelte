<script lang="ts">
  import { diffWordsWithSpace } from "diff";
  import {
    BLANK_SRC,
    fillBlanks,
    groupHunks,
    lineParts,
    type BlankDef,
    type Changed,
    type Hunk,
    type RedlineMode,
  } from "./core/redline";
  import type { Segment } from "./core/merge/merge";

  let {
    base,
    segments,
    mode,
    blanks,
    picks,
    onPick,
    onDrop,
    titles,
  }: {
    base: string[];
    segments: Segment[];
    mode: RedlineMode;
    blanks: Record<string, BlankDef>;
    picks: Record<string, string>;
    onPick: (name: string, candidate: string) => void;
    onDrop?: (id: string) => void;
    titles: Record<string, string>;
  } = $props();

</script>

{#snippet blankChip(name: string)}
  {@const b = blanks[name]}
  {@const value = picks[name] ?? ""}
  {@const options = (() => {
    const o = [...(b?.candidates ?? [])];
    if (value && !o.includes(value)) o.unshift(value);
    return o;
  })()}
  <select class="blank-pick" aria-label={b?.label ?? name} title={b?.label ?? name} {value} onchange={(e) => onPick(name, e.currentTarget.value)}>
    <option value="" disabled>{`[[${b?.label ?? name}]]`}</option>
    {#each options as c (c)}
      <option value={c}>{c}</option>
    {/each}
  </select>
{/snippet}

{#snippet blankLine(line: string)}
  {#each lineParts(line) as p, i (i)}
    {#if "blank" in p}{@render blankChip(p.blank)}{:else}<span>{p.text}</span>{/if}
  {/each}
{/snippet}

{#snippet wordDiff(oldLines: string[], newLines: string[])}
  {@const parts = diffWordsWithSpace(oldLines.join("\n"), newLines.join("\n"))}
  {#if oldLines.length > 0}
    <div class="diff-old">
      {#each parts as p, i (i)}
        {#if p.added}{:else if p.removed}<del>{p.value}</del>{:else}<span>{p.value}</span>{/if}
      {/each}
    </div>
  {/if}
  <div class="diff-new">
    {#each parts as p, i (i)}
      {#if p.removed}{:else if p.added}<ins>{p.value}</ins>{:else}<span>{p.value}</span>{/if}
    {/each}
  </div>
{/snippet}

{#snippet hunkBadges(ids: string[])}
  {#each ids as id (id)}
    <sup class="hunk-id" title={titles[id] ?? id}>#{id}</sup>
  {/each}
{/snippet}

{#snippet changedSegment(seg: Changed)}
  {#if seg.kind === "conflict"}
    <div class="old-conflict">
      <div>Conflict over base lines {seg.base[0] + 1}–{seg.base[1]}:</div>
      {#each base.slice(seg.base[0], seg.base[1]) as l, i (`b${i}`)}
        <div>{fillBlanks([l], picks)[0]}</div>
      {/each}
      {#each seg.sides as side (side.id)}
        <div>
          <div>
            <strong>{side.id}</strong>
            {titles[side.id] ? ` — ${titles[side.id]}` : ""}
            {#if onDrop}
        <button type="button" class="drop" onclick={() => onDrop(side.id)}>Drop</button>
            {/if}
          </div>
          {#each side.lines as l, i (i)}
            <div>{@render blankLine(fillBlanks([l], picks)[0]!)}</div>
          {/each}
        </div>
      {/each}
    </div>
  {:else}
    {@const filled = fillBlanks(seg.lines, picks)}
    <div>
      {@render hunkBadges(seg.from)}
      {@render wordDiff(fillBlanks(base.slice(seg.base[0], seg.base[1]), picks), filled)}
      {#each seg.lines as l, i (`chip${i}`)}
        {#if new RegExp(BLANK_SRC).test(filled[i]!)}
          <div>{@render blankLine(l)}</div>
        {/if}
      {/each}
    </div>
  {/if}
{/snippet}

{#if mode === "clean"}
  {@const lines = (() => {
    const out: string[] = [];
    for (const s of segments) {
      if (s.kind === "base") out.push(...base.slice(s.base[0], s.base[1]));
      else if (s.kind === "edit") out.push(...s.lines);
      else out.push(...base.slice(s.base[0], s.base[1]));
    }
    return out;
  })()}
  <div>
    {#each fillBlanks(lines, picks) as l, i (i)}
      <div>{l}</div>
    {/each}
  </div>
{:else if mode === "changes-only"}
  {@const hunks: Hunk[] = groupHunks(base, segments)}
  <div>
    {#each hunks as h, i (i)}
      <div>
        {#each h.segments as s, j (j)}
          {@render changedSegment(s)}
        {/each}
      </div>
    {/each}
  </div>
{:else}
  <div>
    {#each segments as s, i (i)}
      {#if s.kind === "base"}
        <div>
          {#each fillBlanks(base.slice(s.base[0], s.base[1]), picks) as l, k (k)}
            <div>{l}</div>
          {/each}
        </div>
      {:else}
        {@render changedSegment(s)}
      {/if}
    {/each}
  </div>
{/if}

<style>
  .blank-pick {
    max-width: 12em;
  }
  .diff-old {
    background: var(--del-bg);
  }
  .diff-old del {
    color: var(--del-fg);
    text-decoration: line-through;
  }
  .diff-new {
    background: var(--ins-bg);
  }
  .diff-new ins {
    color: var(--ins-fg);
    text-decoration: underline;
  }
  .hunk-id {
    margin-right: 0.4em;
  }
  .old-conflict {
    border: 1px solid currentColor;
    margin: 0.5em 0;
  }
  .drop {
    margin-left: 0.5em;
  }
</style>
