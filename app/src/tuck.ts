/** Svelte action for the phone's floating buttons: slides the button off while the page scrolls down, so it never rests on the text being read; back on the way up. */
// Pixels, not tokens: scroll distances (8 = ignore jitter, 120 = stay out of the way only once past the page's head), not styling.
export function tuck(node: HTMLElement) {
  let last = window.scrollY;
  const onScroll = () => {
    const y = window.scrollY;
    if (Math.abs(y - last) < 8) return;
    const atBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 8; // nothing more to read: bring it back
    node.classList.toggle("is-tucked", y > last && y > 120 && !atBottom);
    last = y;
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  return { destroy: () => window.removeEventListener("scroll", onScroll) };
}
