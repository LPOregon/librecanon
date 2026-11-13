<script lang="ts">
  import { mergeEdits, splitlines, statusOf } from "../core/merge/merge";
  import { hashFor } from "../core/route";
  import type { SetSnap } from "../core/snapshot";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";
  import IdChip from "../IdChip.svelte";
  import StatusChip from "../StatusChip.svelte";

  const slug = (heading: string): string =>
    heading
      .replace(/^###?\s*/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  let { set, doc }: { set: SetSnap; doc?: string } = $props();

  let edit = $state<EditOpen | null>(null);
  const linesByDoc = $derived.by(() => {
    const m = new Map<string, string[]>();
    for (const d of set.documents) m.set(d.id, splitlines(d.base.text));
    return m;
  });
  const statuses = $derived.by(() => {
    const m = new Map<string, string>();
    for (const d of set.documents) {
      const edits = set.proposals
        .filter((p) => (p.edits[d.id] ?? []).length > 0)
        .map((p) => [p.id, [...(p.edits[d.id] ?? [])]] as [string, [number, number, string[]][]]);
      m.set(d.id, statusOf(mergeEdits(linesByDoc.get(d.id)!, edits)));
    }
    return m;
  });
  // Invert articlesTouched: nearest ## / ### heading above each edit's i1
  // (same scan as compute.articlesTouched), grouping proposal ids under slugs.
  const touched = $derived.by(() => {
    const m = new Map<string, Map<string, string[]>>();
    for (const d of set.documents) {
      const base = linesByDoc.get(d.id)!;
      const bySlug = new Map<string, string[]>();
      for (const p of set.proposals) {
        for (const [i1] of p.edits[d.id] ?? []) {
          let head = -1;
          for (let n = i1 - 1; n >= 0; n--) {
            if (base[n]!.startsWith("## ") || base[n]!.startsWith("### ")) {
              head = n;
              break;
            }
          }
          if (head < 0) continue;
          const key = slug(base[head]!);
          const list = bySlug.get(key) ?? [];
          if (!list.includes(p.id)) list.push(p.id);
          bySlug.set(key, list);
        }
      }
      m.set(d.id, bySlug);
    }
    return m;
  });
  const cur = $derived(set.documents.find((d) => d.id === doc) ?? set.documents[0]!);
  const base = $derived(linesByDoc.get(cur.id)!);
  // Display-only: skip a leading YAML front-matter block (---...---). Base text,
  // indices, and merge coordinates are untouched; only rendering starts after it.
  const fmEnd = $derived(base[0] === "---" ? base.indexOf("---", 1) : -1);
  const bodyFrom = $derived(fmEnd < 0 ? 0 : fmEnd + 1);
  const titleOf = (id: string): string => {
    const docDef = set.config.documents.find((d) => d.id === id);
    return docDef ? docDef.title : id;
  };
</script>

{#snippet touchedBy(ids: string[])}
  {#if ids.length > 0}
    <p>
      touched by
      {#each ids as id, i (id)}
        <span>
          {#if i > 0}, {/if}
          <a href={hashFor({ kind: "proposal", set: set.id, id })}>
            <IdChip {id} />
          </a>
        </span>
      {/each}
    </p>
  {/if}
{/snippet}

<main>
  <EditPopover onPropose={(quote) => (edit = { quote })} onComment={(quote) => (edit = { quote, commentOnly: true })} />
  {#if edit}
    <Editor
      {set}
      docId={cur.id}
      baseText={cur.base.text}
      baseSha={cur.base.sha}
      open={edit}
      onClose={() => (edit = null)}
    />
  {/if}
  <h1>{set.config.name}</h1>
  <ul>
    {#each set.documents as d (d.id)}
      <li>
        {titleOf(d.id)} <StatusChip def={null} id={statuses.get(d.id)!} />
      </li>
    {/each}
  </ul>
  {#if set.documents.length > 1}
    <label>
      Document
      <select
        value={cur.id}
        oninput={(e) => {
          window.location.hash = hashFor({ kind: "text", set: set.id, doc: e.currentTarget.value });
        }}
      >
        {#each set.documents as d (d.id)}
          <option value={d.id}>
            {titleOf(d.id)}
          </option>
        {/each}
      </select>
    </label>
  {/if}
  <h2>
    {titleOf(cur.id)} <StatusChip def={null} id={statuses.get(cur.id)!} />
  </h2>
  {#each base.slice(bodyFrom) as line, i (i)}
    {#if line.startsWith("### ")}
      <div>
        <h3 id={slug(line)}>{line.slice(4)}</h3>
        {@render touchedBy(touched.get(cur.id)!.get(slug(line)) ?? [])}
      </div>
    {:else if line.startsWith("## ")}
      <div>
        <h2 id={slug(line)}>{line.slice(3)}</h2>
        {@render touchedBy(touched.get(cur.id)!.get(slug(line)) ?? [])}
      </div>
    {:else}
      <div>{line}</div>
    {/if}
  {/each}
</main>

<style>
  main > label {
    display: inline-block;
    margin: var(--space-1) var(--space-2) var(--space-1) 0;
  }
  h2[id],
  h3[id] {
    scroll-margin-top: var(--space-2);
  }
</style>
