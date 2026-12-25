// Turning a phone reflows the text under the reader. Safari has no scroll anchoring, so remember what is at the top and put it back.

/** Keep the top paragraph or heading in place across a change of width. `field` is what is being typed in, which wins. Returns the cleanup. */
export function keepPlace(field: () => HTMLElement | null): () => void {
  let width = window.innerWidth;
  let frame = 0;
  let restored = -1; // where the last restore left the page: that scroll must not pick a new paragraph, or turning back drifts
  let at: { el: Element; top: number; height: number } | null = null;
  // The sticky bar's lower edge; on a phone the bar scrolls away.
  const edge = () => Math.max(0, document.querySelector(".app-bar")?.getBoundingClientRect().bottom ?? 0);
  const remember = () => {
    if (window.innerWidth !== width || window.scrollY === restored) return;
    restored = -1;
    at = null;
    if (window.scrollY === 0) return;
    const line = edge();
    for (const el of document.querySelectorAll(".doc :is([data-para], h2, h3)")) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > line) {
        at = { el, top: rect.top - line, height: rect.height };
        return;
      }
    }
  };
  const restore = () => {
    width = window.innerWidth;
    const typing = field();
    if (typing) return typing.scrollIntoView({ block: "center" });
    if (!at?.el.isConnected) return;
    const rect = at.el.getBoundingClientRect();
    // A paragraph partly above the edge keeps the same share of itself there, so a shorter layout cannot push it off screen.
    const top = at.top < 0 ? (at.top * rect.height) / at.height : at.top;
    window.scrollBy(0, rect.top - edge() - top);
    restored = window.scrollY;
  };
  const resize = () => {
    if (window.innerWidth === width) return; // height alone is the on-screen keyboard
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(restore);
  };
  window.addEventListener("scroll", remember, { passive: true });
  window.addEventListener("resize", resize);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener("scroll", remember);
    window.removeEventListener("resize", resize);
  };
}
