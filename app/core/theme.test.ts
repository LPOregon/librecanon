import { describe, expect, it } from "vitest";
import { applyTheme, readTheme } from "./theme";

const root = () => {
  const attrs = new Map<string, string>();
  return { attrs, setAttribute: (k: string, v: string) => void attrs.set(k, v), removeAttribute: (k: string) => void attrs.delete(k) };
};
const throwing = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
  removeItem: () => {
    throw new Error("denied");
  },
};

describe("theme", () => {
  it("reads only light or dark, else system", () => {
    expect(readTheme({ getItem: () => "dark" })).toBe("dark");
    expect(readTheme({ getItem: () => "purple" })).toBe("system");
    expect(readTheme({ getItem: () => null })).toBe("system");
  });
  it("sets, persists and clears the attribute", () => {
    const r = root();
    const store = new Map<string, string>();
    const s = { setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    applyTheme("dark", r, s);
    expect(r.attrs.get("data-theme")).toBe("dark");
    expect(store.get("librecanon/theme")).toBe("dark");
    applyTheme("system", r, s);
    expect(r.attrs.has("data-theme")).toBe(false);
    expect(store.has("librecanon/theme")).toBe(false);
  });
  it("a throwing storage neither breaks reading nor applying", () => {
    const r = root();
    expect(readTheme(throwing)).toBe("system");
    applyTheme("light", r, throwing);
    expect(r.attrs.get("data-theme")).toBe("light");
  });
});
