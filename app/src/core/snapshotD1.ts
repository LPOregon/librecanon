// The D1 snapshot shape (SPEC.md §7, "Snapshot"). Staging file: issue #4 moves the screens onto it and
// renames it over snapshot.ts, which holds the retired GitHub-shaped types. Plain data, no Svelte.
import type { Edit } from "./merge/difflib";

export type Visibility = "private" | "public" | "redacted";

// Injected from the checkout revision by both Vite builds (the Worker bundle needs it defined too, see issue #1).
declare const __ENGINE_VERSION__: string;
export const ENGINE_VERSION = typeof __ENGINE_VERSION__ === "undefined" ? "0.0.0-local" : __ENGINE_VERSION__;
/** The `v` of each written format (SPEC §15, Format versions); `GET /api/version` reports them. */
export const SNAPSHOT_FORMAT_V = 2;
export const CONFIG_FORMAT_V = 2;
export const BACKUP_FORMAT_V = 1;
export const EDITION_FORMAT_V = 1;
export type VersionInfo = { engine: string; formats: { snapshot: number; config: number; backup: number; edition: number } };

/** The set's validated config (`sets.config_json`, SPEC §7). */
// shortcut: only the keys the Worker reads are typed; the rest passes through untouched. Type the whole of it when #4 gives the app this shape.
export type SetConfig = { v: number; id: string; name: string; short: string; cycle: string; [key: string]: unknown };

export type Recorded = {
  date?: string;
  by?: string;
  note?: string;
  tally?: { yes: number; no: number; abstain: number };
  ballot?: string;
  roll?: Array<{ member: string; vote: "yes" | "no" | "abstain" | "absent" }>;
  withoutObjection?: boolean;
  asAmended?: boolean;
  /** Stringified id of the reconsidered `status_events` row. */
  reconsiders?: string;
  boundRev?: number;
};

export type StatusEntry = { status: string } & Recorded;

export type ConsiderationEntry = {
  action: "begin" | "release";
  boundRev: number;
  by: string;
  date: string;
  /** The committee permission that allowed a release (`status_events.note`). */
  authorization?: string;
};

/** A change of the proposal's state, kept apart from its status history (SPEC §5): withdrawing, restoring, folding, closing with the cycle. */
export type StateEvent = { event: "withdraw" | "restore" | "fold" | "cycle-closed"; by: string; date: string; note?: string };

export type SnapComment = { by: string; createdAt: string; quote?: string; body: string };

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
  reportNumber?: string;
  origin?: string;
  minorityReport?: { for: string; signers: string[] };
  /** `current_rev`: the revision readers see. */
  revision: number;
  parentId?: string;
  depth: number;
  alternatives: string[];
  condition?: string;
  locked: boolean;
  blanks: Record<string, { label: string; candidates: string[] }>;
  body: Array<{ heading: string; text: string }>;
  /** Document id → line edits against that document's adopted text, an amendment's ancestors' changes included (SPEC §6, §7): what Combine merges. Rebased edits when `behind`; empty for a conflict. */
  edits: Record<string, Edit[]>;
  behind?: { onto: "adopted" | string; result: "rebased" | "conflict" | "empty" };
  comments: SnapComment[];
  updatedAt: string;
};

export type SnapEdition = { slug: string; name: string; designation: "draft" | "final" | "supplement"; date: string; publishedBy: string };

/** What a frozen edition keeps of a proposal (SPEC §18): the package's text and its status record at publish time. */
export type FrozenProposal = Pick<SnapProposal, "id" | "title" | "number" | "author" | "cycle" | "status" | "statusHistory" | "considerationHistory" | "reportNumber" | "origin" | "minorityReport" | "condition" | "revision" | "blanks" | "body" | "edits">;

/** A published edition as `GET /api/editions/<set>/<slug>` serves it: the `editions` columns plus the frozen `snapshot_json` (SPEC §18). */
export type EditionDoc = {
  v: number;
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
  composite: { included: true; choices?: Record<string, string> } | { included: false; reason: string };
  /** Each document's SHA; the text is `base_texts` by that hash. */
  documents: Array<{ id: string; sha: string }>;
  proposals: FrozenProposal[];
};

export type SetSnapshot = {
  id: string;
  config: SetConfig;
  documents: Array<{ id: string; base: { sha: string; text: string } }>;
  proposals: SnapProposal[];
  editions: SnapEdition[];
};

export type SnapshotD1 = {
  v: number;
  /** `instance_settings.data_version`: bumped on every write. */
  revision: number;
  generatedAt: string;
  visibility: Visibility;
  minorityReport: { allowed: boolean; minSigners: number; basis?: string };
  easterEggs: boolean;
  /** `instance_settings.organization_json`: only what the admin set, only the known fields (SPEC §7, §15). */
  organization?: { name?: string; short?: string; url?: string };
  /** `instance_settings.branding_json`: title, accent colour (`#rrggbb`), logo (a path on this origin). */
  branding?: { title?: string; accent?: string; logo?: string };
  sets: SetSnapshot[];
};
