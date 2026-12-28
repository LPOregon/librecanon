<script lang="ts">
  import type { Snippet } from "svelte";

  let { id, children }: { id: string; children: Snippet } = $props();
  let menu = $state<HTMLElement>();

  /** Pin an open native popover under its invoker (DESIGN §7: rect math, no library). Phones use CSS (bottom centre), but a bar's menu stands on the bar, which may be pinned or in the page. */
  function place(node: HTMLElement): void {
    node.removeAttribute("style"); // what an earlier opening set, perhaps at another width
    if (matchMedia("(width < 48rem)").matches) {
      const bar = node.closest(".tray")?.getBoundingClientRect();
      if (!bar) return;
      node.style.bottom = `${window.innerHeight - bar.top + 8}px`;
      node.style.maxHeight = `${bar.top - 16}px`; // on a short screen it scrolls
      return;
    }
    const btn = document.querySelector(`[popovertarget="${node.id}"]`);
    const r = (btn as HTMLElement | null)?.getBoundingClientRect();
    if (!r) return;
    node.style.position = "fixed";
    node.style.inset = "auto";
    node.style.minWidth = `${r.width}px`; // a menu narrower than its button hung off the button's left part
    const below = r.bottom + 8;
    node.style.top = `${below + node.offsetHeight > window.innerHeight ? r.top - 8 - node.offsetHeight : below}px`;
    node.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - node.offsetWidth - 8))}px`;
  }
</script>

<!-- A menu closes when focus moves on; a press outside it is the platform's own dismissal. -->
<svelte:document
  onfocusin={(e) => {
    const to = e.target as Element;
    if (menu?.matches(":popover-open") && !menu.contains(to) && !to.closest(`[popovertarget="${id}"]`)) menu.hidePopover();
  }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions: the links inside are the controls; Enter on one clicks it. -->
<div
  {id}
  bind:this={menu}
  class="menu"
  popover
  onclick={(e) => {
    // A link here changes the page under the menu without a reload, so the menu closes itself.
    if ((e.target as Element).closest("a[href]")) e.currentTarget.hidePopover();
  }}
  ontoggle={(e) => {
    const el = e.currentTarget as HTMLElement;
    if (el.matches(":popover-open")) place(el);
  }}
>
  {@render children()}
</div>
