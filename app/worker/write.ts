// The Worker’s write endpoints and admin export (SPEC.md §7, §10) use POST with a JSON body, run in this order, and each
// step refuses before the next does any work: method, same-origin (Origin and Sec-Fetch-Site), Access sign-in, member lookup in D1, per-person limit,
// the caller's admin flag (an admin route only), body (streamed against a byte cap), the fields, the member's role for the set the request names, the proposal's own set.
// The write itself is ONE db.batch: guards first, then the changes, then the data_version bump. A guard is a SELECT that
// raises when its condition fails, which rolls the whole batch back (D1 aborts a batch only on an error, never on zero rows).
import { setMeetingItem } from "./meetingNow";
import { saveRanking } from "./rankings";
import { sha256Hex } from "../core/hash";
import { isStoredName } from "../core/members";
import { privately, refuse } from "./read";
import {
  MAY,
  memberOf,
  created,
  guard,
  bump,
  readVersion,
  roleGuard,
  roleStill,
  SET_ID,
  mayDo,
  meteredDb,
  text,
  type Ctx,
  type Member,
  type Route,
  type WriteDeps,
} from "./writeKit";
import { commentPatch, commitStored, shownRefusal } from "./stored";
import { deleteSet, importDocument, importSet, seed, mayFoundImport, mayFoundSeed } from "./admin";
import { stageStart, stageChunk, stageSeal, stageCancel, stageValidate, stageFinish, MAX_CHUNK_BYTES } from "./backupStage";
import { exportStart, exportPage, exportEnd } from "./backupPages";
import { committeeSettings } from "./committee";
import { newTerm } from "./newTerm";
import { outcome } from "./outcome";
import { chairCondition, chairTitle } from "./chairTitle";
import { members } from "./members";
import { statusGroup, undoGroup } from "./groupResult";
import { minorityReport, meetingOrder, reportOrder } from "./reports";
import { settings } from "./settings";
import { propose, edit } from "./propose";
import { holdOver, relate, undoHoldOver, withdraw } from "./lifecycle";
import { publishEdition } from "./editions";
import { fold } from "./fold";
import { goesWith } from "./goesWith";
import { rebase } from "./rebase";
import { captureIdea, editIdea, fileIdea, replyToIdea, resolveIdea } from "./passageIdeas";
import { reviewSuggestion, suggestWording, withdrawSuggestion } from "./wordingSuggestions";
import { status } from "./status";
import { assign } from "./assign";
import { agree } from "./agree";
import { correction, placement } from "./placement";
import { acceptRationale, declineRationale, submitRationale } from "./rationale";
import { saveReviewSettings } from "./reviewSettings";
import { postReview, testReview } from "./review";

export type { WriteDeps };

/** Read a JSON object body, counting bytes as they arrive so a missing or false content-length cannot get a big body buffered. */
async function readJson(request: Request, keys: readonly string[], maxBytes: number): Promise<Record<string, unknown> | Response> {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") return refuse(415, "json-required");
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) return refuse(413, "too-large");
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body?.getReader();
  for (;;) {
    const part = reader ? await reader.read() : { done: true as const, value: undefined };
    if (part.done) break;
    total += part.value.byteLength;
    if (total > maxBytes) {
      await reader?.cancel();
      return refuse(413, "too-large");
    }
    chunks.push(part.value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) (bytes.set(c, at), (at += c.byteLength));
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return refuse(400, "bad-json");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return refuse(400, "bad-request");
  // Own keys only: a "__proto__" member is an own key here and is refused with every other field not listed.
  if (Object.keys(parsed).some((k) => !keys.includes(k))) return refuse(400, "bad-request");
  return parsed as Record<string, unknown>;
}

/** How long the same comment sent again counts as a resend of the stored one (#147). */
const RESEND_WINDOW_MS = 10 * 60_000;
const positive = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0;

/** POST /api/comment {set, number, quote?, replyTo?, body}: every role may comment, on a proposal of the set named, or reply to one of its public comments. */
async function comment(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const number = body["number"];
  const replyTo = body["replyTo"];
  const text_ = text(body["body"], 20_000);
  const quote = body["quote"] === undefined ? undefined : text(body["quote"], 5_000);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    !positive(number) ||
    !text_ ||
    (body["quote"] !== undefined && quote === undefined) ||
    (replyTo !== undefined && !positive(replyTo))
  )
    return refuse(400, "bad-request");
  if (!mayDo(member, set, "comment")) return refuse(403, "forbidden");

  // The role is for the set in the request, so the proposal must belong to that set (and a missing one looks the same).
  const proposal = await db.prepare("SELECT id FROM proposals WHERE number = ? AND set_id = ?").bind(number, set).first<{ id: string }>();
  if (!proposal) return refuse(404, "not-found");
  // A resend of a comment already stored (a second tab, or a retry after an unconfirmed answer) answers with that comment (#147, SPEC §9).
  // Only a recent one: the same words posted again later (after a revision) are a new comment.
  const same =
    "author_fingerprint = ? AND set_id = ? AND proposal_id = ? AND committee_only = 0 AND withdrawn_at IS NULL AND body = ? AND quote IS ? AND reply_to IS ? AND julianday(created_at) > julianday(?)";
  const since = new Date((Date.parse(now) || Date.now()) - RESEND_WINDOW_MS).toISOString();
  const sameParams = [member.fingerprint, set, proposal.id, text_, quote ?? null, replyTo ?? null, since];
  const stored = async (): Promise<Response | null> => {
    const row = await db
      .prepare(`SELECT id FROM comments WHERE ${same} ORDER BY id LIMIT 1`)
      .bind(...sameParams)
      .first<{ id: number }>();
    if (!row) return null;
    const v = await readVersion(db).first<{ dataVersion: number }>();
    return created({ id: row.id, dataVersion: v?.dataVersion ?? null });
  };
  const already = await stored();
  if (already) return already;
  const done = await commitStored(
    ctx,
    [
      roleGuard(db, member.fingerprint, set, MAY.comment),
      guard(db, `NOT EXISTS (SELECT 1 FROM comments WHERE ${same})`, ...sameParams),
      // A reply answers a public comment on this same proposal that its author has not withdrawn; a missing one reads as not-found.
      replyTo === undefined
        ? guard(db, "EXISTS (SELECT 1 FROM proposals WHERE set_id = ? AND id = ?)", set, proposal.id)
        : guard(
            db,
            "EXISTS (SELECT 1 FROM comments WHERE set_id = ? AND proposal_id = ? AND id = ? AND committee_only = 0 AND withdrawn_at IS NULL)",
            set,
            proposal.id,
            replyTo,
          ),
      db
        .prepare(
          "INSERT INTO comments (set_id, proposal_id, author_fingerprint, author_name, quote, body, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(set, proposal.id, member.fingerprint, member.name, quote ?? null, text_, replyTo ?? null, now),
      bump(db, now),
      readVersion(db),
    ],
    commentPatch(ctx, set, proposal.id),
  );
  if (done.conflict) {
    if (!(await roleStill(db, member.fingerprint, set, MAY.comment))) return refuse(403, "forbidden");
    return (await stored()) ?? (await shownRefusal(ctx)) ?? refuse(404, "not-found");
  }
  // results[3] is the comment insert (after the three guards); [5] is the version read.
  return created({ id: done.results[3]?.meta?.last_row_id ?? null, dataVersion: done.results[5]?.results?.[0]?.["dataVersion"] ?? null });
}

/**
 * POST /api/comment/withdraw {set, id}: the author alone marks their own public comment withdrawn while they still hold a role in the set.
 * The text stays in the record and there is no edit (SPEC §9); a second withdraw, or anyone else's, reads as not-found.
 */
async function withdrawComment(ctx: Ctx): Promise<Response> {
  const { db, member, body, now } = ctx;
  const set = body["set"];
  const id = body["id"];
  if (typeof set !== "string" || !SET_ID.test(set) || !positive(id)) return refuse(400, "bad-request");
  if (!mayDo(member, set, "comment")) return refuse(403, "forbidden");
  const row = await db
    .prepare(
      "SELECT proposal_id FROM comments WHERE id = ? AND set_id = ? AND committee_only = 0 AND author_fingerprint = ? AND withdrawn_at IS NULL",
    )
    .bind(id, set, member.fingerprint)
    .first<{ proposal_id: string }>();
  if (!row) return refuse(404, "not-found");
  const done = await commitStored(
    ctx,
    [
      roleGuard(db, member.fingerprint, set, MAY.comment),
      guard(
        db,
        "EXISTS (SELECT 1 FROM comments WHERE id = ? AND set_id = ? AND committee_only = 0 AND author_fingerprint = ? AND withdrawn_at IS NULL)",
        id,
        set,
        member.fingerprint,
      ),
      db.prepare("UPDATE comments SET withdrawn_at = ? WHERE id = ?").bind(now, id),
      bump(db, now),
      readVersion(db),
    ],
    commentPatch(ctx, set, row.proposal_id),
  );
  if (done.conflict)
    return (await roleStill(db, member.fingerprint, set, MAY.comment)) ? refuse(404, "not-found") : refuse(403, "forbidden");
  return created({ id, dataVersion: done.results[4]?.results?.[0]?.["dataVersion"] ?? null });
}

const DRAFT = ["set", "title", "sections", "blanks", "alternatives", "condition", "changes"] as const;
export const ROUTES: Route[] = [
  {
    label: "editions",
    path: /^\/api\/editions$/,
    keys: ["set", "expectedRevision", "slug", "title", "designation", "date", "today", "notes", "composite"],
    maxBytes: 60_000,
    run: publishEdition,
  },
  {
    label: "idea",
    path: /^\/api\/passage-ideas$/,
    keys: ["set", "ideaId", "anchor", "title", "question", "quote", "draft"],
    maxBytes: 1_300_000,
    run: captureIdea,
  },
  {
    label: "idea-edit",
    path: /^\/api\/passage-ideas\/([^/]+)\/edit$/,
    keys: [...DRAFT, "expectedRev"],
    maxBytes: 1_300_000,
    run: editIdea,
  },
  {
    label: "idea-file",
    path: /^\/api\/passage-ideas\/([^/]+)\/file$/,
    keys: ["set", "expectedRev", "expectedVisibility", "title", "sections", "placedOn"],
    maxBytes: 130_000,
    run: fileIdea,
  },
  {
    label: "idea-reply",
    path: /^\/api\/passage-ideas\/([^/]+)\/reply$/,
    keys: ["set", "replyId", "body"],
    maxBytes: 130_000,
    run: replyToIdea,
  },
  {
    label: "idea-resolve",
    path: /^\/api\/passage-ideas\/([^/]+)\/resolve$/,
    keys: ["set", "resolved"],
    maxBytes: 10_000,
    run: resolveIdea,
  },
  {
    label: "suggest",
    path: /^\/api\/wording-suggestions$/,
    keys: ["set", "target", "suggestionId", "sourceRev", "range", "replacement"],
    maxBytes: 130_000,
    run: suggestWording,
  },
  {
    label: "suggestion-review",
    path: /^\/api\/wording-suggestions\/([^/]+)\/review$/,
    keys: ["set", "expectedRev", "action", "reviewedRange"],
    maxBytes: 10_000,
    run: reviewSuggestion,
  },
  {
    label: "suggestion-withdraw",
    path: /^\/api\/wording-suggestions\/([^/]+)\/withdraw$/,
    keys: ["set"],
    maxBytes: 10_000,
    run: withdrawSuggestion,
  },
  {
    label: "comment",
    path: /^\/api\/comment$/,
    keys: ["set", "number", "quote", "replyTo", "body", "expectedVisibility"],
    maxBytes: 100_000,
    run: comment,
  },
  { label: "comment-withdraw", path: /^\/api\/comment\/withdraw$/, keys: ["set", "id"], maxBytes: 10_000, run: withdrawComment },
  {
    label: "propose",
    path: /^\/api\/propose$/,
    keys: [...DRAFT, "parent", "suggestionOffer", "refiledFrom", "filingKey", "parentRev", "minorityFor", "expectedVisibility"],
    maxBytes: 1_300_000,
    run: propose,
  },
  {
    label: "edit",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/edit$/,
    keys: [...DRAFT, "expectedRev", "expectedVisibility"],
    maxBytes: 1_300_000,
    run: edit,
  },
  {
    label: "agree",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/agree$/,
    keys: ["set", "expectedRev", "note", "date", "changes", "blanks", "title", "suggestionId", "expectedVisibility"],
    maxBytes: 1_300_000,
    run: agree,
  },
  {
    label: "placement",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/placement$/,
    keys: [
      "set",
      "decision",
      "expectedRev",
      "expected",
      "question",
      "placement",
      "carried",
      "date",
      "ballot",
      "note",
      "tally",
      "roll",
      "withoutObjection",
      "consensus",
    ],
    maxBytes: 50_000,
    run: placement,
  },
  {
    label: "correction",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/correction$/,
    keys: ["set", "corrects", "expected", "tally", "roll", "reason", "source", "date"],
    maxBytes: 50_000,
    run: correction,
  },
  {
    label: "rationale",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/rationale$/,
    keys: ["set", "decision", "revision", "heading", "expected", "text"],
    maxBytes: 50_000,
    run: submitRationale,
  },
  {
    label: "rationale-accept",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/rationale\/accept$/,
    keys: ["set", "id", "decision", "revision"],
    maxBytes: 10_000,
    run: acceptRationale,
  },
  {
    label: "rationale-decline",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/rationale\/decline$/,
    keys: ["set", "id", "decision", "revision"],
    maxBytes: 10_000,
    run: declineRationale,
  },
  {
    label: "assign",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/assign$/,
    keys: ["set", "to", "date"],
    maxBytes: 10_000,
    run: assign,
  },
  {
    label: "withdraw",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/withdraw$/,
    keys: ["set", "expectedRev", "action", "note", "date", "replacedBy"],
    maxBytes: 10_000,
    run: withdraw,
  },
  {
    label: "hold-over",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/hold-over$/,
    keys: ["set", "to", "note", "date", "expectedRev"],
    maxBytes: 10_000,
    run: holdOver,
  },
  {
    label: "hold-over-undo",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/hold-over\/undo$/,
    keys: ["set", "event", "date"],
    maxBytes: 10_000,
    run: undoHoldOver,
  },
  {
    label: "alternatives",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/alternatives$/,
    keys: ["set", "expectedRev", "alternatives"],
    maxBytes: 10_000,
    run: relate,
  },
  // The set's chair puts the title right, decided proposals included (SPEC §5).
  {
    label: "title",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/title$/,
    keys: ["set", "expectedRev", "title"],
    maxBytes: 10_000,
    run: chairTitle,
  },
  // And, once it is decided, the line saying what it depends on.
  {
    label: "condition",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/condition$/,
    keys: ["set", "expectedRev", "condition"],
    maxBytes: 10_000,
    run: chairCondition,
  },
  {
    label: "rebase",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/rebase$/,
    keys: ["set", "expectedRev", "scope", "expectedId"],
    maxBytes: 10_000,
    run: rebase,
  },
  {
    label: "goes-with",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/goes-with$/,
    keys: ["set", "add", "remove", "seen"],
    maxBytes: 10_000,
    run: goesWith,
  },
  { label: "fold", path: /^\/api\/proposal\/([1-9]\d{0,9})\/fold$/, keys: ["set", "expectedRev", "date"], maxBytes: 10_000, run: fold },
  {
    label: "status",
    path: /^\/api\/status$/,
    keys: [
      "set",
      "number",
      "event",
      "status",
      "note",
      "ballot",
      "date",
      "tally",
      "roll",
      "withoutObjection",
      "consensus",
      "asAmended",
      "expectedRev",
      "reconsidersEventId",
      "reopens",
      "opening",
    ],
    maxBytes: 50_000,
    run: status,
  },
  // Admin only. A set's documents are at most ~1 MB each; a seed names edits, not texts.
  {
    label: "admin-delete-set",
    path: /^\/api\/admin\/delete-set$/,
    keys: ["set", "expectedDataVersion"],
    maxBytes: 1_000,
    admin: true,
    run: deleteSet,
  },
  {
    label: "admin-import-document",
    path: /^\/api\/admin\/import-document$/,
    keys: ["set", "doc", "expectedSha", "text"],
    maxBytes: 1_100_000,
    admin: true,
    run: importDocument,
  },
  {
    label: "admin-import-set",
    path: /^\/api\/admin\/import-set$/,
    keys: ["config", "files", "create"],
    maxBytes: 5_000_000,
    admin: true,
    founder: mayFoundImport,
    run: importSet,
  },
  {
    label: "admin-committee-settings",
    path: /^\/api\/admin\/committee-settings$/,
    keys: ["set", "expected", "cycle", "convention", "committee_rules"],
    maxBytes: 20_000,
    // Admin, or the set's chair for the meeting date only: the handler checks.
    run: committeeSettings,
  },
  {
    label: "admin-new-term",
    path: /^\/api\/admin\/new-term$/,
    keys: ["set", "expectedDataVersion", "expected", "cycle", "convention", "committee_rules", "rows", "date"],
    maxBytes: 200_000,
    admin: true,
    run: newTerm,
  },
  // What became of a proposal its cycle closed: `event` is the close, or the latest outcome, it was read against (SPEC §19).
  {
    label: "admin-outcome",
    path: /^\/api\/admin\/outcome$/,
    keys: ["set", "number", "event", "note", "date"],
    maxBytes: 10_000,
    admin: true,
    run: outcome,
  },
  { label: "admin-seed", path: /^\/api\/admin\/seed$/, keys: ["seed"], maxBytes: 1_300_000, admin: true, founder: mayFoundSeed, run: seed },
  // Chairs and admins: the handler decides who may do what (an admin route would refuse chairs).
  {
    label: "members",
    path: /^\/api\/members$/,
    keys: ["action", "email", "id", "name", "set", "role", "admin", "founding", "confirm", "expectedDataVersion", "transition"],
    maxBytes: 10_000,
    run: members,
  },
  {
    label: "minority-report",
    path: /^\/api\/proposal\/([1-9]\d{0,9})\/minority-report$/,
    keys: ["set", "action", "for", "rev", "note", "was", "seen"],
    maxBytes: 10_000,
    run: minorityReport,
  },
  { label: "meeting", path: /^\/api\/meeting$/, keys: ["set", "item"], maxBytes: 1024, bucket: "meeting", run: setMeetingItem },
  { label: "rankings", path: /^\/api\/rankings$/, keys: ["set", "order", "out"], maxBytes: 24_000, run: saveRanking },
  { label: "report-order", path: /^\/api\/report-order$/, keys: ["set", "expected", "order"], maxBytes: 20_000, run: reportOrder },
  {
    label: "status-group",
    path: /^\/api\/status-group$/,
    keys: ["set", "items", "status", "date", "note", "tally", "withoutObjection", "consensus"],
    maxBytes: 8_000,
    run: statusGroup,
  },
  { label: "status-group-undo", path: /^\/api\/status-group\/undo$/, keys: ["set", "group", "date"], maxBytes: 1_000, run: undoGroup },
  { label: "meeting-order", path: /^\/api\/meeting-order$/, keys: ["set", "expected", "order"], maxBytes: 20_000, run: meetingOrder },
  // Members and chairs of the proposal's set: the handler checks the role.
  { label: "review", path: /^\/api\/review$/, keys: ["set", "number", "expectedRev"], maxBytes: 2_000, run: postReview },
  { label: "admin-review-test", path: /^\/api\/admin\/review-test$/, keys: ["model"], maxBytes: 2_000, admin: true, run: testReview },
  {
    label: "admin-review-settings",
    path: /^\/api\/admin\/review-settings$/,
    keys: [
      "enabled",
      "model",
      "instructions",
      "mode",
      "hourlyLimit",
      "personHourlyLimit",
      "confirmThirdParty",
      "confirmHost",
      "confirmVisibility",
    ],
    maxBytes: 20_000,
    admin: true,
    run: saveReviewSettings,
  },
  {
    label: "admin-settings",
    path: /^\/api\/admin\/settings$/,
    keys: ["visibility", "confirmOpen", "easterEggs", "organization", "branding", "minorityReport", "shown"],
    maxBytes: 10_000,
    admin: true,
    run: settings,
  },
  { label: "admin-export-start", path: /^\/api\/admin\/export\/start$/, keys: [], maxBytes: 1024, admin: true, run: exportStart },
  {
    label: "admin-export-page",
    path: /^\/api\/admin\/export\/page$/,
    keys: ["version", "table", "after"],
    maxBytes: 1024,
    admin: true,
    unmetered: true,
    run: exportPage,
  },
  {
    label: "admin-export-end",
    path: /^\/api\/admin\/export\/end$/,
    keys: ["version"],
    maxBytes: 1024,
    admin: true,
    unmetered: true,
    run: exportEnd,
  },
  {
    label: "admin-restore-start",
    path: /^\/api\/admin\/restore\/start$/,
    keys: ["requestId"],
    maxBytes: 1024,
    admin: true,
    run: stageStart,
  },
  {
    label: "admin-restore-chunk",
    path: /^\/api\/admin\/restore\/chunk$/,
    keys: ["session", "seq", "items"],
    maxBytes: MAX_CHUNK_BYTES,
    admin: true,
    unmetered: true,
    run: stageChunk,
  },
  {
    label: "admin-restore-seal",
    path: /^\/api\/admin\/restore\/seal$/,
    keys: ["session", "nextSeq"],
    maxBytes: 1024,
    admin: true,
    run: stageSeal,
  },
  {
    label: "admin-restore-cancel",
    path: /^\/api\/admin\/restore\/cancel$/,
    keys: ["session"],
    maxBytes: 1024,
    admin: true,
    run: stageCancel,
  },
  {
    label: "admin-restore-validate",
    path: /^\/api\/admin\/restore\/validate$/,
    keys: ["session"],
    maxBytes: 1024,
    admin: true,
    unmetered: true,
    run: stageValidate,
  },
  {
    label: "admin-restore-finish",
    path: /^\/api\/admin\/restore\/finish$/,
    keys: ["session", "confirmOpen", "confirmRights"],
    maxBytes: 1024,
    admin: true,
    run: stageFinish,
  },
];

/** The response for a write route, or null for any other path. */
export async function handleWrite(request: Request, deps: WriteDeps): Promise<Response | null> {
  const url = new URL(request.url);
  let params: string[] = [];
  const route = ROUTES.find((r) => {
    const m = r.path.exec(url.pathname);
    if (m) params = m.slice(1);
    return m !== null;
  });
  if (!route) return null;
  if (request.method !== "POST") return refuse(405, "method-not-allowed", { allow: "POST" });
  // Refuse requests from other origins, including sibling subdomains, before checking credentials.
  const site = request.headers.get("sec-fetch-site");
  if (request.headers.get("origin") !== url.origin || (site !== null && site !== "same-origin" && site !== "none"))
    return refuse(403, "bad-origin");

  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  let print: string;
  try {
    print = await deps.fingerprint(who.email);
  } catch {
    return refuse(500, "not-configured");
  }
  // The browser names who it began the save as: Access may now name someone else (shared cookie), and the record must not be theirs.
  const began = request.headers.get("x-librecanon-owner");
  if (began !== null && began !== (await sha256Hex("activity:" + print))) return refuse(409, "identity-changed");
  let usedQueries = 0;
  const db = meteredDb(deps.db, (n) => {
    usedQueries += n;
  });
  let member: Member | undefined;
  try {
    member = await memberOf(db, print);
  } catch {
    console.error("write: members unavailable");
    return refuse(503, "unavailable");
  }
  if (!member) return refuse(403, "not-on-list");
  // The name goes on every record, so one that could break rendering or exports is a broken roster row, not a request.
  if (!isStoredName(member.name)) return refuse(500, "bad-member-name");
  if (deps.limit && !(route.unmetered && member.admin)) {
    let allowed: boolean;
    try {
      allowed = await deps.limit(route.bucket ? `${print}:${route.bucket}` : print);
    } catch {
      console.error("write: limiter unavailable");
      return refuse(503, "unavailable"); // a limiter that cannot answer does not wave writes through
    }
    if (!allowed) return refuse(429, "rate-limited");
  }

  // An admin route is for admins: anyone else is refused before the body is read, so they cannot make the Worker buffer or parse it.
  if (route.admin && !member.admin && !route.founder?.(member)) return refuse(403, "forbidden");

  const body = await readJson(request, route.keys, route.maxBytes);
  if (body instanceof Response) return body;
  try {
    // The form said who would read this: refuse it when that is no longer true (SPEC §9). `commitStored` holds it through the write.
    const shown = body["expectedVisibility"];
    // Filing an idea checks its own, as it did before.
    const held = route.label === "idea-file" ? undefined : shown;
    if (held !== undefined) {
      if (held !== "private" && held !== "redacted" && held !== "public") return refuse(400, "bad-request");
      const row = await db.prepare("SELECT visibility FROM instance_settings WHERE id = 1").first<{ visibility: string }>();
      if (row?.visibility !== held) return refuse(409, "visibility-changed");
    }
    const now = deps.now?.() ?? new Date().toISOString();
    return await route.run(
      { deps, db, member, body, now, route: route.label, queries: () => usedQueries, ...(typeof held === "string" && { shown: held }) },
      params,
    );
  } catch {
    console.error("write: failed"); // the step only: an error here can hold SQL
    return refuse(503, "unavailable");
  }
}
