<script lang="ts">
  import { onDestroy } from "svelte";
  import { itemNow } from "./meeting";

  /** The words are already announced where they are written: the toast is for the eye only. */
  let { silent = false, top = false }: { silent?: boolean; top?: boolean } = $props();

  const SHOW_MS = 6000; // DESIGN §7: one line, 6 s
  const SAME_MOMENT_MS = 1000;
  let text = $state("");
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Show `next`; a second call restarts the clock. */
  export function show(next: string): void {
    text = next;
    since = Date.now();
    clearTimeout(timer);
    timer = setTimeout(() => (text = ""), SHOW_MS);
  }

  // Words from before the meeting moved on speak of the item it left ("#H recorded as …"). Words raised in the moment of the move
  // ("#H.a1 folded into #H.") are about the move itself and stay.
  $effect(() =>
    itemNow.listen((now, before) => {
      if (before && now?.item !== before.item && Date.now() - since > SAME_MOMENT_MS) text = "";
    }),
  );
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
