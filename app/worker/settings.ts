// POST /api/admin/settings (SPEC.md §7, §15 Instance configuration and Visibility): the instance's one settings row. Admin only (a route
// flag in write.ts). Every field sent is validated before anything is written (core/instanceSettings, shared with restore and the snapshot);
// the update is ONE statement that also moves data_version (the edge cache keys on it), guarded by the caller still being an admin.
// A field not sent keeps its value.
import { branding, minorityRule, organization, wrongField } from "../core/instanceSettings";
import { adminGuard, lost, problems } from "./admin";
import { refuse } from "./read";
import { commit, created, guard, type Ctx } from "./writeKit";

/** Least to most open. Opening can be undone, the exposure cannot: what was public may already be mirrored or cached (SPEC §15). */
const VISIBILITY = ["private", "redacted", "public"] as const;
const rank = (v: unknown) => VISIBILITY.indexOf(v as (typeof VISIBILITY)[number]);
const SETTINGS = ["visibility", "easter_eggs", "organization_json", "branding_json", "minority_report_json"] as const;
const COLUMNS = "visibility, easter_eggs, organization_json, branding_json, minority_report_json, data_version";
const parse = (text: unknown, fallback: unknown) => {
  try {
    return JSON.parse(String(text));
  } catch {
    return fallback;
  }
};
/** The stored settings as the readers are served them: the same validators, so they show the stored values and no more. */
const served = (r: Record<string, unknown>) => ({
  visibility: r["visibility"],
  easterEggs: r["easter_eggs"] === 1,
  organization: organization(parse(r["organization_json"], {})) ?? {},
  branding: branding(parse(r["branding_json"], {})) ?? {},
  minorityReport: minorityRule(parse(r["minority_report_json"], null)) ?? null,
});
/** A value as text with every object's fields in one order, so two that say the same are the same text. */
const stable = (v: unknown) =>
  JSON.stringify(v, (_, x: unknown) =>
    typeof x === "object" && x !== null && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );

export async function settings(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const sets: string[] = [];
  const params: unknown[] = [];
  const set = (column: string, value: unknown) => (sets.push(`${column} = ?`), params.push(value));
  const wrong = (field: string) => problems(400, "invalid-settings", [`${field} is not valid`]);

  const target = body["visibility"];
  if (target !== undefined) {
    if (rank(target) < 0) return wrong("visibility");
    set("visibility", target);
  }
  if (body["confirmOpen"] !== undefined && (typeof body["confirmOpen"] !== "boolean" || target === undefined)) return wrong("confirmOpen");
  if (body["easterEggs"] !== undefined) {
    if (typeof body["easterEggs"] !== "boolean") return wrong("easterEggs");
    set("easter_eggs", body["easterEggs"] ? 1 : 0);
  }
  const objects = [
    ["organization", organization, "organization_json"],
    ["branding", branding, "branding_json"],
    ["minorityReport", minorityRule, "minority_report_json"],
  ] as const;
  for (const [key, check, column] of objects) {
    if (body[key] === undefined) continue;
    const ok = check(body[key]);
    if (ok === undefined) return wrong(wrongField(key, body[key]));
    set(column, JSON.stringify(ok));
  }
  if (sets.length === 0) return wrong("body");

  // Making the instance more open needs the admin's explicit word, and the transaction holds the request to the visibility the word was
  // given against (SPEC §15). Closing, or leaving it as it is, needs nothing.
  const guards = [adminGuard(db, member.fingerprint)];
  // The form says which values it was filled from: a save over settings that changed since is refused, through the write.
  if (body["shown"] !== undefined) {
    const held = await db.prepare(`SELECT ${COLUMNS} FROM instance_settings WHERE id = 1`).first<Record<string, unknown>>();
    if (!held) return refuse(409, "settings-changed");
    const stored = served(held);
    if (stable(body["shown"]) !== stable(stored)) {
      // Sent again after a lost answer: what it asks for is already so, and nothing is written.
      const asked = {
        ...(target !== undefined && { visibility: target }),
        ...(body["easterEggs"] !== undefined && { easterEggs: body["easterEggs"] }),
        ...Object.fromEntries(objects.flatMap(([key, check]) => (body[key] === undefined ? [] : [[key, check(body[key])]]))),
      };
      if (stable({ ...stored, ...asked }) !== stable(stored)) return refuse(409, "settings-changed");
      return created({ settings: stored, dataVersion: held["data_version"] ?? null });
    }
    // The settings themselves, not `data_version`: a comment posted at the same moment changes nothing here.
    for (const column of SETTINGS)
      guards.push(guard(db, `(SELECT ${column} FROM instance_settings WHERE id = 1) IS ?`, held[column] ?? null));
  }
  let closingToPrivate = false;
  if (target !== undefined) {
    const current = (
      (await db.batch([db.prepare("SELECT visibility FROM instance_settings WHERE id = 1")])) as Array<{
        results: Array<Record<string, unknown>>;
      }>
    )[0]?.results[0]?.["visibility"];
    if (rank(current) < 0) throw new Error("instance_settings row is missing");
    if (rank(target) > rank(current) && body["confirmOpen"] !== true) return refuse(409, "confirm-required");
    guards.push(guard(db, "(SELECT visibility FROM instance_settings WHERE id = 1) = ?", current));
    closingToPrivate = target === "private" && current !== "private";
  }
  const done = await commit(db, [
    ...guards,
    db
      .prepare(`UPDATE instance_settings SET ${sets.join(", ")}, data_version = data_version + 1, updated_at = ? WHERE id = 1`)
      .bind(...params, now),
    // Consent given on an open instance did not cover sending private unpublished work out of Cloudflare (SPEC §15, §20).
    ...(closingToPrivate ? [db.prepare("UPDATE review_settings SET enabled = 0, confirmed_host = NULL WHERE id = 1")] : []),
    db.prepare(`SELECT ${COLUMNS} FROM instance_settings WHERE id = 1`),
  ]);
  if (done.conflict) return lost(db, member.fingerprint);
  const r = done.results[done.results.length - 1]?.results?.[0] ?? {};
  return created({ settings: served(r), dataVersion: r["data_version"] ?? null });
}
