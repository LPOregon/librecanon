<script lang="ts">
  import { onDestroy, type Snippet } from "svelte";

  let {
    id,
    children,
    beside = false,
  }: { id: string; children: Snippet; /** On a phone too, open by the button. */ beside?: boolean } = $props();
  let menu = $state<HTMLElement>();

  /** Pin an open native popover under its invoker (DESIGN §7: rect math, no library). Phones use CSS (bottom centre), but a bar's menu stands on the bar, which may be pinned or in the page, and a `beside` one opens by its button. */
  function place(node: HTMLElement): void {
    node.removeAttribute("style"); // what an earlier opening set, perhaps at another width
    const phone = matchMedia("(width < 48rem)").matches;
    if (phone && !beside) {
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
    if (phone) node.style.translate = "none"; // the bottom-centre rule's
    node.style.minWidth = `${r.width}px`; // a menu narrower than its button hung off the button's left part
    const below = r.bottom + 8;
    // A phone's tabs lie along the foot: the menu ends above them.
    const foot = (phone && document.querySelector(".nav")?.getBoundingClientRect().top) || window.innerHeight;
    node.style.top = `${below + node.offsetHeight > foot ? Math.max(8, r.top - 8 - node.offsetHeight) : below}px`;
    if (phone) node.style.maxHeight = `${foot - 16}px`; // on a short screen it scrolls
    node.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - node.offsetWidth - 8))}px`;
  }

  const follow = (e: Event) => {
    if (menu && !menu.contains(e.target as Node)) place(menu);
  };
  onDestroy(() => typeof window !== "undefined" && window.removeEventListener("scroll", follow, true));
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
    const open = el.matches(":popover-open");
    if (open) place(el);
    // A page scrolled under an open menu takes the menu with its button.
    window[open ? "addEventListener" : "removeEventListener"]("scroll", follow, true);
  }}
>
  {@render children()}
</div>
