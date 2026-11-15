import { beforeEach, expect, it } from "vitest";
import { fetchWorkerProposal, postWorkerComment, WorkerWriteUncertain } from "./worker";
import {
  applyProposalReadback,
  hasUndisplayedConfirmedComment,
  isCommentAwaitingShared,
  recordConfirmedComment,
  refreshSharedSnapshot,
  snapshot,
} from "./state";
import type { Proposal } from "./snapshot";
import type { ProposalProjection } from "./read";

const URL = "https://github.com/o/r/pull/7#issuecomment-1";

// State reconciliation maps are keyed by proposal number, so each test below
// uses its own number for isolation.
beforeEach(() => {
  snapshot.set(null);
});

it("posts a comment through the Worker without a personal credential", async () => {
  let request: RequestInit | undefined;
  const url = await postWorkerComment("lpo", 7, "A comment", (async (u, init) => {
    expect(u).toBe("/api/comment");
    request = init;
    return new Response(JSON.stringify({ ok: true, url: URL }), { status: 201 });
  }) as typeof fetch);
  expect(url).toBe(URL);
  expect(request?.method).toBe("POST");
  expect(new Headers(request?.headers).has("authorization")).toBe(false);
  expect(JSON.parse(String(request?.body))).toEqual({ set: "lpo", number: 7, body: "A comment" });
});

it("reports a refusal without exposing response details", async () => {
  await expect(postWorkerComment("lpo", 7, "A comment", (async () => new Response("private", { status: 403 })) as typeof fetch)).rejects.toThrow("Comment refused (403).");
});

it("treats server failures as an unknown write outcome", async () => {
  await expect(postWorkerComment("lpo", 7, "A comment", (async () => new Response("private", { status: 502 })) as typeof fetch)).rejects.toBeInstanceOf(WorkerWriteUncertain);
});

it("does not treat a login page or malformed success as a confirmed write", async () => {
  for (const response of [new Response("<html>Sign in</html>"), new Response("not JSON", { status: 201 })]) {
    await expect(postWorkerComment("lpo", 7, "A comment", (async () => response) as typeof fetch)).rejects.toBeInstanceOf(WorkerWriteUncertain);
  }
});

it("requires a non-empty receipt url before treating the write as confirmed", async () => {
  for (const body of [{ ok: true }, { ok: true, url: "" }, { ok: true, url: "  " }, { ok: true, url: 7 }]) {
    const response = new Response(JSON.stringify(body), { status: 201 });
    await expect(postWorkerComment("lpo", 7, "A comment", (async () => response) as typeof fetch)).rejects.toBeInstanceOf(WorkerWriteUncertain);
  }
});

it("treats a network failure as an unknown write outcome", async () => {
  await expect(
    postWorkerComment("lpo", 7, "A comment", (async () => { throw new TypeError("down"); }) as typeof fetch),
  ).rejects.toThrow("The result could not be confirmed. Refresh before trying again.");
});

const proposal = (number: number, over: Partial<Proposal> = {}): Proposal => ({
  id: String(number),
  title: "T",
  number,
  url: `https://github.com/o/r/pull/${number}`,
  state: "open",
  author: { name: "A", verified: false },
  cycle: "2027",
  labels: [],
  status: "open",
  statusHistory: [],
  merged: false,
  baseRef: "main",
  headRef: `p${number}`,
  headSha: "abc",
  depth: 0,
  alternatives: [],
  blanks: {},
  body: [],
  edits: {},
  comments: [],
  updatedAt: "2026-11-15T00:00:00Z",
  ...over,
});

function seedSnap(number: number, generatedAt = "2026-11-15T00:00:00Z", comments: Proposal["comments"] = []) {
  snapshot.set({
    v: 2,
    generatedAt,
    repo: { owner: "o", name: "r" },
    access: "worker",
    sets: [
      {
        id: "lpo",
        config: { id: "lpo", name: "LPO", short: "LPO", cycle: "2027", statuses: [], template: [], documents: [] },
        documents: [{ id: "bylaws", base: { sha: "sha1", text: "x" } }],
        proposals: [proposal(number, { comments })],
        skipped: [],
        editions: [],
      },
    ],
  });
}

const proj = (number: number, comments: Proposal["comments"] = [{ by: { name: "Alex", verified: false }, createdAt: "2026-11-15T00:00:01Z", body: "I agree.", url: URL }]): ProposalProjection => ({
  set: "lpo",
  documents: { bylaws: "sha1" },
  proposal: proposal(number, { comments }),
});

it("fetchWorkerProposal returns the projection on 200", async () => {
  const p = proj(7);
  const got = await fetchWorkerProposal(7, (async () => new Response(JSON.stringify(p))) as typeof fetch);
  expect(got).toEqual(p);
});

it("fetchWorkerProposal throws on 404, 502, redirected login or malformed bodies", async () => {
  const redirected = new Response(JSON.stringify(proj(7)), { status: 200 });
  Object.defineProperty(redirected, "redirected", { value: true });
  for (const response of [
    new Response("no", { status: 404 }),
    new Response("no", { status: 502 }),
    redirected,
    new Response(JSON.stringify({ set: "lpo" }), { status: 200 }),
  ]) {
    await expect(fetchWorkerProposal(7, (async () => response) as typeof fetch)).rejects.toThrow();
  }
});

it("read-back keeps generatedAt and marks the comment awaiting shared", async () => {
  seedSnap(17);
  recordConfirmedComment("lpo", 17, URL);
  expect(applyProposalReadback(proj(17))).toBe(true);
  expect(snapshot.get()?.generatedAt).toBe("2026-11-15T00:00:00Z");
  expect(snapshot.get()?.sets[0]?.proposals[0]?.comments.map((c) => c.url)).toContain(URL);
  expect(isCommentAwaitingShared("lpo", 17)).toBe(true);
  expect(hasUndisplayedConfirmedComment("lpo", snapshot.get()!.sets[0]!.proposals[0]!)).toBe(false);
});

it("read-back comment survives a refresh that returns an older snapshot by url match", async () => {
  seedSnap(18);
  recordConfirmedComment("lpo", 18, URL);
  expect(applyProposalReadback(proj(18))).toBe(true);
  const older = snapshot.get()!;
  await refreshSharedSnapshot(async () => ({ ...older, generatedAt: "2026-11-01T00:00:00Z", sets: older.sets.map((s) => ({ ...s, proposals: [proposal(18)] })) }));
  expect(snapshot.get()?.sets[0]?.proposals[0]?.comments.map((c) => c.url)).toContain(URL);
  expect(isCommentAwaitingShared("lpo", 18)).toBe(true);
});

it("an identical comment with a different url does not clear the awaiting state", async () => {
  seedSnap(19);
  recordConfirmedComment("lpo", 19, URL);
  const same = snapshot.get()!;
  await refreshSharedSnapshot(async () => ({
    ...same,
    sets: same.sets.map((s) => ({
      ...s,
      proposals: [proposal(19, { comments: [{ by: { name: "Alex", verified: false }, createdAt: "2026-11-15T00:00:01Z", body: "I agree.", url: "https://github.com/o/r/pull/19#issuecomment-2" }] })],
    })),
  }));
  expect(isCommentAwaitingShared("lpo", 19)).toBe(true);
});

it("shared snapshot containing the url clears the awaiting state", async () => {
  seedSnap(20);
  recordConfirmedComment("lpo", 20, URL);
  expect(applyProposalReadback(proj(20))).toBe(true);
  const snap = snapshot.get()!;
  await refreshSharedSnapshot(async () => ({
    ...snap,
    generatedAt: "2026-11-16T00:00:00Z",
    sets: snap.sets.map((s) => ({ ...s, proposals: [proposal(20, { comments: [{ by: { name: "Alex", verified: false }, createdAt: "2026-11-15T00:00:01Z", body: "I agree.", url: URL }] })] })),
  }));
  expect(isCommentAwaitingShared("lpo", 20)).toBe(false);
  expect(hasUndisplayedConfirmedComment("lpo", snapshot.get()!.sets[0]!.proposals[0]!)).toBe(false);
});

it("rejects splicing when base.sha mismatches", async () => {
  seedSnap(21);
  recordConfirmedComment("lpo", 21, URL);
  expect(applyProposalReadback({ set: "lpo", documents: { bylaws: "other" }, proposal: proposal(21) })).toBe(false);
  expect(snapshot.get()?.sets[0]?.proposals[0]?.comments).toEqual([]);
  expect(applyProposalReadback(proj(21))).toBe(true);
  const snap = snapshot.get()!;
  await refreshSharedSnapshot(async () => ({
    ...snap,
    sets: snap.sets.map((s) => ({ ...s, documents: [{ id: "bylaws", base: { sha: "moved", text: "y" } }], proposals: [proposal(21)] })),
  }));
  expect(snapshot.get()?.sets[0]?.proposals[0]?.comments).toEqual([]);
});


it("refresh preserves newer shared proposal fields and unrelated comments", async () => {
  seedSnap(22);
  recordConfirmedComment("lpo", 22, URL);
  applyProposalReadback(proj(22));
  const snap = snapshot.get()!;
  const other = { by: { name: "Other", verified: false }, createdAt: "2026-11-16", body: "New", url: "other" };
  await refreshSharedSnapshot(async () => ({ ...snap, sets: snap.sets.map((s) => ({ ...s, proposals: [proposal(22, { title: "New title", comments: [other] })] })) }));
  const updated = snapshot.get()!.sets[0]!.proposals[0]!;
  expect(updated.title).toBe("New title");
  expect(updated.comments.map((c) => c.url)).toEqual(["other", URL]);
});
