// The one tooltip (DESIGN.md, Tooltip). Every `title` in the app is its source: components keep writing `title`,
// and this draws it in the app's own style, at once on keyboard focus (and on a tapped field, which a phone
// can reach) and after a short wait under the pointer. Without this module the browser's own tooltip still works.

const WAIT = 400; // ms under the pointer before it shows: passing over a toolbar shows nothing
const GAP = 6; // px between the control and the tooltip, and from the tooltip to the window's edge

let tip: HTMLDivElement | null = null;
/** The element whose words are, or are about to be, shown. */
let owner: HTMLElement | null = null;
/** Its words, as the component last wrote them. */
let words = "";
let hovered = false;
let focused = false;
/** The owner's `title` is set to "" while the pointer is over it, so the browser's tooltip does not also show. */
let blanked = false;
/** The attribute that carries the words to a screen reader meanwhile, when this module had to add one. */
let lent: "aria-label" | "aria-description" | null = null;
let timer = 0;
let watch: MutationObserver | null = null;
let gone: MutationObserver | null = null;
/** A mouse press is on its way to a focus: the person has the pointer there and has seen the tooltip. */
let pressing = false;
/** The last key was Tab: the focus that follows is the keyboard's, and takes the tooltip from a resting pointer. */
let tabbed = false;

const titled = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("[title]") : null);
const within = (t: EventTarget | null) => owner !== null && t instanceof Node && owner.contains(t);
const open = () => !!tip?.matches(":popover-open");
const bare = (s: string) => s.replace(/\s+/g, "");
const clipped = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;

function draw() {
  window.clearTimeout(timer);
  const el = owner;
  // A title that only repeats the element's own words (a chip, a row's title) is for when they are cut short.
  if (!el?.isConnected || !words.trim() || (bare(words) === bare(el.innerText) && !clipped(el))) return undraw();
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "tip";
    tip.popover = "manual";
    tip.setAttribute("aria-hidden", "true"); // the control itself carries the words
    document.body.append(tip);
  }
  tip.textContent = words;
  // Shown afresh each time: the top layer stacks in opening order, and a sheet opened since would cover it.
  if (open()) tip.hidePopover();
  tip.showPopover();
  place();
  // The control can be taken off the page with no event of its own (a button its own press replaces).
  gone ??= new MutationObserver(() => {
    if (owner && !owner.isConnected) drop();
  });
  gone.observe(document.body, { childList: true, subtree: true });
}

/** Under the control, or above it where there is no room below; always inside the window. */
function place() {
  if (!tip || !open() || !owner) return;
  if (!owner.isConnected) return drop();
  // Measured at the corner: a box measured where it last stood is only as wide as the room to its right.
  tip.style.top = "0";
  tip.style.left = "0";
  const at = owner.getBoundingClientRect();
  const box = tip.getBoundingClientRect();
  const below = at.bottom + GAP;
  const above = at.top - GAP - box.height;
  const top = below + box.height > window.innerHeight - GAP && above >= GAP ? above : below;
  const left = Math.max(GAP, Math.min(at.left + at.width / 2 - box.width / 2, window.innerWidth - box.width - GAP));
  tip.style.top = `${top}px`;
  tip.style.left = `${left}px`;
}

function undraw() {
  window.clearTimeout(timer);
  gone?.disconnect();
  if (open()) tip!.hidePopover();
}

/** This module's own writes to the owner are not the component's: they are taken off the observer's list. */
function write(change: (el: HTMLElement) => void) {
  if (!owner) return;
  change(owner);
  watch?.takeRecords();
}

/** A title was this control's description, or its only name (an icon with no label): that stays true while it is blank. */
function lend() {
  write((el) => {
    if (lent) el.removeAttribute(lent);
    const named =
      el.hasAttribute("aria-label") ||
      el.hasAttribute("aria-labelledby") ||
      !!el.textContent?.trim() ||
      !!(el as HTMLInputElement).labels?.length ||
      !!el.getAttribute("alt");
    lent = named ? (el.hasAttribute("aria-description") ? null : "aria-description") : "aria-label";
    if (lent) el.setAttribute(lent, words);
  });
}

function blank() {
  if (blanked || !owner) return;
  blanked = true;
  write((el) => el.setAttribute("title", ""));
  lend();
}

function unblank() {
  if (!blanked) return;
  blanked = false;
  write((el) => {
    if (lent) el.removeAttribute(lent);
    // Still blank: the component has not written since, and what it wrote goes back.
    if (el.getAttribute("title") === "") el.setAttribute("title", words);
  });
  lent = null;
}

function drop() {
  undraw();
  unblank();
  watch?.disconnect();
  watch = null;
  owner = null;
  words = "";
  hovered = focused = false;
}

function take(el: HTMLElement) {
  drop();
  owner = el;
  words = el.getAttribute("title") ?? "";
  // The component set or dropped the title while the tooltip has it: its word stands.
  watch = new MutationObserver(() => {
    if (owner !== el) return;
    const now = el.getAttribute("title");
    if (!now) {
      // Dropped, or emptied: nothing to show and nothing to put back.
      blanked = false;
      write(() => lent && el.removeAttribute(lent));
      lent = null;
      return drop();
    }
    words = now;
    if (blanked) {
      write(() => el.setAttribute("title", ""));
      lend();
    }
    if (open()) draw();
  });
  watch.observe(el, { attributes: true, attributeFilter: ["title"] });
}

function endHover() {
  hovered = false;
  window.clearTimeout(timer);
  // Keyboard focus is still on it: the tooltip stays until focus leaves (WCAG 1.4.13).
  if (focused && owner?.matches(":focus-visible")) return unblank();
  drop();
}

export function installTooltip() {
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType === "touch") return;
    const el = titled(e.target);
    if (!el) return hovered ? endHover() : undefined;
    if (el !== owner) take(el);
    if (hovered) return;
    hovered = true;
    blank();
    if (!open()) timer = window.setTimeout(draw, WAIT);
  });
  document.addEventListener("pointerout", (e) => {
    if (hovered && !within(e.relatedTarget)) endHover();
  });
  document.addEventListener("focusin", (e) => {
    const at = e.target as Element;
    const el = at.matches(":focus-visible") && !pressing ? titled(at) : null;
    // The pointer's tooltip is not disturbed by focus that code or a press moved; a Tab to a titled control takes it.
    if (hovered && el !== owner && !(tabbed && el)) return;
    if (!el) return focused ? drop() : undefined;
    if (el !== owner) take(el);
    focused = true;
    draw();
  });
  document.addEventListener("focusout", () => {
    if (!focused) return;
    focused = false;
    if (!hovered) drop();
  });
  document.addEventListener("pointerdown", (e) => {
    tabbed = false;
    pressing = e.pointerType === "mouse";
    window.setTimeout(() => (pressing = false));
    undraw();
  });
  // Pressing a button, or typing in a field, is done with the tooltip: it would cover what is below. Arrowing
  // through radios or a select's options is not: each choice has words of its own to show.
  document.addEventListener("keydown", (e) => {
    tabbed = e.key === "Tab";
    if (["Escape", "Enter", " "].includes(e.key)) undraw();
  });
  document.addEventListener("input", (e) => {
    if ((e.target as Element).matches("textarea, input:not([type=radio], [type=checkbox], [type=range])")) undraw();
  });
  // A scroll moves the control, and the page scrolls by itself as it loads: the tooltip goes with it.
  document.addEventListener("scroll", place, { capture: true, passive: true });
  window.addEventListener("resize", place);
}
