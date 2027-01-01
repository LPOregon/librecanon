// The email fingerprint, the display-name rule and the role names (SPEC.md §10, Members and roles). Imported by the Worker,
// so no Svelte, no app state. The roster itself lives in D1 `members` / `member_roles`.

/**
 * A display name safe to keep, render and export (SPEC §10): 1 to 100 characters, no leading or trailing space, no `<` or `>`,
 * no control character (\p{C}), no line or paragraph separator (U+2028, U+2029), no line break.
 */
export const isStoredName = (s: unknown): s is string =>
  typeof s === "string" && s === s.trim() && /^[^\p{C}\u2028\u2029<>]{1,100}$/u.test(s);

/**
 * A name somebody may be given from now on: one safe to keep, and not an email address. v0.11.0 accepted an address, so a name already on the
 * record is held to `isStoredName` alone: a backup that holds one restores, with a warning, and the person can still sign in.
 */
export const isNewName = (s: unknown): s is string => isStoredName(s) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

export const ROLES = ["alternate", "nonvoting", "member", "chair"] as const;

/** What a role is called and what it permits, in words for a person (SPEC §10 role table): never the bare tokens, and nothing organization-specific. */
export const ROLE_WORDS: Record<(typeof ROLES)[number], { label: string; permits: string }> = {
  chair: {
    label: "Chair",
    permits: "Runs the committee: records what was considered and decided, publishes editions, and manages the people on this committee.",
  },
  member: { label: "Member", permits: "Proposes and amends wording, and is counted in a vote." },
  alternate: {
    label: "Alternate",
    permits: "Comments, and suggests wording for a member or the chair to file. Does not vote or propose.",
  },
  nonvoting: {
    label: "Non-voting",
    permits: "Comments, and suggests wording for a member or the chair to file. Does not vote or propose.",
  },
};

/** The words for a role token, or null for none or an unknown one. */
export const roleWords = (r: string | null | undefined) => (r != null && r in ROLE_WORDS ? ROLE_WORDS[r as keyof typeof ROLE_WORDS] : null);

/** An address as it is compared and fingerprinted: trimmed, with A to Z lower-cased and every other character as it is. */
export const foldAddress = (email: string): string => email.trim().replace(/[A-Z]+/g, (s) => s.toLowerCase());

/** HMAC-SHA-256 of the folded email (`foldAddress`) under the Worker's key, as 64 hex characters. */
export async function fingerprint(email: string, key: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(foldAddress(email)));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
