// The committee's report endpoints (SPEC §5, §10, §20; #10): the package's consideration order, and signing a minority report.
import { minorityRule } from "../src/core/instanceSettings";
import { patchConfig } from "./committee";
import { refuse } from "./read";
import { MAY, SET_ID, bump, commit, created, guard, isObj, mayDo, readVersion, roleGuard, roleStill, type Ctx } from "./writeKit";

/** The caller is an admin or holds the chair of `set`, as a condition the batch asserts and a failed batch asks again. */
const mayOrder = (print: string, set: string): [string, unknown[]] => ["(EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1) OR EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role = 'chair'))", [print, print, set]];

/** POST /api/report-order {set, expected, order}: the chair of the set (or an admin) sets `report_order` in the set's config, and nothing else (SPEC §5). */
export async function reportOrder(ctx: Ctx): Promise<Response> {
  const { db, member, body } = ctx;
  const { set, expected, order } = body;
  if (typeof set !== "string" || !SET_ID.test(set)) return refuse(400, "bad-request");
  // Before anything about the set is read: another set's chair learns nothing, not even that it exists.
  if (!member.admin && member.roles[set] !== "chair") return refuse(403, "forbidden");
  const ids = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (!ids(order) || new Set(order).size !== order.length || !(expected === null || ids(expected))) return refuse(400, "bad-request");
  const [sql, params] = mayOrder(member.fingerprint, set);
  return patchConfig(ctx, set, ["report_order"], { report_order: expected ?? undefined }, { report_order: order }, {
    guard: guard(db, sql, ...params),
    still: async () => (await db.prepare(`SELECT CASE WHEN ${sql} THEN 1 ELSE 0 END AS ok`).bind(...params).first<{ ok: number }>())?.ok === 1,
  });
}

type Row = Record<string, unknown>;

/**
 * POST /api/proposal/<n>/minority-report {set, action: "sign" | "unsign" | "remove", id?} (SPEC §5, §10, §20). A member or chair signs and unsigns for
 * themselves only: the signer is the verified caller, never a name in the request. The chair removes a signer by roster id (`remove`). Allowed after the
 * text is locked; `sign` is refused where the effective rule (the set's over the instance's) bars minority reports. Signatures are rows of
 * `minority_signers`, not a rewrite of a revision.
 */
export async function minorityReport({ db, member, body, now }: Ctx, params: string[]): Promise<Response> {
  const { set, action, id } = body;
  if (typeof set !== "string" || !SET_ID.test(set) || (action !== "sign" && action !== "unsign" && action !== "remove")) return refuse(400, "bad-request");
  if (action === "remove" ? !(typeof id === "number" && Number.isSafeInteger(id) && id >= 1) : id !== undefined) return refuse(400, "bad-request");
  // Before anything about the proposal is read: someone with no part in this set learns nothing about it.
  const roles: readonly string[] = action === "remove" ? ["chair"] : MAY.propose;
  if (action === "remove" ? member.roles[set] !== "chair" : !mayDo(member, set, "propose")) return refuse(403, "forbidden");

  const number = Number(params[0]);
  const [proposalRows, configRows, instanceRows, signedRows, targetRows] = (await db.batch([
    db.prepare("SELECT p.id, p.state, r.minority_report_json IS NOT NULL AS carries FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.number = ?").bind(set, number),
    db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set),
    db.prepare("SELECT minority_report_json FROM instance_settings WHERE id = 1"),
    db.prepare("SELECT fingerprint FROM minority_signers WHERE set_id = ? AND proposal_id = (SELECT id FROM proposals WHERE set_id = ? AND number = ?)").bind(set, set, number),
    db.prepare("SELECT fingerprint FROM members WHERE id = ?").bind(typeof id === "number" ? id : 0),
  ])) as Array<{ results: Row[] }>;
  const proposal = proposalRows?.results[0];
  if (!proposal) return refuse(404, "not-found");
  if (proposal["carries"] !== 1) return refuse(409, "not-minority-report");
  const proposalId = String(proposal["id"]);

  const configJson = String(configRows?.results[0]?.["config_json"]);
  const instanceJson = String(instanceRows?.results[0]?.["minority_report_json"]);
  const own = (JSON.parse(configJson) as { minority_report?: { allowed?: unknown } }).minority_report?.allowed;
  const allowed = typeof own === "boolean" ? own : (minorityRule(JSON.parse(instanceJson))?.allowed ?? true);

  let print = member.fingerprint;
  if (action === "remove") {
    const target = targetRows?.results[0];
    if (!target) return refuse(404, "not-found");
    print = String(target["fingerprint"]);
  }
  const signed = (signedRows?.results ?? []).some((r) => r["fingerprint"] === print);
  if (action === "sign" ? signed : !signed) return created({ dataVersion: null }); // already so: nothing to write
  if (action === "sign") {
    if (!allowed) return refuse(409, "not-permitted");
    if (proposal["state"] !== "open") return refuse(409, "not-open");
  }

  const done = await commit(db, [
    roleGuard(db, member.fingerprint, set, roles),
    // What was read, still as read: the proposal (open, and still a minority report), and the rules that decided `allowed`.
    guard(db, "EXISTS (SELECT 1 FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.id = ? AND r.minority_report_json IS NOT NULL AND (? = 'remove' OR ? = 'unsign' OR p.state = 'open'))", set, proposalId, action, action),
    ...(action === "sign" ? [guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ? AND config_json = ?) AND (SELECT minority_report_json FROM instance_settings WHERE id = 1) = ?", set, configJson, instanceJson)] : []),
    action === "sign"
      ? db.prepare("INSERT OR IGNORE INTO minority_signers (set_id, proposal_id, fingerprint, name, created_at) VALUES (?, ?, ?, ?, ?)").bind(set, proposalId, print, member.name, now)
      : db.prepare("DELETE FROM minority_signers WHERE set_id = ? AND proposal_id = ? AND fingerprint = ?").bind(set, proposalId, print),
    bump(db, now),
    readVersion(db),
  ]);
  if (done.conflict) return (await roleStill(db, member.fingerprint, set, roles)) ? refuse(409, "conflict") : refuse(403, "forbidden");
  return created({ dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"] ?? null });
}
