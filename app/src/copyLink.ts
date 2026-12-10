/** Put `url` on the clipboard; false when the browser refuses (no permission, or not a secure page), so the caller can show the link to copy by hand. */
export async function copyLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}
