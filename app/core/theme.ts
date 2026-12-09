// Theme choice: "system" removes `data-theme` so the OS preference decides (tokens.css). Storage may throw (private window); the choice then lasts for the page only.
export type Theme = "system" | "light" | "dark";
export const THEME_KEY = "librecanon/theme";

/** `localStorage`, or a do-nothing stand-in when the browser blocks it (even reading the property can throw). */
export function safeStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  try {
    return localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  }
}

export function readTheme(storage: Pick<Storage, "getItem">): Theme {
  try {
    const v = storage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function applyTheme(
  theme: Theme,
  root: Pick<HTMLElement, "setAttribute" | "removeAttribute">,
  storage: Pick<Storage, "setItem" | "removeItem">,
): void {
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  try {
    if (theme === "system") storage.removeItem(THEME_KEY);
    else storage.setItem(THEME_KEY, theme);
  } catch {
    /* not persisted */
  }
}
