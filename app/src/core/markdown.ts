// Shared URL policy for Markdown links.
// Match URL parsing, which removes tabs and newlines and trims ASCII controls.
const normalize = (href: string | undefined) => (href ?? "").replace(/[\t\n\r]/g, "").replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "");
const http = /^https?:\/\//i;
const networkPath = (href: string) => /^[\\/]{2}/.test(href);
export function isExternalHref(href: string | undefined): boolean {
  const value = normalize(href);
  return networkPath(value) || http.test(value);
}

export function isSafeHref(href: string | undefined): boolean {
  const value = normalize(href);
  if (networkPath(value)) return false;
  if (http.test(value)) return true;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value);
}
