/** The keyboard in every floating menu (DESIGN §7): a `.menu` in a popover, or under a "More" summary. */
const ROWS = "a[href], button:not(:disabled), input:checked, summary";

const isOpen = (menu: HTMLElement) => (menu.popover !== null ? menu.matches(":popover-open") : !!menu.closest("details")?.open);

const openerOf = (menu: HTMLElement) =>
  menu.popover !== null
    ? document.querySelector<HTMLElement>(`[popovertarget="${menu.id}"]:not([popovertargetaction="hide"])`)
    : menu.closest("details")?.querySelector<HTMLElement>(":scope > summary");

/** The rows that can be seen: some menus draw a row for one width only. A sheet drawn inside a menu is not part of it. */
const rowsOf = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>(ROWS)].filter((row) => row.closest("dialog, .menu") === menu && row.getClientRects().length > 0);

/** The open menu a key belongs to: the one it was pressed in, or the one whose button it was pressed on. */
function menuFor(target: Element): HTMLElement | null {
  const id = target.getAttribute("popovertarget");
  const menu =
    target.closest<HTMLElement>("dialog, .menu") ??
    (id ? document.getElementById(id) : null) ??
    (target.matches("summary") ? target.parentElement!.querySelector<HTMLElement>(":scope > .menu") : null);
  return menu?.matches(".menu") && isOpen(menu) ? menu : null;
}

function close(menu: HTMLElement): void {
  const opener = openerOf(menu);
  if (menu.popover !== null) menu.hidePopover();
  else menu.closest("details")!.open = false;
  opener?.focus();
}

/** Arrows, Home and End move among the rows, so the page stays where it is; Escape closes and goes back to the button. Tab walks as ever. */
export function menuKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target as HTMLElement;
  const menu = menuFor(target);
  if (!menu) return;
  if (event.key === "Escape") {
    event.preventDefault();
    close(menu);
  } else {
    const rows = rowsOf(menu);
    const at = rows.indexOf(target);
    const last = rows.length - 1;
    const to = {
      ArrowDown: at < last ? at + 1 : 0,
      ArrowUp: at > 0 ? at - 1 : last,
      Home: 0,
      PageUp: 0,
      End: last,
      PageDown: last,
    }[event.key];
    if (to === undefined || (rows.length === 1 && target.matches("input"))) return; // a lone switch keeps its own arrows
    event.preventDefault();
    rows[to]?.focus();
  }
}

/** A menu opened from the keyboard is entered at its first row; one opened by a press leaves the focus on its button. */
export function menuOpened(event: Event): void {
  const el = event.target as HTMLElement;
  const menu = el.matches(".menu") ? el : el.matches("details") ? el.querySelector<HTMLElement>(":scope > .menu") : null;
  if (menu && isOpen(menu) && openerOf(menu)?.matches(":focus-visible")) rowsOf(menu)[0]?.focus();
}

/** A "More" the focus has left closes, as a popover does (Popover.svelte). */
export function menuLeft(event: FocusEvent): void {
  for (const more of document.querySelectorAll<HTMLDetailsElement>("details.more[open]:has(> .menu)"))
    if (!more.contains(event.target as Node)) more.open = false;
}
