// Markdown link helpers (framework-neutral): the single URL policy used by Markdown.svelte.
// SPEC.md §20: unsafe schemes render as text.
// NOTE: protocol-relative URLs (//host/path) are treated as relative links
// and render without noopener by design; widening this must stay deliberate.
export function isExternalHref(href: string | undefined): boolean {
  return /^https?:\/\//i.test(href ?? "");
}

export function isSafeHref(href: string | undefined): boolean {
  if (!href) return true;
  // WHATWG URL parsing strips ASCII tabs/newlines and trims surrounding
  // whitespace before scheme dispatch; match that so obfuscated schemes fail.
  const normalized = href.replace(/[\t\n\r]/g, "").trim();
  if (isExternalHref(normalized)) return true;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized);
}
