// Committee access: passphrase decrypt, token storage, expiry, generation check (SPEC.md §10).
// Task 3 owns auth storage; the token only ever leaves via init.headers (Task 2's apiFetch)
// and is never logged or rendered.
import { apiFetch } from "./api";

export type AccessFile = {
  v?: number; kdf: string; iter: number; salt: string; iv: string; ct: string; cycle: string; expires: string;
};

export type AccessMode = "passphrase" | "personal-token";

export type AccessProvider = {
  mode: AccessMode;
  token(): string;
  name(): string;
  forget(): void;
};

export const ACCESS_CHANGED_MSG = "Committee access changed — join again";
export const JOIN_COPY =
  "Your name, proposals and comments are public and permanent. " +
  "Comments can be removed on request by an admin; names in the change history cannot.";
const b64 = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const hex = (b: ArrayBuffer): string => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Decrypt the bot token. Rejects on a wrong passphrase or unexpected file params. */
export async function decryptAccess(passphrase: string, file: AccessFile): Promise<string> {
  const v = file.v ?? 1;
  if (v !== 1 || file.kdf !== "PBKDF2-SHA256" || file.iter !== 600000) {
    throw new Error("unsupported access file");
  }
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: b64(file.salt), iterations: 600000, hash: "SHA-256" },
    await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]),
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(file.iv) }, key, b64(file.ct));
  return new TextDecoder().decode(pt);
}

/** SHA-256 fingerprint of the access file's ct (generation check). */
export async function ctFingerprint(ct: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", b64(ct)));
}

export function expiryState(expires: string, now: number = Date.now()): "ok" | "warn" | "expired" {
  const today = new Date(now).toISOString().slice(0, 10);
  if (today > expires) return "expired";
  if (Date.parse(expires) - now <= 14 * 86400_000) return "warn";
  return "ok";
}

export function expiryMessage(expires: string): string {
  return `Committee access ends ${expires}`;
}

// --- storage: localStorage when remembered, otherwise module memory ---

type Stored = { mode: AccessMode; name: string; token: string; fp: string; expires: string };
const memory = new Map<string, Stored>();
// ponytail: pre-rename key kept so saved logins survive; rename with fallback reads if it ever changes.
const keyOf = (set: string): string => `bylaws-broker/access/${set}`;

function readLocal(set: string): Stored | null {
  try {
    const raw = localStorage.getItem(keyOf(set));
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

export function loadAccess(set: string): Stored | null {
  const s = readLocal(set) ?? memory.get(set) ?? null;
  // Expired credentials are unusable: joining and saving end at expiry, viewing continues.
  if (s && expiryState(s.expires) === "expired") { forgetAccess(set); return null; }
  return s;
}

export function saveAccess(set: string, data: Stored, remember: boolean): void {
  if (remember) {
    try {
      localStorage.setItem(keyOf(set), JSON.stringify(data));
      memory.delete(set);
    } catch {
      memory.set(set, data);
    }
  } else {
    try {
      localStorage.removeItem(keyOf(set));
    } catch {
      /* no localStorage (tests/SSR): memory only */
    }
    memory.set(set, data);
  }
}

export function forgetAccess(set: string): void {
  memory.delete(set);
  try {
    localStorage.removeItem(keyOf(set));
  } catch {
    /* ignore */
  }
}

/** Discard cached credentials on a 401; viewing is unaffected. Returns true when discarded. */
export function discardOn401(set: string, status: number): boolean {
  if (status !== 401) return false;
  forgetAccess(set);
  return true;
}

export function getAccess(set: string): AccessProvider | null {
  const s = loadAccess(set);
  if (!s) return null;
  return {
    mode: s.mode,
    token: () => loadAccess(set)?.token ?? (() => { throw new Error(ACCESS_CHANGED_MSG); })(),
    name: () => loadAccess(set)?.name ?? "",
    forget: () => forgetAccess(set),
  };
}

// --- join ---

/** Fetch the published access file (public repo: no token needed). SPEC.md §11: with no access file, Join shows "No committee is active". */
export async function loadAccessFile(set: string, fetchImpl: typeof fetch = fetch): Promise<AccessFile> {
  const res = await apiFetch(`/contents/access/${set}.json`, { cache: "no-store" }, fetchImpl);
  if (!res.ok) throw new Error("No committee is active.");
  const body = (await res.json()) as { content?: string };
  if (typeof body.content !== "string") throw new Error("No committee is active.");
  return JSON.parse(atob(body.content.replace(/\n/g, ""))) as AccessFile;
}

async function validatePush(token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let res: Response;
  try {
    res = await apiFetch("", { headers: { authorization: `Bearer ${token}` } }, fetchImpl);
  } catch {
    throw new Error("Could not reach GitHub. Check your connection and try again.");
  }
  if (res.status === 401) throw new Error(ACCESS_CHANGED_MSG);
  if (!res.ok) throw new Error("GitHub rejected the credentials. Ask the admin for help.");
  const repo = (await res.json()) as { permissions?: { push?: boolean } };
  if (!repo.permissions?.push) throw new Error("GitHub rejected the credentials. Ask the admin for help.");
}

async function join(
  set: string, mode: AccessMode, name: string, token: string, remember: boolean, fetchImpl?: typeof fetch, file?: AccessFile,
): Promise<AccessProvider> {
  const accessFile = file ?? (await loadAccessFile(set, fetchImpl));
  if (expiryState(accessFile.expires) === "expired") throw new Error(expiryMessage(accessFile.expires));
  await validatePush(token, fetchImpl);
  saveAccess(set, { mode, name, token, fp: await ctFingerprint(accessFile.ct), expires: accessFile.expires }, remember);
  const provider = getAccess(set);
  if (!provider) throw new Error(ACCESS_CHANGED_MSG);
  return provider;
}

export async function joinWithPassphrase(
  set: string, name: string, passphrase: string, remember: boolean, fetchImpl?: typeof fetch,
): Promise<AccessProvider> {
  const file = await loadAccessFile(set, fetchImpl);
  let token: string;
  try {
    token = await decryptAccess(passphrase, file);
  } catch (e) {
    if (e instanceof Error && (e.message === "unsupported access file" || e.message.startsWith("Committee access"))) {
      throw e;
    }
    throw new Error("Wrong passphrase. Check with the admin and try again.");
  }
  return join(set, "passphrase", name, token, remember, fetchImpl, file);
}

/** Personal-token mode: no decrypt, no name markers written — the account is the evidence. */
export async function joinWithToken(
  set: string, name: string, token: string, remember: boolean, fetchImpl?: typeof fetch,
): Promise<AccessProvider> {
  return join(set, "personal-token", name, token.trim(), remember, fetchImpl);
}

/**
 * Generation check: refetch the access file (no cache) on load and regained
 * focus; on fingerprint mismatch discard the token and route to Join.
 * Returns true when the cached credentials are still valid.
 */
export async function checkGeneration(set: string, fetchImpl?: typeof fetch): Promise<boolean> {
  const cached = loadAccess(set);
  if (!cached) return false;
  let file: AccessFile;
  try {
    file = await loadAccessFile(set, fetchImpl);
  } catch {
    return true; // offline: keep viewing; a later 401 still discards
  }
  if (expiryState(file.expires) === "expired") { forgetAccess(set); return false; }
  if ((await ctFingerprint(file.ct)) !== cached.fp) {
    forgetAccess(set);
    return false;
  }
  return true;
}

/** Session flag so Join can name the rotation after Shell routes there. */
export const ACCESS_CHANGED_KEY = "bylaws-broker/access-changed";

/** Run the generation check over every joined set; `onChanged` gets each rotated one. */
export async function checkGenerations(
  sets: string[],
  onChanged: (set: string) => void,
  fetchImpl?: typeof fetch,
): Promise<void> {
  for (const set of sets) {
    if (loadAccess(set) && !(await checkGeneration(set, fetchImpl))) onChanged(set);
  }
}
