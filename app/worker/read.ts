import { readDocumentChanges } from "./documentChanges";
import { cycleCloseOf } from "../core/newTerm";
import { FILING_KEY, PROPOSAL_ID } from "../core/ids";
// Read routes of the Worker: GET /api/snapshot, /api/version and /api/editions/* (SPEC §7, §10), the sign-in routes
// (/api/whoami, /api/session, /api/login), the roster read (GET /api/members), and the one sign-in gate they share. Everything here fails closed: no refusal says why beyond a short code, and
// no database error text, email address or fingerprint ever reaches the caller.
import { readMeetingItem } from "./meetingNow";
import { readRankings } from "./rankings";
import { editionBaseShas, type ClosingItem, type EditionExtras } from "../core/edition";
import { sha256Hex } from "../core/hash";
import { isStoredName } from "../core/members";
import { ANONYMOUS, redactEdition, redactSnapshot } from "../core/redact";
import {
  BACKUP_FORMAT_V,
  CONFIG_FORMAT_V,
  EDITION_FORMAT_V,
  ENGINE_VERSION,
  SNAPSHOT_FORMAT_V,
  type Correction,
  type CutItem,
  type EditionDoc,
  type FrozenProposal,
  type StatusEntry,
  type Snapshot,
  type VersionInfo,
  type Visibility,
  type Wording,
} from "../core/snapshot";
import type { D1, D1Statement } from "./d1";
import { readPassageIdeas, readSuggestionActivity } from "./passageIdeas";
import { readRationales } from "./rationale";
import { readReview } from "./review";
import { adminReviewRead } from "./reviewSettings";
import { adminLogRead } from "./auditLog";
import { assembleSnapshot } from "./snapshot";
import { PLACEHOLDER_ENGINE, readStored, storeSnapshot, storingEngine } from "./storedBody";
import { SET_ID, isObj, memberOf, oneLine, type Member } from "./writeKit";
import { driftOf, driftStatement } from "./signInState";
import { isDate } from "./status";

/** The slice of the Cloudflare Cache API used (`caches.default`). Keys are synthetic URLs the Worker builds itself. */
export type EdgeCache = { match(key: string): Promise<Response | undefined>; put(key: string, response: Response): Promise<void> };

export type ReadDeps = {
  db: D1;
  /** The verified sign-in, or the refusal to return (Access JWT, SPEC §10). */
  verify(request: Request): Promise<{ email: string } | Response>;
  /** HMAC fingerprint of an email; rejects when the key is not configured. */
  fingerprint(email: string): Promise<string>;
  now?: () => string;
  /** The edge cache for open instances; without one every read builds from D1. */
  cache?: EdgeCache;
  /** The running engine version, part of every cache key; defaults to this build's. */
  engine?: string;
  /** The machine-review endpoint and key, from REVIEW_BASE_URL and the REVIEW_API_KEY secret; absent when either is unset or invalid. Never stored in D1 or sent to a browser. */
  review?: { baseUrl: string; key: string };
};

const PRIVATE = { "content-type": "application/json", "cache-control": "private, no-store" };
export const refuse = (status: number, error: string, extra: Record<string, string> = {}): Response =>
  new Response(JSON.stringify({ error }), { status, headers: { ...PRIVATE, ...extra } });

/** The same response, marked uncacheable everywhere: private data must never be stored and replayed. */
function uncacheable(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "private, no-store");
  for (const name of ["cdn-cache-control", "cloudflare-cdn-cache-control", "surrogate-control", "expires"]) headers.delete(name);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** A refusal handed to us by the sign-in check: uncacheable, and JSON (a string body defaults to text/plain). */
export function privately(response: Response): Response {
  const out = uncacheable(response);
  if (!(out.headers.get("content-type") ?? "").includes("json")) out.headers.set("content-type", "application/json");
  return out;
}

/** What the gate learned: whether anyone may read, and the settings row it read to decide (the only D1 read an open cache hit costs). */
export type Allowed = { open: boolean; visibility: Visibility; dataVersion: number };

const unavailable = (where: string): Response => {
  console.error(`read: ${where} unavailable`); // names the step only: never the error, which can hold SQL
  return refuse(503, "unavailable");
};

/**
 * The refusal for this request, or `{ open }` when it may be served: `open` is true when the instance's visibility is one
 * of `openFor` (anyone may read), false when a verified member may. Otherwise it needs a verified sign-in and a current
 * row in D1 `members`. Visibility comes only from D1; a missing row, an unknown value or a database error is never open.
 */
export async function gate(request: Request, deps: ReadDeps, openFor: readonly Visibility[]): Promise<Response | Allowed> {
  let settings: { visibility: string; data_version: number } | null;
  try {
    settings = await deps.db
      .prepare("SELECT data_version, visibility FROM instance_settings WHERE id = 1")
      .first<{ visibility: string; data_version: number }>();
  } catch {
    return unavailable("settings");
  }
  if (!settings) return unavailable("settings");
  const visibility = settings.visibility as Visibility;
  const dataVersion = Number(settings.data_version);
  if (openFor.includes(visibility)) return { open: true, visibility, dataVersion };

  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  let print: string;
  try {
    print = await deps.fingerprint(who.email);
  } catch {
    return refuse(500, "not-configured");
  }
  try {
    if (!(await deps.db.prepare("SELECT 1 AS ok FROM members WHERE fingerprint = ?").bind(print).first()))
      return refuse(403, "not-on-list");
  } catch {
    return unavailable("members");
  }
  return { open: false, visibility, dataVersion };
}

const VERSION: VersionInfo = {
  engine: ENGINE_VERSION,
  formats: { snapshot: SNAPSHOT_FORMAT_V, config: CONFIG_FORMAT_V, backup: BACKUP_FORMAT_V, edition: EDITION_FORMAT_V },
};

const NAME = /^[a-z0-9][a-z0-9-]*$/;
const JSON_HEADERS = { "content-type": "application/json" };

/** `If-None-Match` names this validator (weak comparison, as the HTTP rules say for GET). */
const matches = (header: string | null, etag: string): boolean =>
  (header ?? "").split(",").some((v) => v.trim() === "*" || v.trim().replace(/^W\//, "") === etag.replace(/^W\//, ""));

/** A built body, with the visibility and `data_version` it was actually built from (not the ones read a moment earlier). */
type Built = Answer | Response;
/** `body` is null where the record holds no such thing: that answer (404) is kept in the edge cache like any other. */
type Answer = { body: string | null; revision: number; visibility: Visibility };

const FROZEN_PROPOSAL_FIELDS = {
  id: true,
  title: true,
  number: true,
  author: true,
  cycle: true,
  status: true,
  statusHistory: true,
  considerationHistory: true,
  reportNumber: true,
  origin: true,
  passedFirst: true,
  minorityReport: true,
  condition: true,
  conditionTyped: true,
  revision: true,
  blanks: true,
  body: true,
  edits: true,
  alternatives: true,
  goesWith: true,
  statusLabel: true,
  decisionId: true,
  passages: true,
  procedure: true,
  locations: true,
  also: true,
  chose: true,
  placementHistory: true,
  placement: true,
  rationales: true,
} satisfies Record<keyof FrozenProposal, true>;

const counted = (v: unknown): boolean =>
  isObj(v) && Object.keys(v).length === 3 && ["yes", "no", "abstain"].every((k) => Number.isSafeInteger(v[k]));
/** Fields the edition reader prints as text, a count and a roll: each absent or of the printed shape. */
const PRINTED = ["id", "status", "question", "date", "by", "note", "ballot", "reason", "source"];
const printable = (e: Record<string, unknown>): boolean =>
  PRINTED.every((k) => e[k] === undefined || typeof e[k] === "string") &&
  // One manner only (SPEC §5): a count or roll, unanimous consent, or a reported consensus.
  [e["tally"] || e["roll"], e["withoutObjection"], e["consensus"]].filter(Boolean).length <= 1 &&
  (e["tally"] === undefined || counted(e["tally"])) &&
  (e["roll"] === undefined ||
    (Array.isArray(e["roll"]) &&
      e["roll"].every((r) => isObj(r) && Object.keys(r).length === 2 && typeof r["member"] === "string" && typeof r["vote"] === "string")));
/** A frozen history list whose entries and corrections the edition reader can print; each correction carries a count (absent is fine). */
const recorded = (list: unknown): boolean =>
  list === undefined ||
  (Array.isArray(list) &&
    list.every(
      (e) =>
        isObj(e) &&
        printable(e) &&
        (e["corrections"] === undefined ||
          (Array.isArray(e["corrections"]) && e["corrections"].every((c) => isObj(c) && counted(c["tally"]) && printable(c)))),
    ));

/** The keys a frozen appendix item and its records may carry: anything else is refused, as for frozen proposals. */
const CUT_FIELDS = new Set(["id", "title", "number", "statusLabel", "decision", "vote", "amendments"] satisfies (keyof CutItem)[]);
const CUT_DECISION_FIELDS = new Set([
  "id",
  "status",
  "date",
  "by",
  "note",
  "tally",
  "ballot",
  "roll",
  "withoutObjection",
  "consensus",
  "asAmended",
  "reconsiders",
  "boundRev",
  "corrections",
] satisfies (keyof CutItem["decision"])[]);
const CUT_VOTE_FIELDS = new Set([
  "id",
  "decision",
  "question",
  "placement",
  "carried",
  "boundRev",
  "date",
  "by",
  "note",
  "ballot",
  "tally",
  "roll",
  "withoutObjection",
  "consensus",
  "corrections",
] satisfies (keyof CutItem["vote"])[]);
const AMENDMENT_FIELDS = new Set(["id", "title"]);
const CORRECTION_FIELDS = new Set(["id", "tally", "roll", "reason", "source", "by", "date", "recordedAt"] satisfies (keyof Correction)[]);
const only = (v: Record<string, unknown>, keys: Set<string>) => Object.keys(v).every((k) => keys.has(k));
const corrections = (v: Record<string, unknown>) =>
  v["corrections"] === undefined || (v["corrections"] as unknown[]).every((c) => only(c as Record<string, unknown>, CORRECTION_FIELDS));
/** Frozen accepted rationales: the heading and text the body used, and who accepted them when (absent when there are none). */
const accepted = (list: unknown): boolean =>
  list === undefined ||
  (Array.isArray(list) &&
    list.every(
      (r) =>
        isObj(r) &&
        ["id", "heading", "text", "decision", "acceptedBy", "acceptedAt"].every((k) => typeof r[k] === "string") &&
        Number.isSafeInteger(r["revision"]),
    ));

/** What a frozen item goes with: ids, and the standing of one the edition leaves out. */
const together = (list: unknown): boolean =>
  list === undefined ||
  (Array.isArray(list) &&
    list.every(
      (x) =>
        isObj(x) &&
        typeof x["id"] === "string" &&
        PROPOSAL_ID.test(x["id"]) &&
        (x["standing"] === undefined || typeof x["standing"] === "string") &&
        only(x, new Set(["id", "standing"])),
    ));

/** The text of a published edition, from its columns and its frozen record. Picks known top-level fields only; throws when unreadable. */
export function editionDoc(row: Record<string, unknown>, set: string, slug: string, strict = false): EditionDoc & EditionExtras {
  const f = JSON.parse(String(row["snapshot_json"])) as Record<string, unknown> | null;
  if (
    typeof f !== "object" ||
    f === null ||
    f["v"] !== EDITION_FORMAT_V ||
    !Array.isArray(f["package"]) ||
    !Array.isArray(f["documents"]) ||
    !Array.isArray(f["proposals"]) ||
    typeof f["composite"] !== "object" ||
    f["composite"] === null
  )
    throw new Error("edition unreadable");
  if (
    f["proposals"].some(
      (p: unknown) =>
        !isObj(p) ||
        typeof p["id"] !== "string" ||
        !PROPOSAL_ID.test(p["id"]) ||
        [p["also"], p["chose"], p["conditionTyped"]].some((line) => line !== undefined && typeof line !== "string") ||
        Object.keys(p).some((field) => !Object.hasOwn(FROZEN_PROPOSAL_FIELDS, field)) ||
        (p["passedFirst"] !== undefined && oneLine(p["passedFirst"], 200) === undefined) ||
        !recorded(p["statusHistory"]) ||
        !recorded(p["placementHistory"]) ||
        !accepted(p["rationales"]) ||
        !together(p["goesWith"]) ||
        (p["placement"] !== undefined && p["placement"] !== "reserve"),
    )
  )
    throw new Error("edition has unsupported proposal fields");
  const common = {
    set,
    slug,
    name: String(row["title"]),
    designation: String(row["designation"]) as EditionDoc["designation"],
    date: String(row["published_at"]),
    publishedBy: String(row["published_by_name"]),
    ...(typeof f["notes"] === "string" && { notes: f["notes"] }),
    package: f["package"] as EditionDoc["package"],
    composite: f["composite"] as EditionDoc["composite"],
    proposals: f["proposals"] as EditionDoc["proposals"],
  };
  const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
  const proposalIds = new Set(common.proposals.map((p) => p.id));
  if (
    !strings(f["package"]) ||
    new Set(f["package"]).size !== f["package"].length ||
    f["package"].some((id) => !proposalIds.has(id)) ||
    proposalIds.size !== common.proposals.length
  )
    throw new Error("edition package unreadable");
  for (const p of common.proposals) {
    const blanksOk =
      isObj(p.blanks) && Object.values(p.blanks).every((b) => isObj(b) && typeof b["label"] === "string" && strings(b["candidates"]));
    if (
      !Array.isArray(p.body) ||
      p.body.some((part) => !isObj(part) || typeof part["heading"] !== "string" || typeof part["text"] !== "string") ||
      !Array.isArray(p.passages) ||
      p.passages.some(
        (item) =>
          !isObj(item) ||
          typeof item["doc"] !== "string" ||
          typeof item["statement"] !== "string" ||
          !strings(item["current"]) ||
          !strings(item["proposed"]) ||
          (item["consequential"] !== undefined && typeof item["consequential"] !== "string"),
      ) ||
      !Array.isArray(p.statusHistory) ||
      !Array.isArray(p.considerationHistory) ||
      !isObj(p.edits) ||
      !blanksOk ||
      typeof p.title !== "string"
    )
      throw new Error("edition proposal unreadable");
  }
  // Restore rejects extra keys. Reads project the same fields from records already stored.
  function pick<T extends object>(value: T, keys: readonly (keyof T)[]): T {
    if (!isObj(value)) throw new Error("edition field unreadable");
    const allowed = new Set<PropertyKey>(keys);
    if (strict && Object.keys(value).some((key) => !allowed.has(key))) throw new Error("edition has unsupported nested fields");
    return Object.fromEntries(Object.entries(value).filter(([key]) => allowed.has(key))) as T;
  }
  const blanks = (values: Wording["blanks"]): Wording["blanks"] =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, pick(value, ["label", "candidates"])]));
  const wording = (value: Wording): Wording => {
    const fields = pick(value, ["boundRev", "baseShas", "blanks", "edits"]);
    return {
      ...fields,
      blanks: blanks(fields.blanks),
      edits:
        fields.edits === null || fields.edits === "current"
          ? fields.edits
          : Object.fromEntries(Object.entries(fields.edits).map(([id, edit]) => [id, pick(edit, ["baseSha", "edits"])])),
    };
  };
  const counts = (values: Correction[]): Correction[] =>
    values.map((c) => pick(c, ["id", "tally", "roll", "reason", "source", "by", "date", "recordedAt"]));
  const status = (entry: StatusEntry): StatusEntry => ({
    ...pick(entry, [
      "id",
      "status",
      "date",
      "by",
      "note",
      "tally",
      "ballot",
      "roll",
      "withoutObjection",
      "consensus",
      "asAmended",
      "keptOut",
      "reconsiders",
      "boundRev",
      "wording",
      "corrections",
    ]),
    ...(entry.wording && { wording: wording(entry.wording) }),
    ...(entry.corrections && { corrections: counts(entry.corrections) }),
  });
  common.proposals = common.proposals.map((p) => ({
    ...p,
    body: p.body.map((part) => pick(part, ["heading", "text"])),
    passages: p.passages?.map((part) => pick(part, ["doc", "current", "proposed", "statement", "consequential"])),
    blanks: blanks(p.blanks),
    statusHistory: p.statusHistory.map(status),
    considerationHistory: p.considerationHistory.map((entry) => ({
      ...pick(entry, ["id", "action", "boundRev", "wording", "fromRev", "fromWording", "by", "date", "authorization"]),
      ...(entry.wording && { wording: wording(entry.wording) }),
      ...(entry.fromWording && { fromWording: wording(entry.fromWording) }),
    })),
    ...(p.placementHistory && {
      placementHistory: p.placementHistory.map((entry) => ({
        ...pick(entry, [
          "id",
          "decision",
          "question",
          "placement",
          "carried",
          "boundRev",
          "date",
          "by",
          "note",
          "tally",
          "ballot",
          "roll",
          "withoutObjection",
          "consensus",
          "corrections",
        ]),
        ...(entry.corrections && { corrections: counts(entry.corrections) }),
      })),
    }),
    ...(p.rationales && {
      rationales: p.rationales.map((r) => pick(r, ["id", "heading", "text", "decision", "revision", "acceptedBy", "acceptedAt"])),
    }),
    ...(p.minorityReport && {
      minorityReport: {
        ...pick(p.minorityReport, ["for", "declaredBy", "declaredAt", "signers"]),
        signers: p.minorityReport.signers.map((signer) => pick(signer, ["name", "note"])),
      },
    }),
    ...(p.procedure && { procedure: pick(p.procedure, ["label", "detail"]) }),
  }));
  common.composite = common.composite.included
    ? pick(common.composite, ["included", "choices", "ids", "blanks"])
    : pick(common.composite, ["included", "reason"]);
  const { date, organization, committee, cycle, baseTexts } = f;
  if (
    typeof date !== "string" ||
    typeof organization !== "string" ||
    typeof committee !== "string" ||
    typeof cycle !== "string" ||
    !isObj(baseTexts)
  )
    throw new Error("edition metadata unreadable");
  const documents = (f["documents"] as unknown[]).map((d) => {
    if (!isObj(d) || typeof d["id"] !== "string" || typeof d["sha"] !== "string" || typeof d["title"] !== "string")
      throw new Error("edition document unreadable");
    return {
      id: d["id"],
      sha: d["sha"],
      title: d["title"],
      ...(d["structure"] !== undefined && {
        structure:
          typeof d["structure"] === "string"
            ? d["structure"]
            : pick(d["structure"] as Exclude<EditionDoc["documents"][number]["structure"], string | undefined>, [
                "level1",
                "level2",
                "numbering",
                "level2_marker",
                "item_markers",
              ]),
      }),
    };
  });
  const hashes = editionBaseShas(documents, common.proposals);
  if (
    Object.keys(baseTexts).length !== hashes.size ||
    [...hashes].some((sha) => !/^[a-f0-9]{64}$/.test(sha) || typeof baseTexts[sha] !== "string")
  )
    throw new Error("edition bases unreadable");
  const { compositeTexts, compositeBadges, interactions, cut, supplement } = f;
  if (common.composite.included === true) {
    if (
      !isObj(compositeTexts) ||
      Object.keys(compositeTexts).length !== documents.length ||
      documents.some((d) => typeof compositeTexts[d.id] !== "string") ||
      !strings(common.composite.ids) ||
      common.composite.ids.some((id) => !common.package.includes(id))
    )
      throw new Error("edition composite unreadable");
  } else if (common.composite.included !== false || typeof common.composite.reason !== "string" || compositeTexts !== undefined) {
    throw new Error("edition omission unreadable");
  }
  if (
    compositeBadges !== undefined &&
    (!common.composite.included ||
      !isObj(compositeBadges) ||
      Object.entries(compositeBadges).some(
        ([doc, badges]) =>
          !documents.some((d) => d.id === doc) ||
          !Array.isArray(badges) ||
          badges.some(
            (badge: unknown) =>
              !isObj(badge) ||
              typeof badge["line"] !== "number" ||
              !Number.isSafeInteger(badge["line"]) ||
              badge["line"] < 0 ||
              !strings(badge["ids"]) ||
              badge["ids"].some((id) => !common.package.includes(id)),
          ),
      ))
  )
    throw new Error("edition badges unreadable");
  if (interactions !== undefined && !strings(interactions)) throw new Error("edition interactions unreadable");
  // Each cut item, and each amendment that left with it: out of the package and listed once. Its vote carried a cut of the
  // recommendation frozen with it (no bound wording), and every record holds only known keys of a printable shape.
  if (cut !== undefined) {
    const named = (v: unknown) =>
      isObj(v) &&
      typeof v["id"] === "string" &&
      PROPOSAL_ID.test(v["id"]) &&
      !common.package.includes(v["id"]) &&
      typeof v["title"] === "string";
    const items = Array.isArray(cut) ? cut : [];
    const ids = items.flatMap((c: unknown) =>
      isObj(c) ? [c["id"], ...(Array.isArray(c["amendments"]) ? c["amendments"].map((a: unknown) => isObj(a) && a["id"]) : [])] : [c],
    );
    const amendment = (a: unknown) => named(a) && only(a as Record<string, unknown>, AMENDMENT_FIELDS);
    const item = (c: unknown): boolean =>
      isObj(c) &&
      named(c) &&
      only(c, CUT_FIELDS) &&
      typeof c["statusLabel"] === "string" &&
      Number.isSafeInteger(c["number"]) &&
      isObj(c["decision"]) &&
      only(c["decision"], CUT_DECISION_FIELDS) &&
      typeof c["decision"]["id"] === "string" &&
      typeof c["decision"]["status"] === "string" &&
      recorded([c["decision"]]) &&
      corrections(c["decision"]) &&
      isObj(c["vote"]) &&
      only(c["vote"], CUT_VOTE_FIELDS) &&
      c["vote"]["placement"] === "cut" &&
      c["vote"]["carried"] === true &&
      typeof c["vote"]["id"] === "string" &&
      typeof c["vote"]["question"] === "string" &&
      Number.isSafeInteger(c["vote"]["boundRev"]) &&
      c["vote"]["decision"] === c["decision"]["id"] &&
      recorded([c["vote"]]) &&
      corrections(c["vote"]) &&
      (c["amendments"] === undefined || (Array.isArray(c["amendments"]) && c["amendments"].every(amendment)));
    if (!Array.isArray(cut) || new Set(ids).size !== ids.length || !items.every(item)) throw new Error("edition appendix unreadable");
  }
  if (
    supplement !== undefined &&
    (!isObj(supplement) ||
      typeof supplement["final"] !== "string" ||
      typeof supplement["previous"] !== "string" ||
      !strings(supplement["changed"]) ||
      !strings(supplement["removed"]))
  )
    throw new Error("edition supplement unreadable");
  // The closing lists and the meeting: one that is malformed is left out of a read, and refused in a restore.
  const shaped = <T>(value: unknown, ok: boolean, project: (value: T) => T): T | undefined => {
    if (ok) return project(value as T);
    if (strict && value !== undefined) throw new Error("edition closing lists unreadable");
    return undefined;
  };
  const closingList = (value: unknown, day: "date" | "to") =>
    shaped<ClosingItem[]>(
      value,
      Array.isArray(value) &&
        value.every(
          (i: unknown) =>
            isObj(i) &&
            typeof i["id"] === "string" &&
            PROPOSAL_ID.test(i["id"]) &&
            typeof i["title"] === "string" &&
            typeof i["statusLabel"] === "string" &&
            (isDate(i[day]) || (day === "date" && i[day] === undefined)) &&
            (i["manner"] === undefined || typeof i["manner"] === "string") &&
            (i["reason"] === undefined || typeof i["reason"] === "string") &&
            (i["competes"] === undefined || (strings(i["competes"]) && i["competes"].every((id) => PROPOSAL_ID.test(id)))),
        ),
      (items) => items.map((i) => pick(i, ["id", "title", "statusLabel", day, "manner", "reason", "competes"])),
    );
  const declined = closingList(f["declined"], "date");
  const held = closingList(f["held"], "to");
  const meeting = shaped<NonNullable<EditionExtras["meeting"]>>(
    f["meeting"],
    isObj(f["meeting"]) && typeof f["meeting"]["name"] === "string" && isDate(f["meeting"]["date"]),
    (m) => pick(m, ["name", "date"]),
  );
  const statusLabels = shaped<Record<string, string>>(
    f["statusLabels"],
    isObj(f["statusLabels"]) && strings(Object.values(f["statusLabels"])),
    (labels) => ({ ...labels }),
  );
  return {
    ...common,
    v: 2,
    publishedAt: common.date,
    date,
    organization,
    committee,
    cycle,
    documents,
    baseTexts: baseTexts as Record<string, string>,
    ...(compositeTexts !== undefined && { compositeTexts: compositeTexts as Record<string, string> }),
    ...(compositeBadges !== undefined && {
      compositeBadges: Object.fromEntries(
        Object.entries(compositeBadges as NonNullable<EditionDoc["compositeBadges"]>).map(([doc, badges]) => [
          doc,
          badges.map((badge) => pick(badge, ["line", "ids"])),
        ]),
      ),
    }),
    ...(interactions !== undefined && { interactions }),
    ...(cut !== undefined && { cut: cut as NonNullable<EditionDoc["cut"]> }),
    ...(declined && { declined }),
    ...(held && { held }),
    ...(meeting && { meeting }),
    ...(statusLabels && { statusLabels }),
    ...(supplement !== undefined && {
      supplement: {
        final: supplement["final"] as string,
        previous: supplement["previous"] as string,
        changed: supplement["changed"] as string[],
        removed: supplement["removed"] as string[],
      },
    }),
  };
}

/**
 * A snapshot, an edition or a proposal's filed wording for a reader the gate let through. Private responses are never stored; an unchanged snapshot can
 * answer 304 after authorization. The edge cache keys open responses by the hostname, engine and format versions,
 * visibility and `data_version` (plus which
 * edition or wording), so a deploy, a visibility change or any write starts a new entry; the key is built here, never from the
 * request's path, query or headers. Browsers get `no-cache` and an ETag so they revalidate; only the edge's own copy lives
 * long. A cache that fails is skipped. While the engine version is the unset placeholder nothing is stored or validated,
 * because a deploy would not change the key.
 *
 * `build` reports the visibility and version it really read; redaction follows those, and an open reader is refused
 * (503) if the instance stopped being open since the gate looked.
 */
async function serve(request: Request, deps: ReadDeps, allowed: Allowed, scope: string, build: () => Promise<Built>): Promise<Response> {
  const attempt = async (): Promise<Built> => {
    try {
      const built = await build();
      if (!(built instanceof Response) && allowed.open && built.visibility !== "public" && built.visibility !== "redacted")
        throw new Error("instance is no longer open");
      return built;
    } catch {
      return unavailable(scope.split("/")[0] ?? scope);
    }
  };
  const engine = deps.engine ?? ENGINE_VERSION;
  const stable = engine !== PLACEHOLDER_ENGINE;
  const stamp = (visibility: Visibility, revision: number) =>
    encodeURIComponent([engine, SNAPSHOT_FORMAT_V, EDITION_FORMAT_V, visibility, revision, scope].join("|"));
  const tagOf = (visibility: Visibility, revision: number) => `W/"${stamp(visibility, revision)}"`;
  const known = tagOf(allowed.visibility, allowed.dataVersion);
  if (!allowed.open) {
    const conditional = stable && scope === "snapshot";
    if (conditional && matches(request.headers.get("if-none-match"), known)) {
      return new Response(null, { status: 304, headers: { ...PRIVATE, etag: known } });
    }
    const built = await attempt();
    if (built instanceof Response) return built;
    if (built.body === null) return refuse(404, "not-found");
    return new Response(built.body, {
      headers: { ...PRIVATE, ...(conditional && { etag: tagOf(built.visibility, built.revision) }) },
    });
  }

  const keyOf = (visibility: Visibility, revision: number) => `${new URL(request.url).origin}/__reads/${stamp(visibility, revision)}`;
  const reply = (body: string, tag?: string) =>
    new Response(body, { headers: { ...JSON_HEADERS, "cache-control": "no-cache", ...(tag && { etag: tag }) } });

  if (stable) {
    if (matches(request.headers.get("if-none-match"), known))
      return new Response(null, { status: 304, headers: { "cache-control": "no-cache", etag: known } });
    try {
      const hit = await deps.cache?.match(keyOf(allowed.visibility, allowed.dataVersion));
      if (hit) return hit.status === 404 ? refuse(404, "not-found") : reply(await hit.text(), known);
    } catch {
      /* a failing cache is a miss */
    }
  }
  const built = await attempt();
  if (built instanceof Response) return built;
  // File it where it belongs: under the visibility and version it was really built from, which may be newer than the gate's.
  const tag = tagOf(built.visibility, built.revision);
  if (stable) {
    try {
      await deps.cache?.put(
        keyOf(built.visibility, built.revision),
        new Response(built.body, {
          status: built.body === null ? 404 : 200,
          headers: { ...JSON_HEADERS, "cache-control": "public, s-maxage=31536000", etag: tag },
        }),
      );
    } catch {
      /* the read is already built; the next one will try again */
    }
  }
  return built.body === null ? refuse(404, "not-found") : reply(built.body, stable ? tag : undefined);
}

/**
 * The sign-in routes (SPEC §8, §10): `whoami` says who Access verified, `session` what the roster says about them, `login` is
 * the Access-gated address the app navigates to so an open instance can reach the Access login and come back. They work on
 * every visibility and answer only the caller, so nothing here is ever cached or tagged.
 */
async function signIn(path: string, request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  const ok = (body: Record<string, unknown>) => new Response(JSON.stringify(body), { headers: PRIVATE });
  if (path === "/api/whoami") return ok({ email: who.email });
  if (path === "/api/login") return new Response(null, { status: 303, headers: { location: "/", "cache-control": "private, no-store" } });
  let print: string;
  try {
    print = await deps.fingerprint(who.email);
  } catch {
    return refuse(500, "not-configured");
  }
  let member: Member | undefined;
  try {
    member = await memberOf(deps.db, print);
  } catch {
    return unavailable("members");
  }
  // A browser storage key scoped to this verified caller, derived from the keyed fingerprint: the address cannot be guessed from it (TP-05).
  const activityOwner = await sha256Hex("activity:" + print);
  // The refusal carries the caller's own key and nothing else, so their browser can show them what they had typed (SPEC §10, §20).
  if (!member) return new Response(JSON.stringify({ error: "not-on-list", activityOwner }), { status: 403, headers: PRIVATE });
  // The name goes into the page and every record, so one that could break rendering is a broken roster row, not a sign-in.
  if (!isStoredName(member.name)) return refuse(500, "bad-member-name");
  return ok({
    name: member.name,
    admin: member.admin,
    roles: member.roles,
    ...(member.founding !== null && { founding: member.founding }),
    activityOwner,
  });
}

/**
 * GET /api/members?set=<id> (SPEC §10, Roster by member id; §20): who is in a set, for the set's chair or an admin, whatever the visibility.
 * Anyone else holding a role in that set gets the reduced roster, `{ people: [{ name, role }] }` of the people with a role in it and nothing
 * more. A person is `{ id, name, admin, role }`: the id is the only handle the browser gets (never a fingerprint or an address), and an
 * admin also sees the people with no role in the set (`role: null`) and, as `founding: true`, who holds an unused founding grant. With no
 * `set` an admin gets everyone on the instance, every role null. It also carries `drift` (the sign-in list's marker) and `update` (the
 * updater's notice, or null). Always private and uncached, and not part of the snapshot.
 */
async function roster(request: Request, deps: ReadDeps): Promise<Response> {
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  let member: Member | undefined;
  try {
    member = await memberOf(deps.db, await deps.fingerprint(who.email));
  } catch {
    return unavailable("members");
  }
  if (!member) return refuse(403, "not-on-list");
  const set = new URL(request.url).searchParams.get("set");
  // A role in the named set reads at least the reduced roster; only an admin reads without a set.
  if (!member.admin && !(set !== null && Object.hasOwn(member.roles, set))) return refuse(403, "forbidden");
  if (set !== null && !SET_ID.test(set)) return refuse(400, "bad-request");
  // No set: the instance's list, which only an admin reaches (above). No set has the empty id, so it matches no receipt and no role.
  const id = set ?? "";
  try {
    // The caller's authority is read again in the same batch as the list: a demotion after the check above must not still return it.
    const [row, people, marker, still, updater] = (await deps.db.batch([
      deps.db
        .prepare(
          "SELECT CASE WHEN EXISTS (SELECT 1 FROM members WHERE fingerprint = ? AND admin = 1) THEN json_remove(new_term_json, '$.report', '$.rows', '$.included', '$.statuses', '$.cutoff', '$.name') END AS receipt FROM sets WHERE id = ?",
        )
        .bind(member.fingerprint, id),
      deps.db
        .prepare(
          "SELECT m.id AS id, m.name AS name, m.admin AS admin, m.founding AS founding, r.role AS role FROM members m LEFT JOIN member_roles r ON r.fingerprint = m.fingerprint AND r.set_id = ? ORDER BY m.name, m.id",
        )
        .bind(id),
      driftStatement(deps.db),
      deps.db
        .prepare(
          "SELECT m.admin AS admin, (SELECT role FROM member_roles WHERE fingerprint = m.fingerprint AND set_id = ?) AS role FROM members m WHERE m.fingerprint = ?",
        )
        .bind(id, member.fingerprint),
      // A row with no notice that the daily updater has not rewritten for two days means it stopped running (#142, SPEC §15).
      deps.db
        .prepare(
          "SELECT coalesce(notice, 'stopped') AS notice, version, at FROM update_status WHERE id = 1 AND (notice IS NOT NULL OR julianday(at) < julianday(?))",
        )
        .bind(new Date((Date.parse(deps.now?.() ?? "") || Date.now()) - 2 * 24 * 3600_000).toISOString()),
    ])) as Array<{ results: Array<Record<string, unknown>> }>;
    const now = still?.results[0];
    const admin = now?.["admin"] === 1;
    if (!admin && !(set !== null && typeof now?.["role"] === "string")) return refuse(403, "forbidden");
    if (set !== null && !row?.results.length) return refuse(404, "not-found");
    // Not the chair or an admin: names and roles of the set's people only (no id, admin flag, grant, drift or update).
    if (!admin && now?.["role"] !== "chair")
      return new Response(
        JSON.stringify({
          people: (people?.results ?? [])
            .filter((p) => p["role"] !== null)
            .map((p) => ({ name: String(p["name"]), role: String(p["role"]) })),
        }),
        { headers: PRIVATE },
      );
    const stored = row?.results[0]?.["receipt"];
    const newTerm = admin && typeof stored === "string" ? cycleCloseOf(JSON.parse(stored)) : undefined;
    const list = (people?.results ?? [])
      .filter((p) => admin || p["role"] !== null)
      .map((p) => ({
        id: Number(p["id"]),
        name: String(p["name"]),
        admin: p["admin"] === 1,
        role: p["role"] === null ? null : String(p["role"]),
        ...(admin && p["admin"] !== 1 && p["founding"] === "" && { founding: true }),
      }));
    // Whether the sign-in list may be out of step with the tables: instance-wide, a time and a step, never who.
    // And the updater's notice (SPEC §7 table 25, §15): a notice, a version and a time, for the chairs and admins this list is for.
    const update = updater?.results[0] ?? null;
    return new Response(JSON.stringify({ people: list, drift: driftOf(marker?.results[0]), update, ...(newTerm && { newTerm }) }), {
      headers: PRIVATE,
    });
  } catch {
    return unavailable("members");
  }
}

/** The rows a read of filed wording asks for, with the settings they were read under: one transaction. No rows is an answer too (`body` null). */
async function readFiled<T>(deps: ReadDeps, rows: D1Statement, bodyOf: (rows: T[], visibility: Visibility) => unknown): Promise<Answer> {
  const [settings, found] = (await deps.db.batch([
    deps.db.prepare("SELECT visibility, data_version FROM instance_settings WHERE id = 1"),
    rows,
  ])) as Array<{ results: unknown[] }>;
  const s = settings?.results[0] as { visibility: Visibility; data_version: number } | undefined;
  if (!s) throw new Error("settings missing");
  const body = bodyOf((found?.results ?? []) as T[], s.visibility);
  return { body: body === null ? null : JSON.stringify(body), revision: Number(s.data_version), visibility: s.visibility };
}

async function readWordingComparison(request: Request, deps: ReadDeps): Promise<Response> {
  const allowed = await gate(request, deps, ["public", "redacted"]);
  if (allowed instanceof Response) return allowed;
  const params = new URL(request.url).searchParams;
  if (params.has("revisions")) return readRevisions(request, params, deps, allowed);
  const set = params.get("set") ?? "";
  const number = Number(params.get("number"));
  const from = Number(params.get("from"));
  const to = Number(params.get("to"));
  if (!SET_ID.test(set) || ![number, from, to].every((value) => Number.isSafeInteger(value) && value > 0) || from >= to)
    return refuse(400, "bad-request");
  return serve(request, deps, allowed, `wording/${set}/${number}/${from}-${to}`, () =>
    readFiled<{ rev: number; changes_json: string | null; blanks_json: string | null; sha: string | null; base: string | null }>(
      deps,
      // The two revisions, and in rows of their own the adopted texts they were written on that have since been replaced.
      deps.db
        .prepare(
          `WITH two AS (SELECT r.set_id, r.rev, r.changes_json, r.blanks_json FROM proposal_revisions r
      JOIN proposals p ON p.set_id = r.set_id AND p.id = r.proposal_id
      WHERE p.set_id = ? AND p.number = ? AND r.rev IN (?, ?) AND r.rev >= p.filed_rev AND r.rev <= p.current_rev)
      SELECT rev, changes_json, blanks_json, NULL AS sha, NULL AS base FROM two
      UNION ALL
      SELECT two.rev, NULL, NULL, b.sha, b.text FROM two JOIN json_each(two.changes_json) c
      JOIN base_texts b ON b.set_id = two.set_id AND b.doc_id = json_extract(c.value, '$.docId') AND b.sha = json_extract(c.value, '$.baseSha')
      JOIN documents d ON d.set_id = b.set_id AND d.id = b.doc_id AND d.sha <> b.sha
      ORDER BY rev`,
        )
        .bind(set, number, from, to),
      (rows) => {
        const revisions = rows.filter((row) => row.changes_json !== null);
        const bases = new Map(rows.flatMap((row) => (row.sha !== null && row.base !== null ? [[row.sha, row.base] as const] : [])));
        return revisions.length !== 2
          ? null
          : revisions.map((row) => ({
              revision: row.rev,
              // A change written on an adopted text since replaced carries that text, so that the two can be compared.
              changes: (JSON.parse(row.changes_json!) as Array<{ docId: string; baseSha: string; text: string }>).map(
                ({ docId, baseSha, text }) => ({ docId, baseSha, text, ...(bases.has(baseSha) && { base: bases.get(baseSha) }) }),
              ),
              blanks: JSON.parse(row.blanks_json!),
            }));
      },
    ),
  );
}

/**
 * `GET /api/proposal-wording?revisions=1`: every formal revision of a proposal, newest last (SPEC §5): number, when, who, how (`reason`),
 * `same` where the wording is the one before, and `was`, the title before a new one. All of them, so that the numbers run without a gap.
 * Same readers and same `rev >= filed_rev` boundary as the wording read above; a revision before filing is the committee's working record
 * (§20), its title included. On a redacted instance no one is named.
 */
async function readRevisions(request: Request, params: URLSearchParams, deps: ReadDeps, allowed: Allowed): Promise<Response> {
  const set = params.get("set") ?? "";
  const number = Number(params.get("number"));
  if (!SET_ID.test(set) || !Number.isSafeInteger(number) || number <= 0) return refuse(400, "bad-request");
  return serve(request, deps, allowed, `revisions/${set}/${number}`, () =>
    readFiled<{
      rev: number;
      editor_name: string;
      created_at: string;
      reason: string;
      same: number;
      was: string | null;
      was_line: string | null;
    }>(
      deps,
      deps.db
        .prepare(
          `SELECT r.rev, r.editor_name, r.created_at, r.reason,
      r.rev > p.filed_rev AND r.changes_json = prior.changes_json AND r.blanks_json = prior.blanks_json AS same,
      CASE WHEN r.rev > p.filed_rev AND r.title <> prior.title THEN prior.title END AS was,
      CASE WHEN r.reason = 'condition' THEN COALESCE(prior.condition_text, '') END AS was_line FROM proposal_revisions r
      JOIN proposals p ON p.set_id = r.set_id AND p.id = r.proposal_id
      LEFT JOIN proposal_revisions prior ON prior.set_id = r.set_id AND prior.proposal_id = r.proposal_id AND prior.rev = r.rev - 1
      WHERE p.set_id = ? AND p.number = ? AND r.rev >= p.filed_rev AND r.rev <= p.current_rev ORDER BY r.rev`,
        )
        .bind(set, number),
      // Members are anonymised too on a redacted instance, as the snapshot does (§20).
      (rows, visibility) =>
        rows.length === 0
          ? null
          : rows.map((row) => ({
              rev: row.rev,
              by: visibility === "redacted" ? ANONYMOUS : row.editor_name,
              date: row.created_at,
              reason: row.reason,
              ...(row.same === 1 && { same: true }),
              ...(row.was !== null && { was: row.was }),
              ...(row.was_line !== null && { wasLine: row.was_line }),
            })),
    ),
  );
}

async function filing(request: Request, deps: ReadDeps): Promise<Response> {
  const set = new URL(request.url).searchParams.get("set");
  const key = request.headers.get("x-librecanon-filing-key");
  if (!set || !SET_ID.test(set) || !key || !FILING_KEY.test(key)) return refuse(400, "bad-request");
  const who = await deps.verify(request);
  if (who instanceof Response) return privately(who);
  try {
    const print = await deps.fingerprint(who.email);
    if (request.headers.get("x-librecanon-owner") !== (await sha256Hex("activity:" + print))) return refuse(409, "identity-changed");
    const row = await deps.db
      .prepare(
        "SELECT p.id, p.number, p.filing_body_hash AS bodyHash FROM member_roles m LEFT JOIN proposals p ON p.set_id = m.set_id AND p.proposer_fingerprint = m.fingerprint AND p.filing_key_hash = ? WHERE m.fingerprint = ? AND m.set_id = ?",
      )
      .bind(await sha256Hex(key), print, set)
      .first<{ id: string | null; number: number | null; bodyHash: string | null }>();
    if (!row) return refuse(403, "forbidden");
    return new Response(JSON.stringify({ filing: row.id === null ? null : row }), { headers: PRIVATE });
  } catch {
    return unavailable("filing");
  }
}

async function respond(request: Request, deps: ReadDeps): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path === "/api/filing") return request.method === "GET" ? filing(request, deps) : refuse(405, "method-not-allowed", { allow: "GET" });
  if (path === "/api/passage-ideas/activity" && (request.method === "GET" || request.method === "HEAD"))
    return readSuggestionActivity(request, deps);
  if (path === "/api/proposal-wording" && (request.method === "GET" || request.method === "HEAD"))
    return readWordingComparison(request, deps);
  // Only the read of /api/members is here; its POST is the write route's.
  if (path === "/api/passage-ideas" && (request.method === "GET" || request.method === "HEAD")) return readPassageIdeas(request, deps);
  if (path === "/api/rankings" && (request.method === "GET" || request.method === "HEAD")) return readRankings(request, deps);
  // Only the read of /api/meeting is here; its POST is the write route's.
  if (path === "/api/meeting" && (request.method === "GET" || request.method === "HEAD")) return readMeetingItem(request, deps);
  if (path === "/api/document-changes" && (request.method === "GET" || request.method === "HEAD"))
    return readDocumentChanges(request, deps);
  if (path === "/api/report-rationales" && (request.method === "GET" || request.method === "HEAD")) return readRationales(request, deps);
  // Only the read of /api/review is here; its POST is the write route's.
  if (path === "/api/review") return request.method === "GET" || request.method === "HEAD" ? readReview(request, deps) : null;
  if (path === "/api/admin/review")
    return request.method === "GET" || request.method === "HEAD"
      ? adminReviewRead(request, deps)
      : refuse(405, "method-not-allowed", { allow: "GET, HEAD" });
  if (path === "/api/admin/log")
    return request.method === "GET" || request.method === "HEAD"
      ? adminLogRead(request, deps)
      : refuse(405, "method-not-allowed", { allow: "GET, HEAD" });
  if (path === "/api/members") return request.method === "GET" || request.method === "HEAD" ? roster(request, deps) : null;
  if (path === "/api/whoami" || path === "/api/session" || path === "/api/login") {
    if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "method-not-allowed", { allow: "GET, HEAD" });
    return signIn(path, request, deps);
  }
  const parts = path.startsWith("/api/editions/") ? path.slice("/api/editions/".length).split("/") : undefined;
  if (path !== "/api/snapshot" && path !== "/api/version" && !parts) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "method-not-allowed", { allow: "GET, HEAD" });

  const allowed = await gate(request, deps, ["public", "redacted"]);
  if (allowed instanceof Response) return allowed;
  if (path === "/api/version") return new Response(JSON.stringify(VERSION), { headers: PRIVATE });

  if (parts) {
    const [set, slug] = parts;
    if (parts.length !== 2 || !set || !slug || !NAME.test(set) || !NAME.test(slug)) return refuse(404, "not-found");
    return serve(request, deps, allowed, `edition/${set}/${slug}`, async () => {
      // The settings and the edition in one transaction, so the visibility we redact by is the one the data was read under.
      const [settings, edition] = (await deps.db.batch([
        deps.db.prepare("SELECT visibility, data_version FROM instance_settings WHERE id = 1"),
        deps.db
          .prepare("SELECT title, designation, published_by_name, published_at, snapshot_json FROM editions WHERE set_id = ? AND slug = ?")
          .bind(set, slug),
      ])) as Array<{ results: Array<Record<string, unknown>> }>;
      const s = settings?.results[0];
      if (!s) throw new Error("settings missing");
      const row = edition?.results[0];
      const visibility = String(s["visibility"]) as Visibility;
      if (!row) return { body: null, revision: Number(s["data_version"]), visibility };
      const doc = editionDoc(row, set, slug);
      return {
        body: JSON.stringify(visibility === "redacted" ? redactEdition(doc) : doc),
        revision: Number(s["data_version"]),
        visibility,
      };
    });
  }
  return serve(request, deps, allowed, "snapshot", () => snapshotBody(deps));
}

/** The snapshot as this read serves it: the stored body while it is current (SPEC §7), else assembled from D1, and stored for the next read. */
async function snapshotBody(deps: ReadDeps): Promise<Built> {
  const engine = storingEngine(deps);
  const now = (deps.now ?? (() => new Date().toISOString()))();
  // A body that cannot be read is no body: the read assembles.
  const stored = engine ? await readStored(deps.db, engine).catch(() => null) : null;
  if (stored) {
    // Current, so as of this read, as an assembled one is. The first `generatedAt` in the text is the snapshot's own.
    const body = stored.body.replace(/"generatedAt":"[^"]*"/, () => `"generatedAt":${JSON.stringify(now)}`);
    return { ...stored, body: stored.visibility === "redacted" ? JSON.stringify(redactSnapshot(JSON.parse(body) as Snapshot)) : body };
  }
  const snapshot = await assembleSnapshot(deps.db, { now: () => now });
  const full = engine || snapshot.visibility !== "redacted" ? JSON.stringify(snapshot) : "";
  if (engine) {
    console.log("read: stored snapshot stale, assembled"); // watched on a deployed instance: a patched write that stops patching shows here
    await storeSnapshot(deps.db, engine, full, snapshot.revision, snapshot.visibility).catch(() =>
      console.error("read: snapshot not stored"),
    );
  }
  return {
    body: snapshot.visibility === "redacted" ? JSON.stringify(redactSnapshot(snapshot)) : full,
    revision: snapshot.revision,
    visibility: snapshot.visibility,
  };
}

/** The response for `/api/snapshot`, `/api/version`, `/api/editions/<set>/<slug>` or a sign-in route (`/api/whoami`, `/api/session`, `/api/login`), or null for any other path. HEAD is GET without the body. */
export async function handleRead(request: Request, deps: ReadDeps): Promise<Response | null> {
  const res = await respond(request, deps);
  return res && request.method === "HEAD" ? new Response(null, { status: res.status, headers: res.headers }) : res;
}
