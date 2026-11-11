// M2 acceptance 3–5 through the real client and real state (Task 7, SPEC.md §13):
// Join → Amend #4.0 to reconciled wording → status adopted → Fold → #4.0's
// amendments show as rebased → Update. No stubbed UI or client: the real
// apiFetch, saveNew/setStatus/foldIn/rebaseThenUpdate, closeSelection/canFold
// and assembleSnapshot/refreshFromLive, driven by the replay harness.
import { describe, expect, it, beforeEach } from "vitest";
import { apiFetch, canFold, foldIn, resetInstanceRepo, resetRateState, setInstanceRepo, setStatus } from "./api";
import { joinWithToken } from "./access";
import { rebaseThenUpdate, saveNew } from "./edit/save";
import { assembleSnapshot, harnessFetch, prBody, refreshFromLive, type HarnessReads, type SetConfig } from "./harness";
import { closeSelection } from "./select";

const config: SetConfig = {
  id: "lpo",
  name: "LPO",
  short: "LPO",
  cycle: "2027",
  statuses: [
    { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
    { id: "adopted", label: "Adopted", applies_to: ["amendment"], enables_fold: true },
    { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  ],
  template: [{ heading: "Justification", role: "rationale", required: true }],
  documents: [{ id: "bylaws", file: "bylaws.md", title: "Bylaws" }],
};

const accessFile = {
  v: 1, kdf: "PBKDF2-SHA256", iter: 600000,
  salt: "AAAAAAAAAAAAAAAAAAAAAA==", iv: "AAAAAAAAAAAA", ct: "AAAA",
  cycle: "2027", expires: "2099-01-01",
};

const OLD40 = "Alpha.\nBeta.\nGamma.\n";
const RECONCILED = "Alpha.\nBeta reconciled.\nGamma.\n";
const SIBLING = "Alpha.\nBeta.\nGamma sibling.\n";
const REBASED = "Alpha.\nBeta reconciled.\nGamma sibling.\n";

const fixtures = [
  { method: "GET", path: "/contents/access/lpo.json", status: 200, body: { content: Buffer.from(JSON.stringify(accessFile)).toString("base64") } },
  { method: "GET", path: "", status: 200, body: { permissions: { push: true } } },
  { method: "GET", path: "./data/version.json", status: 200, body: { engine: "0.0.0-local", formats: { snapshot: 1 } } },
  { method: "PUT", path: "/contents/texts/lpo/bylaws.md", status: 201, body: { content: { sha: "a1file" }, commit: { sha: "a1sha" } } },
  { method: "POST", path: "/git/refs", status: 201, body: { ref: "refs/heads/lpo/p/4.0-a1-reconciled", object: { sha: "a1sha" } } },
  { method: "POST", path: "/pulls", status: 201, body: { number: 44, state: "open" } },
  { method: "POST", path: "/issues/44/comments", status: 201, body: { id: 201 } },
  { method: "POST", path: "/issues/44/labels", status: 200, body: [{ name: "status:adopted" }] },
  { method: "DELETE", path: "/issues/44/labels/status%3Apending", status: 200, body: [] },
  { method: "PUT", path: "/pulls/44/merge", status: 200, body: { merged: true, sha: "foldsha" } },
  { method: "GET", path: "./data/version.json", status: 200, body: { engine: "0.0.0-local", formats: { snapshot: 1 } } },
  { method: "POST", path: "/git/blobs", status: 201, body: { sha: "blobsha" } },
  { method: "POST", path: "/git/trees", status: 201, body: { sha: "treesha" } },
  { method: "POST", path: "/git/commits", status: 201, body: { sha: "commitsha" } },
  { method: "PATCH", path: "/git/refs/heads/lpo/p/4.0-a2-x", status: 200, body: { ref: "refs/heads/lpo/p/4.0-a2-x" } },
];

beforeEach(() => {
  resetRateState();
  resetInstanceRepo();
});

describe("acceptance 3-5", () => {
  it("join, amend, adopt, fold, rebase, update", async () => {
    setInstanceRepo("lpo-org", "lpo-bylaws");
    const seen: string[] = [];
    const blobs: unknown[] = [];
    const inner = harnessFetch(fixtures);
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      const m = (init?.method ?? "GET").toUpperCase();
      const u = String(url);
      seen.push(`${m} ${u.replace("https://api.github.com/repos/lpo-org/lpo-bylaws", "")}`);
      if (m === "POST" && u.endsWith("/git/blobs")) blobs.push(JSON.parse(init?.body as string));
      return inner(url as string, init);
    }) as typeof fetch;

    // 3a. A member with no GitHub account joins with name + passphrase-mode token.
    const access = await joinWithToken("lpo", "Jane Doe", "personal-token-t", false, fetchImpl);
    expect(access.name()).toBe("Jane Doe");

    // 3b. Amend #4.0 to the reconciled wording.
    const headers = { authorization: "Bearer personal-token-t" };
    const prNumber = await saveNew({
      set: "lpo", prefix: "lpo/", id: "4.0.a1", title: "Reconciled", baseRef: "lpo/p/4.0-seasoning", baseHead: "abc111",
      files: [{ path: "texts/lpo/bylaws.md", text: RECONCILED, sha: "file-sha" }],
      meta: { id: "4.0.a1", set: "lpo", cycle: "2027", proposer: "Jane Doe" },
      sections: [{ heading: "Justification", text: "Reconciles 4.0 and 4.2." }],
      statusId: "pending", fetchImpl,
    });
    expect(prNumber).toBe(44);

    // 4. Setting the amendment to adopted enables Fold in.
    expect(canFold(config.statuses, "adopted")).toBe(true);
    await setStatus({ number: 44, status: "adopted", record: { by: "Jane Doe", note: "Reconciles 4.0 and 4.2" }, existingLabels: ["status:pending"], headers }, fetchImpl);
    await foldIn({ number: 44, headers }, fetchImpl);

    // The refreshed snapshot shows #4.0 with the folded text.
    const reads: HarnessReads = {
      pulls: [
        { number: 40, title: "#4.0 Seasoning", body: prBody({ id: "4.0", set: "lpo", cycle: "2027", proposer: "Jane" }, [{ heading: "Bylaws", text: RECONCILED }]), state: "open", labels: [], baseRef: "main", headRef: "lpo/p/4.0-seasoning", headSha: "foldsha", author: { login: "bot", id: 1 }, updatedAt: "2026-11-08T00:00:00Z", merged: false, url: "https://github.com/x/40" },
        { number: 44, title: "#4.0.a1 Reconciled", body: prBody({ id: "4.0.a1", set: "lpo", cycle: "2027", proposer: "Jane Doe" }, [{ heading: "Justification", text: "Reconciles 4.0 and 4.2." }]), state: "closed", labels: ["status:adopted"], baseRef: "lpo/p/4.0-seasoning", headRef: "lpo/p/4.0-a1-reconciled", headSha: "a1sha", author: { login: "bot", id: 1 }, updatedAt: "2026-11-08T01:00:00Z", merged: true, url: "https://github.com/x/44" },
        { number: 45, title: "#4.0.a2 Gamma tweak", body: prBody({ id: "4.0.a2", set: "lpo", cycle: "2027", proposer: "Sam" }, [{ heading: "Justification", text: "Gamma." }]), state: "open", labels: ["status:pending"], baseRef: "lpo/p/4.0-seasoning", headRef: "lpo/p/4.0-a2-x", headSha: "a2sha", author: { login: "bot", id: 1 }, updatedAt: "2026-11-08T02:00:00Z", merged: false, url: "https://github.com/x/45" },
      ],
      comments: [],
    };
    const set = { id: "lpo", config, documents: [{ id: "bylaws", base: { sha: "s", text: OLD40 } }], proposals: [], skipped: [], editions: [], changes: [] };
    const live = refreshFromLive(set, reads);
    const four = live.proposals.find((p) => p.id === "4.0")!;
    expect(four.body[0]!.text).toContain("Beta reconciled.");
    expect(live.proposals.find((p) => p.id === "4.0.a1")!.status).toBe("adopted");

    // 5. The other amendment shows as rebased onto the new #4.0: the fold
    // revision is in its text, its own edit is kept, nothing is reverted.
    const byId = new Map(live.proposals.map((p) => [p.id, p]));
    expect(closeSelection(byId, ["4.0", "4.0.a2"])).toEqual(["4.0.a2"]);
    const commit = await rebaseThenUpdate({
      branch: "lpo/p/4.0-a2-x", oldText: OLD40, newBaseText: RECONCILED, proposalText: SIBLING,
      baseRef: "main", baseHead: "base-head", branchHead: "a2sha", baseTree: "base-tree",
      message: "Update #4.0.a2 onto new #4.0", path: "texts/lpo/bylaws.md", set: "lpo", fetchImpl,
    });
    expect(commit).toBe("commitsha");

    const base = "https://api.github.com/repos/lpo-org/lpo-bylaws";
    expect(seen.map((s) => s.replace(base, ""))).toEqual([
      "GET /contents/access/lpo.json",
      "GET ",
      "GET ./data/version.json",
      "POST /git/refs",
      "PUT /contents/texts/lpo/bylaws.md",
      "POST /pulls",
      "POST /issues/44/comments",
      "POST /issues/44/labels",
      "DELETE /issues/44/labels/status%3Apending",
      "PUT /pulls/44/merge",
      "GET ./data/version.json",
      "POST /git/blobs",
      "POST /git/trees",
      "POST /git/commits",
      "PATCH /git/refs/heads/lpo/p/4.0-a2-x",
    ]);
    expect(assembleSnapshot("lpo", config, reads)).toHaveLength(3);
    expect(blobs).toEqual([{ content: REBASED, encoding: "utf-8" }]);
  });
});
