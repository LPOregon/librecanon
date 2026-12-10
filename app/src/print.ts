// Print stylesheet shared by the screens that print (Combined, Reports): chrome hidden, black on white.
export const PRINT_CSS = `@media print {
  ins { text-decoration: underline; }
  del { text-decoration: line-through; }
  .no-print, .easter-egg { display: none !important; }
  body, main, div, span, p, li, sup, del, ins { color: #000 !important; background: #fff !important; }
}`;

const cssString = (text: string) =>
  '"' + text.replace(/["\\\u0000-\u001f\u007f]/g, (c) => "\\" + c.codePointAt(0)!.toString(16) + " ") + '"';

/**
 * `@page` rules that put `top` and `bottom` text and "page x of y" in the margins of the named pages (an empty text leaves its box out).
 * Margin boxes cannot read CSS variables or tokens, so the 9pt size is written here, as `@page published-edition` does in ui.css.
 */
export const pageRules = (pages: string[], top: string, bottom: string): string =>
  pages
    .map(
      (name) =>
        `@page ${name} { margin: 20mm 15mm;${top ? ` @top-left { content: ${cssString(top)}; font-size: 9pt; }` : ""}${bottom ? ` @bottom-left { content: ${cssString(bottom)}; font-size: 9pt; }` : ""} @bottom-right { content: "page " counter(page) " of " counter(pages); font-size: 9pt; } }`,
    )
    .join("\n");

/** Installs `pageRules` for the life of the caller (return it from an `$effect`). */
export function installPageRules(pages: string[], top: string, bottom: string): () => void {
  const style = document.createElement("style");
  style.textContent = pageRules(pages, top, bottom);
  document.head.append(style);
  return () => style.remove();
}
