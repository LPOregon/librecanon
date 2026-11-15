// The reader (SPEC.md §7, "The reader"): real PRs -> Snapshot through the GitHub API.
// Driven by a small in-memory fake of the API, not by recorded pairs, because the reader
// issues requests concurrently and the order is not part of the contract.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { prBody } from "./harness";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import { ReadError, parseInstanceYml, readProposal, readSnapshot, validateSetConfigVersion } from "./read";

type Route = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> };

const BASE_TEXT = [
  "# Bylaws",
  "",
  "## Article I",
  "",
  "### Sec. 1. Name",
  "",
  "The name is Alpha.",
  "The seat is Beta.",
  "",
  "### Sec. 2. Term",
  "",
  "The term is one year.",
  "",
].join("\n");
const withLine = (text: string, from: string, to: string): string => text.replace(from, to);

const CONFIG_YML = `
v: 2
id: lpo
name: LPO
short: LPO
cycle: "2027"
branch_prefix: lpo/
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal] }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
template:
  - { heading: Justification, role: rationale, required: true }
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
`;
const TWO_DOC_CONFIG = CONFIG_YML.replace(
  "  - { id: bylaws, file: bylaws.md, title: Bylaws }",
  "  - { id: bylaws, file: bylaws.md, title: Bylaws }\n  - { id: rules, file: rules.md, title: Rules }",
);
const INSTANCE_YML = "v: 1\nsets: [lpo]\nvisibility: private\nbots: [the-bot]\nminority_report: { min_signers: 2, basis: RONR }\n";

const pr = (n: number, id: string, headRef: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  number: n,
  title: `#${id} Title ${id}`,
  node_id: `PR_${n}`,
  body: prBody({ id, set: "lpo", cycle: "2027" }, [{ heading: "Justification", text: "Because." }]),
  state: "open",
  merged_at: null,
  labels: [],
  updated_at: "2026-11-01T00:00:00Z",
  html_url: `https://github.com/o/r/pull/${n}`,
  base: { ref: "main", repo: { full_name: "o/r" } },
  head: { ref: headRef, sha: `sha${n}`, repo: { full_name: "o/r" } },
  user: { login: "alice", id: 1, type: "User" },
  ...over,
});
const cmp = (files: string[], over: Record<string, unknown> = {}): Route => ({
  json: { status: "ahead", ahead_by: 1, behind_by: 0, merge_base_commit: { sha: "mb" }, files: files.map((filename) => ({ filename })), ...over },
});

type World = {
  files?: Record<string, Record<string, string>>; // ref -> path -> text
  pulls?: Array<Record<string, unknown>>;
  pullPages?: Array<Array<Record<string, unknown>>>;
  pullOne?: Record<number, Route>; // PR number -> GET /pulls/{number} answer
  headSearch?: Record<string, Array<Record<string, unknown>>>; // `owner:branch` -> /pulls?state=all&head=… answer
  compares?: Record<string, Route>;
  comments?: Array<Record<string, unknown>>;
  issueCommentPages?: Record<number, Array<Array<Record<string, unknown>>>>; // issue -> pages of GET /issues/{n}/comments
  users?: Record<string, Record<string, unknown>>;
  /** login -> what GET /collaborators/{login}/permission answers (a status, or a permission string). */
  permissions?: Record<string, number | string>;
  instance?: string | null;
  config?: string;
  editors?: Record<string, string | null | number>;
};

function fakeGithub(w: World): { fetchImpl: typeof fetch; calls: Array<{ url: string; auth: string | null }> } {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const mainDefaults = { "texts/lpo/config.yml": w.config ?? CONFIG_YML, "texts/lpo/bylaws.md": BASE_TEXT, "librecanon.yml": w.instance === undefined ? INSTANCE_YML : (w.instance ?? "") };
  const files: Record<string, Record<string, string>> = { ...(w.files ?? {}), main: { ...mainDefaults, ...(w.files?.main ?? {}) } };
  const reply = (r: Route): Response => {
    const body = r.text !== undefined ? r.text : r.json === undefined ? null : JSON.stringify(r.json);
    return new Response(body, { status: r.status ?? 200, headers: r.headers ?? {} });
  };
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const u = new URL(String(input));
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url: u.pathname + u.search, auth });
    const p = u.pathname;
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^\/repos\/o\/r\/contents\/(.+)$/))) {
      const text = files[u.searchParams.get("ref") ?? ""]?.[decodeURIComponent(m[1]!)];
      if (text === undefined || (m[1] === "librecanon.yml" && w.instance === null)) return reply({ status: 404, json: { message: "Not Found" } });
      return reply({ text });
    }
    if ((m = p.match(/^\/repos\/o\/r\/pulls\/(\d+)$/))) {
      const n = Number(m[1]!);
      if (w.pullOne?.[n]) return reply(w.pullOne[n]!);
      const found = [...(w.pulls ?? []), ...(w.pullPages ?? []).flat()].find((x) => (x as Record<string, unknown>)["number"] === n);
      return reply(found ? { json: found } : { status: 404, json: { message: "Not Found" } });
    }
    if (p === "/repos/o/r/pulls") {
      const head = u.searchParams.get("head");
      if (head !== null) return reply({ json: w.headSearch?.[head] ?? [] });
      const page = Number(u.searchParams.get("page") ?? "1");
      if (w.pullPages) {
        const next: Record<string, string> = page < w.pullPages.length ? { link: `<https://api.github.com/repos/o/r/pulls?state=all&per_page=100&page=${page + 1}>; rel="next"` } : {};
        return reply({ json: w.pullPages[page - 1] ?? [], headers: next });
      }
      return reply({ json: page === 1 ? (w.pulls ?? []) : [] });
    }
    if ((m = p.match(/^\/repos\/o\/r\/compare\/(.+)$/))) {
      const key = decodeURIComponent(m[1]!);
      return reply(w.compares?.[key] ?? { status: 404, json: { message: `no compare ${key}` } });
    }
    if ((m = p.match(/^\/repos\/o\/r\/issues\/(\d+)\/comments$/))) {
      const n = Number(m[1]!);
      const pages = w.issueCommentPages?.[n];
      if (pages) {
        const page = Number(u.searchParams.get("page") ?? "1");
        const headers: Record<string, string> = page < pages.length ? { link: `<https://api.github.com/repos/o/r/issues/${n}/comments?per_page=100&page=${page + 1}>; rel="next"` } : {};
        return reply({ json: pages[page - 1] ?? [], headers });
      }
      return reply({ json: (w.comments ?? []).filter((c) => String((c as Record<string, unknown>)["issue_url"]).endsWith(`/${n}`)) });
    }
    if (p === "/repos/o/r/issues/comments") {
      return reply({ json: u.searchParams.get("page") === "2" ? [] : (w.comments ?? []) });
    }
    if ((m = p.match(/^\/repos\/o\/r\/collaborators\/(.+)\/permission$/))) {
      const v = w.permissions?.[m[1]!];
      if (typeof v === "number") return reply({ status: v, json: { message: "no" } });
      return reply(v === undefined ? { status: 404, json: { message: "Not Found" } } : { json: { permission: v, role_name: v } });
    }
    if ((m = p.match(/^\/users\/(.+)$/))) {
      const user = w.users?.[m[1]!];
      return reply(user ? { json: user } : { status: 404, json: { message: "Not Found" } });
    }
    if (p === "/graphql" && (init?.method ?? "GET").toUpperCase() === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as { variables?: { ids?: string[] } };
      const ids = body.variables?.ids ?? [];
      const status = typeof w.editors?.["__status"] === "number" ? (w.editors["__status"] as number) : 200;
      if (status !== 200) return reply({ status, json: { message: "graphql failed" } });
      return reply({
        json: {
          data: {
            nodes: ids.map((id) => {
              const ed = w.editors?.[id];
              if (ed === "__missing") return null;
              return { id, editor: typeof ed === "string" ? { login: ed } : null };
            }),
          },
        },
      });
    }
    return reply({ status: 404, json: { message: `unexpected ${p}` } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const read = (w: World) => {
  const gh = fakeGithub(w);
  return { gh, snap: readSnapshot({ owner: "o", name: "r", token: "tok", fetchImpl: gh.fetchImpl, now: () => new Date("2026-11-11T12:00:00Z") }) };
};
const BYL = "texts/lpo/bylaws.md";

describe("readSnapshot: the happy path", () => {
  it("reads instance, set, documents and a proposal's edits", async () => {
    const head1 = withLine(BASE_TEXT, "The seat is Beta.", "The seat is Gamma.");
    const { gh, snap } = read({
      pulls: [pr(1, "1", "lpo/p/1-seat")],
      files: { sha1: { [BYL]: head1 } },
      compares: { "main...sha1": cmp([BYL]) },
    });
    const s = await snap;
    expect(s.v).toBe(2);
    expect(s.generatedAt).toBe("2026-11-11T12:00:00.000Z");
    expect(s.repo).toEqual({ owner: "o", name: "r" });
    expect(s.access).toBe("worker");
    expect(s.minorityReport).toEqual({ minSigners: 2, basis: "RONR" });
    const set = s.sets[0]!;
    expect(set.id).toBe("lpo");
    expect(set.config.bots).toEqual(["the-bot"]);
    expect(set.documents).toHaveLength(1);
    const blob = createHash("sha1").update(`blob ${Buffer.byteLength(BASE_TEXT)}\0${BASE_TEXT}`).digest("hex");
    expect(set.documents[0]).toEqual({ id: "bylaws", base: { sha: blob, text: BASE_TEXT } });
    const p = set.proposals[0]!;
    expect(p).toMatchObject({ id: "1", title: "Title 1", number: 1, state: "open", merged: false, depth: 0, status: "discussing", headRef: "lpo/p/1-seat", headSha: "sha1", baseRef: "main" });
    expect(p.parentId).toBeUndefined();
    expect(p.edits).toEqual({ bylaws: editsOf(splitlines(BASE_TEXT), splitlines(head1)) });
    expect(p.edits["bylaws"]).toHaveLength(1);
    expect(set.skipped).toEqual([]);
    // Every call carried the token, none logged it in a URL.
    expect(gh.calls.every((c) => c.auth === "Bearer tok")).toBe(true);
    expect(gh.calls.some((c) => c.url.includes("tok"))).toBe(false);
  });

  it("follows pagination on the pull list", async () => {
    const mk = (n: number) => pr(n, String(n), `lpo/p/${n}-x`);
    const { snap } = read({
      pullPages: [[mk(1)], [mk(2)]],
      files: { sha1: { [BYL]: BASE_TEXT }, sha2: { [BYL]: BASE_TEXT } },
      compares: { "main...sha1": cmp([]), "main...sha2": cmp([]) },
    });
    expect((await snap).sets[0]!.proposals.map((p) => p.number)).toEqual([1, 2]);
  });

  it("omits a document the proposal leaves alone", async () => {
    const head = withLine(BASE_TEXT, "The seat is Beta.", "The seat is Gamma.");
    const { snap } = read({
      config: TWO_DOC_CONFIG,
      files: { main: { "texts/lpo/rules.md": "# Rules\n\nRule one.\n" }, sha1: { [BYL]: head } },
      pulls: [pr(1, "1", "lpo/p/1-seat")],
      compares: { "main...sha1": cmp([BYL]) },
    });
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(Object.keys(p.edits)).toEqual(["bylaws"]);
  });

  it("a proposal that edits two documents carries both", async () => {
    const headB = withLine(BASE_TEXT, "Beta", "Gamma");
    const { snap } = read({
      config: TWO_DOC_CONFIG,
      files: { main: { "texts/lpo/rules.md": "# Rules\n\nRule one.\n" }, sha1: { [BYL]: headB, "texts/lpo/rules.md": "# Rules\n\nRule two.\n" } },
      pulls: [pr(1, "1", "lpo/p/1-both")],
      compares: { "main...sha1": cmp([BYL, "texts/lpo/rules.md"]) },
    });
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(Object.keys(p.edits).sort()).toEqual(["bylaws", "rules"]);
  });
});

describe("readSnapshot: which PRs are proposals", () => {
  it("ignores PRs whose branch is not a set's proposal branch", async () => {
    const { snap } = read({ pulls: [pr(1, "x", "reports/lpo/2027"), pr(2, "y", "dependabot/npm/foo")] });
    const s = (await snap).sets[0]!;
    expect(s.proposals).toEqual([]);
    expect(s.skipped).toEqual([]);
  });

  it("skips a fork PR with its reason, and never fetches its branch", async () => {
    const fork = pr(3, "3", "lpo/p/3-x", { head: { ref: "lpo/p/3-x", sha: "sha3", repo: { full_name: "mallory/r" } } });
    const gone = pr(4, "4", "lpo/p/4-x", { head: { ref: "lpo/p/4-x", sha: "sha4", repo: null } });
    const { gh, snap } = read({ pulls: [fork, gone] });
    const s = (await snap).sets[0]!;
    expect(s.proposals).toEqual([]);
    expect(s.skipped).toEqual([{ number: 3, reason: "fork" }, { number: 4, reason: "fork" }]);
    expect(gh.calls.some((c) => c.url.includes("sha3") || c.url.includes("sha4"))).toBe(false);
  });

  it("skips a PR whose block cannot be read, and one whose block is too new", async () => {
    const noBlock = pr(5, "5", "lpo/p/5-x", { body: "just words" });
    const tooNew = pr(6, "6", "lpo/p/6-x", { body: "<!-- proposal\nv: 9\nid: \"6\"\n-->\n\n## Justification\nx\n" });
    const { snap } = read({ pulls: [noBlock, tooNew] });
    const s = (await snap).sets[0]!;
    expect(s.proposals).toEqual([]);
    expect(s.skipped.map((k) => k.number)).toEqual([5, 6]);
    expect(s.skipped[0]!.reason).toMatch(/block/);
  });

  it("one unreadable proposal does not stop the others", async () => {
    const good = pr(1, "1", "lpo/p/1-x");
    const bad = pr(2, "2", "lpo/p/2-x", { body: null });
    const { snap } = read({ pulls: [good, bad], files: { sha1: { [BYL]: BASE_TEXT } }, compares: { "main...sha1": cmp([]) } });
    const s = (await snap).sets[0]!;
    expect(s.proposals.map((p) => p.number)).toEqual([1]);
    expect(s.skipped.map((k) => k.number)).toEqual([2]);
  });
});

describe("readSnapshot: amendments and behind", () => {
  it("takes the parent from the base branch, not from the id, and diffs against main", async () => {
    const parentHead = withLine(BASE_TEXT, "Beta", "Gamma");
    const childHead = withLine(parentHead, "Alpha", "Delta");
    const parent = pr(1, "4.0", "lpo/p/4.0-x");
    const child = pr(2, "weird-id", "lpo/p/4.0.a1-y", { base: { ref: "lpo/p/4.0-x", repo: { full_name: "o/r" } } });
    const { snap } = read({
      pulls: [child, parent],
      files: { sha1: { [BYL]: parentHead }, sha2: { [BYL]: childHead } },
      compares: { "main...sha1": cmp([BYL]), "sha1...sha2": cmp([BYL]) },
    });
    const ps = (await snap).sets[0]!.proposals;
    const c = ps.find((p) => p.number === 2)!;
    expect(c.parentId).toBe("4.0");
    expect(c.depth).toBe(1);
    expect(c.status).toBe("pending");
    expect(c.edits["bylaws"]).toEqual(editsOf(splitlines(BASE_TEXT), splitlines(childHead)));
  });

  it("reads closed amendments after their parent branch is deleted and rebases onto the parent head", async () => {
    const oldParent = withLine(BASE_TEXT, "Beta", "Gamma");
    const parentHead = withLine(oldParent, "The term is one year.", "The term is two years.");
    const childHead = withLine(oldParent, "Alpha", "Delta");
    const parent = pr(1, "A", "lpo/p/A-parent", { state: "closed" });
    const child = pr(2, "A.a1", "lpo/p/A.a1-child", { state: "closed", base: { ref: "lpo/p/A-parent", repo: { full_name: "o/r" } } });
    const { snap } = read({
      pulls: [child, parent],
      files: { sha1: { [BYL]: parentHead }, sha2: { [BYL]: childHead }, mb: { [BYL]: oldParent } },
      compares: { "main...sha1": cmp([BYL]), "sha1...sha2": cmp([BYL], { behind_by: 1 }) },
    });
    const proposals = (await snap).sets[0]!.proposals;
    const amendment = proposals.find((p) => p.number === 2)!;
    expect(proposals.find((p) => p.number === 1)!.state).toBe("closed");
    expect(amendment.state).toBe("closed");
    expect(amendment.parentId).toBe("A");
    expect(amendment.depth).toBe(1);
    expect(amendment.behind).toEqual({ onto: "A", result: "rebased" });
    expect(amendment.edits["bylaws"]).toEqual(editsOf(splitlines(BASE_TEXT), splitlines(withLine(parentHead, "Alpha", "Delta"))));
  });

  it("rebases a proposal that is behind main (rebased)", async () => {
    // main moved: it now says "Omega" in Sec. 2; the proposal (built on the old main) edits Sec. 1.
    const oldMain = BASE_TEXT;
    const newMain = withLine(BASE_TEXT, "The term is one year.", "The term is two years.");
    const head = withLine(oldMain, "The seat is Beta.", "The seat is Gamma.");
    const { snap } = read({
      files: { main: { [BYL]: newMain, "texts/lpo/config.yml": CONFIG_YML, "librecanon.yml": INSTANCE_YML }, mb: { [BYL]: oldMain }, sha1: { [BYL]: head } },
      pulls: [pr(1, "1", "lpo/p/1-seat")],
      compares: { "main...sha1": cmp([BYL], { behind_by: 2 }) },
    });
    const s = (await snap).sets[0]!;
    const p = s.proposals[0]!;
    expect(p.behind).toEqual({ onto: "main", result: "rebased" });
    // The snapshot's base is the CURRENT main; the edits are the proposal's in that base's coordinates.
    expect(s.documents[0]!.base.text).toBe(newMain);
    const rebasedText = withLine(newMain, "The seat is Beta.", "The seat is Gamma.");
    expect(p.edits["bylaws"]).toEqual(editsOf(splitlines(newMain), splitlines(rebasedText)));
  });

  it("marks a proposal behind main whose edit collides with main's change (conflict, no edits)", async () => {
    const newMain = withLine(BASE_TEXT, "The seat is Beta.", "The seat is Zeta.");
    const head = withLine(BASE_TEXT, "The seat is Beta.", "The seat is Gamma.");
    const { snap } = read({
      files: { main: { [BYL]: newMain, "texts/lpo/config.yml": CONFIG_YML, "librecanon.yml": INSTANCE_YML }, mb: { [BYL]: BASE_TEXT }, sha1: { [BYL]: head } },
      pulls: [pr(1, "1", "lpo/p/1-seat")],
      compares: { "main...sha1": cmp([BYL], { behind_by: 1 }) },
    });
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(p.behind).toEqual({ onto: "main", result: "conflict" });
    expect(p.edits).toEqual({});
  });

  it("marks a proposal whose every edit is already in main as empty", async () => {
    const newMain = withLine(BASE_TEXT, "The seat is Beta.", "The seat is Gamma.");
    const { snap } = read({
      files: { main: { [BYL]: newMain, "texts/lpo/config.yml": CONFIG_YML, "librecanon.yml": INSTANCE_YML }, mb: { [BYL]: BASE_TEXT }, sha1: { [BYL]: newMain } },
      pulls: [pr(1, "1", "lpo/p/1-seat")],
      compares: { "main...sha1": cmp([BYL], { behind_by: 1 }) },
    });
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(p.behind).toEqual({ onto: "main", result: "empty" });
    expect(p.edits).toEqual({});
  });
});

describe("readSnapshot: people and comments", () => {
  const stamp = (status: string): string => `<!-- status\nv: 1\nstatus: ${status}\nby: Impostor\n-->\nCommittee status: ${status}`;
  const users = {
    alice: { login: "alice", id: 1, type: "User", name: "Alice Anders" },
    "the-bot": { login: "the-bot", id: 2, type: "User", name: null },
    mallory: { login: "mallory", id: 3, type: "User", name: "Mallory" },
    "some-app[bot]": { login: "some-app[bot]", id: 4, type: "Bot", name: null },
  };
  const c = (id: number, login: string, uid: number, body: string, assoc = "NONE"): Record<string, unknown> => ({
    id, node_id: `IC_${id}`, body, created_at: "2026-11-02T00:00:00Z", html_url: `https://github.com/o/r/pull/1#issuecomment-${id}`,
    issue_url: "https://api.github.com/repos/o/r/issues/1", user: { login, id: uid, type: users[login as keyof typeof users]?.type ?? "User" }, author_association: assoc,
  });
  const world = (comments: Array<Record<string, unknown>>): World => ({
    pulls: [pr(1, "1", "lpo/p/1-x")],
    files: { sha1: { [BYL]: BASE_TEXT } },
    compares: { "main...sha1": cmp([]) },
    comments,
    users,
  });

  it("verifies ordinary accounts, shows profile names, and attests the listed App's markers", async () => {
    const { snap } = read(world([
      c(10, "alice", 1, "A human comment", "MEMBER"),
      c(11, "the-bot", 2, "<!-- by: Jane Doe -->\nVia the Worker"),
      c(12, "some-app[bot]", 4, "An app"),
    ]));
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(p.author).toEqual({ name: "Alice Anders", login: "alice", id: 1, verified: true });
    const [human, viaBot, app] = p.comments;
    expect(human!.by).toEqual({ name: "Alice Anders", login: "alice", id: 1, verified: true });
    expect(viaBot!.by).toEqual({ name: "Jane Doe", verified: true });
    expect(app!.by).toMatchObject({ login: "some-app[bot]", verified: false });
  });

  it("ignores a name marker on a verified account's comment", async () => {
    const { snap } = read(world([c(10, "mallory", 3, "<!-- by: The Chair -->\nHi")]));
    const by = (await snap).sets[0]!.proposals[0]!.comments[0]!.by;
    expect(by).toEqual({ name: "Mallory", login: "mallory", id: 3, verified: true });
  });
  it("queries GraphQL editor in batches of 100 for App-authored records and unattests records edited by another account", async () => {
    const botPr = pr(1, "1", "lpo/p/1-x", {
      node_id: "PR_1",
      user: { login: "the-bot", id: 2, type: "Bot" },
      body: prBody({ id: "1", set: "lpo", cycle: "2027", proposer: "Jane Doe" }, [{ heading: "Justification", text: "Because." }]),
    });
    const w: World = {
      pulls: [botPr],
      files: { sha1: { [BYL]: BASE_TEXT } },
      compares: { "main...sha1": cmp([]) },
      comments: [
        c(10, "the-bot", 2, "<!-- by: Jane Doe -->\nTampered comment"),
        c(11, "the-bot", 2, stamp("recommended")),
        c(12, "the-bot", 2, "<!-- by: Jane Doe -->\nClean comment"),
      ],
      users,
      editors: { PR_1: "mallory", IC_10: "mallory", IC_11: "mallory", IC_12: null },
    };
    const { gh, snap } = read(w);
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(gh.calls.filter((k) => k.url === "/graphql")).toHaveLength(1);
    expect(p.proposer).toBeUndefined();
    expect(p.author).toEqual({ name: "edited on GitHub by @mallory", verified: false });
    expect(p.comments[0]!.by).toEqual({ name: "edited on GitHub by @mallory", verified: false });
    expect(p.comments[2]!.by).toEqual({ name: "Jane Doe", verified: true });
    expect(p.statusHistory).toEqual([]);
    expect(p.status).toBe("discussing");
  });

  it("honors a status marker only from a listed bot or an account with write or admin permission", async () => {
    const w = world([
      c(10, "mallory", 3, stamp("recommended")), // no permission at all
      c(11, "alice", 1, stamp("recommended"), "MEMBER"),
    ]);
    w.permissions = { alice: "write" };
    const { snap } = read(w);
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(p.statusHistory).toHaveLength(1);
    expect(p.status).toBe("recommended");
    expect(p.statusHistory[0]!.by).toMatchObject({ login: "alice", verified: true });
  });

  it("ignores a marker from an org MEMBER who only has read access", async () => {
    const w = world([c(10, "alice", 1, stamp("recommended"), "MEMBER")]);
    w.permissions = { alice: "read" };
    const { snap } = read(w);
    const p = (await snap).sets[0]!.proposals[0]!;
    expect(p.statusHistory).toEqual([]);
    expect(p.status).toBe("discussing");
  });

  it("honors admin, and a listed bot without looking its permission up", async () => {
    const w = world([c(10, "alice", 1, stamp("recommended")), c(11, "the-bot", 2, stamp("recommended"))]);
    w.permissions = { alice: "admin" };
    const { gh, snap } = read(w);
    expect((await snap).sets[0]!.proposals[0]!.statusHistory).toHaveLength(2);
    const asked = gh.calls.filter((k) => k.url.includes("/collaborators/")).map((k) => k.url);
    expect(asked).toEqual(["/repos/o/r/collaborators/alice/permission"]);
  });

  it("asks about a commenter only when the comment carries a status marker, and once per account", async () => {
    const w = world([
      c(10, "mallory", 3, "just a comment"),
      c(11, "alice", 1, stamp("recommended")),
      c(12, "alice", 1, stamp("discussing")),
    ]);
    w.permissions = { alice: "write" };
    const { gh, snap } = read(w);
    await snap;
    expect(gh.calls.filter((k) => k.url.includes("/collaborators/")).map((k) => k.url)).toEqual(["/repos/o/r/collaborators/alice/permission"]);
  });

  it("fails the build, naming the permission, when the token cannot read permissions", async () => {
    const w = world([c(10, "alice", 1, stamp("recommended"))]);
    w.permissions = { alice: 403 };
    const { snap } = read(w);
    await expect(snap).rejects.toThrow(/collaborator permission/i);
  });

  it("shows a deleted account as a former account, unverified", async () => {
    const gone = { ...c(10, "ghost", 10137, "Old words"), user: null };
    const { snap } = read(world([gone]));
    const by = (await snap).sets[0]!.proposals[0]!.comments[0]!.by;
    expect(by).toEqual({ name: "former account", login: "ghost", id: 10137, verified: false });
  });

  it("looks each distinct account up once", async () => {
    const { gh, snap } = read(world([c(10, "alice", 1, "one", "MEMBER"), c(11, "alice", 1, "two", "MEMBER"), c(12, "mallory", 3, "three")]));
    await snap;
    const lookups = gh.calls.filter((k) => k.url.startsWith("/users/")).map((k) => k.url).sort();
    expect(lookups).toEqual(["/users/alice", "/users/mallory"]);
  });

  it("treats an account GitHub no longer knows as unverified (fail safe)", async () => {
    const w = world([c(10, "mallory", 3, "x")]);
    w.users = { alice: users.alice };
    const { snap } = read(w);
    const by = (await snap).sets[0]!.proposals[0]!.comments[0]!.by;
    expect(by).toEqual({ name: "mallory", login: "mallory", id: 3, verified: false });
  });

  it("fails the build, not the classification, when a lookup is refused for another reason", async () => {
    const w = world([c(10, "mallory", 3, "x")]);
    const gh = fakeGithub(w);
    const wrapped = (async (u: unknown, i?: RequestInit) => (String(u).includes("/users/") ? new Response("{}", { status: 403 }) : gh.fetchImpl(u as string, i))) as typeof fetch;
    await expect(readSnapshot({ owner: "o", name: "r", token: "tok", fetchImpl: wrapped })).rejects.toThrow(/403/);
  });
});

describe("readSnapshot: transient failures", () => {
  const flaky = (failures: number, status = 503): { fetchImpl: typeof fetch; hits: () => number } => {
    const gh = fakeGithub({ pulls: [] });
    let seen = 0;
    let failed = 0;
    const fetchImpl = (async (u: unknown, i?: RequestInit) => {
      seen++;
      if (String(u).endsWith("/pulls?state=all&per_page=100") && failed < failures) {
        failed++;
        return new Response("{}", { status });
      }
      return gh.fetchImpl(u as string, i);
    }) as typeof fetch;
    return { fetchImpl, hits: () => seen };
  };
  const opts = (fetchImpl: typeof fetch, waits: number[] = []) => ({ owner: "o", name: "r", token: "tok", fetchImpl, sleep: (ms: number) => { waits.push(ms); return Promise.resolve(); } });

  it("retries a 503 with growing waits and then succeeds", async () => {
    const waits: number[] = [];
    const f = flaky(2);
    const snap = await readSnapshot(opts(f.fetchImpl, waits));
    expect(snap.sets[0]!.proposals).toEqual([]);
    expect(waits).toEqual([1000, 2000]);
  });

  it("gives up after three retries and says so", async () => {
    const waits: number[] = [];
    const f = flaky(99, 502);
    await expect(readSnapshot(opts(f.fetchImpl, waits))).rejects.toThrow(/502/);
    expect(waits).toEqual([1000, 2000, 4000]);
  });

  it("does not retry a 404 or a 403", async () => {
    for (const status of [404, 403]) {
      const waits: number[] = [];
      const f = flaky(99, status);
      await expect(readSnapshot(opts(f.fetchImpl, waits))).rejects.toThrow(new RegExp(String(status)));
      expect(waits).toEqual([]);
    }
  });
});

describe("readSnapshot: errors", () => {
  it("says what is missing when there is no librecanon.yml", async () => {
    const { snap } = read({ instance: null });
    await expect(snap).rejects.toThrow(/librecanon\.yml/);
  });

  it("names the status and path of a failed call, never the token", async () => {
    const { snap } = read({ pulls: [pr(1, "1", "lpo/p/1-x")] }); // no compare route -> 404
    const err = await snap.then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/404/);
    expect(err!.message).toMatch(/compare/);
    expect(err!.message).not.toContain("tok");
  });

  it("refuses an unsupported instance format version", async () => {
    const { snap } = read({ instance: "v: 9\nsets: [lpo]\n" });
    await expect(snap).rejects.toThrow(/v9|version/i);
  });
});

describe("readSnapshot: easter eggs flag", () => {
  it("defaults on when librecanon.yml has no easter_eggs", () => {
    expect(parseInstanceYml("v: 1\nsets: [lpo]\n").easterEggs).toBe(true);
  });

  it("omits the field when on, so reader and seed snapshots compare identical", async () => {
    const { snap } = read({
      pulls: [],
      files: {},
      compares: {},
    });
    expect("easterEggs" in (await snap)).toBe(false);
  });

  it("passes false through to the snapshot", async () => {
    const { snap } = read({
      instance: "v: 1\nsets: [lpo]\neaster_eggs: false\n",
      pulls: [],
      files: {},
      compares: {},
    });
    expect((await snap).easterEggs).toBe(false);
  });

  it("refuses a non-boolean easter_eggs", () => {
    expect(() => parseInstanceYml("v: 1\nsets: [lpo]\neaster_eggs: 2\n")).toThrow(/easter_eggs/);
  });
});

describe("set config versions", () => {
  it("accepts v2 explicit decision meanings and rejects malformed values", () => {
    for (const decided of [true, false, undefined])
      expect(() => validateSetConfigVersion({ v: 2, statuses: [{ id: "s", ...(decided === undefined ? {} : { decided }) }] }, "lpo")).not.toThrow();
    for (const decided of [null, "true", 1])
      expect(() => validateSetConfigVersion({ v: 2, statuses: [{ id: "s", decided }] }, "lpo")).toThrow(/decided/);
  });
  it("accepts missing and explicit v1, rejects invalid and future versions without disclosing values", () => {
    for (const c of [{}, { v: 1 }]) expect(() => validateSetConfigVersion(c, "lpo")).not.toThrow();
    expect(() => validateSetConfigVersion({ v: 3 }, "lpo")).toThrow(/texts\/lpo\/config.yml v3.*v2.*upgrade/);
    for (const v of [0, -1, 1.5, "secret-value", null, true, { secret: "secret-value" }]) {
      try { validateSetConfigVersion({ v }, "lpo"); throw new Error("accepted invalid version"); }
      catch (e) { expect(String(e)).toContain("texts/lpo/config.yml"); expect(String(e)).not.toContain("secret-value"); }
    }
    for (const c of [null, [], "secret-value", new Date("2026-11-14")]) expect(() => validateSetConfigVersion(c, "lpo")).toThrow(/config.yml/);
  });
  it("rejects malformed YAML without revealing its source or reading documents", async () => {
    const { gh, snap } = read({ config: "v: [secret-marker\n" });
    const error = await snap.catch((e: unknown) => e);
    expect(String(error)).toContain("texts/lpo/config.yml");
    expect(String(error)).not.toContain("secret-marker");
    expect(gh.calls.some(c => c.url.includes(BYL))).toBe(false);
  });
  it("rejects a YAML timestamp instead of treating it as a mapping", async () => {
    const { snap } = read({ config: "2026-11-14" });
    await expect(snap).rejects.toThrow(/invalid config mapping/);
  });
  it("rejects a future config before reading its documents", async () => {
    const { gh, snap } = read({ config: CONFIG_YML.replace("v: 2", "v: 3") });
    await expect(snap).rejects.toThrow(/config.yml v3/);
    expect(gh.calls.some(c => c.url.includes(BYL))).toBe(false);
  });
  it("refuses to build a new snapshot from a legacy config", async () => {
    const { gh, snap } = read({ config: CONFIG_YML.replace("v: 2", "v: 1") });
    await expect(snap).rejects.toThrow(/migrate config/);
    expect(gh.calls.some(c => c.url.includes(BYL))).toBe(false);
  });
  it("fails the entire snapshot for a future second set", async () => {
    const { gh, snap } = read({ instance: "sets: [lpo, second]\n", files: { main: { "texts/second/config.yml": CONFIG_YML.replace("v: 2", "v: 3") } } });
    await expect(snap).rejects.toThrow(/texts\/second\/config.yml v3/);
    expect(gh.calls.some(c => c.url.includes("texts/second/bylaws.md"))).toBe(false);
  });
  it("refuses a mixed v2 and legacy instance", async () => {
    const { snap } = read({ instance: "sets: [lpo, second]\n", files: { main: { "texts/second/config.yml": CONFIG_YML.replace("v: 2", "v: 1") } } });
    await expect(snap).rejects.toThrow(/texts\/second\/config.yml.*migrate/);
  });
});

describe("readProposal: targeted single-proposal read", () => {
  const one = (w: World, n: number, opts?: { maxCommentPages?: number }) => {
    const gh = fakeGithub(w);
    return { gh, out: readProposal({ owner: "o", name: "r", token: "tok", fetchImpl: gh.fetchImpl, now: () => new Date("2026-11-11T12:00:00Z"), number: n, ...opts }) };
  };
  const users = {
    alice: { login: "alice", id: 1, type: "User", name: "Alice Anders" },
    mallory: { login: "mallory", id: 3, type: "User", name: "Mallory" },
  };
  const comment = (id: number, issue: number, body: string, login = "alice"): Record<string, unknown> => ({
    id, node_id: `IC_${id}`, body, created_at: "2026-11-02T00:00:00Z", html_url: `https://github.com/o/r/pull/${issue}#issuecomment-${id}`,
    issue_url: `https://api.github.com/repos/o/r/issues/${issue}`, user: { login, id: login === "alice" ? 1 : 3 }, author_association: "NONE",
  });
  const stamp = (status: string): string => `<!-- status\nv: 1\nstatus: ${status}\nby: Mallory\n-->\nCommittee status: ${status}`;

  it("reads a single proposal without repo-wide list endpoints", async () => {
    const head1 = withLine(BASE_TEXT, "The seat is Beta.", "The seat is Gamma.");
    const { gh, out } = one({
      pulls: [pr(1, "1", "lpo/p/1-seat")],
      files: { sha1: { [BYL]: head1 } },
      compares: { "main...sha1": cmp([BYL]) },
      comments: [comment(10, 1, "Nice work."), comment(11, 1, stamp("recommended"), "mallory")],
      users,
      permissions: { mallory: "write" },
    }, 1);
    const r = (await out)!;
    expect(r.set).toBe("lpo");
    expect(r.documents).toEqual({ bylaws: createHash("sha1").update(`blob ${Buffer.byteLength(BASE_TEXT)}\0${BASE_TEXT}`).digest("hex") });
    expect(r.proposal.number).toBe(1);
    expect(r.proposal.depth).toBe(0);
    expect(r.proposal.status).toBe("recommended");
    expect(r.proposal.edits).toEqual({ bylaws: editsOf(splitlines(BASE_TEXT), splitlines(head1)) });
    const urls = gh.calls.map((c) => c.url);
    expect(urls).toContain("/repos/o/r/pulls/1");
    expect(urls.some((u) => u.startsWith("/repos/o/r/issues/1/comments"))).toBe(true);
    expect(urls.some((u) => u.startsWith("/repos/o/r/pulls?state=all"))).toBe(false);
    expect(urls.some((u) => u.startsWith("/repos/o/r/issues/comments"))).toBe(false);
    expect(urls.some((u) => u.startsWith("/repos/o/r/collaborators/mallory/permission"))).toBe(true);
    expect(urls.some((u) => u.startsWith("/users/alice"))).toBe(true);
  });

  it("resolves an amendment's parent and rebases its edits against main", async () => {
    const parentHead = withLine(BASE_TEXT, "Beta", "Gamma");
    const childHead = withLine(parentHead, "Alpha", "Delta");
    const parent = pr(1, "4.0", "lpo/p/4.0-x");
    const child = pr(2, "weird-id", "lpo/p/4.0.a1-y", { base: { ref: "lpo/p/4.0-x", repo: { full_name: "o/r" } } });
    const { gh, out } = one({
      pulls: [child, parent],
      headSearch: { "o:lpo/p/4.0-x": [parent] },
      files: { sha1: { [BYL]: parentHead }, sha2: { [BYL]: childHead } },
      compares: { "main...sha1": cmp([BYL]), "sha1...sha2": cmp([BYL]) },
    }, 2);
    const r = (await out)!;
    expect(r.proposal.parentId).toBe("4.0");
    expect(r.proposal.depth).toBe(1);
    expect(r.proposal.edits["bylaws"]).toEqual(editsOf(splitlines(BASE_TEXT), splitlines(childHead)));
    expect(gh.calls.some((c) => c.url === "/repos/o/r/pulls?state=all&head=o%3Alpo%2Fp%2F4.0-x&per_page=10")).toBe(true);
  });

  it("refuses an amendment when its ancestor cannot be resolved", async () => {
    const child = pr(2, "2", "lpo/p/2-y", { base: { ref: "lpo/p/1-x", repo: { full_name: "o/r" } } });
    await expect(one({ pulls: [child] }, 2).out).rejects.toThrow(/ancestor/i);
  });

  it("returns null for a missing, forked, off-branch or unreadable PR", async () => {
    const fork = pr(3, "3", "lpo/p/3-x", { head: { ref: "lpo/p/3-x", sha: "sha3", repo: { full_name: "mallory/r" } } });
    const offBranch = pr(4, "x", "reports/lpo/2027");
    const noBlock = pr(5, "5", "lpo/p/5-x", { body: "just words" });
    const w: World = { pulls: [fork, offBranch, noBlock] };
    expect(await one(w, 99).out).toBeNull();
    expect(await one(w, 3).out).toBeNull();
    expect(await one(w, 4).out).toBeNull();
    expect(await one(w, 5).out).toBeNull();
  });

  it("bounds total GitHub requests for a targeted read", async () => {
    const comments = Array.from({ length: 50 }, (_, i) => comment(i + 1, 1, "hello", `user${i}`));
    const { gh, out } = one({ pulls: [pr(1, "1", "lpo/p/1-x")], compares: { "main...sha1": cmp([]) }, comments }, 1);
    await expect(out).rejects.toThrow(/request limit/i);
    expect(gh.calls.length).toBeLessThanOrEqual(44);
  });

  it("fails with 413 when comments exceed maxCommentPages", async () => {
    const head1 = withLine(BASE_TEXT, "The seat is Beta.", "The seat is Gamma.");
    const pages = (n: number): Array<Array<Record<string, unknown>>> =>
      Array.from({ length: n }, (_, i) => [comment(100 + i, 1, `Page ${i + 1}`)]);
    const base: World = {
      pulls: [pr(1, "1", "lpo/p/1-seat")],
      files: { sha1: { [BYL]: head1 } },
      compares: { "main...sha1": cmp([BYL]) },
      issueCommentPages: { 1: pages(6) },
    };
    const err = await one(base, 1).out.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReadError);
    expect((err as ReadError).status).toBe(413);
    await expect(one(base, 1, { maxCommentPages: 1 }).out).rejects.toMatchObject({ status: 413, name: "ReadError" });
    await expect(one({ ...base, issueCommentPages: { 1: pages(2) } }, 1, { maxCommentPages: 5 }).out).resolves.not.toBeNull();
  });
});
