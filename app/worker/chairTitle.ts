// POST /api/proposal/<number>/title {set, expectedRev, title}: the set's chair changes the title, and only the title, of an open proposal,
// a decided one included (SPEC §5). A revision (reason 'title') copies the current one with the new title, so the wording, its revision
// history and any decision stay as they are. Never while the vote is open.
import { PROPOSAL_LIMITS } from "../core/edit/draft";
import { INVISIBLE, ODD_SPACE } from "../core/edit/paste";
import { refuse } from "./read";
import { commitStored, noPatch, shownRefusal } from "./stored";
import { bump, created, guard, isDeclared, NOT_DECLARED, oneLine, readVersion, roleGuard, roleStill, SET_ID, type Ctx } from "./writeKit";

export async function chairTitle(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { set, expectedRev, title: sent } = ctx.body;
  // Invisible characters go before the length is measured; a line break of any kind is refused.
  const title =
    typeof sent === "string" ? oneLine(sent.replace(INVISIBLE, "").replace(ODD_SPACE, " ").trim(), PROPOSAL_LIMITS.title) : undefined;
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(expectedRev) || (expectedRev as number) < 1 || !title)
    return refuse(400, "bad-request");
  if (ctx.member.roles[set] !== "chair") return refuse(403, "forbidden");
  return writeTitle(ctx, set, Number(numberText), expectedRev as number, title);
}

/** The write itself, for a caller who is the chair of `set`. The title already there writes nothing: a resend after a lost answer. */
export async function writeTitle(ctx: Ctx, set: string, number: number, expectedRev: number, title: string): Promise<Response> {
  const { db, member, now } = ctx;
  const check = async (): Promise<Response | { id: string; rev: number }> => {
    const row = await db
      .prepare(
        "SELECT p.id, p.state, p.lock_state, p.current_rev, r.title FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.number = ?",
      )
      .bind(set, number)
      .first<{ id: string; state: string; lock_state: string; current_rev: number; title: string }>();
    if (!row) return refuse(404, "not-found");
    if (row.title === title) {
      const version = await readVersion(db).first<{ dataVersion: number }>();
      return created({ id: row.id, number, revision: row.current_rev, dataVersion: version?.dataVersion });
    }
    if (row.state !== "open") return refuse(409, "closed");
    if (await isDeclared(db, set, row.id)) return refuse(409, "minority-report");
    if (row.lock_state === "considering") return refuse(409, "vote-open");
    if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
    return { id: row.id, rev: row.current_rev };
  };
  const checked = await check();
  if (checked instanceof Response) return checked;
  const { id, rev } = checked;
  const next = rev + 1;
  const done = await commitStored(
    ctx,
    [
      roleGuard(db, member.fingerprint, set, ["chair"]),
      guard(
        db,
        `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND current_rev = ? AND state = 'open' AND lock_state <> 'considering' AND ${NOT_DECLARED})`,
        set,
        id,
        rev,
      ),
      db
        .prepare(
          "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_fingerprint, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) SELECT set_id, proposal_id, ?, ?, ?, 'title', ?, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, ? FROM proposal_revisions WHERE set_id = ? AND proposal_id = ? AND rev = ?",
        )
        .bind(next, member.fingerprint, member.name, title, now, set, id, rev),
      db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(next, now, set, id),
      bump(db, now),
      readVersion(db),
    ],
    noPatch,
  );
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, ["chair"]))) return refuse(403, "forbidden");
    const again = (await shownRefusal(ctx)) ?? (await check());
    return again instanceof Response ? again : refuse(409, "conflict");
  }
  return created({ id, number, revision: next, dataVersion: done.results.at(-1)?.results?.[0]?.["dataVersion"] });
}
