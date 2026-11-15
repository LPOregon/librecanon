import { describe, expect, it, beforeEach } from "vitest";
import flow from "./fixtures/proposal-flow.json";
import { snapshot } from "./state";
import { ENGINE_VERSION, type Snapshot } from "./snapshot";
import {
  apiFetch,
  buildIssueComment,
  buildStatusComment,
  resetInstanceRepo,
  resetRateState,
  setInstanceRepo,
} from "./api";
import {
  assembleSnapshot,
  harnessFetch,
  parsePrBody,
  prBody,
  refreshFromLive,
  type Fixture,
  type HarnessReads,
  type SetConfig,
} from "./harness";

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
  documents: [],
  bots: ["bot"],
};

beforeEach(() => {
  snapshot.set({ v: 2 } as Snapshot);
  resetRateState();
  resetInstanceRepo();
});

describe("harness replay", () => {
  it("drives create-branch -> commit -> pr -> comment -> status -> merge", async () => {
    setInstanceRepo("lpo-org", "lpo-bylaws");
    const seen: Array<{ method: string; url: string; body: unknown }> = [];
    const inner = harnessFetch(flow as Fixture[]);
    const fetchImpl: typeof fetch = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("version.json")) return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } }));
      let body: unknown;
      if (typeof init?.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      } else {
        body = init?.body;
      }
      seen.push({ method: (init?.method ?? "GET").toUpperCase(), url: String(url), body });
      return inner(url, init);
    }) as typeof fetch;
    const auth = { authorization: "Bearer t" };
    const json = (v: unknown) => ({ headers: auth, body: JSON.stringify(v) });

    await apiFetch("/git/refs", { method: "POST", ...json({ ref: "refs/heads/lpo/p/4.3-seasoning", sha: "abc111" }) }, fetchImpl);
    await apiFetch("/contents/texts/lpo/bylaws.md", { method: "PUT", ...json({ message: "seasoning", branch: "lpo/p/4.3-seasoning" }) }, fetchImpl);
    const prText = prBody(
      { id: "4.3", set: "lpo", cycle: "2027", proposer: "Jane Doe" },
      [{ heading: "Justification", text: "Seasoning matters." }],
    );
    await apiFetch("/pulls", { method: "POST", ...json({ title: "#4.3 Seasoning", head: "lpo/p/4.3-seasoning", base: "main", body: prText }) }, fetchImpl);
    const issueText = buildIssueComment("Jane Doe", "old text", "agree");
    await apiFetch("/issues/43/comments", { method: "POST", ...json({ body: issueText }) }, fetchImpl);
    const statusText = buildStatusComment("discussing", { date: "2026-11-08", by: "Jane Doe", note: "Reconciles 4.0 and 4.2" });
    await apiFetch("/issues/43/comments", { method: "POST", ...json({ body: statusText }) }, fetchImpl);
    await apiFetch("/issues/43/labels", { method: "POST", ...json(["status:discussing"]) }, fetchImpl);
    const merged = await apiFetch("/pulls/43/merge", { method: "PUT", ...json({ merge_method: "merge" }) }, fetchImpl);
    expect(await merged.json()).toMatchObject({ merged: true });

    const base = "https://api.github.com/repos/lpo-org/lpo-bylaws";
    expect(seen.map((s) => `${s.method} ${s.url.replace(base, "")}`)).toEqual([
      "POST /git/refs",
      "PUT /contents/texts/lpo/bylaws.md",
      "POST /pulls",
      "POST /issues/43/comments",
      "POST /issues/43/comments",
      "POST /issues/43/labels",
      "PUT /pulls/43/merge",
    ]);
    expect(seen[3]!.body).toMatchObject({ body: expect.stringContaining("<!-- by: Jane Doe -->") });
    expect(seen[4]!.body).toMatchObject({ body: expect.stringContaining("<!-- status") });
    expect(seen[6]!.body).toMatchObject({ merge_method: "merge" });

    const reads: HarnessReads = {
      pulls: [
        {
          number: 43, title: "#4.3 Seasoning", body: prText, state: "open",
          labels: ["status:discussing"], baseRef: "main", headRef: "lpo/p/4.3-seasoning",
          headSha: "def222", author: { login: "admin", id: 7 },
          updatedAt: "2026-11-08T00:00:00Z", merged: false,
          url: "https://github.com/lpo-org/lpo-bylaws/pull/43",
        },
      ],
      comments: [
        {
          issueNumber: 43,
          comments: [
            { body: issueText, login: "bot", id: 1, createdAt: "2026-11-08T01:00:00Z", url: "https://github.com/x/43#1" },
            { body: statusText, login: "bot", id: 1, createdAt: "2026-11-08T02:00:00Z", url: "https://github.com/x/43#2" },
          ],
        },
      ],
    };
    const [p] = assembleSnapshot("lpo", config, reads);
    expect(p!.id).toBe("4.3");
    expect(p!.title).toBe("Seasoning");
    expect(p!.status).toBe("discussing");
    expect(p!.statusHistory).toHaveLength(1);
    expect(p!.statusHistory[0]).toMatchObject({ status: "discussing", note: "Reconciles 4.0 and 4.2" });
    expect(p!.comments).toHaveLength(2);
    expect(p!.comments[0]).toMatchObject({ quote: "old text", body: "agree" });
    expect(p!.comments[0]!.by.name).toBe("Jane Doe");
    expect(p!.proposer).toBe("Jane Doe");
    expect(p!.headRef).toBe("lpo/p/4.3-seasoning");
    expect(p!.depth).toBe(0);
  });

  it("fails loudly on unexpected requests", async () => {
    const fetchImpl = harnessFetch([]);
    await expect(fetchImpl("https://api.github.com/repos/o/r/pulls", {})).rejects.toThrow("harness: unexpected request");
  });

  it("fails loudly on body mismatch with expectBody", async () => {
    const fetchImpl = harnessFetch([
      { method: "POST", path: "/issues/1/comments", status: 201, body: { id: 1 }, expectBody: { body: "exact" } },
    ]);
    await expect(
      fetchImpl("https://x/issues/1/comments", {
        method: "POST",
        body: JSON.stringify({ body: "other" }),
      }),
    ).rejects.toThrow("harness: body mismatch");
  });
});

describe("prBody", () => {
  it("preserves unknown keys through parse/format", () => {
    const text = prBody(
      { id: "4.1", set: "lpo", cycle: "2027", custom: "kept", nested: { a: 1 } },
      [{ heading: "Justification", text: "Why." }],
    );
    const { meta, sections } = parsePrBody(text);
    expect(meta["custom"]).toBe("kept");
    expect(meta["nested"]).toEqual({ a: 1 });
    expect(sections).toEqual([{ heading: "Justification", text: "Why." }]);
    expect(parsePrBody(prBody(meta, sections)).meta["custom"]).toBe("kept");
  });

  it("throws without the marker", () => {
    expect(() => parsePrBody("## Justification\nNo marker.")).toThrow("no proposal marker");
  });

  it("refuses newer block versions but accepts a missing v as 1", () => {
    expect(() => parsePrBody("<!-- proposal\nv: 2\nid: 4.1\n-->\n\n## Justification\nWhy.\n")).toThrow(
      "unsupported block v",
    );
    expect(parsePrBody('<!-- proposal\nid: "4.1"\n-->\n\n## Justification\nWhy.\n').meta["id"]).toBe("4.1");
  });

});

describe("assembleSnapshot", () => {
  it("defaults amendments to the amendment default status", () => {
    const [p] = assembleSnapshot("lpo", config, {
      pulls: [
        {
          number: 44, title: "#4.0.a1 Fix", body: prBody({ id: "4.0.a1" }, []), state: "open",
          labels: [], baseRef: "lpo/p/4.0-x", headRef: "lpo/p/4.0.a1-y",
          headSha: "fff", author: { login: "admin", id: 7 },
          updatedAt: "2026-11-08T00:00:00Z", merged: false, url: "https://github.com/o/r/pull/44",
        },
      ],
      comments: [],
    });
    expect(p!.status).toBe("pending");
    expect(p!.parentId).toBe("4.0");
    expect(p!.depth).toBe(1);
  });

  it("ignores a status marker from an unauthorized author (SPEC §5)", () => {
    const statusText = buildStatusComment("adopted", { date: "2026-11-08", by: "Mallory" });
    const reads: HarnessReads = {
      pulls: [
        {
          number: 45, title: "#4.5 Thing", body: prBody({ id: "4.5" }, []), state: "open",
          labels: ["status:pending"], baseRef: "lpo/p/4.0-x", headRef: "lpo/p/4.5-y",
          headSha: "ggg", author: { login: "admin", id: 7 },
          updatedAt: "2026-11-08T00:00:00Z", merged: false, url: "https://github.com/o/r/pull/45",
        },
      ],
      comments: [
        { issueNumber: 45, comments: [{ body: statusText, login: "mallory", id: 9, createdAt: "2026-11-08T02:00:00Z", url: "https://github.com/o/r/45#1", authorAssociation: "CONTRIBUTOR" }] },
      ],
    };
    const [p] = assembleSnapshot("lpo", config, reads);
    expect(p!.statusHistory).toEqual([]);
    expect(p!.status).toBe("pending");
    expect(p!.comments).toHaveLength(1);
  });

  it("records but does not display an unknown marker status id", () => {
    const statusText = buildStatusComment("bogus", { date: "2026-11-08", by: "Jane" });
    const reads: HarnessReads = {
      pulls: [
        {
          number: 45, title: "#4.5 Thing", body: prBody({ id: "4.5" }, []), state: "open",
          labels: ["status:pending"], baseRef: "lpo/p/4.0-x", headRef: "lpo/p/4.5-y",
          headSha: "ggg", author: { login: "admin", id: 7 },
          updatedAt: "2026-11-08T00:00:00Z", merged: false, url: "https://github.com/o/r/pull/45",
        },
      ],
      comments: [
        { issueNumber: 45, comments: [{ body: statusText, login: "admin", id: 7, createdAt: "2026-11-08T02:00:00Z", url: "https://github.com/o/r/45#1", authorAssociation: "OWNER" }] },
      ],
    };
    const [p] = assembleSnapshot("lpo", config, reads);
    expect(p!.statusHistory).toHaveLength(1);
    expect(p!.status).toBe("pending");
  });

  it("honors a status marker from a listed bot or OWNER/MEMBER (SPEC §5)", () => {
    const body = buildStatusComment("adopted", { date: "2026-11-08", by: "Jane" });
    const mk = (login: string, authorAssociation?: string): HarnessReads => ({
      pulls: [
        {
          number: 46, title: "#4.6 Thing", body: prBody({ id: "4.6" }, []), state: "open",
          labels: [], baseRef: "lpo/p/4.0-x", headRef: "lpo/p/4.6-y",
          headSha: "hhh", author: { login: "admin", id: 7 },
          updatedAt: "2026-11-08T00:00:00Z", merged: false, url: "https://github.com/o/r/pull/46",
        },
      ],
      comments: [{ issueNumber: 46, comments: [{ body, login, id: 1, createdAt: "2026-11-08T02:00:00Z", url: "https://github.com/o/r/46#1", authorAssociation }] }],
    });
    expect(assembleSnapshot("lpo", config, mk("bot"))[0]!.status).toBe("adopted");
    expect(assembleSnapshot("lpo", config, mk("admin", "OWNER"))[0]!.status).toBe("adopted");
    expect(assembleSnapshot("lpo", config, mk("member", "MEMBER"))[0]!.status).toBe("adopted");
  });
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

  it("refreshFromLive replaces proposals", () => {
    const set = { id: "lpo", config, proposals: [], documents: [], skipped: [], editions: [] };
    const next = refreshFromLive(set, { pulls: [], comments: [] });
    expect(next.proposals).toEqual([]);
    expect(next.id).toBe("lpo");
  });
});
