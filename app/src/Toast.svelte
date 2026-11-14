<script lang="ts">
  import { onDestroy } from "svelte";

  const SHOW_MS = 6000; // DESIGN §7: one line, 6 s
  let text = $state("");
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Show `next`; a second call restarts the clock. */
  export function show(next: string): void {
    text = next;
    clearTimeout(timer);
    timer = setTimeout(() => (text = ""), SHOW_MS);
  }

  onDestroy(() => clearTimeout(timer));
</script>

<!-- The live region exists before its text does, so screen readers announce the change. -->
<div role="status" aria-live="polite">
  {#if text}<div class="toast">{text}</div>{/if}
</div>
