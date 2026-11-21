<script lang="ts">
  // The popover only finds what was selected: the source-line ranges the rendered text carries (`data-para`, and `data-base-start` /
  // `data-base-end` / `data-owners` on a changed hunk). What to offer is the screen's decision, given as `resolve` (SPEC §9).
  import type { SelectionHit } from "../core/edit/selection";
  let { resolve }: { resolve: (pick: SelectionHit) => Array<{ label: string; run: () => void }> } = $props();
  let menu: HTMLDivElement = $state()!;
  let actions = $state<Array<{ label: string; run: () => void }>>([]);
  let quote = "";
  let x = $state(0);
  let y = $state(0);
  let selectionRect: DOMRect | undefined;
  let pending: ReturnType<typeof setTimeout> | undefined;

  const dismiss = () => { clearTimeout(pending); pending = undefined; if (menu?.matches(":popover-open")) menu.hidePopover(); quote = ""; actions = []; };
  const capture = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return dismiss();
    const parent = (node: Node | null) => node instanceof Element ? node : node?.parentElement;
    const start = parent(selection.anchorNode);
    const end = parent(selection.focusNode);
    const doc = start?.closest(".doc");
    if (!doc || end?.closest(".doc") !== doc || start?.closest("dialog, [popover]") || end?.closest("dialog, [popover]") || selection.toString().trim().length < 3) return dismiss();
    const range = selection.getRangeAt(0);
    // Strictly inside: a triple-click ends at the very start of the next block, which must not count as selecting it.
    const covers = (el: Element) => {
      const whole = document.createRange();
      whole.selectNodeContents(el);
      return range.compareBoundaryPoints(Range.START_TO_END, whole) > 0 && range.compareBoundaryPoints(Range.END_TO_START, whole) < 0;
    };
    // The "#id title" note of a hunk and a conflict's heading are chrome, not wording: a selection may run across them, and they are
    // left out of the quote. A link, button or field anywhere else in the selection is not text to quote at all.
    const chrome = ".note, .conflict .heading, .conflict .id";
    if ([...doc.querySelectorAll("a, button, input, textarea, select")].some((el) => covers(el) && !el.closest(chrome) && !el.matches(chrome))) return dismiss();
    const rect = range.getBoundingClientRect();
    const hits = (selector: string) => [...doc.querySelectorAll<HTMLElement>(selector)].filter(covers);
    const paras = hits("p[data-para]").map((el): [number, number] => { const [a, b] = el.dataset["para"]!.split("-").map(Number); return [a!, b!]; });
    const hunks = hits("[data-owners][data-base-start]").map((el) => ({ start: Number(el.dataset["baseStart"]), end: Number(el.dataset["baseEnd"]), owners: el.dataset["owners"]!.split(" ").filter(Boolean), parentRelative: el.hasAttribute("data-parent-relative") }));
    // On changed text the struck wording is not part of what the person means; paragraph breaks stay blank lines for a Markdown quote.
    let text = selection.toString();
    if (hunks.length > 0 || [...doc.querySelectorAll(chrome)].some(covers)) {
      const frag = range.cloneContents();
      frag.querySelectorAll(`del, ${chrome}`).forEach((el) => el.remove());
      frag.querySelectorAll("p, h2, h3").forEach((el) => el.append("\n\n"));
      text = (frag.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
    }
    const found = resolve({ quote: text, docId: doc.closest<HTMLElement>("[data-doc-id]")?.dataset["docId"], paras, hunks });
    if (found.length === 0) return dismiss();
    selectionRect = rect;
    quote = text;
    actions = found;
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
  {#each actions as a (a.label)}<button type="button" onclick={() => { const run = a.run; dismiss(); run(); }}>{a.label}</button>{/each}
</div>
