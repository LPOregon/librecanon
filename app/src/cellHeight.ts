// A sticky paragraph taller than the window must pin with its last lines in view, and CSS cannot read an element's own height (`--cell-h` in ui.css).
let sizes: ResizeObserver | undefined;

export function cellHeight(cell: HTMLElement): () => void {
  sizes ??= new ResizeObserver((entries) => {
    for (const { target } of entries) (target as HTMLElement).style.setProperty("--cell-h", `${(target as HTMLElement).offsetHeight}px`);
  });
  sizes.observe(cell);
  return () => sizes?.unobserve(cell);
}
