<script lang="ts">
  import type { TocEntry } from "../core/outline";

  let {
    toc,
    current = -1,
    go,
    counts,
    updated,
  }: {
    toc: TocEntry[];
    current?: number;
    go: (line: number) => void;
    counts?: ReadonlyMap<number, number>;
    updated?: ReadonlyMap<number, number>;
  } = $props();

  const openArticle = $derived(toc.find((a) => a.line === current || a.sections.some((s) => s.line === current))?.line ?? -1);
  // The reader's own toggles hold until the current article changes (then the current one opens again).
  let toggled = $derived.by(() => {
    void openArticle;
    return new Map<number, boolean>();
  });
  const isOpen = (line: number) => toggled.get(line) ?? line === openArticle;
  // No break inside or before it: a wrapped count took its dot to the start of the next line.
  const count = (n: number, word: string) => `\u00a0·\u00a0${n}\u00a0${word}`;
</script>

<ol class="toc">
  {#each toc as a (a.line)}
    <li>
      <button type="button" aria-current={current === a.line ? "location" : undefined} onclick={() => go(a.line)}>
        {a.text}{#if counts?.get(a.line)}<span class="meta">{count(counts.get(a.line)!, "open")}</span>{/if}{#if updated?.get(a.line)}<span
            class="meta"
          >
            {count(updated.get(a.line)!, "updated")}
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
          <summary><span class="visually-hidden">Sections of {a.text}</span></summary>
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
