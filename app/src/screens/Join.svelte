<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    ACCESS_CHANGED_KEY,
    ACCESS_CHANGED_MSG,
    expiryMessage,
    expiryState,
    forgetAccess,
    JOIN_COPY,
    joinWithPassphrase,
    joinWithToken,
    loadAccess,
    loadAccessFile,
    type AccessMode,
  } from "../core/access";
  let { set, mode, onDone }: { set: string; mode: AccessMode; onDone: () => void } = $props();

  let name = $state(untrack(() => loadAccess(set)?.name ?? ""));
  let secret = $state("");
  let ack = $state(false);
  let remember = $state(false);
  let expires = $state<string | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let changed = $state(false);
  let stored = $state(untrack(() => loadAccess(set) !== null));

  onMount(() => {
    let live = true;
    loadAccessFile(set)
      .then((file) => {
        if (live) expires = file.expires;
      })
      .catch(() => {});
    // Shell routes here on rotation; name it (§10).
    try {
      if (sessionStorage.getItem(ACCESS_CHANGED_KEY)) {
        changed = true;
        error = ACCESS_CHANGED_MSG;
        sessionStorage.removeItem(ACCESS_CHANGED_KEY);
      }
    } catch {
      /* ignore */
    }
    return () => {
      live = false;
    };
  });

  const state = $derived(expires ? expiryState(expires) : null);

  const submit = async () => {
    error = null;
    if (!name.trim()) {
      error = "Enter your name.";
      return;
    }
    if (!ack) {
      error = "Tick the public-and-permanent box to join.";
      return;
    }
    busy = true;
    try {
      if (mode === "passphrase") await joinWithPassphrase(set, name.trim(), secret, remember);
      else await joinWithToken(set, name.trim(), secret, remember);
      stored = true;
      onDone();
    } catch (e) {
      error = e instanceof Error ? e.message : "Join failed. Try again.";
    } finally {
      busy = false;
    }
  };

  const leave = () => {
    forgetAccess(set);
    stored = false;
    changed = false;
    secret = "";
    error = null;
  };
</script>
    {#if changed}<p>{ACCESS_CHANGED_MSG}</p>{/if}
<main>
  <h1>Join the committee</h1>
  {#if stored}
    <p>
      Joined as {loadAccess(set)?.name}. <button onclick={leave}>Leave</button>
    </p>
  {/if}
  {#if state === "expired" && expires}
    <p>Joining and saving are disabled: {expiryMessage(expires)}. Viewing is unaffected.</p>
  {:else}
    {#if state === "warn" && expires}<p>{expiryMessage(expires)}</p>{/if}
    {#if changed}<p>Committee access changed — join again</p>{/if}
    <p>{JOIN_COPY}</p>
    <label>
      Your name
      <input value={name} oninput={(e) => (name = e.currentTarget.value)} autocomplete="name" />
    </label>
    <label>
      {mode === "passphrase" ? "Committee passphrase" : "Personal access token"}
      <input
        type="password"
        value={secret}
        oninput={(e) => (secret = e.currentTarget.value)}
        autocomplete={mode === "passphrase" ? "current-password" : "off"}
      />
    </label>
    <label>
      <input type="checkbox" checked={ack} onchange={(e) => (ack = e.currentTarget.checked)} />I understand: {JOIN_COPY}
    </label>
    <label>
      <input type="checkbox" checked={remember} onchange={(e) => (remember = e.currentTarget.checked)} />
      Remember this device
      <small>keeps the committee token in this browser even after the tab closes{expires ? `, until ${expiryMessage(expires).toLowerCase()}` : ""}</small>
    </label>
    {#if error}<p role="alert">{error}</p>{/if}
    <button onclick={submit} disabled={busy}>Join</button>
  {/if}
</main>

<style>
  label {
    display: block;
    margin: var(--space-1) 0;
  }
  input {
    display: block;
    margin-top: 0.25rem;
    max-width: 100%;
  }
</style>
