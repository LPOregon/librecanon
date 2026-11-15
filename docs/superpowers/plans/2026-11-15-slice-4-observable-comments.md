# Slice 4: Make Comment Completion Observable Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the end-to-end Worker comment workflow with GraphQL last-editor attestation, confirmed comment URL receipts, bounded single-proposal read-back (`GET /api/proposal/<number>`), and memory-only state reconciliation over stale shared snapshots.

**Architecture:** Extract shared per-proposal diff and attestation assembly in `app/src/core/harness.ts` and `app/src/core/read.ts` so full-snapshot builds (`readSnapshot`) and single-proposal Worker reads (`readProposal`) enforce the exact same rules once. Extend `POST /api/comment` additively to return `{ ok: true, url }`, expose `GET /api/proposal/<number>` on the Worker for any listed instance member, and reconcile confirmed comment URLs in memory-only state (`app/src/core/state.ts`) without mutating shared `generatedAt` or splicing across different document base SHAs.

**Tech Stack:** TypeScript, Svelte 5, nanostores, Cloudflare Workers, GitHub REST v3 + GraphQL v4 API, Vitest, Playwright.

**Spec:** `SPEC.md` §§5, 7, 10, 13, 16, 20; `docs/design/DESIGN.md` §§6, 10, 12; `docs/superpowers/plans/2026-11-15-session-recovery.md` §Slice 4.

## Global Constraints

- Pure logic lives in `app/src/core/`; core modules never import Svelte.
- Never log or render a token, key, email address, or raw GitHub/Cloudflare response body; Worker errors carry a status code and fixed error slug only (`SPEC.md` §§10, 20).
- Never render raw HTML from PR bodies or comments (`Markdown.svelte` only).
- Trust an App member-name marker (`proposer:`, `<!-- by: -->`, `by:`) or App status marker only when a listed bot (`librecanon.yml` `bots:`) authored the record AND was the last to edit it (GraphQL `editor` is `null` or in `bots:`). If another account edited an App-authored PR or comment, ignore its name and status markers and attribute it as `{ name: "edited on GitHub by @<login>", verified: false }` (`SPEC.md` §7 step 4, §10 Identity, §13).
- Refuse rewriting an App-authored PR body whose last editor is another account (`SPEC.md` §10, §13).
- Any member listed in `members.yml` may call `GET /api/proposal/<number>` for any set in the instance; per-set roles govern writes, not reads (`SPEC.md` §13 item 13, §15).
- Targeted `readProposal` must fetch only the requested PR, its ancestor chain (when an amendment), instance/set configs, base/changed documents, `/issues/<number>/comments`, and distinct accounts/permissions/editors for that proposal — never repo-wide `/pulls` or `/issues/comments` lists (`SPEC.md` §7 Live mode). Bound outgoing GitHub calls so the request stays within Cloudflare's 50-subrequest limit (`SPEC.md` §16).
- Confirmed local changes live in memory only, never `localStorage` or `sessionStorage`; they never alter shared `generatedAt` and never apply when document `base.sha` values differ (`SPEC.md` §7 Save freshness).
- Match comments by `ProposalComment.url`, never by body text or `generatedAt`; repeated identical comments are distinct records (`2026-11-15-session-recovery.md` §Slice 4).
- Neverstage, commit, or push with raw `git`; operator stages, commits, and pushes engine changes (`HANDOFF.md`).

---

### Task 1: Shared App Last-Editor Attestation in `core/harness.ts` and `core/read.ts`

**Files:**
- Modify: `app/src/core/harness.ts`
- Modify: `app/src/core/harness.test.ts`
- Modify: `app/src/core/read.ts`
- Modify: `app/src/core/read.test.ts`
- Modify: `app/src/core/edit/save.ts`
- Modify: `app/src/core/edit/save.test.ts`

**Interfaces:**
- Produces in `app/src/core/harness.ts`:
  - `PullRead`: adds `nodeId?: string; lastEditedBy?: string | null`
  - `IssueCommentRead["comments"][number]`: adds `nodeId?: string; lastEditedBy?: string | null`
  - `editedByOther(authorLogin: string, lastEditedBy: string | null | undefined, bots: string[]): string | null`
- Produces in `app/src/core/read.ts`:
  - `lookupEditors(gh: Client, nodeIds: string[]): Promise<Record<string, string | null>>` (batches up to 100 node IDs per `POST /graphql` call)

- [ ] **Step 1: Write failing unit tests in `app/src/core/harness.test.ts`, `app/src/core/read.test.ts`, and `app/src/core/edit/save.test.ts`**

Add to `app/src/core/harness.test.ts` inside `describe("assembleSnapshot", ...)`:

```ts
  it("strips name and status attestation when an App-authored PR or comment was edited by another account (SPEC §10)", () => {
    const prText = prBody(
      { id: "7", set: "lpo", cycle: "2027", proposer: "Jane Doe" },
      [{ heading: "Justification", text: "Original." }],
    );
    const reads: HarnessReads = {
      accounts: {
        bot: { id: 1, type: "Bot", name: null },
        mallory: { id: 9, type: "User", name: "Mallory Owner" },
      },
      pulls: [
        {
          number: 7, title: "#7 Tampered", body: prText, state: "open",
          labels: ["status:discussing"], baseRef: "main", headRef: "lpo/p/7-tampered",
          headSha: "aaa111", author: { login: "bot", id: 1 }, lastEditedBy: "mallory",
          updatedAt: "2026-11-08T00:00:00Z", merged: false, url: "https://github.com/o/r/pull/7",
        },
        {
          number: 8, title: "#8 Clean", body: prText.replace('id: "7"', 'id: "8"'), state: "open",
          labels: ["status:discussing"], baseRef: "main", headRef: "lpo/p/8-clean",
          headSha: "bbb222", author: { login: "bot", id: 1 }, lastEditedBy: "bot",
          updatedAt: "2026-11-08T00:00:00Z", merged: false, url: "https://github.com/o/r/pull/8",
        },
      ],
      comments: [
        {
          issueNumber: 7,
          comments: [
            {
              body: buildIssueComment("Jane Doe", undefined, "Edited comment"),
              login: "bot", id: 1, lastEditedBy: "mallory",
              createdAt: "2026-11-08T01:00:00Z", url: "https://github.com/o/r/pull/7#issuecomment-1",
            },
            {
              body: buildStatusComment("adopted", { date: "2026-11-08", by: "Chair" }),
              login: "bot", id: 1, lastEditedBy: "mallory",
              createdAt: "2026-11-08T02:00:00Z", url: "https://github.com/o/r/pull/7#issuecomment-2",
            },
            {
              body: buildStatusComment("adopted", { date: "2026-11-08", by: "Chair" }),
              login: "bot", id: 1, lastEditedBy: null,
              createdAt: "2026-11-08T03:00:00Z", url: "https://github.com/o/r/pull/7#issuecomment-3",
            },
          ],
        },
      ],
    };
    const [tampered, clean] = assembleSnapshot("lpo", config, reads);
    expect(tampered!.proposer).toBeUndefined();
    expect(tampered!.author).toEqual({ name: "edited on GitHub by @mallory", verified: false });
    expect(tampered!.comments[0]!.by).toEqual({ name: "edited on GitHub by @mallory", verified: false });
    expect(tampered!.comments[1]!.by).toEqual({ name: "edited on GitHub by @mallory", verified: false });
    expect(tampered!.statusHistory).toHaveLength(1);
    expect(tampered!.statusHistory[0]!.by).toEqual({ name: "Chair", verified: true });
    expect(clean!.proposer).toBe("Jane Doe");
    expect(clean!.author).toEqual({ name: "Jane Doe", verified: true });
  });
```

In `app/src/core/read.test.ts`:
1. Update `pr()` to include `node_id: \`PR_${n}\`` and `c()` to include `node_id: \`IC_${id}\``.
2. Add `editors?: Record<string, string | null | number>` to `World` and handle `POST /graphql` in `fakeGithub`:
```ts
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
```
3. Add test cases to `describe("readSnapshot: people and comments", ...)` in `app/src/core/read.test.ts`:
```ts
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
```

Add to `app/src/core/edit/save.test.ts`:
```ts
  it("patchPr refuses to rewrite an App-authored PR body when another account edited it on GitHub", async () => {
    snapshot.set({
      v: 2,
      generatedAt: "2026-11-15T00:00:00Z",
      repo: { owner: "o", name: "r" },
      access: "personal-token",
      sets: [{ id: "lpo", config: { id: "lpo", name: "LPO", short: "LPO", cycle: "2027", bots: ["the-bot"], statuses: [], template: [], documents: [] }, documents: [], proposals: [], skipped: [], editions: [] }],
    });
    const f: typeof fetch = (async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("version.json")) return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } }));
      if (u.endsWith("/pulls/7") && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ node_id: "PR_7", user: { login: "the-bot" }, body: prBodyFor({ id: "7", set: "lpo", cycle: "2027" }, [{ heading: "Justification", text: "Old" }]) }));
      }
      if (u.endsWith("/graphql")) {
        return new Response(JSON.stringify({ data: { nodes: [{ id: "PR_7", editor: { login: "mallory" } }] } }));
      }
      throw new Error(`unexpected ${u}`);
    }) as typeof fetch;
    await expect(
      patchPr({ set: "lpo", number: 7, body: prBodyFor({ id: "7", set: "lpo", cycle: "2027" }, [{ heading: "Justification", text: "New" }]), fetchImpl: f }),
    ).rejects.toThrow(/edited.*on GitHub.*admin/i);
  });
```

- [ ] **Step 2: Run Vitest on the three test files to verify they fail**

Run: `cd app && ./node_modules/.bin/vitest run src/core/harness.test.ts src/core/read.test.ts src/core/edit/save.test.ts`
Expected: FAIL on the new attestation and `patchPr` tests.

- [ ] **Step 3: Implement last-editor attestation in `app/src/core/harness.ts`, `app/src/core/read.ts`, and `app/src/core/edit/save.ts`**

In `app/src/core/harness.ts`:
1. Add `nodeId?: string; lastEditedBy?: string | null` to `PullRead` and `IssueCommentRead["comments"][number]`.
2. Export `editedByOther`:
```ts
export function editedByOther(authorLogin: string, lastEditedBy: string | null | undefined, bots: string[]): string | null {
  if (!bots.includes(authorLogin)) return null;
  if (!lastEditedBy || bots.includes(lastEditedBy)) return null;
  return lastEditedBy;
}
```
3. Update `toComment`, `toStatusEntry`, and `assembleSnapshot`:
```ts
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
```
In `toStatusEntry`, accept `lastEditedBy?: string | null` on `author`:
```ts
  if (author) {
    if (editedByOther(author.login, author.lastEditedBy, bots)) return null;
    const listed = bots.includes(author.login);
    const writer = writers ? writers.includes(author.login) : author.authorAssociation === "OWNER" || author.authorAssociation === "MEMBER";
    if (!listed && !writer) return null;
  }
```
In `assembleSnapshot`:
```ts
    const bots = config.bots ?? [];
    const prEditedBy = editedByOther(pull.author.login, pull.lastEditedBy, bots);
    const proposer = !prEditedBy ? str(meta["proposer"]) : undefined;
    const comments = (commentsByIssue.get(pull.number) ?? []).map((c) => toComment(c, personOf, bots));
    const issueComments = commentsByIssue.get(pull.number) ?? [];
    const statusHistory = issueComments
      .map((c) =>
        toStatusEntry(
          c.body,
          { login: c.login, id: c.id, authorAssociation: c.authorAssociation, lastEditedBy: c.lastEditedBy },
          bots,
          reads.accounts ? personOf : undefined,
          reads.writers,
        ),
      )
      .filter((e): e is StatusEntry => e !== null);
```
And in `assembleSnapshot`'s returned `Proposal`:
```ts
      author: prEditedBy
        ? { name: `edited on GitHub by @${prEditedBy}`, verified: false }
        : personOf(pull.author.login, pull.author.id, bots.includes(pull.author.login) ? proposer : undefined),
      ...(proposer ? { proposer } : {}),
```

In `app/src/core/read.ts`:
1. Add `postJson` / `graphql` to `client(o)` and implement `lookupEditors`:
```ts
const EDITOR_QUERY = "query($ids:[ID!]!){nodes(ids:$ids){id ...on PullRequest{editor{login}} ...on IssueComment{editor{login}}}}";

async function lookupEditors(gh: Client, nodeIds: Set<string>): Promise<Record<string, string | null>> {
  const ids = [...nodeIds];
  const out: Record<string, string | null> = {};
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const res = rec(await gh.graphql(EDITOR_QUERY, { ids: batch }));
    if (Array.isArray(res["errors"]) && res["errors"].length > 0) {
      throw new Error("GitHub GraphQL editor lookup failed");
    }
    const nodes = rec(res["data"])["nodes"];
    if (!Array.isArray(nodes)) throw new Error("GitHub GraphQL editor lookup returned no nodes");
    for (const n of nodes) {
      const r = rec(n);
      const id = str(r["id"]);
      if (!id) continue;
      out[id] = str(rec(r["editor"])["login"]) ?? null;
    }
  }
  return out;
}
```
2. Parse `nodeId: str(r["node_id"])` on `Pr` and `IssueCommentRead`, collect `nodeId`s for every PR and comment authored by a login in `instance.bots`, resolve `editors = await lookupEditors(gh, botNodeIds)`, and populate `lastEditedBy` on `PullRead` and `IssueCommentRead["comments"]` (if a listed-bot record has no `nodeId` or is absent from `editors`, set `lastEditedBy: "unknown"` so it fails closed as unattested).
3. In `app/src/core/edit/save.ts` `withPreservedKeys`: when the existing PR's `user.login` is in the set's `config.bots`, query `/graphql` for its `node_id` and throw `new Error("An owner edited this proposal on GitHub; an admin must sort it out.")` if `editor.login` is non-null and not in `bots`. (Propagate that error from `withPreservedKeys` instead of swallowing it.)

- [ ] **Step 4: Run tests to verify Task 1 passes**

Run: `cd app && ./node_modules/.bin/vitest run src/core/harness.test.ts src/core/read.test.ts src/core/edit/save.test.ts`
Expected: PASS.

---

### Task 2: Targeted Single-Proposal Reader (`readProposal`) in `core/read.ts`

**Files:**
- Modify: `app/src/core/read.ts`
- Modify: `app/src/core/read.test.ts`

**Interfaces:**
- Consumes: `assembleSnapshot`, `lookupAccounts`, `lookupWriters`, `lookupEditors`, `rebaseProposal`, `editsOf`
- Produces in `app/src/core/read.ts`:
  - `export type ProposalProjection = { set: string; documents: Record<string, string>; proposal: Proposal };`
  - `export async function readProposal(o: ReadOptions & { number: number; maxCommentPages?: number }): Promise<ProposalProjection | null>;`
  - `export { ReadError };`

- [ ] **Step 1: Write failing tests for `readProposal` in `app/src/core/read.test.ts`**

Add `describe("readProposal: targeted single-proposal read", ...)` to `app/src/core/read.test.ts` covering:
1. Reads a single proposal, its base document blob SHAs, comments, account lookups, collaborator permission lookups, and GraphQL `editor` without calling repo-wide `/pulls?state=all&per_page=100` or `/issues/comments`.
2. Reads an amendment (`base.ref = "lpo/p/4.0-x"`), resolving its parent PR via `/pulls?state=all&head=o%3Alpo%2Fp%2F4.0-x&per_page=10` and computing rebased edits against `main`.
3. Returns `null` when PR is 404, from a fork, not on a set's `<branch_prefix>p/` branch, or has an unreadable proposal marker block.
4. Fails with `ReadError(413, ...)` when `/issues/{number}/comments` exceeds `maxCommentPages` (default 5 pages = 500 comments), bounding Worker subrequests.

- [ ] **Step 2: Run `read.test.ts` to verify the new tests fail**

Run: `cd app && ./node_modules/.bin/vitest run src/core/read.test.ts`
Expected: FAIL (`readProposal is not a function`).

- [ ] **Step 3: Implement `readProposal` and shared diff/assembly helpers in `app/src/core/read.ts`**

In `app/src/core/read.ts`:
1. Extract `computeChainEdits(gh, docs, chain)` from `readSnapshot` so both `readSnapshot` and `readProposal` run the exact same compare/rebase/diff loop.
2. Add `allBounded(path: string, maxPages: number)` on `Client` (throws `new ReadError(413, \`more than \${maxPages} pages for \${path.split("?")[0]}\`)` when `page >= maxPages`).
3. Implement `readProposal`:
   - Fetch `/pulls/${o.number}` (catching `ReadError` with status `404` -> return `null`).
   - Parse with `parsePr`; if `!target || target.forked` return `null`; validate `target.body !== null` and `parsePrBody(target.body)` (return `null` if invalid).
   - Read `librecanon.yml` via `readInstance(gh)` and load set configs on `main` to find the single set whose `setBranchPrefix(setId, cfg)` matches `target.headRef` (return `null` if `hit.length !== 1`).
   - Verify `target.baseRef === "main" || target.baseRef.startsWith(prefix)` (else return `null`).
   - Load the matched set's base documents (`readSetBase(gh, setId, instance.bots)`).
   - If `target.baseRef !== "main"`, walk up `cur.baseRef` (up to 3 ancestors) using `gh.json(\`${gh.repo}/pulls?state=all&head=${encodeURIComponent(\`${o.owner}:${cur.baseRef}\`)}&per_page=10\`)` to collect the ancestor chain `[...ancestors, target]`.
   - Run `computeChainEdits` for the chain.
   - Fetch `/issues/${o.number}/comments?per_page=100` using `gh.allBounded(..., o.maxCommentPages ?? 5)` and parse into `IssueCommentRead` for `issueNumber: o.number`.
   - Collect logins, status-marker authors, and `instance.bots` node IDs for `target` and its comments; run `lookupAccounts`, `lookupWriters`, and `lookupEditors`.
   - Assemble with `assembleSnapshot(setId, config, reads)` and return `{ set: setId, documents, proposal }`.

- [ ] **Step 4: Run `read.test.ts` to verify all reader tests pass**

Run: `cd app && ./node_modules/.bin/vitest run src/core/read.test.ts`
Expected: PASS.

---

### Task 3: Worker Comment Receipt, Last-Editor Guard & `GET /api/proposal/<number>`

**Files:**
- Modify: `app/worker/githubApp.ts`
- Modify: `app/worker/proposals.ts`
- Modify: `app/worker/proposals.test.ts`
- Modify: `app/worker/broker.ts`
- Modify: `app/worker/broker.test.ts`
- Modify: `app/worker/index.ts`

**Interfaces:**
- Consumes: `readProposal`, `ReadError`, `ProposalProjection` from `app/src/core/read.ts`; `editedByOther` from `app/src/core/harness.ts`
- Produces:
  - `app/worker/githubApp.ts`: `export async function appFetch(c: AppConfig, input: RequestInfo | URL, init?: RequestInit, fetchImpl?: typeof fetch): Promise<Response>`
  - `app/worker/proposals.ts`:
    - `postComment(cfg: AppConfig, number: number, text: string, fetchImpl?: typeof fetch): Promise<{ url: string }>`
    - `readWorkerProposal(cfg: AppConfig, number: number, fetchImpl?: typeof fetch): Promise<ProposalProjection | null>`
    - `checkPrAttested(cfg: AppConfig, nodeId: string | undefined, authorLogin: string | undefined, bots: string[], fetchImpl?: typeof fetch): Promise<void>`
  - `app/worker/broker.ts`:
    - `POST /api/comment` returns `201 { ok: true, url: "<html_url>" }` (and `201 { ok: true }` on `POST /api/status`)
    - `GET /api/proposal/<number>` returns `200 ProposalProjection`, `400 bad-request`, `401`, `403 not-on-list`, `404 not-found`, `405 method-not-allowed`, `413 too-many-comments`, `502 github-failed`, `503 members-unavailable`

- [ ] **Step 1: Write failing tests in `app/worker/proposals.test.ts` and `app/worker/broker.test.ts`**

In `app/worker/proposals.test.ts`:
1. Update the `/issues/\d+/comments` mock in `fakeGithub` to return `JSON.stringify({ html_url: "https://github.com/LPOregon/librecanon-sandbox/pull/7#issuecomment-1" })` by default, with an override `commentBody?: string`.
2. Add tests verifying:
   - `postComment` returns `{ url: "https://github.com/LPOregon/librecanon-sandbox/pull/7#issuecomment-1" }`.
   - `postComment` throws when the `201` response body is missing `html_url` or is invalid JSON.
   - `checkPrAttested` passes when `editor` is `null` or in `bots`, and throws `ProposeError(409, "edited-on-github")` when `editor.login` is another account.
   - `readWorkerProposal` reads a single proposal with the App installation token and returns `null` for a non-proposal PR.

In `app/worker/broker.test.ts`:
1. Update `setup()` so `comment` returns `Promise.resolve({ url: "https://github.com/o/r/pull/7#issuecomment-99" })` and add `readProposal` to `Deps["github"]`.
2. Verify `POST /api/comment` returns `201` with `{ ok: true, url: "https://github.com/o/r/pull/7#issuecomment-99" }`, while `POST /api/status` still returns `201 { ok: true }`.
3. Add `describe("GET /api/proposal/<number>", ...)` testing:
   - Refuses `POST` with `405 { error: "method-not-allowed" }`.
   - Refuses invalid numbers (`/api/proposal/0`, `/api/proposal/abc`, `/api/proposal/-1`) with `400 { error: "bad-request" }`.
   - Refuses unauthenticated callers (`401`) and signed-in callers not in `members.yml` (`403 { error: "not-on-list" }`).
   - Fails closed (`503 { error: "members-unavailable" }`) when `deps.member` throws.
   - Allows any member listed in `members.yml` to read a proposal from ANY set (e.g. `mem@x` with `roles: { lpo: "member" }` or `alt@x` with `roles: { lpo: "alternate" }` can read a proposal in `other`), returning `200` with `{ set, documents, proposal }`.
   - Returns `404 { error: "not-found" }` when `readProposal` returns `null`.
   - Returns `502 { error: "github-failed" }` without leaking upstream error text when `readProposal` throws.

- [ ] **Step 2: Run Worker unit tests to verify they fail**

Run: `cd app && ./node_modules/.bin/vitest run worker/proposals.test.ts worker/broker.test.ts`
Expected: FAIL on receipt URL and `/api/proposal/<number>` tests.

- [ ] **Step 3: Implement `appFetch`, `postComment` receipt, `checkPrAttested`, `readWorkerProposal`, and `GET /api/proposal/<number>`**

1. In `app/worker/githubApp.ts`, export `appFetch`:
```ts
/** A GitHub API call (REST or GraphQL) authenticated with the App's installation token. */
export async function appFetch(
  c: AppConfig,
  input: RequestInfo | URL,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = String(input);
  if (!url.startsWith(`${API}/`)) throw new Error("appFetch: URL must target api.github.com");
  const headers = {
    ...HEADERS,
    ...(init.headers as Record<string, string> | undefined),
    authorization: `Bearer ${await installationToken(c, fetchImpl)}`,
  };
  return fetchImpl(url, { ...init, headers });
}
```
2. In `app/worker/proposals.ts`:
   - Update `postComment`:
```ts
export async function postComment(
  cfg: AppConfig,
  number: number,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ url: string }> {
  if (!validNumber(number)) throw new Error("post comment: 400");
  const res = await repoFetch(
    cfg,
    `/issues/${number}/comments`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text }) },
    fetchImpl,
  );
  if (!res.ok) throw new Error(`post comment: ${res.status}`);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new Error("post comment: unreadable receipt");
  }
  const url = str(rec(body)["html_url"]);
  if (!url) throw new Error("post comment: missing html_url");
  return { url };
}
```
   - Add `checkPrAttested` and `readWorkerProposal`:
```ts
export async function checkPrAttested(
  cfg: AppConfig,
  nodeId: string | undefined,
  authorLogin: string | undefined,
  bots: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!authorLogin || !bots.includes(authorLogin)) return;
  if (!nodeId) throw new ProposeError(409, "edited-on-github");
  const res = await appFetch(
    cfg,
    "https://api.github.com/graphql",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: "query($id:ID!){node(id:$id){...on PullRequest{editor{login}}}}",
        variables: { id: nodeId },
      }),
    },
    fetchImpl,
  );
  if (!res.ok) throw new Error(`graphql: ${res.status}`);
  const payload = rec(await res.json());
  if (Array.isArray(payload["errors"]) && payload["errors"].length > 0) throw new Error("graphql: errors");
  const node = rec(rec(payload["data"])["node"]);
  const editorLogin = str(rec(node["editor"])["login"]);
  if (editedByOther(authorLogin, editorLogin, bots)) {
    throw new ProposeError(409, "edited-on-github");
  }
}

export async function readWorkerProposal(
  cfg: AppConfig,
  number: number,
  fetchImpl: typeof fetch = fetch,
): Promise<ProposalProjection | null> {
  if (!validNumber(number)) throw new ProposeError(400, "bad-request");
  const [owner, name] = cfg.repo.split("/");
  if (!owner || !name) throw new Error("GitHub App is not configured");
  return readProposal({
    owner,
    name,
    number,
    fetchImpl: ((u: RequestInfo | URL, init?: RequestInit) => appFetch(cfg, u, init, fetchImpl)) as typeof fetch,
  });
}
```
3. In `app/worker/broker.ts` and `app/worker/index.ts`:
   - Add `readProposal?: (number: number) => Promise<ProposalProjection | null>` to `Deps["github"]`, and update `comment` in `Deps["github"]` to `Promise<{ url: string } | void>`.
   - In `comment(request, deps)`:
     `const posted = await deps.github.comment(number as number, buildIssueComment(member.name, quote, body));`
     `return reply(201, posted && typeof posted.url === "string" ? { ok: true, url: posted.url } : { ok: true });`
   - Add `getProposal(request, numberStr, deps)` in `app/worker/broker.ts` and route `^\/api\/proposal\/([^/]+)$` in `handle`.
   - Wire `readProposal: (n) => readWorkerProposal(app, n)` in `app/worker/index.ts`.

- [ ] **Step 4: Run Worker unit tests to verify they pass**

Run: `cd app && ./node_modules/.bin/vitest run worker/proposals.test.ts worker/broker.test.ts`
Expected: PASS.

---

### Task 4: Client Receipt Validation, Memory-Only Reconciliation & Proposal UI

**Files:**
- Modify: `app/src/core/worker.ts`
- Modify: `app/src/core/worker.test.ts`
- Modify: `app/src/core/state.ts`
- Modify: `app/src/screens/Proposal.svelte`
- Modify: `app/e2e/components.spec.ts`

**Interfaces:**
- Consumes: `ProposalProjection` from `app/src/core/read.ts`; `Snapshot`, `Proposal` from `app/src/core/snapshot.ts`
- Produces:
  - `app/src/core/worker.ts`:
    - `export async function postWorkerComment(set: string, number: number, body: string, fetchImpl?: typeof fetch): Promise<string>` (returns confirmed comment `url`)
    - `export async function fetchWorkerProposal(number: number, fetchImpl?: typeof fetch): Promise<ProposalProjection>`
  - `app/src/core/state.ts`:
    - `export function recordConfirmedComment(setId: string, number: number, url: string): void`
    - `export function applyProposalReadback(proj: ProposalProjection): boolean`
    - `export function refreshSharedSnapshot(loader?: () => Promise<Snapshot>): Promise<Snapshot>`
    - `export function isCommentAwaitingShared(setId: string, number: number): boolean`
    - `export function hasUndisplayedConfirmedComment(setId: string, proposal: Proposal): boolean`

- [ ] **Step 1: Write failing unit tests in `app/src/core/worker.test.ts` and browser regressions in `app/e2e/components.spec.ts`**

In `app/src/core/worker.test.ts`:
1. Update `postWorkerComment` success test to return `{ ok: true, url: "https://github.com/o/r/pull/7#issuecomment-1" }` and assert the returned value equals that URL.
2. Add a test that `{ ok: true }` without a non-empty `url` string throws `WorkerWriteUncertain`.
3. Add tests for `fetchWorkerProposal` (returns `ProposalProjection` on 200; throws on 404/502 or redirected login HTML) and memory-only state reconciliation in `state.ts` (preserves `generatedAt`, retains read-back comment across an older `refreshSharedSnapshot`, clears awaiting-shared state once the shared snapshot includes a comment with the same `url`, and rejects splicing when `base.sha` mismatches).

In `app/e2e/components.spec.ts`:
Update and expand the Worker comment tests to cover all required browser regressions from `2026-11-15-session-recovery.md` §Slice 4:
1. Confirmed save + successful `/api/proposal/<n>` read-back renders the comment immediately, clears the textarea, shows `"Saved; awaiting shared update"`, keeps shared `generatedAt` unchanged, preserves the comment when `"Refresh shared record"` returns an older snapshot, and clears `"Saved; awaiting shared update"` once the shared snapshot contains the matching comment `url`.
2. Confirmed save + failed `/api/proposal/<n>` read-back shows `"Saved, but the display could not be refreshed"`, retains the draft without allowing duplicate submission, and offers `"Refresh"` (which reconciles once read-back or shared snapshot succeeds).
3. Network/5xx/redirect/malformed receipt on `POST /api/comment` shows `"The result could not be confirmed. Refresh before trying again."`, retains the draft, and blocks duplicate submission; an identical existing comment with a different `url` does not falsely clear the uncertain state.
4. Navigating to another proposal does not leak the first proposal's awaiting/error state onto the second proposal, while returning to the first proposal preserves its reconciled state.

- [ ] **Step 2: Run unit test to verify it fails**

Run: `cd app && ./node_modules/.bin/vitest run src/core/worker.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `core/worker.ts`, memory-only reconciliation in `core/state.ts`, and `Proposal.svelte` updates**

1. In `app/src/core/worker.ts`:
```ts
import type { ProposalProjection } from "./read";

export class WorkerWriteUncertain extends Error {}

export async function postWorkerComment(
  set: string,
  number: number,
  body: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl("/api/comment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ set, number, body }),
    });
  } catch {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  if (response.status >= 500) throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  if (!response.ok) throw new Error(`Comment refused (${response.status}).`);
  if (response.status !== 201 || response.redirected) {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  if (
    !result ||
    typeof result !== "object" ||
    !("ok" in result) ||
    result.ok !== true ||
    !("url" in result) ||
    typeof result.url !== "string" ||
    result.url.trim() === ""
  ) {
    throw new WorkerWriteUncertain("The result could not be confirmed. Refresh before trying again.");
  }
  return result.url;
}

export async function fetchWorkerProposal(
  number: number,
  fetchImpl: typeof fetch = fetch,
): Promise<ProposalProjection> {
  const response = await fetchImpl(`/api/proposal/${number}`, { cache: "no-store" });
  if (!response.ok || response.redirected) {
    throw new Error(`Proposal read-back failed (${response.status}).`);
  }
  const body: unknown = await response.json();
  if (
    !body ||
    typeof body !== "object" ||
    !("set" in body) ||
    typeof body.set !== "string" ||
    !("documents" in body) ||
    typeof body.documents !== "object" ||
    body.documents === null ||
    !("proposal" in body) ||
    typeof body.proposal !== "object" ||
    body.proposal === null
  ) {
    throw new Error("Proposal read-back invalid.");
  }
  return body as ProposalProjection;
}
```
2. In `app/src/core/state.ts`:
   - Maintain in-memory `confirmedUrls = new Map<string, Set<string>>()` (keyed `${setId}:${number}`) and `readbackProposals = new Map<string, { documents: Record<string, string>; proposal: Proposal }>()`.
   - `recordConfirmedComment(setId, number, url)` adds `url` to `confirmedUrls`.
   - `applyProposalReadback(proj)` verifies `snapshot.get()` has set `proj.set` with matching `d.base.sha === proj.documents[d.id]` for every document in the set; if compatible, stores `readbackProposals.set(key, proj)` and updates `snapshot` with the patched proposal while keeping `snapshot.generatedAt` unchanged.
   - `refreshSharedSnapshot(loader = loadSnapshot)` loads the fresh shared snapshot, removes from `confirmedUrls` any URL now present in the shared snapshot's `proposal.comments`, and for any key that still has unshared confirmed URLs (and compatible `base.sha`s), merges those confirmed comments (or read-back proposal state) into the in-memory `snapshot` without altering `generatedAt`.
3. In `app/src/screens/Proposal.svelte`:
   - Track per-proposal state keyed by `proposal.number` so switching proposals never leaks `commentBody`, `error`, or uncertain/awaiting state.
   - On `submitWorkerComment(proposal.number)`:
     - Call `const url = await postWorkerComment(set.id, proposal.number, commentBody.trim())`.
     - Record `recordConfirmedComment(set.id, proposal.number, url)`.
     - Call `const proj = await fetchWorkerProposal(proposal.number)` and `applyProposalReadback(proj)`:
       - If read-back succeeds and `proj.proposal.comments.some((c) => c.url === url)`: clear `commentBody`, show `.meta` `"Saved; awaiting shared update"`.
       - If read-back fails (or base SHA mismatched): keep draft, show `"Saved, but the display could not be refreshed"`, and offer `"Refresh"` button (which retries `fetchWorkerProposal` and `refreshSharedSnapshot`).
     - If `postWorkerComment` throws `WorkerWriteUncertain`: mark proposal as having an uncertain comment write, show `"The result could not be confirmed. Refresh before trying again."`, keep `commentBody`, disable `"Post comment"`, and offer `"Refresh"` (which runs `fetchWorkerProposal` + `refreshSharedSnapshot` to check before re-enabling).

- [ ] **Step 4: Run Vitest, typecheck, build, and Playwright e2e tests**

Run:
```sh
cd app && ./node_modules/.bin/vitest run
npm --prefix app run typecheck
npm --prefix app run build
npx --prefix app playwright test e2e/components.spec.ts e2e/proposal.spec.ts e2e/worker-signin.spec.ts
```
Expected: All unit tests, typecheck, build, and Playwright e2e specs pass; inspect 390×844, 820×1180, and 1440×900 screenshots in light and dark themes per `DESIGN.md` §12.

---

### Task 5: Sandbox Deployment, Live Read-Back Verification & Budget Measurement

**Files:**
- Modify: `HANDOFF.md`
- Modify: `docs/superpowers/plans/2026-11-15-session-recovery.md`

- [ ] **Step 1: Run full local verification suite and Worker dry-runs**

Run:
```sh
uv run --with pyyaml python tools/test_config.py
uv run tools/test_merge.py
npm --prefix app test
npm --prefix app run typecheck
npm --prefix app run build
npm --prefix app run e2e
cd app && npx wrangler deploy --dry-run
```
Expected: All suites green, private/public Worker dry-runs succeed.

- [ ] **Step 2: Coordinate sandbox pin bump and exercise live Worker sign-in + comment + read-back**

After the operator commits and pushes the engine revision:
1. Update `ENGINE_SHA` in `LPOregon/librecanon-sandbox` `.github/workflows/deploy.yml` and wait for the queued deployment run to succeed.
2. Verify `/data/version.json` reports the new engine SHA and `formats: { snapshot: 2, config: 2 }` with `cache-control: private, no-store`.
3. Exercise live Worker sign-in (`/api/whoami` + `/api/session`), post one member/alternate comment via `POST /api/comment`, verify the `{ ok: true, url }` receipt, call `GET /api/proposal/<number>` to verify targeted read-back, and record Worker CPU time (`cpuTime`) and outgoing GitHub subrequest count against `SPEC.md` §16 (10 ms CPU, 50 outgoing calls).
4. Delete the test probe comment after verification so sandbox records stay clean, and record the run IDs and measurements in `HANDOFF.md` and `docs/superpowers/plans/2026-11-15-session-recovery.md`.
