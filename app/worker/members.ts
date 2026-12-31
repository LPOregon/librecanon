// POST /api/members {action, ...} (SPEC.md §10, Members and roles; §20): the roster and the Access sign-in list that follows it.
// Who may do what: an admin anything; a chair, for their own set, add / remove / re-role / rename people as alternate, non-voting or member
// (never the chair role, the admin flag, another set, or another chair). A new person is named by email, which is fingerprinted and
// then dropped: no address is stored or logged, and none is returned except by `reveal` (below); a person already on the roster is named by that
// email or by the roster's `id` (GET /api/members, read.ts), the only handle the browser holds. The write is one db.batch, guards first (the caller's authority and what was
// read are re-asserted inside it). The Access policy is changed in the order that can only leave an address too many:
//   add    → policy first, then the tables;   remove → tables first, then the policy;   both then tidy the list (bounded, below).
// An admin may also invite a founding chair (`add` with `founding`, no set): a grant to import one new set (admin.ts). A pending grant keeps
// a person with no role and no admin flag on the list.
// `re-address` gives a person already on the roster a new address (the row, its id, roles and history stay): the new address goes onto the policy,
// one batch moves the tables, then the old address comes off. `reveal` returns the address on the policy that is that person's, to whoever may
// re-address them, read from the policy for that one request and never from D1 (SPEC §10, §20).
import { isCycleTermId } from "../core/newTerm";
import { ROLES, foldAddress, isSafeName } from "../core/members";
import { adminGuard } from "./admin";
import { auditRows } from "./auditLog";
import { AccessError, type AccessClient } from "./access";
import type { D1, D1Statement } from "./d1";
import { refuse } from "./read";
import { clearDrift, markDrift, markDriftStatement, withLease, type DriftStep } from "./signInState";
import { SET_ID, adminOrChair, bump, adminOrAnyChair, clockOf, commit, created, guard, holds, readVersion, type Ctx } from "./writeKit";

// No space, quote, bracket or control or invisible character (\p{C}: NUL, zero-width space, soft hyphen), so a lookalike address cannot pass.
const EMAIL = /^[^\s@<>"',;:\\()[\]\p{C}]+@[^\s@<>"',;:\\()[\]\p{C}]+\.[^\s@<>"',;:\\()[\]\p{C}]+$/u;
/** The founding right on a set ends when its holder stops chairing it (SPEC §10): it does not come back if they are made chair again. */
const endUnchaired = (db: D1, set: string) =>
  db
    .prepare(
      "UPDATE members SET founding = NULL WHERE founding = ?1 AND fingerprint NOT IN (SELECT fingerprint FROM member_roles WHERE set_id = ?1 AND role = 'chair')",
    )
    .bind(set);

const FIELDS: Record<string, readonly string[]> = {
  add: ["email", "name", "set", "role", "admin", "founding"],
  remove: ["email", "id", "set"],
  "set-role": ["email", "id", "set", "role"],
  "set-admin": ["email", "id", "admin"],
  rename: ["id", "name"],
  "re-address": ["id", "email"],
  reveal: ["id"],
  tidy: ["confirm"],
  "clear-set": ["set", "expectedDataVersion", "transition"],
  unmatched: ["set"],
};

/** Every column that holds a person's fingerprint outside `members` and `member_roles` (schema.sql); a re-address moves them all or none, since a restore checks them against each other. */
export const REWRITTEN = [
  "proposals.proposer_fingerprint",
  "proposal_revisions.editor_fingerprint",
  "comments.author_fingerprint",
  "passage_suggestions.author_fingerprint",
  "status_events.recorder_fingerprint",
  "report_rationales.submitter_fingerprint",
  "report_rationales.acceptor_fingerprint",
  "report_rationales.decliner_fingerprint",
  "minority_reports.declarer_fingerprint",
  "rankings.fingerprint",
  "minority_signers.fingerprint",
  "review_usage.fingerprint",
] as const;
/** Tables keyed by fingerprint: a person already recorded under the new address keeps one row (SPEC §10). */
const KEYED = new Set(["rankings.fingerprint", "minority_signers.fingerprint", "review_usage.fingerprint"]);

type Req = {
  action: string;
  email?: string;
  id?: number;
  name?: string;
  set?: string;
  role?: string;
  admin?: boolean;
  founding?: true;
  confirm?: boolean;
};
type SignIn = {
  added: boolean;
  removed: boolean;
  tidied: number;
  held: number;
  missing: number;
  failed?: "remove" | "tidy";
  skipped?: true;
};

function parse(b: Record<string, unknown>): Req | undefined {
  const action = b["action"];
  if (
    typeof action !== "string" ||
    !Object.hasOwn(FIELDS, action) ||
    Object.keys(b).some((k) => k !== "action" && !FIELDS[action]!.includes(k))
  )
    return undefined;
  const email = typeof b["email"] === "string" ? foldAddress(b["email"]) : undefined;
  const id = b["id"];
  if (b["email"] !== undefined && (email === undefined || email.length > 254 || !EMAIL.test(email))) return undefined;
  if (id !== undefined && (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1)) return undefined;
  // A new person is named by email; one on the roster by exactly one of email and id; a rename by id.
  if (
    action === "add"
      ? email === undefined
      : action === "re-address"
        ? id === undefined || email === undefined
        : action === "rename" || action === "reveal"
          ? id === undefined
          : action !== "tidy" && action !== "unmatched" && action !== "clear-set" && (email === undefined) === (id === undefined)
  )
    return undefined;
  const set = b["set"];
  if (action === "clear-set" && set === undefined) return undefined;
  const role = b["role"];
  if (
    (set !== undefined && (typeof set !== "string" || !SET_ID.test(set))) ||
    (role !== undefined && !(ROLES as readonly unknown[]).includes(role))
  )
    return undefined;
  if ((b["admin"] !== undefined && typeof b["admin"] !== "boolean") || (b["confirm"] !== undefined && typeof b["confirm"] !== "boolean"))
    return undefined;
  if ((action === "add" || action === "rename") && !isSafeName(b["name"])) return undefined;
  if (
    (action === "set-role" || (action === "add" && (set !== undefined || role !== undefined))) &&
    (set === undefined || role === undefined)
  )
    return undefined;
  // A founding grant stands alone: it is about a set that does not exist yet, and an admin needs none.
  if (b["founding"] !== undefined && (b["founding"] !== true || set !== undefined || role !== undefined || b["admin"] === true))
    return undefined;
  if (action === "add" && set === undefined && b["admin"] !== true && b["founding"] !== true) return undefined; // something to grant
  if (action === "set-admin" && b["admin"] === undefined) return undefined;
  return {
    action,
    ...(email !== undefined && { email }),
    ...(id !== undefined && { id: id as number }),
    ...(typeof b["name"] === "string" && { name: b["name"] }),
    ...(set !== undefined && { set: set as string }),
    ...(role !== undefined && { role: role as string }),
    ...(b["admin"] !== undefined && { admin: b["admin"] as boolean }),
    ...(b["founding"] === true && { founding: true as const }),
    ...(b["confirm"] !== undefined && { confirm: b["confirm"] as boolean }),
  };
}

/** The tables cannot be trusted as the roster (no member, or no admin): the sign-in list is never tidied by them (SPEC §10). */
class TablesInvalid extends Error {}
class Demoted extends Error {}
async function assertTables(db: D1): Promise<void> {
  const count = await db
    .prepare("SELECT count(*) AS n, coalesce(sum(admin), 0) AS admins FROM members")
    .first<{ n: number; admins: number }>();
  if (!count || count.n < 1 || count.admins < 1) throw new TablesInvalid();
}
const has = (emails: string[], email: string) => emails.some((e) => foldAddress(e) === email);

/** Puts `email` on the policy if it is not there (safe to repeat). Used before an add writes the tables. */
async function addAddress(access: AccessClient, email: string): Promise<boolean> {
  const emails = await access.read();
  if (has(emails, email)) return false;
  await access.write([...emails, email]);
  return true;
}

/**
 * Sets (or, with null, clears) the marker that the sign-in list may be out of step with the tables (SPEC §10). Never throws: by now the
 * policy step is done and its outcome is the answer, so a marker that cannot be saved is logged with a fixed line and nothing else.
 */
async function note(ctx: Ctx, step: DriftStep | null): Promise<void> {
  try {
    await (step ? markDrift(ctx.db, step, ctx.now) : clearDrift(ctx.db));
  } catch {
    console.error("members: sign-in marker not saved");
  }
}

/**
 * One read and at most one write of the policy, after the tables are changed: removes `explicit` (the person just taken off) and every
 * address whose fingerprint the tables no longer hold, except that a tidy that would remove more than half the addresses left once
 * `explicit` is out is held for an admin's confirmation (SPEC §10); and puts `ensure` (the person just added) back if a simultaneous
 * change to the policy overwrote it. Never runs on doubtful tables.
 */
async function tidy(
  ctx: Ctx,
  access: AccessClient,
  explicit: string | null /* a fingerprint */,
  confirmed: boolean,
  ensure: string | null = null,
  authority?: [string, unknown[]],
): Promise<Pick<SignIn, "removed" | "tidied" | "held" | "missing">> {
  await assertTables(ctx.db);
  const emails = await access.read();
  const known = new Set(
    (await ctx.db.prepare("SELECT fingerprint FROM members").all<{ fingerprint: string }>()).results.map((r) => r.fingerprint),
  );
  const named = explicit;
  const kept: string[] = [];
  const stale: string[] = [];
  const keptPrints: string[] = [];
  let removed = false;
  for (const e of emails) {
    const print = await ctx.deps.fingerprint(e);
    if (print === named) removed = true;
    else if (known.has(print)) (kept.push(e), keptPrints.push(print));
    else stale.push(e);
  }
  const held = !confirmed && stale.length * 2 > emails.length - (removed ? 1 : 0);
  // The caller of an on-demand tidy may have been demoted while the list was read: the right is asked again just before the write. Access's own write is outside D1, so a gap of one request remains.
  if (authority && !(await holds(ctx.db, authority))) throw new Demoted();
  const restored = ensure !== null && !has(emails, ensure);
  const left = [...kept, ...(held ? stale : []), ...(restored ? [ensure] : [])];
  if (restored || left.length !== emails.length) {
    try {
      await access.write(left);
    } catch (e) {
      await note(ctx, "tidy"); // it read a list it could not put right
      throw e;
    }
  }
  // Who in the tables has no address on the policy as it was just left: a count only, the people are named by `unmatched`. Any tidy reads
  // the whole policy, so a clean one (nothing held, nobody missing) clears the marker, whatever set it.
  // A stale address is in no table by definition, so only the kept ones and a restored add can match.
  const onList = new Set([...keptPrints, ...(restored ? [await ctx.deps.fingerprint(ensure)] : [])]);
  const missing = [...known].filter((f) => !onList.has(f)).length;
  await note(ctx, held ? "held" : missing > 0 ? "missing" : null);
  return { removed, tidied: held ? 0 : stale.length, held: held ? stale.length : 0, missing };
}

/**
 * Runs `work` holding the sign-in list's lease (SPEC §10), so no other request reads and rewrites the policy meanwhile: Cloudflare's PUT
 * has no version check, and two overlapping read-then-write edits would lose one. Refused before anything is written when another holds it.
 */
async function leased(ctx: Ctx, work: () => Promise<Response>): Promise<Response> {
  const out = await withLease(ctx.db, clockOf(ctx), work);
  return out === "busy" ? refuse(409, "sign-in-busy") : out;
}

export async function members(ctx: Ctx): Promise<Response> {
  const { db, member, body, now, deps } = ctx;
  const req = parse(body);
  if (!req) return refuse(400, "bad-request");
  const { action, email, set } = req;
  const forbidden = () => refuse(403, "forbidden");
  const chairOf = (s: string | undefined) => s !== undefined && member.roles[s] === "chair";
  const anyChair = Object.values(member.roles).includes("chair");

  // Authority that does not depend on who the person is; what does (a chair touching a chair) is judged after the read. A chair acts
  // in one set, so an action with no set (set-admin, a removal from the whole instance) is the admin's by `chairOf(undefined)`.
  if (action === "tidy") {
    if (!member.admin && (!anyChair || req.confirm === true)) return forbidden();
  } else if (action === "rename" || action === "re-address" || action === "reveal") {
    if (!member.admin && !anyChair) return forbidden(); // which person is decided after the read
  } else if (!member.admin && (action === "clear-set" || !chairOf(set) || req.admin === true || req.role === "chair")) return forbidden();

  const adminOnly = (s: string | undefined, needs: boolean) => needs || s === undefined;
  /** The caller's authority as a condition, so it is asserted in the transaction and asked again after a conflict. */
  const may = (s: string | undefined, needsAdmin: boolean): [string, unknown[]] =>
    adminOnly(s, needsAdmin)
      ? ["EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1)", [member.fingerprint]]
      : adminOrChair(member.fingerprint, s!);
  const actorGuard = (s: string | undefined, needsAdmin: boolean): D1Statement => {
    const [sql, params] = may(s, needsAdmin);
    return guard(db, sql, ...params);
  };
  const lost = async (s: string | undefined, needsAdmin: boolean) =>
    (await holds(db, may(s, needsAdmin))) ? refuse(409, "conflict") : forbidden();
  const signedIn = (): AccessClient | undefined => deps.access?.();
  const sign = async (work: () => Promise<Partial<SignIn>>, failed: "remove" | "tidy", base: Partial<SignIn> = {}): Promise<SignIn> => {
    try {
      return { added: false, removed: false, tidied: 0, held: 0, missing: 0, ...base, ...(await work()) };
    } catch {
      // The tables are already changed: whatever went wrong now is reported, never turned into a failed request (SPEC §20: no silent partial
      // writes), and the marker keeps saying so across reloads until a clean check.
      console.error("members: sign-in step failed");
      await note(ctx, failed);
      return { added: false, removed: false, tidied: 0, held: 0, missing: 0, ...base, failed };
    }
  };
  const done = (signIn: SignIn | null, results?: Array<{ results?: Array<Record<string, unknown>> }>) =>
    created({ ...(signIn && { signIn }), dataVersion: results?.[results.length - 1]?.results?.[0]?.["dataVersion"] ?? null });

  if (action === "tidy") {
    const access = signedIn();
    if (!access) return refuse(503, "access-not-configured");
    return leased(ctx, async () => {
      try {
        const confirmed = req.confirm === true;
        return done({
          added: false,
          ...(await tidy(ctx, access, null, confirmed, null, confirmed ? may(undefined, true) : adminOrAnyChair(member.fingerprint))),
        });
      } catch (e) {
        if (e instanceof Demoted) return forbidden();
        if (e instanceof TablesInvalid) return refuse(409, "tables-invalid");
        if (!(e instanceof AccessError)) throw e;
        return refuse(502, "sign-in-list-failed");
      }
    });
  }

  if (action === "clear-set") {
    const expected = body["expectedDataVersion"];
    const transition = body["transition"];
    if (expected !== undefined && (typeof expected !== "number" || !Number.isSafeInteger(expected) || expected < 0))
      return refuse(400, "bad-request");
    if (transition !== undefined && (!isCycleTermId(transition) || expected === undefined)) return refuse(400, "bad-request");
    const uncleared = "json_extract(new_term_json, '$.cleared') = 0";
    const pending = `id = ? AND json_extract(new_term_json, '$.id') = ? AND ${uncleared}`;
    if (!(await db.prepare("SELECT 1 FROM sets WHERE id = ?").bind(set).first())) return refuse(404, "not-found");
    const access = signedIn();
    if (!access) return refuse(503, "access-not-configured");
    return leased(ctx, async () => {
      // How many roles end, for the log; the batch holds the set to that number.
      const roles = (await db.prepare("SELECT count(*) AS n FROM member_roles WHERE set_id = ?").bind(set).first<{ n: number }>())!.n;
      const result = await commit(db, [
        adminGuard(db, member.fingerprint),
        guard(db, "(SELECT count(*) FROM member_roles WHERE set_id = ?) = ?", set, roles),
        guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ?)", set),
        ...(transition === undefined ? [] : [guard(db, `EXISTS (SELECT 1 FROM sets WHERE ${pending})`, set, transition)]),
        ...(expected === undefined ? [] : [guard(db, "(SELECT data_version FROM instance_settings WHERE id = 1) = ?", expected)]),
        ...(roles
          ? auditRows(db, now, member.fingerprint, "clear-set", { set, detail: `${roles} ${roles === 1 ? "role" : "roles"}` })
          : []),
        db.prepare("DELETE FROM rankings WHERE set_id = ?").bind(set),
        db.prepare("DELETE FROM meeting_now WHERE set_id = ?").bind(set),
        db.prepare("DELETE FROM member_roles WHERE set_id = ?").bind(set),
        endUnchaired(db, set!),
        db.prepare(
          "DELETE FROM members WHERE admin = 0 AND founding IS NOT '' AND fingerprint NOT IN (SELECT fingerprint FROM member_roles)",
        ),
        db
          .prepare(`UPDATE sets SET new_term_json = json_set(new_term_json, '$.cleared', json('true')) WHERE id = ? AND ${uncleared}`)
          .bind(set),
        markDriftStatement(db, "tidy", now),
        bump(db, now),
        readVersion(db),
      ]);
      if (result.conflict) {
        const refusal = await lost(set, true);
        if (refusal.status !== 409) return refusal;
        if (transition !== undefined && !(await db.prepare(`SELECT 1 FROM sets WHERE ${pending}`).bind(set, transition).first()))
          return refuse(409, "term-advanced");
        return expected !== undefined ? refuse(409, "archive-changed") : refusal;
      }
      return done(await sign(() => tidy(ctx, access, null, false), "tidy"), result.results);
    });
  }

  // Read-only (SPEC §10, §20): the roster rows, by id and name, whose address is not on the policy. The authority above already limits a chair
  // to a set they chair (`unmatched` has no admin or chair-role field, so only `chairOf(set)` decides); the addresses are held for this request only.
  if (action === "unmatched") {
    const access = signedIn();
    if (!access) return refuse(503, "access-not-configured");
    try {
      await assertTables(db);
      const onList = new Set(await Promise.all((await access.read()).map((e) => deps.fingerprint(e))));
      const rows = await (
        set === undefined
          ? db.prepare("SELECT id, name, fingerprint FROM members ORDER BY id")
          : db
              .prepare(
                "SELECT m.id, m.name, m.fingerprint FROM members m JOIN member_roles r ON r.fingerprint = m.fingerprint WHERE r.set_id = ? ORDER BY m.id",
              )
              .bind(set)
      ).all<{ id: number; name: string; fingerprint: string }>();
      // The caller's admin or chair right is read again after the policy: a demotion mid-request must not still return the list.
      if (!(await holds(db, may(set, set === undefined)))) return forbidden();
      return created({
        unmatched: rows.results.filter((r) => !onList.has(r.fingerprint)).map(({ id, name }) => ({ id, name })),
        dataVersion: null,
      });
    } catch (e) {
      if (e instanceof TablesInvalid) return refuse(409, "tables-invalid");
      if (!(e instanceof AccessError)) throw e;
      return refuse(502, "sign-in-list-failed");
    }
  }

  // The person is found by id or by the address's fingerprint, in the same read as their roles; an id that is on no one is a 404.
  const byId = req.id !== undefined;
  const key = byId ? req.id : await deps.fingerprint(email!);
  const person = byId ? "id = ?" : "fingerprint = ?";
  const [setRow, targetRow, roleRows] = (await db.batch([
    db.prepare("SELECT 1 AS ok FROM sets WHERE id = ?").bind(set ?? ""),
    db.prepare(`SELECT fingerprint, name, admin, founding FROM members WHERE ${person}`).bind(key),
    db.prepare(`SELECT set_id, role FROM member_roles WHERE fingerprint = (SELECT fingerprint FROM members WHERE ${person})`).bind(key),
  ])) as Array<{ results: Array<Record<string, unknown>> }>;
  const target = targetRow?.results[0];
  const print = target ? String(target["fingerprint"]) : (key as string);
  const roles = Object.fromEntries((roleRows?.results ?? []).map((r) => [String(r["set_id"]), String(r["role"])]));
  const held = roles[set ?? ""];
  // The id that was read still names the person the fingerprint was found for: an address removed and added back meanwhile has a new id.
  const sameId = (): D1Statement[] =>
    byId ? [guard(db, "EXISTS (SELECT 1 FROM members WHERE id = ? AND fingerprint = ?)", req.id, print)] : [];
  if (set !== undefined && !setRow?.results.length) return refuse(404, "not-found");
  if (action === "rename" || action === "re-address" || action === "reveal") {
    if (!target) return refuse(404, "not-found");
    // A name, an address and a revealed address are instance-wide, so a chair acts only on a non-admin whose every role is a non-chair role in a set they chair.
    // An address is never moved or shown for a founding grant by a chair: only an admin hands that right on.
    const grant = action === "rename" ? "" : " AND founding IS NULL";
    const scope = `EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1) OR (EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 0${grant}) AND EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ?) AND NOT EXISTS (SELECT 1 FROM member_roles r WHERE r.fingerprint = ? AND (r.role = 'chair' OR NOT EXISTS (SELECT 1 FROM member_roles c WHERE c.fingerprint = ? AND c.set_id = r.set_id AND c.role = 'chair'))))`;
    const scoped = [member.fingerprint, print, print, print, member.fingerprint];
    if (
      !member.admin &&
      !(
        target["admin"] === 0 &&
        (action === "rename" || target["founding"] === null) &&
        Object.keys(roles).length > 0 &&
        Object.entries(roles).every(([s, r]) => r !== "chair" && chairOf(s))
      )
    )
      return forbidden();
    // A person who is gone is a conflict (Reload), not a lost authority; the reach is judged only while they are there.
    const refused = async () => {
      const still = await db
        .prepare(
          `SELECT CASE WHEN EXISTS (SELECT 1 FROM members WHERE fingerprint = ?) THEN CASE WHEN ${scope} THEN 1 ELSE 0 END ELSE 1 END AS ok`,
        )
        .bind(print, ...scoped)
        .first<{ ok: number }>();
      return still?.ok === 1 ? refuse(409, "conflict") : forbidden();
    };
    if (action === "rename") {
      if (target["name"] === req.name) return done(null); // already so: nothing to write
      const result = await commit(db, [
        guard(db, scope, ...scoped),
        guard(db, "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND name = ?)", print, target["name"]),
        ...sameId(),
        ...auditRows(db, now, member.fingerprint, "rename", { target: print, detail: `to ${req.name}` }),
        db.prepare("UPDATE members SET name = ? WHERE fingerprint = ?").bind(req.name, print),
        bump(db, now),
        readVersion(db),
      ]);
      if (!result.conflict) return done(null, result.results);
      // Another save of the same name got there first: the answer is that of asking for the name already held.
      const out = await refused();
      const held =
        out.status === 409 && (await db.prepare("SELECT 1 FROM members WHERE fingerprint = ? AND name = ?").bind(print, req.name).first());
      return held ? done(null) : out;
    }
    const access = signedIn();
    if (!access) return refuse(503, "access-not-configured");
    if (action === "reveal") {
      // The one place a person's address is returned: read from the policy for this request, matched by fingerprint, never stored, logged or cached.
      try {
        const emails = await access.read();
        let address: string | null = null;
        for (const e of emails)
          if ((await deps.fingerprint(e)) === print) {
            address = e.trim();
            break;
          }
        // The right is asked again after the policy read, in the batch that logs the look-up: a demotion mid-request returns no address, and
        // no address is returned that the log does not hold.
        const logged = await commit(db, [
          guard(db, `EXISTS (SELECT 1 FROM members WHERE fingerprint = ?) AND (${scope})`, print, ...scoped),
          ...auditRows(db, now, member.fingerprint, "reveal", { target: print }),
        ]);
        return logged.conflict ? forbidden() : created({ address, dataVersion: null });
      } catch (e) {
        if (!(e instanceof AccessError)) throw e;
        return refuse(502, "sign-in-list-failed");
      }
    }
    if (print === member.fingerprint) return refuse(409, "self"); // the caller's session would end mid-request: another admin does it
    const next = await deps.fingerprint(email!);
    const taken = async () =>
      next !== print && (await db.prepare("SELECT 1 FROM members WHERE fingerprint = ?").bind(next).first()) !== null;
    if (await taken()) return refuse(409, "address-in-use");
    // Held from the policy's first read to the tidy after the commit, so an overlapping change cannot overwrite this address.
    return leased(ctx, async () => {
      let wrote = false;
      try {
        wrote = await addAddress(access, email!); // the policy first: a failure here writes nothing to the tables
      } catch (e) {
        if (!(e instanceof AccessError)) throw e;
        return refuse(502, "sign-in-list-failed");
      }
      // Once the new address is on the policy, tables that refuse it (or fail) leave it one too many until a tidy, which Admin says meanwhile.
      const tooMany = async () => {
        if (wrote) await note(ctx, "tidy");
      };
      let results: Array<{ results?: Array<Record<string, unknown>> }> | undefined;
      if (next !== print) {
        const held = Object.entries(roles);
        // member_roles has no ON UPDATE CASCADE: the roles are deleted and put back under the new fingerprint, the guards proving they are still exactly these.
        const result = await commit(db, [
          guard(db, scope, ...scoped),
          ...sameId(),
          guard(
            db,
            "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = ? AND founding IS ?) AND (SELECT COUNT(*) FROM member_roles WHERE fingerprint = ?) = ? AND NOT EXISTS (SELECT 1 FROM members WHERE fingerprint = ?)",
            print,
            target["admin"],
            target["founding"],
            print,
            held.length,
            next,
          ),
          ...held.map(([s, r]) =>
            guard(db, "EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role = ?)", print, s, r),
          ),
          ...auditRows(db, now, member.fingerprint, "re-address", { target: print }),
          db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(print),
          db.prepare("UPDATE members SET fingerprint = ? WHERE fingerprint = ?").bind(next, print),
          ...held.map(([s, r]) => db.prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, ?, ?)").bind(next, s, r)),
          ...REWRITTEN.flatMap((c) => {
            const [table, column] = c.split(".") as [string, string];
            return KEYED.has(c)
              ? [
                  ...(table === "review_usage"
                    ? [
                        db
                          .prepare(
                            "UPDATE review_usage SET count = count + (SELECT o.count FROM review_usage o WHERE o.fingerprint = ?2 AND o.window_start = review_usage.window_start) WHERE fingerprint = ?1 AND EXISTS (SELECT 1 FROM review_usage o WHERE o.fingerprint = ?2 AND o.window_start = review_usage.window_start)",
                          )
                          .bind(next, print),
                      ]
                    : []),
                  db.prepare(`UPDATE OR IGNORE ${table} SET ${column} = ?1 WHERE ${column} = ?2`).bind(next, print),
                  db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).bind(print),
                ]
              : [db.prepare(`UPDATE ${table} SET ${column} = ?1 WHERE ${column} = ?2`).bind(next, print)];
          }),
          bump(db, now),
          readVersion(db),
        ]).catch(async (e: unknown) => {
          await tooMany();
          throw e;
        });
        if (result.conflict) {
          await tooMany();
          const refusal = await refused();
          return refusal.status === 409 && (await taken()) ? refuse(409, "address-in-use") : refusal;
        }
        results = result.results;
      }
      // The old address comes off (it never counts toward the hold); with the same address there is nothing to take off, only the new one to keep.
      return done(await sign(() => tidy(ctx, access, next !== print ? print : null, false, email!), "tidy", { added: wrote }), results);
    });
  }
  // A chair may not touch a chair: only an admin changes or removes the one who holds the chair.
  if (!member.admin && held === "chair" && action !== "add") return forbidden();
  // A first role (set-role on someone with none in this set) is the admin's: a chair gets the same 404 as for a stranger, so ids cannot be probed.
  const firstRole = action === "set-role" && held === undefined;
  const needsAdmin = held === "chair" || req.role === "chair" || req.admin === true || firstRole;

  if (action === "add") {
    if (req.founding && target?.["admin"] === 1) return refuse(409, "already-admin"); // an admin imports any set: there is nothing to grant
    // A second, different role in the same set is a role change (set-role). The same again is a repeat, and a repeat is how a chair puts
    // an address back on the policy that a simultaneous change overwrote: the policy is always made right, the tables only if they differ.
    if (held !== undefined && held !== req.role) return refuse(409, "exists");
    const access = signedIn();
    if (!access) return refuse(503, "access-not-configured");
    // Held from the policy's first read to the tidy after the commit, so an overlapping change cannot overwrite this address.
    return leased(ctx, async () => {
      let wrote = false;
      try {
        wrote = await addAddress(access, email!); // the policy first: a failure here writes nothing to the tables
      } catch (e) {
        if (!(e instanceof AccessError)) throw e;
        return refuse(502, "sign-in-list-failed");
      }
      const unchanged =
        target !== undefined &&
        (set === undefined || held !== undefined) &&
        (req.admin !== true || target["admin"] === 1) &&
        (req.founding !== true || target["founding"] === "");
      // What the log says the add changed: each right that was not already held.
      const gained = [
        ...(set !== undefined && held === undefined ? [`role ${req.role}`] : []),
        ...(req.admin === true && target?.["admin"] !== 1 ? ["admin"] : []),
        ...(req.founding === true && target?.["founding"] !== "" ? ["founding"] : []),
      ].join(", ");
      // Once the address went onto the policy, tables that refuse it (or fail) leave it one too many until a tidy, which Admin says meanwhile.
      const tooMany = async () => {
        if (wrote) await note(ctx, "tidy");
      };
      const result = unchanged
        ? null
        : await commit(db, [
            actorGuard(set, needsAdmin),
            ...(set !== undefined ? [guard(db, "EXISTS (SELECT 1 FROM sets WHERE id = ?)", set)] : []),
            // The flags as read: what the log says this add gained is what it changes.
            target
              ? guard(
                  db,
                  "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = ? AND founding IS ?)",
                  print,
                  target["admin"],
                  target["founding"],
                )
              : guard(db, "NOT EXISTS (SELECT 1 FROM members WHERE fingerprint = ?)", print),
            ...(req.founding ? [guard(db, "NOT EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1)", print)] : []),
            target
              ? db
                  .prepare(
                    "UPDATE members SET admin = max(admin, ?1), founding = CASE WHEN ?2 THEN '' ELSE founding END WHERE fingerprint = ?3",
                  )
                  .bind(req.admin === true ? 1 : 0, req.founding ? 1 : 0, print)
              : db
                  .prepare("INSERT INTO members (fingerprint, name, admin, founding, created_at) VALUES (?, ?, ?, ?, ?)")
                  .bind(print, req.name, req.admin === true ? 1 : 0, req.founding ? "" : null, now),
            ...(set !== undefined && held === undefined
              ? [db.prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, ?, ?)").bind(print, set, req.role)]
              : []),
            ...auditRows(db, now, member.fingerprint, "add", { target: print, set, detail: gained }),
            bump(db, now),
            readVersion(db),
          ]).catch(async (e: unknown) => {
            await tooMany();
            throw e;
          });
      if (result?.conflict) return (await tooMany(), lost(set, needsAdmin));
      return done(await sign(() => tidy(ctx, access, null, false, email!), "tidy", { added: target === undefined }), result?.results);
    });
  }

  if (!target) return refuse(404, "not-found");
  if (action === "set-admin") {
    if (print === member.fingerprint && req.admin === false) return refuse(409, "self"); // the caller is an admin, so this also keeps one
    if ((target["admin"] === 1) === req.admin) return done(null); // already so: nothing to write
    if (req.admin === false && Object.keys(roles).length === 0 && target["founding"] !== "") return refuse(409, "no-roles"); // they would be left with no rights at all: remove them
    const result = await commit(db, [
      actorGuard(undefined, true),
      guard(
        db,
        "EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND founding IS ? AND admin = ?)",
        print,
        target["founding"],
        target["admin"],
      ),
      // The `no-roles` refusal above, asked again as the flag is cleared: a role removed meanwhile may have been their last.
      ...(req.admin === false && target["founding"] !== ""
        ? [guard(db, "EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ?)", print)]
        : []),
      ...sameId(),
      ...auditRows(db, now, member.fingerprint, "set-admin", { target: print, detail: req.admin ? "on" : "off" }),
      db.prepare("UPDATE members SET admin = ? WHERE fingerprint = ?").bind(req.admin ? 1 : 0, print),
      bump(db, now),
      readVersion(db),
    ]);
    if (!result.conflict) return done(null, result.results);
    const out = await lost(undefined, true);
    // Another admin set the flag so first: the answer is that of asking for what is already so.
    const asked =
      out.status === 409 &&
      (await db
        .prepare("SELECT 1 FROM members WHERE fingerprint = ? AND admin = ?")
        .bind(print, req.admin ? 1 : 0)
        .first());
    return asked ? done(null) : out;
  }
  if (action === "remove" && print === member.fingerprint) return refuse(409, "self");
  if (set !== undefined && held === undefined && !(firstRole && member.admin)) return refuse(404, "not-found"); // no role in that set

  if (action === "set-role") {
    // A person already on the roster with no role in this set gets their first one here (an admin only): D1 only, since their address is
    // already on the sign-in list. The transaction asserts they still hold none.
    const result = await commit(db, [
      actorGuard(set, needsAdmin),
      ...sameId(),
      held === undefined
        ? guard(db, "NOT EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ?)", print, set)
        : guard(db, "EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role = ?)", print, set, held),
      // The same role again changes nothing, so there is nothing to log.
      ...(held === req.role
        ? []
        : auditRows(db, now, member.fingerprint, "set-role", {
            target: print,
            set,
            detail: held === undefined ? `first role ${req.role}` : `${held} to ${req.role}`,
          })),
      held === undefined
        ? db.prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, ?, ?)").bind(print, set, req.role)
        : db.prepare("UPDATE member_roles SET role = ? WHERE fingerprint = ? AND set_id = ?").bind(req.role, print, set),
      ...(req.role === "alternate" || req.role === "nonvoting"
        ? [db.prepare("DELETE FROM rankings WHERE fingerprint = ? AND set_id = ?").bind(print, set)]
        : []),
      // A chair who stops being one takes their meeting's line with them.
      ...(held === "chair" && req.role !== "chair" ? [db.prepare("DELETE FROM meeting_now WHERE set_id = ?").bind(set)] : []),
      endUnchaired(db, set!),
      bump(db, now),
      readVersion(db),
    ]);
    return result.conflict ? lost(set, needsAdmin) : done(null, result.results);
  }

  // remove: from one set, or (an admin) from the instance. A person left with no role and no admin flag leaves the list.
  const whole = set === undefined;
  const gone = whole || (target["admin"] === 0 && target["founding"] !== "" && Object.keys(roles).length === 1);
  const access = signedIn();
  if (gone && !access) return refuse(503, "access-not-configured");
  // Every remove tidies the policy when Access is set up, so it holds the lease from before the commit: a refusal writes nothing.
  const removal = async (): Promise<Response> => {
    const result = await commit(db, [
      actorGuard(set, needsAdmin),
      ...sameId(),
      guard(
        db,
        "(SELECT COUNT(*) FROM member_roles WHERE fingerprint = ?) = ? AND EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = ? AND founding IS ?)",
        print,
        Object.keys(roles).length,
        print,
        target["admin"],
        target["founding"],
      ),
      ...(whole
        ? []
        : [guard(db, "EXISTS (SELECT 1 FROM member_roles WHERE fingerprint = ? AND set_id = ? AND role = ?)", print, set, held)]),
      ...auditRows(db, now, member.fingerprint, "remove", {
        target: print,
        set,
        detail: whole ? "whole instance" : `role ${held}${gone ? ", whole instance" : ""}`,
      }),
      // A removed chair's meeting line goes too.
      db
        .prepare(
          "DELETE FROM meeting_now WHERE set_id IN (SELECT set_id FROM member_roles WHERE fingerprint = ?1 AND role = 'chair' AND (?2 IS NULL OR set_id = ?2))",
        )
        .bind(print, whole ? null : set),
      db.prepare(`DELETE FROM rankings WHERE fingerprint = ?${whole ? "" : " AND set_id = ?"}`).bind(print, ...(whole ? [] : [set])),
      db.prepare(`DELETE FROM member_roles WHERE fingerprint = ?${whole ? "" : " AND set_id = ?"}`).bind(print, ...(whole ? [] : [set])),
      // minority_signers stay: a signature outlives the roster entry (SPEC §5).
      ...(gone ? [db.prepare("DELETE FROM members WHERE fingerprint = ?").bind(print)] : []),
      ...(whole ? [] : [endUnchaired(db, set!)]),
      bump(db, now),
      readVersion(db),
    ]);
    if (result.conflict) return lost(set, needsAdmin);
    // The tables are changed, so writes by this person are already refused; now the policy. A failure is reported, never retried.
    // The removed person's entry is named by fingerprint, so it goes whether they were named by email or by id, and never counts toward the hold.
    return done(
      access
        ? await sign(() => tidy(ctx, access, gone ? print : null, false), gone ? "remove" : "tidy")
        : { added: false, removed: false, tidied: 0, held: 0, missing: 0, skipped: true },
      result.results,
    ); // no policy to tidy: said, not passed off as a clean tidy
  };
  return access ? leased(ctx, removal) : removal();
}
