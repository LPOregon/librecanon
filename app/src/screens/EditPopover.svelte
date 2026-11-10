<script lang="ts">
  let {
    onPropose,
    onComment,
  }: {
    onPropose: (quote: string) => void;
    onComment: (quote: string) => void;
  } = $props();

  let quote = $state<string | null>(null);
  let pos = $state({ x: 0, y: 0 });

  const onUp = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, section[aria-label='Proposal editor']")) return;
    const sel = window.getSelection()?.toString() ?? "";
    if (sel.trim().length < 3) {
      quote = null;
      return;
    }
    pos = { x: e.clientX, y: e.clientY };
    quote = sel;
  };

  $effect(() => {
    document.addEventListener("mouseup", onUp);
    return () => document.removeEventListener("mouseup", onUp);
  });
</script>

{#if quote}
  <div style="position: fixed; left: {pos.x}px; top: {pos.y + 12}px; z-index: 50">
    <button
      type="button"
      onclick={() => {
        onPropose(quote);
        quote = null;
      }}
    >
      Propose a change
    </button>
    <button
      type="button"
      onclick={() => {
        onComment(quote);
        quote = null;
      }}
    >
      Comment
    </button>
  </div>
{/if}
