<script lang="ts">
  import { capitalize, pluralWord } from "../core/edit/sections";
  import type { TocEntry } from "../core/outline";

  let {
    toc,
    word,
    current = -1,
    go,
    counts,
    updated,
  }: {
    toc: TocEntry[];
    /** The document's word for what sits under a top heading (`structure.level2`). */
    word: string;
    current?: number;
    go: (line: number) => void;
    /** What to say of the proposals on an article ("2 open"), by its heading line. */
    counts?: ReadonlyMap<number, string>;
    /** The same of proposals that changed ("1 proposal updated"). */
    updated?: ReadonlyMap<number, string>;
  } = $props();

  const openArticle = $derived(toc.find((a) => a.line === current || a.sections.some((s) => s.line === current))?.line ?? -1);
  // The reader's own toggles hold until the current article changes (then the current one opens again).
  let toggled = $derived.by(() => {
    void openArticle;
    return new Map<number, boolean>();
  });
  const isOpen = (line: number) => toggled.get(line) ?? line === openArticle;
  // The dot stays with what is before it and the number with its word; a line breaks only after a dot, never inside a word.
  const count = (words: string) => `\u00a0· ${words.replace(/(\d+) /g, "$1\u00a0")}`;
</script>

<ol class="toc">
  {#each toc as a (a.line)}
    <li>
      <button type="button" aria-current={current === a.line ? "location" : undefined} onclick={() => go(a.line)}>
        {a.text}{#if counts?.get(a.line)}<span class="meta">{count(counts.get(a.line)!)}</span>{/if}{#if updated?.get(a.line)}<span
            class="meta"
          >
            {count(updated.get(a.line)!)}
          </span>{/if}
      </button>
      {#if a.sections.length > 0}
        <details
          open={isOpen(a.line)}
          ontoggle={(e) => {
            const open = e.currentTarget.open;
            if (open !== isOpen(a.line)) toggled = new Map(toggled).set(a.line, open);
          }}
        >
          <summary><span class="visually-hidden">{capitalize(pluralWord(word))} of {a.text}</span></summary>
          <ol>
            {#each a.sections as s (s.line)}
              <li>
                <button type="button" aria-current={current === s.line ? "location" : undefined} onclick={() => go(s.line)}>
                  {s.text}
                </button>
              </li>
            {/each}
          </ol>
        </details>
      {/if}
    </li>
  {/each}
</ol>
