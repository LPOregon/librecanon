// Snapshot subset types (SPEC.md §7) + loader. The generator emits more proposal
// fields than M1 needs; this module types what M1 reads and tolerates the rest.
export type EditTuple = [number, number, string[]];

export type StatusDef = {
  id: string;
  label: string;
  applies_to: string[];
  default?: boolean;
  in_package?: boolean;
  enables_fold?: boolean;
};

export type TemplateEntry = { heading: string; role?: string; required?: boolean };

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

export type Proposal = {
  id: string; title: string; number: number; url: string;
  state: "open" | "closed"; author: { name: string; verified: boolean };
  cycle: string; labels: string[]; status: string; statusHistory: never[];
  parentId?: string; proposer?: string; depth: number; alternatives: string[];
  blanks: Record<string, { label: string; candidates: string[] }>;
  body: Array<{ heading: string; text: string }>;
  edits: Record<string, EditTuple[]>; comments: never[];
};

export type SetSnap = {
  id: string; config: { id: string; name: string; short: string; cycle: string; statuses: StatusDef[]; template: TemplateEntry[]; documents: DocDef[]; amendment_rules?: never };
  documents: Array<{ id: string; base: { sha: string; text: string } }>;
  proposals: Proposal[];
};

export type Snapshot = { v: number; generatedAt: string; sets: SetSnap[] };

export async function loadSnapshot(): Promise<Snapshot> {
  const res = await fetch("./data/snapshot.json");
  if (!res.ok) throw new Error(`snapshot fetch: ${res.status}`);
  const snap = (await res.json()) as Snapshot;
  if (snap.v > 1) throw new Error(`snapshot v${snap.v}: reload/upgrade`);
  return snap;
}
