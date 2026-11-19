// The email fingerprint, the display-name rule and the role names (SPEC.md §10, Members and roles). Imported by the Worker,
// so no Svelte, no app state. The roster itself lives in D1 `members` / `member_roles`.

/**
 * A display name safe to record, render and export (SPEC §10): 1 to 100 characters, no leading or trailing space, no `<` or `>`,
 * no control character (\p{C}), no line or paragraph separator (U+2028, U+2029), no line break.
 */
export const isSafeName = (s: unknown): s is string => typeof s === "string" && s === s.trim() && /^[^\p{C}\u2028\u2029<>]{1,100}$/u.test(s);

export const ROLES = ["alternate", "nonvoting", "member", "chair"] as const;

/** HMAC-SHA-256 of the lower-cased email under the Worker's key, as 64 hex characters. */
export async function fingerprint(email: string, key: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(email.trim().toLowerCase()));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
