<script lang="ts">
  import { onMount } from "svelte";
  import Admin from "./screens/Admin.svelte";
  import Bylaws from "./screens/Bylaws.svelte";
  import Combine from "./screens/Combine.svelte";
  import Join from "./screens/Join.svelte";
  import Proposal from "./screens/Proposal.svelte";
  import Proposals from "./screens/Proposals.svelte";
  import NotFound from "./screens/NotFound.svelte";
  import { joined, route, snapshot } from "./core/state";
  import { init } from "./core/state";
  import { joinSet } from "./core/route";

  let failed = $state(false);

  const snap = $derived($snapshot);
  const r = $derived($route);
  const j = $derived($joined);
  // $route is referenced so js recomputes on every hash change (location.hash is not reactive).
  const js = $derived(($route, snap ? joinSet(window.location.hash || "#/", snap.sets) : null));

  onMount(() => {
    void init().catch(() => {
      failed = true;
    });
  });
</script>

{#if failed}
  <p>Couldn't read snapshot.</p>
{:else if !$snapshot}
  <p>Loading…</p>
{:else}
  {#if js}
    {#key `${js}:${j}`}
      <Join
        set={js}
        mode={snap.access}
        onDone={() => {
          joined.set(j + 1);
          window.location.hash = `#/${js}`;
        }}
      />
    {/key}
  {:else if r.kind === "picker"}
    {#if snap.sets.length === 1}
      <p>LibreCanon</p>
    {:else}
      <main>
        <h1>LibreCanon</h1>
        <ul>
          {#each snap.sets as s (s.id)}
            <li>
              <a href={`#/${s.id}`}>{s.config.name}</a>
            </li>
          {/each}
        </ul>
      </main>
    {/if}
  {:else}
    {@const set = snap.sets.find((s) => s.id === r.set)}
    {#if !set}
      <NotFound />
    {:else}
      <!-- A screen is remounted when the set changes, so state seeded from `set` never outlives it. -->
      {#key set.id}
        {#if r.kind === "set"}
          <Proposals {set} />
        {:else if r.kind === "combine"}
          <Combine {set} sel={r.sel} />
        {:else if r.kind === "proposal"}
          {#key r.id}
            <Proposal {set} id={r.id} />
          {/key}
        {:else if r.kind === "text"}
          <Bylaws {set} doc={r.doc} />
        {:else if r.kind === "admin"}
          <Admin {set} />
        {:else}
          <Proposals {set} />
        {/if}
      {/key}
    {/if}
  {/if}
{/if}
