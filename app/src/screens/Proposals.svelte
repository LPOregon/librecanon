<script lang="ts">
  import { untrack } from "svelte";
  import { splitlines } from "../core/merge/merge";
  import { articlesTouched, procedureFor, type Touched } from "../core/compute";
  import { hashFor, parseHash } from "../core/route";
  import { isWithdrawn, visibleProposals } from "../core/select";
  import type { Proposal, SetSnap } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import IdChip from "../IdChip.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import StatusChip from "../StatusChip.svelte";

  type TouchedDoc = { docId: string; touched: Touched[] };

  function touchedOf(set: SetSnap, linesByDoc: Map<string, string[]>, p: Proposal): TouchedDoc[] {
    const out: TouchedDoc[] = [];
    for (const doc of set.documents) {
      const edits = p.edits[doc.id] ?? [];
      const touched = articlesTouched(linesByDoc.get(doc.id) ?? [], edits);
      if (touched.length > 0) out.push({ docId: doc.id, touched });
    }
    return out;
  }

  /** Selection survives in the `sel` URL param (same format Task 6 reads). */
  function selFromUrl(setId: string): string[] {
    const h = window.location.hash;
    const qi = h.indexOf("?");
    if (qi < 0) return [];
    const route = parseHash(`#/${setId}/combine${h.slice(qi)}`);
    return route.kind === "combine" ? route.sel.ids : [];
  }

  let { set }: { set: SetSnap } = $props();

  const linesByDoc = $derived.by(() => {
    const m = new Map<string, string[]>();
    for (const doc of set.documents) m.set(doc.id, splitlines(doc.base.text));
    return m;
  });
  let filter = $state("all");
  let ids = $state<string[]>(untrack(() => selFromUrl(set.id)));

  const labelById = $derived.by(() => {
    const m = new Map(set.config.statuses.map((s) => [s.id, s.label]));
    return (id: string) => m.get(id) ?? id;
  });
  const packageStatuses = $derived.by(
    () => new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id)),
  );
  const proposalStatuses = $derived(set.config.statuses.filter((s) => s.applies_to.includes("proposal")));

  const toggle = (id: string) => {
    if (set.proposals.some((p) => p.id === id && isWithdrawn(p))) return;
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    const ordered = set.proposals.map((p) => p.id).filter((pid) => next.has(pid));
    ids = ordered;
    const query = ordered.length > 0 ? `?sel=${ordered.join(",")}` : "";
    window.history.replaceState(null, "", `#/${set.id}${query}`);
  };

  const visible = $derived(visibleProposals(set.proposals, filter));
  const docsById = $derived.by(() => {
    const m = new Map<string, TouchedDoc[]>();
    for (const p of visible) m.set(p.id, touchedOf(set, linesByDoc, p));
    return m;
  });

  // Group top-level proposals by first touched article; amendments nest via parentId.
  const groups = $derived.by(() => {
    const order: string[] = [];
    const members = new Map<string, Proposal[]>();
    for (const p of visible) {
      if (p.parentId) continue;
      const docs = docsById.get(p.id) ?? [];
      const key = docs[0]?.touched[0]?.article || "—";
      if (!members.has(key)) {
        members.set(key, []);
        order.push(key);
      }
      members.get(key)!.push(p);
    }
    return order.map((key) => ({ key, proposals: members.get(key)! }));
  });
  const childrenOf = $derived.by(() => {
    const m = new Map<string, Proposal[]>();
    for (const p of visible) {
      if (!p.parentId) continue;
      const list = m.get(p.parentId) ?? [];
      list.push(p);
      m.set(p.parentId, list);
    }
    return m;
  });

  const checked = $derived(new Set(ids));
  const combineHref = $derived(hashFor({ kind: "combine", set: set.id, sel: { ids, blanks: {} } }));
</script>

{#snippet row(p: Proposal)}
  {@const docs = docsById.get(p.id) ?? []}
  {@const first = docs[0]}
  {@const proc = first ? procedureFor(set, first.docId, first.touched) : { label: "" }}
  {@const touchedText = docs.flatMap((d) => d.touched.map((t) => (t.section ? `${t.article} ${t.section}` : t.article))).join("; ")}
  <li class="old-row">
    <label>
      <input type="checkbox" checked={checked.has(p.id)} disabled={isWithdrawn(p)} onchange={() => toggle(p.id)} />
      <IdChip id={p.id} />
      <a href={`#/${set.id}/p/${p.id}`}>{p.title}</a>
    </label>
    <StatusChip label={isWithdrawn(p) ? "Withdrawn" : labelById(p.status)} />
    {#if p.proposer}<span> by {p.proposer}</span>{/if}
    {#if p.parentId}
      <span>
        amends <a href={`#/${set.id}/p/${p.parentId}`}>#{p.parentId}</a>
      </span>
    {/if}
    {#each p.alternatives as a (a)}
      <span>
        alt <a href={`#/${set.id}/p/${a}`}>#{a}</a>
      </span>
    {/each}
    <ProcBadge label={proc.label} detail={proc.detail} />
    {#each Object.keys(p.blanks) as b (b)}
      <span> [[{b}]]</span>
    {/each}
    <!-- A proposal behind its base has no edits to list when it conflicts or is already in; the badge says why. -->
    {#if touchedText || !p.behind}<span>— {touchedText || "no changes"}</span>{/if}
    {#if p.behind}<BehindBadge onto={p.behind.onto} result={p.behind.result} />{/if}
  </li>
{/snippet}

<main>
  <h1>{set.config.name}</h1>
  <div class="filter-bar">
    <label>
      Status
      <select value={filter} oninput={(e) => (filter = e.currentTarget.value)}>
        <option value="all">All</option>
        {#each proposalStatuses as s (s.id)}
          <option value={s.id}>
            {s.label}
          </option>
        {/each}
        <option value="withdrawn">Withdrawn</option>
      </select>
    </label>
    <button
      type="button"
      onclick={() => {
        const ordered = set.proposals.filter((p) => packageStatuses.has(p.status) && !isWithdrawn(p)).map((p) => p.id);
        ids = ordered;
        window.history.replaceState(null, "", `#/${set.id}?sel=${ordered.join(",")}`);
      }}
    >
      Select package
    </button>
  </div>
  {#each groups as g (g.key)}
    <section>
      <h2>Article {g.key}</h2>
      <ul class="rows">
        {#each g.proposals as p (p.id)}
          {@render row(p)}
          {#each childrenOf.get(p.id) ?? [] as c (c.id)}
            <ul class="children">
              {@render row(c)}
            </ul>
          {/each}
        {/each}
      </ul>
    </section>
  {/each}
  <div class="combine-bar">
    <a href={combineHref}>Combine ({ids.length})</a>
  </div>
</main>

<style>
  .filter-bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    align-items: end;
    margin-bottom: var(--space-2);
  }
  .rows,
  .children {
    list-style: none;
    padding: 0;
    margin: 0 0 var(--space-2);
  }
  .old-row {
    padding: var(--space-1) 0;
    border-top: 1px solid var(--border);
  }
  .old-row > label {
    display: flex;
    gap: var(--space-1);
    align-items: flex-start;
  }
  .old-row input[type="checkbox"] {
    width: 1.5rem;
    height: 1.5rem;
    margin-top: 0.125rem;
    flex: none;
  }
  .children {
    padding-left: var(--space-3);
  }
  section h2 {
    font-size: var(--text-s);
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--muted);
    border-bottom: 1px solid var(--border);
    padding-bottom: var(--space-1);
    margin: var(--space-3) 0 var(--space-1);
  }
  .combine-bar {
    position: sticky;
    bottom: 0;
    padding: var(--space-1) 0 var(--space-2);
    background: linear-gradient(to top, var(--bg) 70%, transparent);
  }
  .combine-bar a {
    display: inline-block;
    background: var(--accent);
    color: var(--accent-ink);
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius);
    text-decoration: none;
    font-weight: 600;
  }
</style>
