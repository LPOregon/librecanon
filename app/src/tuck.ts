/** Svelte action for the phone's floating buttons: slides the button off while the page scrolls down or a field is typed in, so it never rests on what is being read or filled in; back on the way up. */
// Pixels, not tokens: scroll distances (8 = ignore jitter, 120 = stay out of the way only once past the page's head), not styling.
export function tuck(node: HTMLElement) {
  let last = window.scrollY;
  let typing = false;
  let away = false;
  const place = () => {
    // The lists above the text (`.above`) are links the button would lie over; that page has its own button beside them.
    const lists = document.querySelector(".above");
    const over = !!lists && lists.getBoundingClientRect().bottom > node.getBoundingClientRect().top;
    node.classList.toggle("is-tucked", typing || away || over);
    // Not only slid off: two buttons of one name would be read out. One that holds the keyboard is left where it is.
    node.classList.toggle("is-over", over && document.activeElement !== node);
  };
  const onScroll = () => {
    const y = window.scrollY;
    if (Math.abs(y - last) >= 8) {
      const atBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 8; // nothing more to read: bring it back
      away = y > last && y > 120 && !atBottom;
      last = y;
    }
    place();
  };
  // While something is being typed the button would lie over the field's own buttons: it stays away until the field is left.
  // A tick box or radio is not typed in, so it is left out.
  const FIELD = 'textarea, select, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"])';
  const onFocus = (e: FocusEvent) => {
    typing = e.type === "focusin" && (e.target as Element).matches(FIELD);
    if (e.type === "focusout") away = false;
    place();
  };
  // The lists arrive and empty after the first draw, without a scroll.
  const grown = new ResizeObserver(place);
  grown.observe(document.body);
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("focusin", onFocus);
  document.addEventListener("focusout", onFocus);
  place();
  return {
    destroy: () => {
      grown.disconnect();
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onFocus);
    },
  };
}
