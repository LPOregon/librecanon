<script lang="ts">
  import { untrack } from "svelte";
  import { forgetAccess, JOIN_COPY, joinWithToken, loadAccess } from "../core/access";
  let { set, mode, onDone }: { set: string; mode: string; onDone: () => void } = $props();

  let name = $state(untrack(() => loadAccess(set)?.name ?? ""));
  let secret = $state("");
  let ack = $state(false);
  let remember = $state(false);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let stored = $state(untrack(() => loadAccess(set) !== null));

  const personal = $derived(mode === "personal-token");

  const submit = async () => {
    error = null;
    if (!ack) {
      error = "Tick the public-and-permanent box to join.";
      return;
    }
    if (!personal) {
      // Worker mode: sign-in is handled by Cloudflare Access; nothing to store here.
      onDone();
      return;
    }
    if (!name.trim()) {
      error = "Enter your name.";
      return;
    }
    busy = true;
    try {
      await joinWithToken(set, name.trim(), secret, remember);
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
    secret = "";
    error = null;
  };
</script>

<main>
  <h1>Join the committee</h1>
  {#if stored}
    <p>
      Joined as {loadAccess(set)?.name}. <button onclick={leave}>Leave</button>
    </p>
  {/if}
  <p>{JOIN_COPY}</p>
  {#if personal}
    <label>
      Your name
      <input value={name} oninput={(e) => (name = e.currentTarget.value)} autocomplete="name" />
    </label>
    <label>
      Personal access token
      <input type="password" value={secret} oninput={(e) => (secret = e.currentTarget.value)} autocomplete="off" />
    </label>
  {/if}
  <label>
    <input type="checkbox" checked={ack} onchange={(e) => (ack = e.currentTarget.checked)} />I understand: {JOIN_COPY}
  </label>
  {#if personal}
    <label>
      <input type="checkbox" checked={remember} onchange={(e) => (remember = e.currentTarget.checked)} />
      Remember this device
      <small>keeps the committee token in this browser even after the tab closes</small>
    </label>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <button onclick={submit} disabled={busy}>{personal ? "Join" : "Continue"}</button>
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
