import {
  editionHistory,
  freezeEdition,
  nextEditionSlug,
  yearEditions,
  type PublicationProblem,
  type PublishEditionInput,
} from "../core/edition";
import { PROPOSAL_ID } from "./propose";
import { diffEditions } from "../core/report";
import { editionDoc, refuse } from "./read";
import { badDate, callerDay } from "./status";
import { assembleSnapshot } from "./snapshot";
import {
  SET_ID,
  bump,
  byteLength,
  commit,
  created,
  guard,
  isObj,
  oneLine,
  readVersion,
  roleGuard,
  roleStill,
  text,
  type Ctx,
} from "./writeKit";

const CHAIR = ["chair"] as const;
/** The year, then the edition's name (SPEC §18), in the characters the `editions` table takes. Which one is next is `nextEditionSlug`'s to say. */
const SLUG = /^(?:[a-z0-9][a-z0-9-]*-)?(?:final|(?:draft|supplement)-[1-9]\d{0,8})$/;

function compositeInput(raw: unknown): PublishEditionInput["composite"] | undefined {
  if (!isObj(raw)) return undefined;
  if (raw["included"] === false) {
    const reason = text(raw["reason"], 1_000);
    return reason && Object.keys(raw).every((k) => k === "included" || k === "reason") ? { included: false, reason } : undefined;
  }
  if (raw["included"] !== true || Object.keys(raw).some((k) => !["included", "ids", "blanks", "order"].includes(k))) return undefined;
  const { ids, blanks, order } = raw;
  if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !PROPOSAL_ID.test(id)))) return undefined;
  if (
    order !== undefined &&
    (!Array.isArray(order) || order.length !== 2 || order.some((id) => typeof id !== "string" || !PROPOSAL_ID.test(id)))
  )
    return undefined;
  if (
    blanks !== undefined &&
    (!isObj(blanks) ||
      Object.entries(blanks).some(
        ([id, picks]) => !PROPOSAL_ID.test(id) || !isObj(picks) || Object.values(picks).some((value) => typeof value !== "string"),
      ))
  )
    return undefined;
  return {
    included: true,
    ...(ids !== undefined && { ids: ids as string[] }),
    ...(order !== undefined && { order: order as [string, string] }),
    ...(blanks !== undefined && { blanks: blanks as Record<string, Record<string, string>> }),
  };
}

function input(body: Record<string, unknown>): PublishEditionInput | undefined {
  const { set, expectedRevision, slug, designation, date } = body;
  const title = oneLine(body["title"], 250);
  const notes = body["notes"] === undefined || body["notes"] === "" ? undefined : text(body["notes"], 12_000);
  const composite = compositeInput(body["composite"]);
  if (
    typeof set !== "string" ||
    !SET_ID.test(set) ||
    typeof expectedRevision !== "number" ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 1 ||
    typeof slug !== "string" ||
    // Room for the longest cycle the settings take (200 characters, some of which lower-case to two) and the name.
    slug.length > 500 ||
    !SLUG.test(slug) ||
    !title ||
    !composite ||
    (designation !== "draft" && designation !== "final" && designation !== "supplement") ||
    typeof date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    (body["notes"] !== undefined && body["notes"] !== "" && notes === undefined)
  )
    return undefined;
  return { set, expectedRevision, slug, title, designation, date, ...(notes !== undefined && { notes }), composite };
}

const problemText = ({ code, id, headings }: PublicationProblem): string => {
  if (code === "missing-fields") return `#${id}: complete ${headings?.join(", ")}.`;
  if (code === "behind") return `#${id}: update it to the current text before publishing.`;
  if (code === "unavailable-wording") return `${id ? `#${id}: ` : ""}Exact wording could not be verified.`;
  if (code === "empty-package") return "No proposal is recommended yet.";
  return "Review the choices for the full text as amended.";
};

export async function publishEdition({ db, member, body, now }: Ctx): Promise<Response> {
  const request = input(body);
  if (!request) return refuse(400, "bad-request");
  const { set, expectedRevision, slug, title, designation } = request;
  if (member.roles[set] !== "chair") return refuse(403, "forbidden");
  // The instance's day as the chair's browser sends it, as in the year's close: it settles what is still held over and whether the meeting is ahead.
  const today = callerDay(body["today"], now);
  if (today === undefined) return badDate();

  const snapshot = await assembleSnapshot(db);
  if (snapshot.revision !== expectedRevision) return refuse(409, "stale-preview");
  const current = snapshot.sets.find((s) => s.id === set);
  if (!current) return refuse(404, "not-found");
  if (slug !== nextEditionSlug(current, designation)) return refuse(409, "edition-sequence");

  const frozen = freezeEdition(snapshot, { ...request, today });
  if (!frozen.ok)
    return Response.json(
      {
        error: "publication-problems",
        problems: frozen.problems.map(problemText),
        publicationProblems: frozen.problems,
      },
      { status: 422, headers: { "cache-control": "private, no-store" } },
    );

  const payload = frozen.payload;
  if (designation === "supplement") {
    const editions = yearEditions(current);
    const final = editions.find((e) => e.designation === "final");
    const previous = editionHistory(editions)[0];
    if (!final || !previous) return refuse(409, "edition-sequence");
    const row = await db
      .prepare("SELECT * FROM editions WHERE set_id = ? AND slug = ?")
      .bind(set, previous.slug)
      .first<Record<string, unknown>>();
    if (!row) return refuse(409, "stale-preview");
    const older = editionDoc(row, set, previous.slug);
    const next = { ...payload, set, slug, name: title, designation, publishedBy: member.name, publishedAt: now };
    const diff = diffEditions(older, next);
    const changed = new Set([...diff.added, ...diff.changed.map((item) => item.id)]);
    const cutChanged = [...diff.cutNew, ...diff.cutChanged].filter((id) => !diff.removed.includes(id));
    payload.supplement = {
      final: final.slug,
      previous: previous.slug,
      // A dropped recommendation may still be printed, as a minority report on its own decision.
      removed: older.package.filter((id) => !payload.package.includes(id)),
      changed: payload.proposals
        .filter((p) => changed.has(p.id))
        .map((p) => p.id)
        .concat(diff.removed, cutChanged),
    };
  }
  const serialized = JSON.stringify(payload);
  const fields = [set, slug, title, designation, member.name, now, serialized];
  // Leave room for SQLite's row encoding within the D1 2 MB row limit.
  if (fields.reduce((sum, field) => sum + byteLength(field), 0) > 1_999_900) return refuse(413, "edition-too-large");
  const stored = { title, designation, published_by_name: member.name, published_at: now, snapshot_json: serialized };
  // What no reader could open is a fault; what only a restore would refuse is the set's settings, and said so.
  editionDoc(stored, set, slug);
  try {
    editionDoc(stored, set, slug, true);
  } catch (error) {
    return Response.json(
      {
        error: "publication-problems",
        problems: [`The edition could not be read back (${(error as Error).message}). Check the set's settings.`],
        publicationProblems: [],
      },
      { status: 422, headers: { "cache-control": "private, no-store" } },
    );
  }
  const result = await commit(db, [
    roleGuard(db, member.fingerprint, set, CHAIR),
    guard(db, "EXISTS (SELECT 1 FROM instance_settings WHERE id = 1 AND data_version = ?)", expectedRevision),
    guard(db, "NOT EXISTS (SELECT 1 FROM editions WHERE set_id = ? AND slug = ?)", set, slug),
    db
      .prepare(
        "INSERT INTO editions (set_id, slug, title, designation, published_by_name, published_at, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(...fields),
    bump(db, now),
    readVersion(db),
  ]);
  if (result.conflict)
    return (await roleStill(db, member.fingerprint, set, CHAIR)) ? refuse(409, "stale-preview") : refuse(403, "forbidden");
  return created({ set, slug, dataVersion: result.results.at(-1)?.results?.[0]?.["dataVersion"] });
}
