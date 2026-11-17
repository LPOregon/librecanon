/** SHA-256 of the UTF-8 text as lowercase hex: the form of `documents.sha` and a revision's `baseSha` (SPEC §7). */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
