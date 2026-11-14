<script lang="ts">
  import type { Snippet } from "svelte";

  let { id, children }: { id: string; children: Snippet } = $props();

  /** Pin an open native popover under its invoker (DESIGN §7: rect math, no library). Phones use CSS (bottom centre). */
  function place(node: HTMLElement): void {
    if (matchMedia("(width < 48rem)").matches) return;
    const btn = document.querySelector(`[popovertarget="${node.id}"]`);
    const r = (btn as HTMLElement | null)?.getBoundingClientRect();
    if (!r) return;
    node.style.position = "fixed";
    node.style.inset = "auto";
    const below = r.bottom + 8;
    node.style.top = `${below + node.offsetHeight > window.innerHeight ? r.top - 8 - node.offsetHeight : below}px`;
    node.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - node.offsetWidth - 8))}px`;
  }
</script>

<div
  {id}
  class="menu"
  popover
  ontoggle={(e) => {
    const el = e.currentTarget as HTMLElement;
    if (el.matches(":popover-open")) place(el);
  }}
>
  {@render children()}
</div>
