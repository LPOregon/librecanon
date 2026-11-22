<script lang="ts">
  // The proposals a member can borrow wording from for the passage(s) in the Editor (SPEC §9 Working passage). A local selection only:
  // it makes no request and never touches the route.
  import type { Offer, Sources } from "../core/edit/workbench";
  import type { SetSnapshot } from "../core/snapshot";

  let { set, offers, sources, many, onChange }: { set: SetSnapshot; offers: Offer[]; sources: Sources; many: boolean; onChange: (next: Sources) => void } = $props();

  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  const selectable = $derived(offers.filter((o) => o.state === "selectable").map((o) => o.id));
  // Kept in proposal order, as Combined keeps its selection.
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...sources.ids, id] : sources.ids.filter((x) => x !== id);
    onChange({ ...sources, ids: set.proposals.map((p) => p.id).filter((x) => next.includes(x)) });
  };
  const selectAll = () => onChange({ ...sources, ids: set.proposals.map((p) => p.id).filter((x) => sources.ids.includes(x) || selectable.includes(x)) });
  const clear = () => onChange({ ...sources, ids: [] });
</script>

<fieldset class="editor-sources">
  <legend>{many ? "Proposed changes to these passages" : "Proposed changes to this passage"}</legend>
  {#if offers.length === 0}
    <p class="help">No other proposal changes this passage.</p>
  {:else}
    <div class="editor-actions">
      <button type="button" class="btn is-plain" disabled={selectable.every((id) => sources.ids.includes(id))} onclick={selectAll}>Select all</button>
      <button type="button" class="btn is-plain" disabled={sources.ids.length === 0} onclick={clear}>Clear</button>
    </div>
    <ul class="rows">
      {#each offers as o (o.id)}
        {@const p = byId.get(o.id)}
        <li class="row is-compact" class:is-withdrawn={o.state === "left-out"}>
          {#if o.state === "selectable"}
            <label class="check-cell">
              <input class="check" type="checkbox" checked={sources.ids.includes(o.id)} onchange={(e) => toggle(o.id, e.currentTarget.checked)} />
              <span class="visually-hidden">Select #{o.id}</span>
            </label>
          {:else}<span class="check-cell"></span>{/if}
          <span class="id">#{o.id}</span>
          <span class="title" title={p?.title}>{p?.title}</span>
          <span class="meta">
            {#if o.state === "included"}Included with #{o.via}
            {:else if o.state === "left-out"}Behind the current text and in conflict with it. Update it first.
            {:else}{set.config.statuses.find((x) => x.id === p?.status)?.label ?? p?.status}{/if}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
</fieldset>
