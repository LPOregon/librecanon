<script lang="ts">
  import { onDestroy } from "svelte";

  /** The words are already announced where they are written: the toast is for the eye only. */
  let { silent = false, top = false }: { silent?: boolean; top?: boolean } = $props();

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
<div class="live" role={silent ? undefined : "status"} aria-live={silent ? undefined : "polite"} aria-hidden={silent || undefined}>
  {#if text}<div class="toast" class:is-top={top}>{text}</div>{/if}
</div>

<style>
  /* Out of the flow: an empty live region must not take a slot (and a gap) in a toolbar or any other flex row. Absolute, not fixed: fixed would start a stacking context and put the toast under the app bar. */
  .live {
    position: absolute;
  }
</style>
