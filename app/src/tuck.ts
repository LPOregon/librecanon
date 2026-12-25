/** Svelte action for the phone's floating buttons: slides the button off while the page scrolls down or a field is typed in, so it never rests on what is being read or filled in; back on the way up. */
// Pixels, not tokens: scroll distances (8 = ignore jitter, 120 = stay out of the way only once past the page's head), not styling.
export function tuck(node: HTMLElement) {
  let last = window.scrollY;
  let typing = false;
  const onScroll = () => {
    const y = window.scrollY;
    if (Math.abs(y - last) < 8) return;
    const atBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 8; // nothing more to read: bring it back
    if (!typing) node.classList.toggle("is-tucked", y > last && y > 120 && !atBottom);
    last = y;
  };
  // While something is being typed the button would lie over the field's own buttons: it stays away until the field is left.
  // A tick box or radio is not typed in, so it is left out.
  const FIELD = 'textarea, select, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"])';
  const onFocus = (e: FocusEvent) => {
    typing = e.type === "focusin" && (e.target as Element).matches(FIELD);
    if (typing) node.classList.add("is-tucked");
    else if (e.type === "focusout") node.classList.remove("is-tucked");
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("focusin", onFocus);
  document.addEventListener("focusout", onFocus);
  return {
    destroy: () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onFocus);
    },
  };
}
