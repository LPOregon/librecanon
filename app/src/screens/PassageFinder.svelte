<script lang="ts">
  import { HEADING, plainLine, textBlocks } from "../../core/outline";
  import { struckPassages } from "../../core/edit/proposalSuggestion";
  import { articleGroupsOf, placesOf } from "../../core/edit/sections";
  import { hitContext } from "../../core/edit/split";
  import { splitlines } from "../../core/merge/merge";
  import type { SuggestionRange } from "../../core/passageIdeas";
  import { tick } from "svelte";

  type Bounds = Pick<SuggestionRange, "start" | "end"> & { startColumn?: number; endColumn?: number };
  /** `wording` is set on a passage found by words the proposal strikes: the adopted words to start the suggestion from. */
  type Match = { start: number; end: number; text: string; at: number; length: number; wording?: string; struck?: string };
  let {
    source,
    top,
    adopted,
    query = $bindable(""),
    onChoose,
    onBack,
  }: {
    source: string;
    /** The document's word for a top heading (`structure.level1`). */
    top: string;
    adopted?: string;
    query?: string;
    onChoose: (bounds: Bounds & { wording?: string }) => void;
    onBack?: () => void;
  } = $props();
  let active = $state<number>();
  let selector = $state<HTMLTextAreaElement>();
  let search = $state<HTMLInputElement>();
  let opener: { start: number; at: number } | undefined;
  const lines = $derived(splitlines(source));
  const places = $derived(placesOf(lines));
  const articlesByPlace = $derived(
    new Map([...articleGroupsOf(places)].flatMap(([article, headings]) => headings.map((heading) => [heading, article] as const))),
  );
  const blocks = $derived(
    textBlocks(lines).map((block) =>
      block.kind === "para"
        ? { start: block.start, end: block.start + block.lines.length, text: block.lines.join("\n") }
        : { start: block.line, end: block.line + 1, text: lines[block.line]! },
    ),
  );
  const struck = $derived(adopted === undefined ? [] : struckPassages(adopted, source));
  const plain = (text: string): string => text.split("\n").map(plainLine).join("\n");
  const groups = $derived.by(() => {
    const articles = new Map<number, { title: string; sections: Map<number, { title?: string; matches: Match[] }> }>();
    const needle = query.trim();
    const pattern = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    const search = needle ? new RegExp(pattern, "giu") : undefined;
    // A struck passage is listed only for words the proposal's own wording of it no longer has.
    const gone = search
      ? struck
          .filter((item) => !plain(lines.slice(item.start, item.end).join("\n")).match(search))
          .map((item) => {
            // A struck section is listed under the one before it, so the result names its own heading.
            const heading = item.text.split("\n").find((line) => HEADING.test(line) && !lines.includes(line));
            return { start: item.start, end: item.end, text: item.text, wording: item.text, struck: heading && plainLine(heading) };
          })
      : [];
    for (const block of [...blocks, ...gone].sort((a, b) => a.start - b.start)) {
      const text = plain(block.text);
      const matches = search
        ? [...text.matchAll(search)].map((match) => ({ at: match.index, length: match[0].length }))
        : [{ at: 0, length: 0 }];
      if (!matches.length) continue;
      const section = places.findLast((place) => place.line <= block.start);
      const article = section && articlesByPlace.get(section);
      const articleKey = article?.line ?? -1;
      const sectionKey = section?.line ?? -1;
      const group = articles.get(articleKey) ?? { title: article?.text ?? `Before the first ${top}`, sections: new Map() };
      const entry = group.sections.get(sectionKey) ?? { title: section === article ? undefined : section?.text, matches: [] };
      entry.matches.push(...matches.map((match) => ({ ...block, text, ...match })));
      group.sections.set(sectionKey, entry);
      articles.set(articleKey, group);
    }
    return [...articles].map(([key, group]) => ({ key, title: group.title, sections: [...group.sections] }));
  });
  const block = $derived(blocks.find((item) => item.start === active));
  let hasPhrase = $state(false);

  function open(match: Match) {
    const { start, end, wording } = match;
    if (wording !== undefined) return onChoose({ start, end, wording });
    // The box holds the source line, so a hit in a heading moves along by its marker.
    const marker = blocks.find((item) => item.start === start)!.text.length - match.text.length;
    void select(start, match.at + marker, match.length);
  }

  async function select(start: number, at: number, length: number) {
    opener = { start, at };
    active = start;
    await tick();
    selector?.focus();
    selector?.setSelectionRange(at, at + length);
    hasPhrase = length > 0;
  }

  async function back() {
    active = undefined;
    await tick();
    const result = opener && results?.querySelector<HTMLElement>(`[data-result="${opener.start}-${opener.at}"]`);
    (result ?? search)?.focus();
  }

  let results = $state<HTMLDivElement>();
  function choosePhrase() {
    if (!block || !selector || selector.selectionStart === selector.selectionEnd) return;
    const first = block.text.slice(0, selector.selectionStart).split("\n");
    const last = block.text.slice(0, selector.selectionEnd).split("\n");
    onChoose({
      start: block.start + first.length - 1,
      end: block.start + last.length,
      startColumn: first.at(-1)!.length,
      endColumn: last.at(-1)!.length,
    });
  }
</script>

{#snippet resultsList(matches: Match[])}
  <ul>
    {#each matches as match (match.start + ":" + match.at + (match.wording === undefined ? "" : ":struck"))}
      {@const { lead, tail } = hitContext(match.text, match.at, match.length)}
      <li>
        <button type="button" data-result={`${match.start}-${match.at}`} class="btn is-plain" onclick={() => open(match)}>
          {#if match.struck}<span class="meta">{match.struck}</span>
          {/if}{#if lead > 0}…{/if}{match.text.slice(lead, match.at)}{#if match.length}{@const hit = match.text.slice(
              match.at,
              match.at + match.length,
            )}<mark>
              {#if match.wording === undefined}{hit}{:else}<del>{hit}</del>{/if}
            </mark>{/if}{match.text.slice(match.at + match.length, tail)}{#if tail < match.text.length}…{/if}
        </button>
      </li>
    {/each}
  </ul>
{/snippet}

{#if block}
  <label class="field">
    Select wording<textarea
      rows="6"
      readonly
      bind:this={selector}
      value={block.text}
      onselect={() => {
        hasPhrase = !!selector && selector.selectionEnd > selector.selectionStart;
      }}></textarea>
  </label>
  <button type="button" class="btn" onclick={choosePhrase} disabled={!hasPhrase}>Use selected wording</button>
  {#if !hasPhrase}<p class="help is-state">Highlight a phrase first, or use Shift and the arrow keys.</p>{/if}
  <button type="button" class="btn" onclick={() => onChoose({ start: block.start, end: block.end })}>Use whole passage</button>
  <button type="button" class="btn is-plain" onclick={() => void back()}>Back to passage results</button>
{:else}
  <label class="field">Find a passage<input type="search" maxlength="200" bind:this={search} bind:value={query} /></label>
  {#if groups.length === 0}
    <p role="status">No passages match.</p>
    <button
      type="button"
      class="btn is-plain"
      onclick={() => {
        query = "";
      }}
    >
      Clear search
    </button>
  {/if}
  <div bind:this={results}>
    {#each groups as group (group.key)}
      <details
        open={!!query.trim() ||
          groups.length === 1 ||
          group.sections.some(([, section]) => section.matches.some((match) => match.start === opener?.start))}
      >
        <summary>{group.title}</summary>
        {#each group.sections as [line, section] (line)}
          {#if section.title}
            <details open={!!query.trim() || section.matches.some((match) => match.start === opener?.start)}>
              <summary>{section.title} ({section.matches.length})</summary>
              {@render resultsList(section.matches)}
            </details>
          {:else}
            {@render resultsList(section.matches)}
          {/if}
        {/each}
      </details>
    {/each}
  </div>
  {#if onBack}<button type="button" class="btn is-plain" onclick={onBack}>Back to suggested wording</button>{/if}
{/if}
