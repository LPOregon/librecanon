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

<main id="content" tabindex="-1" class="join">
  <a class="wordmark" href="#/"><span><i>Libre</i>Canon</span></a>
  <h1>Join the committee</h1>
  {#if personal && stored}
    <p>Joined as {loadAccess(set)?.name}. <button class="btn" onclick={leave}>Leave</button></p>
  {/if}
  <p class="record">{JOIN_COPY}</p>
  <div class="fields">
    {#if personal}
      <label class="field">Your name
        <input value={name} oninput={(e) => (name = e.currentTarget.value)} autocomplete="name" />
      </label>
      <label class="field">Personal access token
        <input type="password" value={secret} oninput={(e) => (secret = e.currentTarget.value)} autocomplete="off" />
      </label>
    {/if}
    <label class="choice"><input class="check" type="checkbox" checked={ack} onchange={(e) => (ack = e.currentTarget.checked)} /><span>I understand: {JOIN_COPY}</span></label>
    {#if personal}
      <label class="choice"><input class="check" type="checkbox" checked={remember} onchange={(e) => (remember = e.currentTarget.checked)} /><span>Remember this device <small class="meta">keeps the committee token in this browser even after the tab closes</small></span></label>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div><button class="btn is-primary" onclick={submit} disabled={busy}>{personal ? "Join" : "Continue"}</button></div>
  </div>
</main>

<style>
  .join { box-sizing: content-box; max-width: 28rem; padding-top: var(--s-7); }
  h1 { margin: var(--s-6) 0; }
  .record { font: 400 var(--t-read) / 1.65 var(--serif); margin-bottom: var(--s-6); }
  .choice { display: flex; gap: var(--s-3); align-items: flex-start; min-height: var(--control-h); }
  .choice small { display: block; }
  .error { color: var(--danger); }
</style>
