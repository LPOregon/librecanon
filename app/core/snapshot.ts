// The snapshot shape (SPEC.md §7, "Snapshot"), the version guard (§15, Format versions) and the loader. Plain data, no Svelte.
import type { Edit } from "./merge/difflib";
import { SAMPLE } from "./sample";
import { SnapshotRefused } from "./snapshotRefused";

export type Visibility = "private" | "public" | "redacted";

// Injected from the checkout revision by both Vite builds (the Worker bundle needs it defined too).
declare const __ENGINE_VERSION__: string;
export const ENGINE_VERSION = typeof __ENGINE_VERSION__ === "undefined" ? "0.0.0-local" : __ENGINE_VERSION__;
// The day that revision was committed, defined for the page only (vite.config.ts): Admin shows it so an old version is visible.
declare const __ENGINE_DATE__: string;
export const ENGINE_DATE = typeof __ENGINE_DATE__ === "undefined" ? "" : __ENGINE_DATE__;
/** The `v` of each written format (SPEC §15, Format versions); `GET /api/version` reports them. */
export const SNAPSHOT_FORMAT_V = 2;
export const CONFIG_FORMAT_V = 2;
export const BACKUP_FORMAT_V = 2;
export const EDITION_FORMAT_V = 2;
export type VersionInfo = { engine: string; formats: { snapshot: number; config: number; backup: number; edition: number } };

export type StatusDef = {
  id: string;
  label: string;
  applies_to: Array<"proposal" | "amendment">;
  default?: boolean;
  in_package?: boolean;
  carry_forward?: boolean;
  enables_fold?: boolean;
  decided?: boolean;
  /** Roles that may record this status; absent means the chair alone (SPEC.md §5). */
  roles?: string[];
};

/** Who may record a status: the roles it names, else the chair alone (SPEC §5, §10). The screen and the Worker both ask this. */
export const recorders = (s: { roles?: string[] } | undefined): readonly string[] => s?.roles ?? ["chair"];

export type TemplateEntry = {
  heading: string;
  role?: "rationale" | "proviso" | "notes";
  required?: boolean;
};

type AmendmentRule = { articles?: string[]; label: string; detail?: string };

export type DocStructure = {
  level1: string;
  level2: string;
  numbering: "roman" | "arabic" | "decimal";
  level2_marker: string;
  item_markers: string[];
};

export type DocDef = {
  id: string;
  file: string;
  title: string;
  kind?: string;
  structure?: DocStructure | string;
  amendment_rules?: AmendmentRule[];
  default_rule?: { label: string; detail?: string };
};

/** The set's validated config (`sets.config_json`, SPEC §7). Keys the engine does not read pass through untyped. */
export type SetConfig = {
  v: number;
  id: string;
  name: string;
  short: string;
  cycle: string;
  statuses: StatusDef[];
  template: TemplateEntry[];
  documents: DocDef[];
  [key: string]: unknown;
};

/**
 * The exact wording a decision or consideration bound (SPEC §5, §7). Bound edits are in the coordinates of the BOUND base (an earlier
 * adopted text or a parent revision), so each carries its `baseSha`; `SetSnapshot.baseTexts` holds the texts those hashes name.
 * `edits` is "current" only when the bound revision is the current one of a top-level proposal that is not behind; null when unresolvable.
 * `baseShas` is the audit record of what each document was written on; readers use the per-document `baseSha` inside `edits`.
 */
export type Wording = {
  boundRev: number;
  baseShas: Record<string, string>;
  blanks: Record<string, { label: string; candidates: string[] }>;
  edits: "current" | Record<string, { baseSha: string; edits: Array<[number, number, string[]]> }> | null;
};

export type Recorded = {
  date?: string;
  by?: string;
  note?: string;
  tally?: { yes: number; no: number; abstain: number };
  ballot?: string;
  roll?: Array<{ member: string; vote: "yes" | "no" | "abstain" | "absent" }>;
  withoutObjection?: boolean;
  /** Recorded as a reported consensus: no count, roll call or formal consent (SPEC §5). */
  consensus?: boolean;
  asAmended?: boolean;
  /** Set only as an edition is frozen, which keeps no status definitions: the status keeps the proposal out of the package (see `keepsOut`). */
  keptOut?: boolean;
  /** Stringified id of the reconsidered `status_events` row. */
  reconsiders?: string;
  boundRev?: number;
  /** One result recorded for several proposals at once (SPEC §5): the stringified id of the group's first event, and the other proposals. */
  together?: { group: string; with: string[] };
  wording?: Wording;
  /** Corrections of a miscopied count, oldest first (SPEC §5): the latest one's count is the record's. Present only when there is one. */
  corrections?: Correction[];
};

/** A correction of a recorded count: the corrected tally (a roll's own count), why, from what source, by whom, the date given and when it was recorded. */
export type Correction = {
  id: string;
  tally: { yes: number; no: number; abstain: number };
  roll?: Recorded["roll"];
  reason: string;
  source: string;
  by: string;
  date: string;
  recordedAt: string;
};
/** Where a recommendation sits in the report (SPEC §5): the main report, if time permits, or removed from the report. */
export type Placement = "primary" | "reserve" | "cut";
/** A recorded vote on a recommendation's placement: the question put, the placement it proposed and whether it carried, and the decision it concerned. */
export type PlacementEntry = {
  id: string;
  decision: string;
  question: string;
  placement: Placement;
  carried: boolean;
  boundRev: number;
  date?: string;
  by: string;
  note?: string;
  ballot?: string;
  tally?: Recorded["tally"];
  roll?: Recorded["roll"];
  withoutObjection?: boolean;
  consensus?: boolean;
  corrections?: Correction[];
};

/**
 * A report rationale the set's chair accepted after the vote (SPEC §5), as the snapshot carries it: the text for one rationale heading,
 * the decision and voted revision it was accepted for, who accepted it and when. The person who supplied it stays committee-only.
 */
export type AcceptedRationale = {
  id: string;
  heading: string;
  text: string;
  decision: string;
  revision: number;
  acceptedBy: string;
  acceptedAt: string;
};
/** Worked out from a submission's binding against what stands now (SPEC §5), never stored. */
export type RationaleState = "pending" | "accepted" | "declined" | "superseded" | "stale";
/** A submission as the committee-only read serves it (`GET /api/report-rationales`): never in the snapshot or an edition. */
export type RationaleRecord = {
  id: string;
  heading: string;
  text: string;
  decision: string;
  revision: number;
  submittedBy: string;
  submittedAt: string;
  /** The acceptance it would replace; absent for the first. */
  replaces?: string;
  acceptedBy?: string;
  acceptedAt?: string;
  declinedBy?: string;
  declinedAt?: string;
  state: RationaleState;
};
export type RationaleView = {
  dataVersion: number;
  /** The standing package recommendation a new submission binds to, and its voted revision; null when nothing may be supplied. */
  decision: string | null;
  revision: number | null;
  /** The rationale headings of the set's template, and the latest acceptance for each ("0" for none): what a submission names as `expected`. */
  headings: string[];
  current: Record<string, string>;
  canSubmit: boolean;
  canAccept: boolean;
  rationales: RationaleRecord[];
};

export type StatusEntry = { /** Stringified `status_events.id`: what a reconsideration names. */ id: string; status: string } & Recorded;

export type ConsiderationEntry = {
  /** Stringified `status_events.id`: which event came last. */
  id: string;
  action: "begin" | "release" | "agree";
  boundRev: number;
  wording?: Wording;
  /** On `agree`: the revision the agreed wording replaced, and its wording. */
  fromRev?: number;
  fromWording?: Wording;
  by: string;
  date: string;
  /** How the committee agreed to reopen the wording on a release, or the note on an agreed wording or a consideration (`status_events.note`). */
  authorization?: string;
};

/** A change of the proposal's state, kept apart from its status history (SPEC §5): withdrawing, restoring, folding, closing with the cycle;
 * and holding it over to a later date (`to`) or taking that back (`undoes`), which change nothing but are recorded with them. */
export type StateEvent = {
  /** Stringified `status_events.id`: which event came last. */
  id: string;
  event: "withdraw" | "restore" | "fold" | "cycle-closed" | "held-over" | "hold-undone" | "assigned" | "outcome" | "goes-with";
  by: string;
  date: string;
  /** Cycle-closed only: when it was recorded, so that a comment written after it can be told from one written before. */
  recordedAt?: string;
  note?: string;
  to?: string;
  /** Hold-undone only: the `id` of the hold-over it takes back. */
  undoes?: string;
  /** Outcome only: the `id` of the close whose outcome its note adds or puts right (SPEC §19). */
  closes?: string;
};

/** `replyTo`: the id of the public comment this one answers; `withdrawnAt`: when its author withdrew it, its text kept in the row and the backup, and served only on a private instance (SPEC §9). */
export type SnapComment = {
  id?: number;
  by: string;
  createdAt: string;
  quote?: string;
  body: string;
  replyTo?: number;
  withdrawnAt?: string;
};

type Read = { base: string; edits: Edit[] };

export type SnapProposal = {
  id: string;
  title: string;
  number: number;
  state: "open" | "withdrawn" | "closed";
  folded?: boolean;
  /** Attested roster name (`proposals.proposer_name`). */
  author: string;
  cycle: string;
  status: string;
  statusHistory: StatusEntry[];
  considerationHistory: ConsiderationEntry[];
  stateHistory: StateEvent[];
  /** Placement votes on its recommendations, oldest first; present only when there is one. */
  placementHistory?: PlacementEntry[];
  /** Report rationales accepted after the vote, oldest first; present only when there is one (SPEC §5). */
  rationales?: AcceptedRationale[];
  reportNumber?: string;
  origin?: string;
  /** The cycle whose convention passed this wording the first time (SPEC §5, §19): carried to be ratified, its wording locked. */
  passedFirst?: string;
  /** Declared the minority report for proposal `for` (SPEC §5); `declaredBy` absent for an import's declaration. */
  minorityReport?: { for: string; declaredBy?: string; declaredAt: string; signers: Array<{ name: string; note?: string }> };
  /** `current_rev`: the revision readers see. */
  revision: number;
  /** The oldest revision `revision` reads the same as: only competing versions, its title or its Depends on line were changed since, by the chair (SPEC §5). Absent when it is `revision` itself. */
  wordingFrom?: number;
  /** When the wording last changed by an edit or a fold (not a rebase); absent if never revised. */
  revisedAt?: string;
  wordingRevision?: number;
  /** When the wording last changed after filing, by new wording, a fold or an agreed suggestion (SPEC §9); absent when it never has. */
  rewordedAt?: string;
  /** When an Update last placed this same wording on a newer text (SPEC §5); absent when none has since the wording last changed. */
  restatedAt?: string;
  parentId?: string;
  depth: number;
  alternatives: string[];
  condition?: string;
  /** The other proposals it goes with (SPEC §5), by number; absent when there are none. The same at every one of them. */
  goesWith?: string[];
  locked: boolean;
  blanks: Record<string, { label: string; candidates: string[] }>;
  body: Array<{ heading: string; text: string }>;
  /** Document id → line edits against that document's adopted text, an amendment's ancestors' changes included (SPEC §6, §7): what Combine merges. Rebased edits when `behind`; empty for a conflict. */
  edits: Record<string, Edit[]>;
  /**
   * Per document: the text one was written on (the parent's, or for a top-level proposal the adopted text then) and its own edits against
   * that. `written`: one in conflict, so it can still be read (every document it keeps, one its base already holds included). `included`: an amendment already in its parent, whose `edits` are the parent's, so Edit can open on what it addressed.
   */
  behind?: {
    onto: "adopted" | string;
    result: "rebased" | "conflict" | "empty";
    written?: Record<string, Read>;
    included?: Record<string, Read>;
  };
  comments: SnapComment[];
  updatedAt: string;
};

export type SnapEdition = { slug: string; name: string; designation: "draft" | "final" | "supplement"; date: string; publishedBy: string };

/** What a frozen edition keeps of a proposal (SPEC §18): the package's text and its status record at publish time. */
export type FrozenPassage = { doc: string; current: string[]; proposed: string[]; statement: string; consequential?: string };

export type FrozenProposal = Pick<
  SnapProposal,
  | "id"
  | "title"
  | "number"
  | "author"
  | "cycle"
  | "status"
  | "statusHistory"
  | "considerationHistory"
  | "placementHistory"
  | "rationales"
  | "reportNumber"
  | "origin"
  | "passedFirst"
  | "minorityReport"
  | "condition"
  | "revision"
  | "blanks"
  | "body"
  | "edits"
> & {
  /** The "Depends on" line as typed, kept only where `condition`, which says where each proposal it names stood, differs from it. */
  conditionTyped?: string;
  alternatives?: string[];
  /** What it goes with (SPEC §5); `standing`, as it was when published, only for one this edition leaves out. */
  goesWith?: Array<{ id: string; standing?: string }>;
  statusLabel?: string;
  decisionId?: string;
  passages?: FrozenPassage[];
  procedure?: { label: string; detail?: string };
  locations?: string[];
  /** "Also changes this section: #M.": the other recommended items on a provision this one changes (SPEC §18). */
  also?: string;
  /** "The committee chose 21 of: 14, 21, 30.": what its agreed wording put in a blank (SPEC §18). */
  chose?: string;
  /** "reserve" when the committee placed it on the list taken up if time permits; absent for the main report. A cut item is never in a package. */
  placement?: "reserve";
};

export type CutItem = {
  id: string;
  title: string;
  number: number;
  statusLabel: string;
  decision: Omit<StatusEntry, "wording">;
  vote: PlacementEntry;
  amendments?: Array<{ id: string; title: string }>;
};

/** A published edition as `GET /api/editions/<set>/<slug>` serves it: the `editions` columns plus the frozen `snapshot_json` (SPEC §18). */
type EditionFields = {
  set: string;
  slug: string;
  name: string;
  designation: "draft" | "final" | "supplement";
  date: string;
  publishedBy: string;
  notes?: string;
  /** Proposal ids in report order. */
  package: string[];
  /** Fixed at publication: included (with any illustrative alternative choices) or omitted with the reason. */
  composite:
    | { included: true; choices?: Record<string, string>; ids?: string[]; blanks?: Record<string, Record<string, string>> }
    | { included: false; reason: string };
  proposals: FrozenProposal[];
};

type EditionDocument = { id: string; sha: string; title: string; structure?: DocStructure | string };

export type EditionDoc = EditionFields & {
  v: 2;
  publishedAt: string;
  organization: string;
  committee: string;
  cycle: string;
  documents: EditionDocument[];
  baseTexts: Record<string, string>;
  compositeTexts?: Record<string, string>;
  compositeBadges?: Record<string, Array<{ line: number; ids: string[] }>>;
  interactions?: string[];
  /**
   * The frozen appendix: each open recommendation a carried placement vote removed from the report, with the
   * recommendation it removed (without bound wording: a cut item is not noticed), that vote, and the in-package amendments that left with it.
   */
  cut?: CutItem[];
  supplement?: { final: string; previous: string; changed: string[]; removed: string[] };
};

export type SetSnapshot = {
  id: string;
  config: SetConfig;
  /** `changed`: an import replaced an earlier text of it, which "What changed" shows (SPEC §19). */
  documents: Array<{ id: string; base: { sha: string; text: string }; changed?: true }>;
  /** sha → an earlier adopted or parent-revision text that a bound wording needs (SPEC §5); only those. */
  baseTexts?: Record<string, string>;
  proposals: SnapProposal[];
  editions: SnapEdition[];
};

export type Snapshot = {
  v: number;
  /** `instance_settings.data_version`: bumped on every write. */
  revision: number;
  generatedAt: string;
  visibility: Visibility;
  minorityReport: { allowed: boolean; minSigners: number; basis?: string };
  easterEggs: boolean;
  /** `instance_settings.organization_json`: only what the admin set, only the known fields (SPEC §7, §15). */
  organization?: { name?: string; short?: string; url?: string; timeZone?: string };
  /** `instance_settings.branding_json`: title, accent colour (`#rrggbb`), logo (a path on this origin). */
  branding?: { title?: string; accent?: string; logo?: string };
  sets: SetSnapshot[];
};

/** True only for the snapshot format this build writes (SPEC §15, Format versions). */
export function isSupported(snap: Snapshot): boolean {
  return snap.v === SNAPSHOT_FORMAT_V;
}

/**
 * True when the tab is current: the deployed engine matches this build and every format `v` is one this build knows.
 * Callers fetch `/api/version` with `{ cache: "no-store" }` on focus and before writes; false means "reload" and block saving (§15).
 */
export function checkVersion(deployed: VersionInfo): boolean {
  const f = deployed.formats;
  return deployed.engine === ENGINE_VERSION && f?.snapshot === SNAPSHOT_FORMAT_V && f?.config === CONFIG_FORMAT_V;
}

/**
 * The instance's snapshot: `/api/snapshot` on a deployed instance. A static demo or test build has no Worker, so a missing or
 * non-JSON answer falls back to its `./data/snapshot.json`; a refusal or a failure of the Worker never does (that file is fixture data).
 */
async function published(
  api: string,
  fixture: string,
  headers?: HeadersInit,
  credentials?: RequestCredentials,
): Promise<{ res: Response; apiTag?: string | null }> {
  if (SAMPLE) return { res: await fetch(fixture, { cache: "no-store", signal: AbortSignal.timeout(20_000) }) }; // the sample never reads a same-origin /api
  // A read that never answers must not hold the whole app's writes off (SPEC §7 recovery): time out as a failed read.
  // The Worker never redirects these reads, so a redirect is Access sending an expired session to its login. Followed, it would
  // fail CORS as a TypeError (a network blip); unfollowed it is an `opaqueredirect` (status 0) and never falls back to the fixture.
  // A static demo host must therefore answer a missing `/api/*` with a 404 or HTML, never a redirect.
  const res = await fetch(api, {
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    headers,
    redirect: "manual",
    ...(credentials && { credentials }),
  });
  const json = (res.headers.get("content-type") ?? "").includes("json");
  if (res.status === 404 || (res.ok && !json)) {
    return { res: await fetch(fixture, { cache: "no-store", signal: AbortSignal.timeout(20_000) }) };
  }
  return { res, apiTag: res.headers.get("etag") };
}

/** Reads a refusal to its end: a browser keeps the connection of an answer nobody read, and the refused page asks again every 30 seconds. */
function refused(res: Response): SnapshotRefused {
  void res.text().catch(() => {});
  return new SnapshotRefused(res.status);
}

const snapshotTags = new WeakMap<Snapshot, string>();
const workerSnapshots = new WeakSet<Snapshot>();

export function isWorkerSnapshot(value: Snapshot | null): boolean {
  return value !== null && workerSnapshots.has(value);
}

export async function loadSnapshot(held?: Snapshot, credentials?: RequestCredentials): Promise<Snapshot> {
  const tag = held && snapshotTags.get(held);
  const { res, apiTag } = await published("/api/snapshot", "./data/snapshot.json", tag ? { "if-none-match": tag } : undefined, credentials);
  if (res.status === 304 && held && tag) return held;
  if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) throw refused(res);
  if (!res.ok) throw new Error(`snapshot fetch: ${res.status}`);
  const snap = (await res.json()) as Snapshot;
  if (!isSupported(snap)) throw new Error(`snapshot v${snap.v}: reload/upgrade`);
  if (apiTag !== undefined) workerSnapshots.add(snap);
  if (apiTag) snapshotTags.set(snap, apiTag);
  // Passive reads keep the record at the same revision and visibility, even if its API validator changes.
  if (held && snap.revision === held.revision && snap.visibility === held.visibility) {
    if (apiTag !== undefined) workerSnapshots.add(held);
    else workerSnapshots.delete(held);
    if (apiTag) snapshotTags.set(held, apiTag);
    else snapshotTags.delete(held);
  }
  return snap;
}

/** The deployed engine and formats (`/api/version`, or a static build's `./data/version.json`); null when they cannot be read. */
export async function loadVersion(): Promise<VersionInfo | null> {
  const { res } = await published("/api/version", "./data/version.json");
  // Access sending an expired session to its login, or the Worker refusing it: the caller reads the record, which then says so.
  if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) throw refused(res);
  return res.ok ? ((await res.json()) as VersionInfo) : null;
}
