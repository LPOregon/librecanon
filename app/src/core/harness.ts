// Recorded-pair replay + snapshot assembly (M2 Task 2). Task 7 drives the
// real client and real state functions through this harness — no stubbed UI.
import { dump, load } from "js-yaml";
import { parseStatusComment } from "./api";
import type {
  Person,
  Proposal,
  ProposalComment,
  SetSnap,
  StatusEntry,
  StatusDef,
} from "./snapshot";

export type SetConfig = SetSnap["config"];

export type Fixture = {
  method: string;
  path: string;
  status: number;
  headers?: Record<string, string>;
  body?: unknown;
  /** When set, the request's JSON body must deep-equal this (fails loudly). */
  expectBody?: unknown;
};

const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Replay router: serves recorded pairs, fails loudly on unexpected requests. */
export function harnessFetch(fixtures: Fixture[]): typeof fetch {
  const queue = fixtures.map((f) => ({ ...f }));
  return (async (url: unknown, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const u = String(url);
    const i = queue.findIndex((f) => f.method.toUpperCase() === method && u.endsWith(f.path));
    if (i < 0) {
      throw new Error(
        `harness: unexpected request ${method} ${u}; remaining: ${queue.map((f) => `${f.method} ${f.path}`).join(", ") || "(none)"}`,
      );
    }
    const f = queue.splice(i, 1)[0]!;
    if (f.expectBody !== undefined) {
      let actual: unknown;
      if (typeof init?.body === "string") {
        try {
          actual = JSON.parse(init.body);
        } catch {
          actual = init.body;
        }
      } else {
        actual = init?.body;
      }
      if (!sameJson(actual, f.expectBody)) {
        throw new Error(`harness: body mismatch for ${method} ${f.path}: got ${JSON.stringify(actual)}`);
      }
    }
    const body = f.body === undefined || f.body === null ? null : typeof f.body === "string" ? f.body : JSON.stringify(f.body);
    return new Response(body, {
      status: f.status,
      headers: { "content-type": "application/json", ...(f.headers ?? {}) },
    });
  }) as typeof fetch;
}

export type PrMeta = Record<string, unknown>;
export type PrSection = { heading: string; text: string };

/** Build a PR body (SPEC.md §5): versioned YAML marker + `##` sections. */
export function prBody(meta: PrMeta, sections: PrSection[]): string {
  const data = { v: 1, ...meta };
  const secs = sections.map((s) => `## ${s.heading}\n${s.text.trim()}\n`).join("\n");
  return `<!-- proposal\n${dump(data).trimEnd()}\n-->\n\n${secs}`;
}

export function parsePrBody(text: string): { meta: PrMeta; sections: PrSection[] } {
  const m = text.match(/<!-- proposal\n([\s\S]*?)\n-->/);
  if (!m) throw new Error("no proposal marker");
  const meta = load(m[1]!) as PrMeta;
  if (typeof meta["v"] === "number" && (meta["v"] as number) > 1) throw new Error("unsupported block v");
  const rest = text.slice((m.index ?? 0) + m[0].length);
  const heads: Array<{ heading: string; start: number; bodyStart: number }> = [];
  const re = /^## (.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rest)) !== null) {
    heads.push({ heading: match[1]!, start: match.index, bodyStart: match.index + match[0].length });
  }
  const sections = heads.map((h, i) => ({
    heading: h.heading,
    text: rest.slice(h.bodyStart, i + 1 < heads.length ? heads[i + 1]!.start : rest.length).trim(),
  }));
  return { meta, sections };
}

export type PullRead = {
  number: number;
  title: string;
  body: string | null;
  state: "open" | "closed";
  labels: string[];
  baseRef: string;
  headRef: string;
  headSha: string;
  author: { login: string; id: number };
  nodeId?: string;
  lastEditedBy?: string | null;
  updatedAt: string;
  merged: boolean;
  url: string;
};

export type IssueCommentRead = {
  issueNumber: number;
  comments: Array<{ body: string; login: string; id: number; createdAt: string; url: string; authorAssociation?: string; nodeId?: string; lastEditedBy?: string | null }>;
};

/** What GET /users/{login} says about an account (SPEC.md §10, Lookup). */
export type AccountInfo = { name?: string | null; type?: string; id: number };

/**
 * `accounts` is optional: when absent every actor is unverified and shows as its login (the
 * pre-lookup behavior); when present, accounts are classified per SPEC.md §10 and an account
 * missing from it is treated as unverified.
 */
export type HarnessReads = {
  pulls: PullRead[];
  comments: IssueCommentRead[];
  accounts?: Record<string, AccountInfo>;
  /**
   * Logins with write or admin permission on the repo (SPEC.md §5): the accounts whose status
   * markers count. When absent, the older approximation applies (author_association OWNER or
   * MEMBER), which GitHub defines by org membership, not by permission.
   */
  writers?: string[];
};

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const strArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

function defaultStatus(statuses: StatusDef[], kind: "proposal" | "amendment"): string {
  return (
    statuses.find((s) => s.applies_to.includes(kind) && s.default)?.id ??
    statuses.find((s) => s.applies_to.includes(kind))?.id ??
    "discussing"
  );
}

function toPerson(name: string | undefined, login: string, id: number): Person {
  return name ? { name, login, id, verified: false } : { name: login, login, id, verified: false };
}

type PersonOf = (login: string, id: number, claimed: string | undefined) => Person;

/**
 * SPEC.md §10, Classifying an actor: a name marker on a listed App's record is the
 * Worker's attestation of a verified sign-in (verified, no GitHub login); an account
 * of type Bot that is not listed or a deleted account (`ghost`) is unverified and may
 * carry a claimed name; any other account is verified and a claimed name is ignored
 * (profile name, else login).
 */
function personOfFor(reads: HarnessReads, bots: string[]): PersonOf {
  const accounts = reads.accounts;
  if (!accounts) return (login, id, claimed) => toPerson(claimed, login, id);
  return (login, id, claimed) => {
    if (login === "ghost") return { name: "former account", login, id, verified: false };
    if (claimed && bots.includes(login)) return { name: claimed, verified: true };
    const acct = accounts[login];
    if (!acct || acct.type === "Bot" || bots.includes(login)) return toPerson(claimed, login, id);
    return { name: acct.name || login, login, id, verified: true };
  };
}

export function editedByOther(authorLogin: string, lastEditedBy: string | null | undefined, bots: string[]): string | null {
  if (!bots.includes(authorLogin)) return null;
  if (!lastEditedBy || bots.includes(lastEditedBy)) return null;
  return lastEditedBy;
}

function toComment(c: IssueCommentRead["comments"][number], personOf: PersonOf, bots: string[]): ProposalComment {
  const byMark = c.body.match(/<!-- by: (.*?) -->/);
  const quote = c.body.match(/^> (.+)$/m)?.[1];
  const body = c.body
    .replace(/<!-- by: .*? -->\n?/, "")
    .replace(/^> .+$/gm, "")
    .trim();
  const other = editedByOther(c.login, c.lastEditedBy, bots);
  const by: Person = other ? { name: `edited on GitHub by @${other}`, verified: false } : personOf(c.login, c.id, byMark?.[1]?.trim());
  return { by, createdAt: c.createdAt, quote, body, url: c.url };
}

export function toStatusEntry(
  text: string,
  author?: { login: string; id: number; authorAssociation?: string; lastEditedBy?: string | null },
  bots: string[] = [],
  personOf?: PersonOf,
  writers?: string[],
): StatusEntry | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = parseStatusComment(text);
  } catch {
    return null;
  }
  const status = str(parsed["status"]);
  if (!status) return null;
  // SPEC.md §5: honor a status marker only from a listed bot or a Write account
  // (author_association OWNER or MEMBER); anyone else's marker is an ordinary comment.
  // A GitHub-App actor of type `Bot` that is not listed is not honored here either (it has no Write
  // association): the §5 rule is "listed bot or Write account", and type Bot only affects display (§10).
  if (author) {
    if (editedByOther(author.login, author.lastEditedBy, bots)) return null;
    const listed = bots.includes(author.login);
    const writer = writers ? writers.includes(author.login) : author.authorAssociation === "OWNER" || author.authorAssociation === "MEMBER";
    if (!listed && !writer) return null;
  }
  const by = str(parsed["by"]);
  const tally = parsed["tally"] as { yes: number; no: number; abstain: number } | undefined;
  return {
    status,
    ...(str(parsed["date"]) ? { date: str(parsed["date"])! } : {}),
    ...(personOf && author ? { by: personOf(author.login, author.id, by) } : by ? { by: { name: by, verified: false } } : {}),
    ...(str(parsed["note"]) ? { note: str(parsed["note"])! } : {}),
    ...(tally ? { tally } : {}),
    ...(str(parsed["ballot"]) ? { ballot: str(parsed["ballot"])! } : {}),
  };
}

/** Fold recorded pulls/comments/labels into Snapshot-shape proposals. */
export function assembleSnapshot(setId: string, config: SetConfig, reads: HarnessReads): Proposal[] {
  const commentsByIssue = new Map(reads.comments.map((c) => [c.issueNumber, c.comments]));
  const personOf = personOfFor(reads, config.bots ?? []);
  return reads.pulls.map((pull) => {
    const kind: "proposal" | "amendment" = pull.baseRef === "main" ? "proposal" : "amendment";
    let meta: PrMeta = {};
    let sections: PrSection[] = [];
    if (pull.body) {
      try {
        ({ meta, sections } = parsePrBody(pull.body));
      } catch {
        // Non-conforming body: fall back to PR fields alone.
      }
    }
    const id = str(meta["id"]) ?? String(pull.number);
    const title = pull.title.replace(new RegExp(`^#${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`), "") || pull.title;
    const labelStatus = pull.labels
      .map((l) => (l.startsWith("status:") ? l.slice("status:".length) : null))
      .find((s): s is string => !!s && config.statuses.some((d) => d.id === s));
    const comments = (commentsByIssue.get(pull.number) ?? []).map((c) => toComment(c, personOf, config.bots ?? []));
    const issueComments = commentsByIssue.get(pull.number) ?? [];
    const statusHistory = issueComments
      .map((c) =>
        toStatusEntry(
          c.body,
          { login: c.login, id: c.id, authorAssociation: c.authorAssociation, lastEditedBy: c.lastEditedBy },
          config.bots ?? [],
          reads.accounts ? personOf : undefined,
          reads.writers,
        ),
      )
      .filter((e): e is StatusEntry => e !== null);
    // Display-spoof guard: an unknown marker status id never becomes the
    // displayed status (it stays visible in statusHistory as recorded).
    const knownHistory = statusHistory.filter((e) => config.statuses.some((d) => d.id === e.status));
    const status = knownHistory.length > 0 ? knownHistory[knownHistory.length - 1]!.status : (labelStatus ?? defaultStatus(config.statuses, kind));
    const parentId = id.includes(".a") ? id.replace(/\.a\d+$/, "") : undefined;
    const minority = meta["minority_report"] as { for: string; signers: string[] } | undefined;
    const bots = config.bots ?? [];
    const prEditedBy = editedByOther(pull.author.login, pull.lastEditedBy, bots);
    const proposer = !prEditedBy ? str(meta["proposer"]) : undefined;
    return {
      id,
      title,
      number: pull.number,
      url: pull.url,
      state: pull.state,
      author: prEditedBy
        ? { name: `edited on GitHub by @${prEditedBy}`, verified: false }
        : personOf(pull.author.login, pull.author.id, bots.includes(pull.author.login) ? proposer : undefined),
      ...(proposer ? { proposer } : {}),
      cycle: str(meta["cycle"]) ?? config.cycle,
      labels: pull.labels,
      status,
      statusHistory,
      merged: pull.merged,
      ...(str(meta["report_number"]) ? { reportNumber: str(meta["report_number"])! } : {}),
      ...(str(meta["origin"]) ? { origin: str(meta["origin"])! } : {}),
      ...(minority ? { minorityReport: minority } : {}),
      baseRef: pull.baseRef,
      headRef: pull.headRef,
      headSha: pull.headSha,
      ...(parentId && parentId !== id ? { parentId } : {}),
      depth: (id.match(/\.a\d+/g) ?? []).length,
      alternatives: strArray(meta["alternatives"]),
      blanks: (meta["blanks"] as Proposal["blanks"]) ?? {},
      body: sections.map((s) => ({ heading: s.heading, text: s.text })),
      edits: {},
      comments,
      updatedAt: pull.updatedAt,
    } satisfies Proposal;
  });
}

/** Replace a set's proposals with freshly recorded reads. */
export function refreshFromLive(set: SetSnap, reads: HarnessReads): SetSnap {
  return { ...set, proposals: assembleSnapshot(set.id, set.config, reads) };
}
