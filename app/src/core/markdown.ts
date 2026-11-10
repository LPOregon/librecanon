// Markdown link helpers (framework-neutral): used by Markdown.tsx now and by
// Markdown.svelte after the port. SPEC.md §20: unsafe schemes render as text.
export function isExternalHref(href: string | undefined): boolean {
  return /^https?:\/\//i.test(href ?? "");
}

export function isSafeHref(href: string | undefined): boolean {
  if (!href) return true;
  if (isExternalHref(href)) return true;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href);
}
