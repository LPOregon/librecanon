<script lang="ts">
  import { onMount } from "svelte";
  import Admin from "./screens/Admin.svelte";
  import Bylaws from "./screens/Bylaws.svelte";
  import Combine from "./screens/Combine.svelte";
  import Join from "./screens/Join.svelte";
  import Proposal from "./screens/Proposal.svelte";
  import Proposals from "./screens/Proposals.svelte";
  import NotFound from "./screens/NotFound.svelte";
  import { joined, rateLimit, route, selection, snapshot } from "./core/state";
  import { init } from "./core/state";
  import { hashFor, joinSet } from "./core/route";
  import { forgetAccess, loadAccess } from "./core/access";

  let failed = $state(false);
  let online = $state(typeof navigator !== "undefined" ? navigator.onLine : true);

  const snap = $derived($snapshot);
  const r = $derived($route);
  const j = $derived($joined);
  // $route is referenced so js recomputes on every hash change (location.hash is not reactive).
  const js = $derived(($route, snap ? joinSet(window.location.hash || "#/", snap.sets) : null));

  // The set for set-scoped routes; null on the picker and unknown routes.
  const set = $derived(
    snap && (r.kind === "set" || r.kind === "combine" || r.kind === "proposal" || r.kind === "text" || r.kind === "admin")
      ? (snap.sets.find((s) => s.id === r.set) ?? null)
      : null,
  );
  // Which nav tab the current route belongs to.
  const tab = $derived(
    r.kind === "combine" ? "combine" : r.kind === "text" ? "text" : r.kind === "admin" ? "admin" : "proposals",
  );
  // Combined keeps the selection while moving between screens.
  const selForNav = $derived(r.kind === "combine" ? r.sel : $selection);
  // Document-kind label for the Text tab (SPEC §8, DESIGN §6).
  const textLabel = $derived(
    set && set.config.documents.length === 1 && set.config.documents[0].kind
      ? set.config.documents[0].kind!
      : "Text",
  );
  // Person menu state. Roles live server-side (members.yml); the bar only knows
  // joined vs not. Full role gating arrives with slice 9 (Join and Admin).
  const storedName = $derived(($joined, set ? (loadAccess(set.id)?.name ?? null) : null));
  const initials = $derived(
    (storedName ?? "")
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase(),
  );
  const joinHref = $derived(set ? `#/${set.id}/join` : "#/");

  function leave() {
    if (!set) return;
    forgetAccess(set.id);
    joined.update((n) => n + 1);
  }

  onMount(() => {
    void init().catch(() => {
      failed = true;
    });
  });
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />
<a class="skip" href="#content">Skip to content</a>
{#if js}
  <!-- Join deliberately renders with no shell navigation (DESIGN §8). Unchanged. -->
  {#key `${js}:${j}`}
    <Join
      set={js}
      mode={snap!.access}
      onDone={() => {
        joined.set(j + 1);
        window.location.hash = `#/${js}`;
      }}
    />
  {/key}
{:else}
  <header class="app-bar">
    <a class="wordmark" href="#/"><span><i>Libre</i>Canon</span></a>
    {#if set}
      {#if snap!.sets.length > 1}
        <a class="set-name" href="#/">{set.config.name}</a>
      {:else}
        <span class="set-name">{set.config.name}</span>
      {/if}
      <nav class="nav" aria-label="Main">
        <a href={`#/${set.id}`} aria-current={tab === "proposals" ? "page" : undefined}>
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5h12M4 10h12M4 15h8" /></svg>
          Proposals
        </a>
        <a
          href={hashFor({ kind: "combine", set: set.id, sel: selForNav })}
          aria-current={tab === "combine" ? "page" : undefined}
        >
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"
            ><path d="M5 3v5a5 5 0 0 0 5 5v4M15 3v5a5 5 0 0 1-5 5" /></svg
          >
          Combined{#if selForNav.ids.length > 0} <span class="count">{selForNav.ids.length}</span>{/if}
        </a>
        <a href={`#/${set.id}/text`} aria-current={tab === "text" ? "page" : undefined}>
          <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3h10v14H5zM8 7h4M8 10h4" /></svg>
          {textLabel}
        </a>
        {#if storedName}
          <a href={`#/${set.id}/admin`} aria-current={tab === "admin" ? "page" : undefined}>
            <svg class="icon" viewBox="0 0 20 20" aria-hidden="true"
              ><circle cx="10" cy="7" r="3" /><path d="M4 17a6 6 0 0 1 12 0" /></svg
            >
            Admin
          </a>
        {/if}
      </nav>
      {#if storedName}
        <button
          class="avatar"
          popovertarget="person-menu"
          aria-label={`Signed in as ${storedName}. Open account menu.`}
        >
          {initials}
        </button>
        <div id="person-menu" class="menu" popover>
          <span class="meta">{storedName}</span>
          <button onclick={leave}>Leave</button>
        </div>
      {:else}
        <a class="btn is-plain" href={joinHref}>Sign in</a>
      {/if}
    {/if}
  </header>
  <div id="content">
    {#if failed}
      {@const limited = $rateLimit.blockedUntil > Date.now()}
      <main>
        <div class="empty" role="alert">
          {#if !online}
            <h1 class="lead">You’re offline.</h1>
            <p>Connect to load the committee’s record, then try again.</p>
          {:else if limited}
            <h1 class="lead">Slowing down for a minute.</h1>
            <p>GitHub asked us to wait before asking for more. Try again shortly.</p>
          {:else}
            <h1 class="lead">Couldn’t read the record.</h1>
            <p>The snapshot didn’t load. Check your connection and try again.</p>
          {/if}
          <button class="btn" onclick={() => window.location.reload()}>Retry</button>
        </div>
      </main>
    {:else if !snap}
      <main role="status" aria-label="Loading">
        <span class="visually-hidden">Loading…</span>
        <span class="skeleton is-title" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
        <span class="skeleton is-row" aria-hidden="true"></span>
      </main>
    {:else if r.kind === "picker"}
      <main>
        <h1>Choose a body of rules</h1>
        <ul class="picker">
          {#each snap.sets as s (s.id)}
            {@const open = s.proposals.filter((p) => p.state === "open").length}
            <li>
              <a href={`#/${s.id}`}>
                <span class="picker-name">{s.config.name}</span>
                <span class="meta">
                  {s.config.documents.length}
                  {s.config.documents.length === 1 ? "document" : "documents"} · {open}
                  {open === 1 ? "proposal" : "proposals"}
                </span>
              </a>
            </li>
          {/each}
        </ul>
      </main>
    {:else if !set}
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
  </div>
{/if}

<style>
  .avatar {
    width: 2rem;
    height: 2rem;
    margin-left: auto;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-pill);
    background: transparent;
    color: var(--ink);
    font: 600 var(--t-small) / 1 var(--sans);
    cursor: pointer;
  }
  .picker {
    list-style: none;
    margin: var(--s-6) 0 0;
    padding: 0;
    display: grid;
    gap: var(--s-4);
    max-width: 40rem;
  }
  .picker a {
    display: block;
    padding: var(--s-5);
    background: var(--surface);
    border-radius: var(--r-2);
    text-decoration: none;
  }
  .picker a:hover {
    outline: 2px solid var(--line-strong);
  }
  .picker-name {
    display: block;
    margin-bottom: var(--s-1);
    font: 600 var(--t-title) / 1.3 var(--serif);
    color: var(--ink);
  }
</style>
