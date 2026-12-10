/**
 * Bring a card into view and mark it until focus leaves it. Focus alone drew nothing after a mouse click (no :focus-visible), and a card
 * already on screen does not scroll, so "View saved suggestion" looked like a no-op (cleo.md #3).
 */
export function showCard(id: string): boolean {
  const card = document.getElementById(id);
  if (!card) return false;
  card.scrollIntoView({ block: "center" });
  card.setAttribute("data-shown", "");
  card.addEventListener("focusout", () => card.removeAttribute("data-shown"), { once: true });
  card.focus({ preventScroll: true });
  return true;
}
