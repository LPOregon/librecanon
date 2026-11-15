// Snapshot types (SPEC.md §7) + loader + version guard (§15, Format versions).
// The local generator (tools/build_snapshot_local.py) and the later GitHub-API
// reader both emit this shape; M1 screens only read a subset of it.
export type EditTuple = [number, number, string[]];

export type StatusDef = {
  id: string;
  label: string;
  applies_to: Array<"proposal" | "amendment">;
  default?: boolean;
  in_package?: boolean;
  carry_forward?: boolean;
  enables_fold?: boolean;
  /** Roles that may record this status; absent means any member or chair (SPEC.md §5). */
  roles?: string[];
};

export type TemplateEntry = {
  heading: string;
  role?: "rationale" | "proviso" | "notes";
  required?: boolean;
};

export type AmendmentRule = { articles?: string[]; label: string; detail?: string };

export type DocDef = {
  id: string;
  file: string;
  title: string;
  kind?: string;
  structure?: string;
  amendment_rules?: AmendmentRule[];
  default_rule?: { label: string; detail?: string };
};

export type Person = { name: string; login?: string; id?: number; verified: boolean };

export type Recorded = {
  date?: string;
  by?: Person;
  note?: string;
  tally?: { yes: number; no: number; abstain: number };
  ballot?: string;
};

export type StatusEntry = { status: string } & Recorded;

export type ProposalComment = {
  by: Person;
  createdAt: string;
  quote?: string;
  body: string;
  url: string;
};

export type Proposal = {
  id: string; title: string; number: number; url: string;
  state: "open" | "closed"; author: Person; proposer?: string;
  cycle: string; labels: string[]; status: string; statusHistory: StatusEntry[];
  merged: boolean; reportNumber?: string; origin?: string;
  minorityReport?: { for: string; signers: string[] };
  baseRef: string; headRef: string; headSha: string;
  parentId?: string; depth: number; alternatives: string[];
  blanks: Record<string, { label: string; candidates: string[] }>;
  body: Array<{ heading: string; text: string }>;
  edits: Record<string, EditTuple[]>;
  behind?: { onto: "main" | string; result: "rebased" | "conflict" | "empty" };
  comments: ProposalComment[];
  updatedAt: string;
};

export type Skipped = { number: number; reason: string };

export type Edition = {
  slug: string; name: string; date: string; publishedBy: string;
  notes?: string; url: string;
};

export type SetSnap = {
  id: string;
  config: {
    id: string; name: string; short: string; cycle: string;
    statuses: StatusDef[]; template: TemplateEntry[]; documents: DocDef[];
    bots?: string[];
  };
  documents: Array<{ id: string; base: { sha: string; text: string } }>;
  proposals: Proposal[];
  skipped: Skipped[];
  editions: Edition[];
};

export type Snapshot = {
  v: number;
  generatedAt: string;
  repo: { owner: string; name: string };
  access: "worker" | "personal-token";
  /** From librecanon.yml (SPEC.md §5, §15); absent in a seed-built snapshot, which means 1. */
  minorityReport?: { minSigners: number; basis?: string };
  /** From librecanon.yml (SPEC.md §8); present only when false, so reader and seed snapshots compare identical. */
  easterEggs?: boolean;
  sets: SetSnap[];
};

export type VersionInfo = { engine: string; formats: { snapshot: number; config: number } };

// Build-time constants: what this tab was built with. The local generator
// writes engine "0.0.0-local"; releases bump both sides together.
export const ENGINE_VERSION = "0.0.0-local";
export const SNAPSHOT_FORMAT_V = 1;
export const CONFIG_FORMAT_V = 1;

/** A snapshot at or below our format version reads (older ones just work). */
export function isSupported(snap: Snapshot): boolean {
  return snap.v <= SNAPSHOT_FORMAT_V;
}

/**
 * True when the tab is current: the deployed engine matches this build and
 * every format `v` in version.json is one this build knows. Callers fetch
 * `./data/version.json` with `{ cache: "no-store" }` on focus/before writes;
 * false means "reload" + block saving (§15).
 */
export function checkVersion(deployed: VersionInfo): boolean {
  return deployed.engine === ENGINE_VERSION && deployed.formats?.snapshot === SNAPSHOT_FORMAT_V && deployed.formats?.config === CONFIG_FORMAT_V;
}

export async function loadSnapshot(): Promise<Snapshot> {
  const res = await fetch("./data/snapshot.json");
  if (!res.ok) throw new Error(`snapshot fetch: ${res.status}`);
  const snap = (await res.json()) as Snapshot;
  if (!isSupported(snap)) throw new Error(`snapshot v${snap.v}: reload/upgrade`);
  return snap;
}

/** SPEC.md §10: unverified names are claims; verified accounts show Name (@login). */
export function displayName(by: Person): string {
  return by.verified && by.login ? `${by.name} (@${by.login})` : by.name;
}
