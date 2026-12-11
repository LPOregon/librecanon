import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { fingerprint } from "../core/members";
import { memberSql } from "../core/memberSql";
import { SetupError, type Cf } from "./cf";
import { query } from "./database";
import { putSecret, secretNames } from "./workers";

// FINGERPRINT_KEY and the first admin (SPEC.md §10, §20). The key is put as a Worker secret and shown once; an address is only ever turned into
// its fingerprint here, in memory.

const KEY = /^\S{16,}$/; // a stored key may be hand-made; the roster check is what proves it right

export type KeyOptions = {
  /** The first admin's name. Without it an instance that already has its key is left as it is. */
  adminName?: string;
  /** Asked only when needed: MEMBER_EMAIL, else a prompt with echo off. */
  email: () => Promise<string> | string;
  newAdmin?: boolean;
  restoreFrom?: string;
  env: NodeJS.ProcessEnv;
  /** Called with a new key as soon as it is set: if a later call fails there is no other copy. */
  show?: (key: string) => void;
};

/** Sets FINGERPRINT_KEY once and adds the first admin. `shown` is the new key (also given to `show`); `inPlace` means nothing was done. */
export async function ensureKey(c: Cf, script: string, dbId: string, o: KeyOptions): Promise<{ shown?: string; inPlace: boolean }> {
  const existing = (await secretNames(c, script)).has("FINGERPRINT_KEY");
  if (existing && !o.adminName && !o.restoreFrom) return { inPlace: true };
  if (!o.adminName) throw new SetupError("give --admin-name (the first admin's name)");
  let key: string;
  if (existing || o.restoreFrom) {
    key = o.env["FINGERPRINT_KEY"] ?? "";
    if (!key)
      throw new SetupError(
        existing
          ? "this instance already has a FINGERPRINT_KEY, which this command never replaces (a new key would mean adding every member again); set FINGERPRINT_KEY to your stored copy to add the admin"
          : "--restore-key installs your stored key: set FINGERPRINT_KEY to it",
      );
    if (!KEY.test(key)) throw new SetupError("FINGERPRINT_KEY must be at least 16 characters with no spaces: check your stored copy");
  } else if (o.env["FINGERPRINT_KEY"]) {
    // Neither used silently (two instances must not share a key by accident) nor ignored (a backup would not restore).
    throw new SetupError(
      "FINGERPRINT_KEY is set but this instance has none: to restore a backup here, add --restore-key BACKUP; for a new instance, unset it",
    );
  } else key = randomBytes(32).toString("hex");
  const email = ((await o.email()) ?? "").trim();
  if (!email) throw new SetupError("an email address is needed for the first admin");
  const print = await fingerprint(email, key);
  if (o.restoreFrom) {
    // The check restore itself applies (the caller is an admin in the archive), made while a typo can still be corrected.
    let admins: Set<string>;
    try {
      const raw = readFileSync(o.restoreFrom);
      const backup = JSON.parse((raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw).toString("utf8"));
      admins = new Set(backup.members.filter((m: { admin: number }) => m.admin === 1).map((m: { fingerprint: string }) => m.fingerprint));
    } catch {
      throw new SetupError("cannot read the backup: choose a complete .json.gz or .json file");
    }
    if (!admins.has(print))
      throw new SetupError("this FINGERPRINT_KEY and address match no admin in that backup: wrong key, address or file?");
  }
  if (existing && !o.newAdmin) {
    // The Worker's key cannot be read back, so a wrong stored copy is only visible against the roster it already made.
    const known = new Set((await query(c, dbId, "SELECT fingerprint FROM members")).map((r) => r.fingerprint));
    if (known.size && !known.has(print))
      throw new SetupError(
        "this FINGERPRINT_KEY and address match no member: wrong key or address? (add --new-admin only if this person really is not on the roster and the key is right)",
      );
  }
  let sql: string;
  try {
    sql = (await memberSql({ email, name: o.adminName, key, admin: true })).sql;
  } catch (e) {
    throw new SetupError(`the first admin cannot be added: ${(e as Error).message}`); // memberSql never repeats the address or key
  }
  if (!existing && !o.restoreFrom) {
    await putSecret(c, script, "FINGERPRINT_KEY", key);
    o.show?.(key);
  }
  await query(c, dbId, sql);
  if (!existing && o.restoreFrom) await putSecret(c, script, "FINGERPRINT_KEY", key); // last: the operator already holds it, and a failed admin insert then leaves a new instance
  return existing || o.restoreFrom ? { inPlace: false } : { shown: key, inPlace: false };
}
