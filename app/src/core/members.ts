// The members file and the email fingerprint (SPEC.md §10, Members and roles). Imported by the Worker,
// so no Svelte, no app state. A file that does not validate throws: the caller refuses, never guesses.
import { load } from "js-yaml";

/**
 * A display name safe to record, render and export (SPEC §10): 1 to 100 characters, no leading or trailing space, no `<` or `>`,
 * no control character (\p{C}), no line or paragraph separator (U+2028, U+2029), no line break.
 */
export const isSafeName = (s: unknown): s is string => typeof s === "string" && s === s.trim() && /^[^\p{C}\u2028\u2029<>]{1,100}$/u.test(s);

export const ROLES = ["alternate", "nonvoting", "member", "chair"] as const;
export type Member = { name: string; id: string; admin?: boolean; roles: Record<string, string> };

const SET_ID = /^[a-z0-9][a-z0-9-]*$/;
const HEX64 = /^[0-9a-f]{64}$/;
const only = (o: Record<string, unknown>, keys: string[], what: string): void => {
  const extra = Object.keys(o).find((k) => !keys.includes(k));
  if (extra !== undefined) throw new Error(`members.yml: unknown key "${extra}" in ${what}`);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** HMAC-SHA-256 of the lower-cased email under the Worker's key, as 64 hex characters. */
export async function fingerprint(email: string, key: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(email.trim().toLowerCase()));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Parse and validate members.yml. An empty file, or one with no admin, is invalid (SPEC.md §10). */
export function parseMembers(text: string): Member[] {
  let doc: unknown;
  try {
    doc = load(text);
  } catch {
    throw new Error("members.yml: not valid YAML");
  }
  if (!isObj(doc)) throw new Error("members.yml: must be a mapping");
  only(doc, ["v", "members"], "the file");
  if (doc["v"] !== 1) throw new Error("members.yml: v must be 1");
  if (!Array.isArray(doc["members"])) throw new Error("members.yml: members must be a list");
  const seen = new Set<string>();
  const out = (doc["members"] as unknown[]).map((m, i): Member => {
    if (!isObj(m)) throw new Error(`members.yml: entry ${i + 1} must be a mapping`);
    only(m, ["name", "id", "admin", "roles"], `entry ${i + 1}`);
    const { name, id, admin, roles } = m;
    if (!isSafeName(name)) throw new Error(`members.yml: entry ${i + 1} has an unusable name`);
    if (typeof id !== "string" || !HEX64.test(id) || seen.has(id)) throw new Error(`members.yml: entry ${i + 1} has a bad or repeated id`);
    seen.add(id);
    if (admin !== undefined && typeof admin !== "boolean") throw new Error(`members.yml: entry ${i + 1}: admin must be true or false`);
    if (!isObj(roles)) throw new Error(`members.yml: entry ${i + 1}: roles must be a mapping`);
    for (const [set, role] of Object.entries(roles)) {
      if (!SET_ID.test(set) || !(ROLES as readonly unknown[]).includes(role)) throw new Error(`members.yml: entry ${i + 1}: bad set or role`);
    }
    return { name, id, ...(admin ? { admin: true } : {}), roles: roles as Record<string, string> };
  });
  if (!out.some((m) => m.admin)) throw new Error("members.yml: at least one admin is required");
  return out;
}

/** The lookup the broker uses: reads the current file on every call (never cached) and matches by fingerprint. */
export function memberLookup(readFile: () => Promise<string>, key: string): (email: string) => Promise<Member | undefined> {
  return async (email) => {
    const members = parseMembers(await readFile());
    const id = await fingerprint(email, key);
    return members.find((m) => m.id === id);
  };
}
