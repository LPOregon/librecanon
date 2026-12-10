import { afterEach, expect, it, vi } from "vitest";
import { showCard } from "./showCard";

afterEach(() => vi.unstubAllGlobals());

it("scrolls to the card, marks it, focuses it, and drops the mark when focus leaves", () => {
  const attrs = new Set<string>();
  let leave: (() => void) | undefined;
  const card = {
    scrollIntoView: vi.fn(),
    focus: vi.fn(),
    setAttribute: (name: string) => attrs.add(name),
    removeAttribute: (name: string) => attrs.delete(name),
    addEventListener: (type: string, fn: () => void) => type === "focusout" && (leave = fn),
  };
  vi.stubGlobal("document", { getElementById: (id: string) => (id === "wording-1" ? card : null) });
  expect(showCard("wording-2")).toBe(false);
  expect(showCard("wording-1")).toBe(true);
  expect(card.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  expect(card.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(attrs.has("data-shown")).toBe(true);
  leave?.();
  expect(attrs.has("data-shown")).toBe(false);
});
