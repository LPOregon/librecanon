<script lang="ts">
  let { onPropose, signedIn, enabled }: { onPropose: (quote: string, docId?: string) => void; signedIn: boolean; enabled: boolean } = $props();
  let menu: HTMLDivElement = $state()!;
  let quote = "";
  let docId: string | undefined;
  let x = $state(0);
  let y = $state(0);
  let selectionRect: DOMRect | undefined;
  let pending: ReturnType<typeof setTimeout> | undefined;

  const dismiss = () => { clearTimeout(pending); pending = undefined; if (menu?.matches(":popover-open")) menu.hidePopover(); quote = ""; };
  const capture = () => {
    if (!enabled) return dismiss();
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return dismiss();
    const parent = (node: Node | null) => node instanceof Element ? node : node?.parentElement;
    const start = parent(selection.anchorNode);
    const end = parent(selection.focusNode);
    const doc = start?.closest(".doc");
    if (!doc || end?.closest(".doc") !== doc || start?.closest("dialog, [popover]") || end?.closest("dialog, [popover]") || selection.toString().trim().length < 3) return dismiss();
    const range = selection.getRangeAt(0);
    if ([...doc.querySelectorAll(".note, .conflict .heading, .conflict .id, a, button, input, textarea, select")].some((el) => range.intersectsNode(el))) return dismiss();
    const rect = range.getBoundingClientRect();
    selectionRect = rect;
    quote = selection.toString();
    docId = doc.closest<HTMLElement>("[data-doc-id]")?.dataset.docId;
    clearTimeout(pending);
    pending = setTimeout(() => {
      pending = undefined;
      if (!quote) return;
      if (!menu.matches(":popover-open")) menu.showPopover();
      const box = menu.getBoundingClientRect();
      x = Math.max(0, Math.min(rect.left, window.innerWidth - box.width));
      // Touch: the finger and the native handles are below the selection, so the menu goes above it first.
      const gap = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2; // --s-2
      const below = rect.bottom + gap;
      const above = rect.top - box.height - gap;
      const fits = (top: number) => top >= 0 && top + box.height <= window.innerHeight;
      const [first, second] = touch ? [above, below] : [below, above];
      y = Math.max(0, Math.min(window.innerHeight - box.height, fits(first) ? first : fits(second) ? second : first));
    });
  };
  const onMouseUp = (event: MouseEvent) => { if (!(event.target as Element).closest("[popover]")) capture(); };
  const onScroll = () => {
    const current = window.getSelection();
    if (!current?.rangeCount || !selectionRect) return dismiss();
    const rect = current.getRangeAt(0).getBoundingClientRect();
    if (rect.top !== selectionRect.top || rect.left !== selectionRect.left) dismiss();
  };
  // The pointer in use, not the device class: a touchscreen laptop is both. Starts from the primary pointer.
  let touch = matchMedia("(pointer: coarse)").matches;
  const onPointerDown = (e: PointerEvent) => { touch = e.pointerType === "touch"; };
  // Touch selection ends with no mouseup: follow the selection itself, after it settles.
  let settle: ReturnType<typeof setTimeout> | undefined;
  const onSelectionChange = () => {
    if (!touch) return; // a mouse drag ends with mouseup; only touch has no such event
    clearTimeout(settle);
    settle = setTimeout(capture, 300);
  };
  const onKeyUp = (event: KeyboardEvent) => { if (event.shiftKey && event.key.startsWith("Arrow")) capture(); };
  $effect(() => {
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", dismiss);
    return () => { clearTimeout(pending); clearTimeout(settle); document.removeEventListener("selectionchange", onSelectionChange); document.removeEventListener("pointerdown", onPointerDown, true); document.removeEventListener("mouseup", onMouseUp); document.removeEventListener("keyup", onKeyUp); window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", dismiss); };
  });
</script>

<div bind:this={menu} popover="auto" class="menu selection-menu" style={`--selection-x: ${x}px; --selection-y: ${y}px`} ontoggle={(e) => { if (e.newState === "closed") quote = ""; }}>
  {#if enabled}<button type="button" onclick={() => { const value = quote; const doc = docId; dismiss(); onPropose(value, doc); }}>{signedIn ? "Propose a change" : "Sign in to propose"}</button>{/if}
</div>
