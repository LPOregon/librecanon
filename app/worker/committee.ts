// POST /api/admin/committee-settings {set, expected, cycle?, convention?, committee_rules?} (SPEC §15; §20). An admin, or the chair of the set
// for `convention.date` and nothing else (the handler decides; everyone else is refused before anything about the set is read), asserted again
// in the batch. Changes only those three fields of `sets.config_json`, through the validator import and restore use, and only if the stored
// three still equal `expected`, the values the form was read with: a stale read is a 409.
import { cycleSlug } from "../core/admin";
import { validateSetConfig } from "../core/setConfig";
import type { D1Statement } from "./d1";
import { adminGuard, cycleTaken, endFounding, lost, problems } from "./admin";
import { auditRows } from "./auditLog";
import { refuse } from "./read";
import { SET_ID, bump, canon, commit, created, guard, isObj, readVersion, roleGuard, roleStill, type Ctx } from "./writeKit";

export const FIELDS = ["cycle", "convention", "committee_rules"] as const;
/** `held` with `patch` applied. A null in the patch removes the field (a convention or a committee rule is optional); the validator then judges what is left, so a required field cannot be cleared. */
export const mergeConfig = (held: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries({ ...held, ...patch }).filter(([k, v]) => !(v === null && k in patch)));

/**
 * Changes some fields of one set's `config_json` and nothing else: the stored `fields` must equal `expected` (the values the caller read; an absent
 * key is absent), the merged config must pass the shared validator, and the row must be unchanged at commit. `by.guard` is the caller's authority
 * asserted in the batch; `by.still` asks it again after a failed batch (403 when it is gone, 409 when someone else got there first).
 * Shared by committee settings and the chair's report order. When a field's value differs, `by.also` is written with the change, as is
 * `by.log` of those fields (SPEC §10); a save that changes none writes neither.
 */
export async function patchConfig(
  { db, now }: Ctx,
  set: string,
  fields: readonly string[],
  expected: Record<string, unknown>,
  patch: Record<string, unknown>,
  by: { guard: D1Statement; also?: D1Statement[]; log(changed: string[]): D1Statement[]; still(): Promise<boolean> },
): Promise<Response> {
  const read = (await db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>())?.config_json;
  if (read === undefined) return refuse(404, "not-found");
  const held = JSON.parse(read) as Record<string, unknown>;
  if (fields.some((k) => canon(held[k]) !== canon(expected[k]))) return refuse(409, "conflict");

  const merged = mergeConfig(held, patch);
  const checked = validateSetConfig(merged);
  if (!checked.config) return problems(400, "invalid-config", checked.errors);
  // The past-cycle view tells cycles apart by slug (SPEC §11): a label a past cycle already has is refused, and so is any change while filed proposals sit under the held cycle: New term moves on.
  if (patch["cycle"] !== undefined && cycleSlug(String(checked.config.cycle)) !== cycleSlug(String(held["cycle"]))) {
    const used = (
      await db.prepare("SELECT DISTINCT cycle FROM proposals WHERE set_id = ? AND number IS NOT NULL").bind(set).all<{ cycle: string }>()
    ).results;
    if (
      cycleTaken(
        held["cycle"],
        checked.config.cycle,
        used.map((r) => r.cycle),
      )
    )
      return refuse(409, "cycle-used");
  }

  const changed = fields.filter((k) => canon(held[k]) !== canon(merged[k]));
  const done = await commit(db, [
    by.guard,
    guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ?)", set, read),
    db.prepare("UPDATE sets SET config_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(merged), now, set),
    ...(changed.length ? [...(by.also ?? []), ...by.log(changed)] : []),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) return (await by.still()) ? refuse(409, "conflict") : refuse(403, "forbidden");
  return created({
    config: Object.fromEntries(fields.filter((k) => merged[k] !== undefined).map((k) => [k, merged[k]])),
    dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null,
  });
}

/** Both conventions exist and differ at most in their date: what a chair may send, so they cannot rename, add or clear the meeting. */
const dateOnly = (held: unknown, next: unknown): boolean =>
  isObj(held) && isObj(next) && canon({ ...held, date: undefined }) === canon({ ...next, date: undefined });

export async function committeeSettings(ctx: Ctx): Promise<Response> {
  const { db, member, body } = ctx;
  const { set, expected } = body;
  // Before anything about the set is read: another set's chair learns nothing, not even that it exists.
  if (!member.admin && !(typeof set === "string" && member.roles[set] === "chair")) return refuse(403, "forbidden");
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !isObj(expected) ||
    Object.keys(expected).some((k) => !(FIELDS as readonly string[]).includes(k))
  )
    return refuse(400, "bad-request");
  const sent = FIELDS.filter((k) => body[k] !== undefined);
  if (!sent.length) return refuse(400, "bad-request");
  if (!member.admin && (sent.join() !== "convention" || !dateOnly(expected["convention"], body["convention"])))
    return refuse(403, "forbidden");
  const log = (changed: string[]) => auditRows(db, ctx.now, member.fingerprint, "committee-settings", { set, detail: changed.join(", ") });
  return patchConfig(
    ctx,
    set,
    FIELDS,
    expected,
    Object.fromEntries(sent.map((k) => [k, body[k]])),
    member.admin
      ? {
          guard: adminGuard(db, member.fingerprint),
          also: [endFounding(db, set)],
          log,
          still: async () => (await lost(db, member.fingerprint)).status === 409,
        }
      : // No endFounding: a founding grant ends on an admin's change, not on the chair's own.
        {
          guard: roleGuard(db, member.fingerprint, set, ["chair"]),
          log,
          still: () => roleStill(db, member.fingerprint, set, ["chair"]),
        },
  );
}
