// POST /api/proposal/<number>/rebase (SPEC.md §5, Keeping proposals current): "Update" writes our three-way rebase of an unlocked
// proposal as a new revision (reason 'rebase') on the base as it is now. An amendment is updated only once its parent is
// current, and is then written on the parent's current text. Like every write it is one transaction whose guards re-assert what
// the check relied on; a write that lost a race looks again and rebases onto what is there now, or is refused with its reason.
import { retitled, type Titled } from "../core/autoTitle";
import type { SetConfig } from "../core/snapshot";
import { rebaseProposal } from "../core/compute";
import type { D1 } from "./d1";
import { sha256Hex } from "../core/hash";
import { baseGuards, chainBases, revisionRow, type Bases, type Change, type Draft } from "./propose";
import { refuse } from "./read";
import {
  MAY,
  adminOrChair,
  bump,
  commit,
  created,
  guard,
  isDeclared,
  NOT_DECLARED,
  holds,
  mayDo,
  readVersion,
  SET_ID,
  type Ctx,
} from "./writeKit";

const ATTEMPTS = 5;

type Row = {
  id: string;
  parent_id: string | null;
  proposer_fingerprint: string | null;
  state: string;
  lock_state: string;
  current_rev: number;
  passed_first: string | null;
  title: string;
  sections_json: string;
  blanks_json: string;
  alternatives_json: string;
  condition_text: string | null;
  origin_text: string | null;
  report_number: string | null;
  changes_json: string;
};

/** The text a document had when `sha` was its hash: an adopted text, or a revision of one of the ancestors. Undefined when it is neither. */
export async function textAt(
  db: D1,
  set: string,
  doc: string,
  sha: string,
  bases: { chain: ReadonlyArray<{ id: string }> },
): Promise<string | undefined> {
  const adopted = await db
    .prepare("SELECT text FROM base_texts WHERE set_id = ? AND doc_id = ? AND sha = ?")
    .bind(set, doc, sha)
    .first<{ text: string }>();
  if (adopted) return adopted.text;
  // One ancestor at a time, newest revision first, and only this document's text: a long stack of large revisions is not read whole.
  for (const a of bases.chain) {
    const texts = (
      await db
        .prepare(
          "SELECT json_extract(j.value, '$.text') AS text FROM proposal_revisions r JOIN proposals p ON p.set_id = r.set_id AND p.id = r.proposal_id AND r.rev >= p.filed_rev, json_each(r.changes_json) j WHERE r.set_id = ? AND r.proposal_id = ? AND json_extract(j.value, '$.docId') = ? ORDER BY r.rev DESC",
        )
        .bind(set, a.id, doc)
        .all<{ text: string }>()
    ).results;
    for (const { text } of texts) if ((await sha256Hex(text)) === sha) return text;
  }
  return undefined;
}

/**
 * Each of `own` written on the base as it is now: a change already on it is kept, one that is not is rebased onto it (SPEC §5).
 * `moved` counts the documents that were behind, `rebased` those among them that still change something. A refusal otherwise.
 */
export async function restage(
  db: D1,
  set: string,
  own: Change[],
  bases: Bases,
  conflict: string,
): Promise<Response | { changes: Change[]; moved: number; rebased: number }> {
  const changes: Change[] = [];
  let moved = 0;
  let rebased = 0;
  for (const c of own) {
    if (bases.expected.get(c.docId) === c.baseSha) {
      changes.push(c);
      continue;
    }
    const old = await textAt(db, set, c.docId, c.baseSha, bases);
    if (old === undefined) return refuse(409, "base-unavailable"); // never guess the text it was written on
    const result = rebaseProposal(old, bases.text.get(c.docId)!, c.text);
    if (result.result === "conflict") return refuse(409, conflict);
    moved++;
    if (result.result === "rebased") rebased++;
    changes.push({ docId: c.docId, baseSha: bases.expected.get(c.docId)!, text: result.text! });
  }
  return { changes, moved, rebased };
}

export async function rebase(ctx: Ctx, [numberText]: string[]): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const expectedRev = body["expectedRev"];
  if (typeof set !== "string" || !SET_ID.test(set) || !Number.isSafeInteger(expectedRev) || (expectedRev as number) < 1)
    return refuse(400, "bad-request");
  const scope = body["scope"];
  const expectedId = body["expectedId"];
  if (scope !== undefined && scope !== "all" && scope !== "package") return refuse(400, "bad-request");
  if (scope === undefined ? expectedId !== undefined : typeof expectedId !== "string" || expectedId.length === 0)
    return refuse(400, "bad-request");
  const canManage = member.admin || member.roles[set] === "chair";
  if (!canManage && (scope !== undefined || !mayDo(member, set, "propose"))) return refuse(403, "forbidden");

  const inPackage = (id: string): [string, unknown[]] => [
    `EXISTS (SELECT 1 FROM sets s JOIN proposals p ON p.set_id = s.id
      JOIN json_each(s.config_json, '$.statuses') d
      WHERE s.id = ? AND p.id = ? AND json_extract(d.value, '$.id') = p.status_id
      AND json_type(d.value, '$.in_package') = 'true')`,
    [set, id],
  ];
  const check = async (): Promise<Response | { row: Row; bases: Bases; changes: Change[] }> => {
    const row = await db
      .prepare(
        "SELECT p.id, p.parent_id, p.proposer_fingerprint, p.state, p.lock_state, p.current_rev, p.passed_first, r.title, r.sections_json, r.blanks_json, r.alternatives_json, r.condition_text, r.origin_text, r.report_number, r.changes_json FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.number = ?",
      )
      .bind(set, Number(numberText))
      .first<Row>();
    if (!row) return refuse(404, "not-found"); // the role is for the set named, so the proposal must be in it
    if (!canManage && row.proposer_fingerprint !== member.fingerprint) return refuse(403, "forbidden");
    if (scope !== undefined && row.id !== expectedId) return refuse(409, "stale-revision");
    if (row.state !== "open") return refuse(409, "closed");
    if (await isDeclared(db, set, row.id)) return refuse(409, "minority-report");
    // A passed-first item is decided, yet brought onto the published text like any other (SPEC §5, R13): the same change, on the new base.
    if (row.lock_state !== "draft" && !(row.passed_first !== null && row.lock_state === "decided")) return refuse(409, "locked");
    if (row.current_rev !== expectedRev) return refuse(409, "stale-revision");
    if (scope === "package" && !(await holds(db, inPackage(row.id)))) return refuse(409, "out-of-package");
    const bases = await chainBases(db, set, row.parent_id, true);
    if (bases.chain.some((a) => a.state !== "open")) return refuse(409, "parent-closed");
    if (bases.behind) return refuse(409, "parent-behind"); // a stack is updated parent first
    const own = JSON.parse(row.changes_json) as Change[];
    if (own.some((c) => !bases.adopted.has(c.docId))) return refuse(400, "unknown-document");
    const staged = await restage(db, set, own, bases, "rebase-conflict");
    if (staged instanceof Response) return staged;
    if (!staged.moved) return refuse(409, "not-behind");
    if (!staged.rebased) return refuse(409, "already-in-base"); // every edit is in the adopted text already: a revision would change nothing
    return { row, bases, changes: staged.changes };
  };

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const checked = await check();
    if (checked instanceof Response) return checked;
    const { row, bases, changes } = checked;
    const next = row.current_rev + 1;
    let [permission, params] = adminOrChair(member.fingerprint, set);
    if (scope === undefined && row.proposer_fingerprint === member.fingerprint) {
      permission += ` OR EXISTS (SELECT 1 FROM proposals p JOIN member_roles m
        ON m.set_id = p.set_id AND m.fingerprint = p.proposer_fingerprint
        WHERE p.set_id = ? AND p.id = ? AND p.proposer_fingerprint = ?
        AND m.role IN (${MAY.propose.map(() => "?").join(", ")}))`;
      params.push(set, row.id, member.fingerprint, ...MAY.propose);
    }
    const draft: Draft = {
      title: row.title,
      sections: JSON.parse(row.sections_json),
      blanks: JSON.parse(row.blanks_json),
      alternatives: JSON.parse(row.alternatives_json),
      ...(row.condition_text !== null && { condition: row.condition_text }),
      changes,
    };
    await retitle(db, set, draft, row, bases);
    const packageCheck = scope === "package" ? inPackage(row.id) : null;
    const done = await commit(db, [
      guard(db, permission, ...params),
      guard(
        db,
        `EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ? AND number = ? AND current_rev = ? AND (lock_state = 'draft' OR (passed_first IS NOT NULL AND lock_state = 'decided')) AND state = 'open' AND ${NOT_DECLARED})`,
        set,
        row.id,
        Number(numberText),
        row.current_rev,
      ),
      ...(packageCheck ? [guard(db, packageCheck[0], ...packageCheck[1])] : []),
      ...baseGuards(db, set, changes, bases, true),
      revisionRow(db, set, row.id, next, "rebase", ctx, draft, { origin: row.origin_text, report: row.report_number }),
      db.prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?").bind(next, now, set, row.id),
      bump(db, now),
      readVersion(db),
    ]);
    if (done.conflict) {
      if (!(await holds(db, [permission, params]))) return refuse(403, "forbidden");
      continue; // what it relied on moved: the check now refuses with the reason, or rebases onto the newer text
    }
    return created({
      id: row.id,
      number: Number(numberText),
      revision: next,
      dataVersion: done.results[done.results.length - 1]?.results?.[0]?.["dataVersion"],
    });
  }
  return refuse(409, "conflict");
}

/**
 * The one place a stored automatic title is written again (SPEC §9): every write that moves a proposal's wording passes its draft here.
 * `held` is the revision the write replaces; a title the sender or a person changed is left alone.
 */
export async function retitle(
  db: D1,
  set: string,
  draft: Draft,
  held: { title: string; changes_json: string },
  bases: { chain: ReadonlyArray<{ id: string }> },
): Promise<void> {
  const before = JSON.parse(held.changes_json) as Change[];
  if (draft.title !== held.title || JSON.stringify(before) === JSON.stringify(draft.changes)) return;
  const row = await db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(set).first<{ config_json: string }>();
  const { documents = [] } = JSON.parse(row!.config_json) as Partial<SetConfig>;
  // Documents in the set's own order, which is the order the screens name them in.
  const at = (docId: string): number => documents.findIndex((d) => d.id === docId);
  const read = async (changes: Change[]): Promise<Titled[] | undefined> => {
    const out: Titled[] = [];
    for (const change of [...changes].sort((a, b) => at(a.docId) - at(b.docId))) {
      const base = await textAt(db, set, change.docId, change.baseSha, bases);
      if (base === undefined) return undefined;
      out.push({ structure: documents[at(change.docId)]?.structure, base, text: change.text });
    }
    return out;
  };
  const was = await read(before);
  const now = was && (await read(draft.changes));
  if (was && now) draft.title = retitled(held.title, was, now);
}
