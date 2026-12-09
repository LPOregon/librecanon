// Test-only helpers that put rows in a real local D1 in states the endpoints cannot reach in one call (a revision 2, a decided
// status, a withdrawn proposal). The real importers are `import-set` and `seed` in admin.ts; tests of those use them.
import type { D1 } from "./d1";
import { sha256Hex } from "../core/hash";

const NOW = "2026-11-16T00:00:00Z";

export async function addSet(db: D1, id = "birthday-party", config: Record<string, unknown> = {}, sortOrder = 0): Promise<void> {
  const full = { v: 2, id, name: id.toUpperCase(), short: id, cycle: "2027", statuses: [], template: [], documents: [], ...config };
  await db
    .prepare("INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(id, sortOrder, JSON.stringify(full), NOW)
    .run();
}

/** Add (or replace) a document's adopted text; the previous text stays in base_texts by hash. */
export async function setDocument(db: D1, set: string, id: string, text: string): Promise<string> {
  const sha = await sha256Hex(text);
  await db.batch([
    db
      .prepare(
        "INSERT INTO documents (set_id, id, sort_order, title, amendment_rules_json, text, sha) VALUES (?, ?, 0, ?, '[]', ?, ?) ON CONFLICT (set_id, id) DO UPDATE SET text = excluded.text, sha = excluded.sha",
      )
      .bind(set, id, id, text, sha),
    db.prepare("INSERT OR IGNORE INTO base_texts (set_id, doc_id, sha, text) VALUES (?, ?, ?, ?)").bind(set, id, sha, text),
  ]);
  return sha;
}

export type SeedProposal = {
  set?: string;
  id: string;
  number: number;
  /** docId → the proposal's full text of that document. */
  changes: Record<string, string>;
  /** docId → baseSha; defaults to the document's current sha (or the parent's effective text for an amendment). */
  baseShas?: Record<string, string>;
  parent?: string;
  rev?: number;
  title?: string;
  sections?: Array<{ heading: string; text: string }>;
  blanks?: Record<string, unknown>;
  alternatives?: string[];
  condition?: string;
  origin?: string;
  reportNumber?: string;
  minorityReport?: { for: string; declaredBy?: string; declaredAt?: string; signers?: Array<{ name: string; note?: string }> };
  status?: string;
  state?: string;
  lock?: string;
  author?: string;
  editor?: string;
};

/** Insert a proposal's revision `rev` (default 1) and make it current, in one batch. */
export async function addProposal(db: D1, p: SeedProposal): Promise<void> {
  const set = p.set ?? "birthday-party";
  const rev = p.rev ?? 1;
  const changes = [];
  for (const [docId, text] of Object.entries(p.changes)) {
    let baseSha = p.baseShas?.[docId];
    if (!baseSha) {
      const parentText = p.parent
        ? await db
            .prepare(
              "SELECT r.changes_json AS c FROM proposals x JOIN proposal_revisions r ON r.set_id = x.set_id AND r.proposal_id = x.id AND r.rev = x.current_rev WHERE x.set_id = ? AND x.id = ?",
            )
            .bind(set, p.parent)
            .first<{ c: string }>()
        : null;
      const inherited = (JSON.parse(parentText?.c ?? "[]") as Array<{ docId: string; text: string }>).find((c) => c.docId === docId)?.text;
      baseSha =
        inherited !== undefined
          ? await sha256Hex(inherited)
          : ((await db.prepare("SELECT sha FROM documents WHERE set_id = ? AND id = ?").bind(set, docId).first<{ sha: string }>())?.sha ??
            "");
    }
    changes.push({ docId, baseSha, text });
  }
  const revision = db
    .prepare(
      "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      set,
      p.id,
      rev,
      p.editor ?? p.author ?? "Seed import",
      rev === 1 ? "seed" : "edit",
      p.title ?? `Proposal ${p.id}`,
      JSON.stringify(p.sections ?? []),
      JSON.stringify(p.blanks ?? {}),
      JSON.stringify(p.alternatives ?? []),
      p.condition ?? null,
      p.origin ?? null,
      p.reportNumber ?? null,
      JSON.stringify(changes),
      `2026-11-16T00:00:${String(rev).padStart(2, "0")}Z`,
    );
  await db.batch(
    rev === 1
      ? [
          db
            .prepare(
              "INSERT INTO proposals (set_id, id, number, cycle, parent_id, proposer_name, status_id, state, lock_state, current_rev, created_at, updated_at) VALUES (?, ?, ?, '2027', ?, ?, ?, ?, ?, 1, ?, ?)",
            )
            .bind(
              set,
              p.id,
              p.number,
              p.parent ?? null,
              p.author ?? "Seed import",
              p.status ?? "proposed",
              p.state ?? "open",
              p.lock ?? "draft",
              NOW,
              NOW,
            ),
          revision,
        ]
      : [
          revision,
          db
            .prepare("UPDATE proposals SET current_rev = ?, updated_at = ? WHERE set_id = ? AND id = ?")
            .bind(rev, `2026-11-16T00:00:${String(rev).padStart(2, "0")}Z`, set, p.id),
        ],
  );
  const m = p.minorityReport;
  if (m) {
    const at = m.declaredAt ?? NOW;
    await db.batch([
      db
        .prepare(
          "INSERT INTO minority_reports (set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(set, p.id, m.for, m.declaredBy ? "d".repeat(64) : null, m.declaredBy ?? null, at),
      // Distinct made-up fingerprints, one per signature; the first is the declarer's when they signed first.
      ...(m.signers ?? []).map((x, i) =>
        db
          .prepare("INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, note, created_at) VALUES (?, ?, ?, ?, ?, ?)")
          .bind(
            set,
            p.id,
            i === 0 && x.name === m.declaredBy ? "d".repeat(64) : (i + 1).toString(16).padStart(64, "e"),
            x.name,
            x.note ?? null,
            at,
          ),
      ),
    ]);
  }
}

export const addComment = (db: D1, c: { set?: string; proposal: string; by?: string; body: string; quote?: string | null; at?: string }) =>
  db
    .prepare("INSERT INTO comments (set_id, proposal_id, author_name, quote, body, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(c.set ?? "birthday-party", c.proposal, c.by ?? "Pat Member", c.quote ?? null, c.body, c.at ?? NOW)
    .run();

export const addStatusEvent = (
  db: D1,
  e: {
    set?: string;
    proposal: string;
    status: string;
    kind?: string;
    by?: string;
    date?: string;
    note?: string;
    tally?: unknown;
    roll?: unknown;
    boundRev?: number | null;
    fromRev?: number;
    consensus?: boolean;
    ballot?: string;
    target?: number;
    placement?: "primary" | "reserve" | "cut";
    carried?: boolean;
    question?: string;
  },
) =>
  db
    .prepare(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, from_rev, consensus, recorder_name, recorded_date, note, ballot, tally_json, roll_json, target_event_id, placement, carried, question, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      e.set ?? "birthday-party",
      e.proposal,
      e.status,
      e.kind ?? "status",
      e.boundRev ?? null,
      e.fromRev ?? null,
      e.consensus ? 1 : 0,
      e.by ?? "Chair Person",
      e.date ?? "2026-11-16",
      e.note ?? null,
      e.ballot ?? null,
      e.tally ? JSON.stringify(e.tally) : null,
      e.roll ? JSON.stringify(e.roll) : null,
      e.target ?? null,
      e.placement ?? null,
      e.carried === undefined ? null : e.carried ? 1 : 0,
      e.question ?? null,
      NOW,
    )
    .run();

/** The sha256 of the text "x": the base every minimal frozen edition below names. */
const X_SHA = "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881";
/** The metadata and base texts every frozen v2 edition needs; spread it first and add the rest of the record. */
export const frozenV2 = (over: Record<string, unknown> = {}) => ({
  v: 2,
  date: "2026-11-15",
  organization: "Org",
  committee: "Committee",
  cycle: "2027",
  baseTexts: { [X_SHA]: "x" },
  documents: [{ id: "bylaws", sha: X_SHA, title: "Bylaws" }],
  ...over,
});

/** Insert a published edition: the columns, and the frozen record as the Worker's publish endpoint will write it (SPEC §18). */
export const addEdition = (db: D1, e: { set?: string; slug?: string; designation?: string; by?: string; frozen?: unknown; raw?: string }) =>
  db
    .prepare(
      "INSERT INTO editions (set_id, slug, title, designation, published_by_name, published_at, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      e.set ?? "birthday-party",
      e.slug ?? "draft-1",
      "Draft 1",
      e.designation ?? "draft",
      e.by ?? "Chair Person",
      "2026-11-15",
      e.raw ??
        JSON.stringify(
          e.frozen ?? {
            v: 2,
            date: "2026-11-15",
            organization: "Org",
            committee: "Committee",
            cycle: "2027",
            package: [],
            composite: { included: false, reason: "None" },
            documents: [],
            baseTexts: {},
            proposals: [],
          },
        ),
    )
    .run();

/** A member and their roles; `fingerprint` is the already-computed HMAC of their email. */
export async function addMember(
  db: D1,
  m: { fingerprint: string; name?: string; admin?: boolean; founding?: string; roles?: Record<string, string> },
): Promise<void> {
  await db.batch([
    db
      .prepare("INSERT INTO members (fingerprint, name, admin, founding, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(m.fingerprint, m.name ?? "Pat Member", m.admin ? 1 : 0, m.founding ?? null, NOW),
    ...Object.entries(m.roles ?? {}).map(([set, role]) =>
      db.prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, ?, ?)").bind(m.fingerprint, set, role),
    ),
  ]);
}

/** A report rationale supplied after the vote, accepted when `acceptedBy` is given. Fingerprints are made up: never served. */
export const addRationale = (
  db: D1,
  r: {
    set?: string;
    proposal: string;
    decision: number;
    rev?: number;
    heading: string;
    text: string;
    by?: string;
    at?: string;
    previous?: number;
    acceptedBy?: string;
    acceptedAt?: string;
  },
) =>
  db
    .prepare(
      "INSERT INTO report_rationales (set_id, proposal_id, decision_id, bound_rev, heading, text, submitter_fingerprint, submitter_name, submitted_at, previous_accepted_id, acceptor_fingerprint, acceptor_name, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(
      r.set ?? "birthday-party",
      r.proposal,
      r.decision,
      r.rev ?? 1,
      r.heading,
      r.text,
      "a".repeat(64),
      r.by ?? "Sam Supplier",
      r.at ?? NOW,
      r.previous ?? null,
      r.acceptedBy ? "c".repeat(64) : null,
      r.acceptedBy ?? null,
      r.acceptedBy ? (r.acceptedAt ?? NOW) : null,
    )
    .run();
