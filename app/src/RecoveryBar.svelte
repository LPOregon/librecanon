<script lang="ts">
  // For screens with no write of their own that can still open the Editor: if a save left a recovery behind (and the sheet was
  // closed), say so and offer the read. Only a read, never a write; the screens that write carry their own copy beside their controls.
  import { checkWriteRecord, writeRecovery } from "../core/state";
  import Unconfirmed from "./Unconfirmed.svelte";

  let busy = $state(false);
  let error = $state<string | null>(null);
  const check = async () => {
    busy = true;
    error = null;
    try {
      await checkWriteRecord();
      if ($writeRecovery !== null) error = "The record could not be read yet. Try again.";
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };
</script>

{#if $writeRecovery === "uncertain" || $writeRecovery === "refresh"}
  <p class="notice" role="alert">
    {#if $writeRecovery === "uncertain"}<Unconfirmed />{:else}The last change was saved, but the page could not refresh.{/if}
    {#if error}{error}{/if}
  </p>
  <p>
    <button type="button" class="btn" disabled={busy} onclick={() => void check()}>
      {$writeRecovery === "uncertain" ? "Check the record" : "Retry refresh"}
    </button>
  </p>
{/if}
