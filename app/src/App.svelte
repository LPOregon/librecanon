<script lang="ts">
  import { onMount } from "svelte";
  import Admin from "./screens/Admin.svelte";
  import Bylaws from "./screens/Bylaws.svelte";
  import Icon from "./Icon.svelte";
  import Popover from "./Popover.svelte";
  import Combine from "./screens/Combine.svelte";
  import Join from "./screens/Join.svelte";
  import Proposal from "./screens/Proposal.svelte";
  import Proposals from "./screens/Proposals.svelte";
  import NotFound from "./screens/NotFound.svelte";
  import { rateLimit, route, selection, snapshot } from "./core/state";
  import { init } from "./core/state";
  import { hashFor, joinSet } from "./core/route";
  import { accessChanged, forgetAccess, loadAccess } from "./core/access";
  import { checkVersion, ENGINE_VERSION, type VersionInfo } from "./core/snapshot";
  import { ensureWorkerSession, loadSession, session } from "./core/session";
  type Pending = { set: string; sourceHash: string; docId: string; quote: string };
  let pending = $state<Pending | null>(null);
  let returning = $state(false);
  let failed = $state(false);
  let online = $state(typeof navigator !== "undefined" ? navigator.onLine : true);
  let versionNotice = $state("");

  const snap = $derived($snapshot);
  const r = $derived($route);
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
  // Personal-token mode has no roles; Worker role gating awaits an identity response.
  const storedName = $derived(snap?.access === "worker" ? ($session?.name ?? null) : ($accessChanged, set ? (loadAccess(set.id)?.name ?? null) : null));
  const canAdmin = $derived(snap?.access === "worker" ? ($session?.admin === true || (!!set && $session?.roles[set.id] === "chair")) : !!storedName);
  const initials = $derived(
    (storedName ?? "")
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase(),
  );
  const joinHref = $derived(set ? `#/${set.id}/join` : "#/");

  function startProposal(docId: string, quote: string) {
    if (!set) return;
    if (snap?.access === "worker") { void ensureWorkerSession(); return; }
    pending = { set: set.id, sourceHash: window.location.hash, docId, quote };
    returning = false;
    window.location.hash = `#/${set.id}/join`;
  }

  // Worker mode has no Join screen: a join hash returns to the set in place.
  $effect(() => {
    if (snap?.access === "worker" && js) window.location.hash = `#/${js}`;
  });

  $effect(() => {
    const hash = window.location.hash;
    $route;
    if (pending && hash !== `#/${pending.set}/join` && (!returning || hash !== pending.sourceHash)) { pending = null; returning = false; }
  });

  function leave() {
    if (!set) return;
    forgetAccess(set.id);
  }

  async function focusCheck() {
    if (snap?.access === "worker") void loadSession();
    try {
      const response = await fetch("./data/version.json", { cache: "no-store" });
      if (response.ok) {
        const version = await response.json() as VersionInfo;
        if (!checkVersion(version)) versionNotice = version.engine === ENGINE_VERSION && version.formats?.snapshot === 1 && version.formats?.config === 1
          ? "This data requires migration before saving."
          : "A newer version of this site is available — reload.";
      }
    } catch {
      // Saving checks again and reports a failed version check.
    }
  }

  onMount(() => {
    void init().then(() => {
      if (snapshot.get()?.access === "worker") void loadSession();
      // An Access sign-in trip may drop the fragment: restore where it left off.
      try {
        const ret = sessionStorage.getItem("librecanon/return");
        if (ret && snapshot.get()?.access === "worker" && (!window.location.hash || window.location.hash === "#/")) {
          sessionStorage.removeItem("librecanon/return");
          window.location.hash = ret;
        }
      } catch { /* no return trip pending */ }
    }).catch(() => {
      failed = true;
    });
  });
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} onfocus={focusCheck} />
<a class="skip" href="#content" onclick={(e) => { e.preventDefault(); document.getElementById("content")?.focus(); }}>Skip to content</a>
{#if js && snap?.access !== "worker"}
  <!-- Join deliberately renders with no shell navigation (DESIGN §8). Unchanged. -->
  {#key js}
    <Join
      set={js}
      mode={snap!.access}
      onDone={() => {
        if (pending?.set === js && snap?.access === "personal-token" && loadAccess(js)) {
          returning = true;
          window.location.hash = pending.sourceHash;
        } else window.location.hash = `#/${js}`;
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
          <Icon name="proposals" />
          Proposals
        </a>
        <a
          href={hashFor({ kind: "combine", set: set.id, sel: selForNav })}
          aria-current={tab === "combine" ? "page" : undefined}
        >
          <Icon name="combine" />
          Combined{#if selForNav.ids.length > 0} <span class="count">{selForNav.ids.length}</span>{/if}
        </a>
        <a href={`#/${set.id}/text`} aria-current={tab === "text" ? "page" : undefined}>
          <Icon name="text" />
          {textLabel}
        </a>
        {#if canAdmin}
          <a href={`#/${set.id}/admin`} aria-current={tab === "admin" ? "page" : undefined}>
            <Icon name="admin" />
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
        <Popover id="person-menu">
          <span class="meta">{storedName}</span>
          {#if snap?.access === "personal-token"}<button onclick={leave}>Leave</button>{/if}
        </Popover>
      {:else if snap?.access === "worker"}
        <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
      {:else}
        <a class="btn is-plain" href={joinHref}>Sign in</a>
      {/if}
    {/if}
  </header>
  <div id="content" tabindex="-1">
    {#if versionNotice}<p class="notice" role="alert">{versionNotice}</p>{/if}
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
          <Combine {set} sel={r.sel} onSignIn={startProposal} resume={returning ? pending : null} onResumeDone={() => { pending = null; returning = false; }} />
        {:else if r.kind === "proposal"}
          {#key r.id}
            <Proposal {set} id={r.id} />
          {/key}
        {:else if r.kind === "text"}
          <Bylaws {set} doc={r.doc} onSignIn={startProposal} resume={returning ? pending : null} onResumeDone={() => { pending = null; returning = false; }} />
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
