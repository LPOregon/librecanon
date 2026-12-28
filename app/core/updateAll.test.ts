import { describe, expect, it, vi } from "vitest";
import type { Outcome, WriteRequest } from "./client";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { behindCount, updateAll } from "./updateAll";

const draft = (id: string, fields: Partial<SnapProposal> = {}) =>
  ({
    id,
    title: id,
    number: Number(id),
    revision: 1,
    state: "open",
    status: "package",
    locked: false,
    behind: { onto: "adopted", result: "rebased" },
    ...fields,
  }) as SnapProposal;

function setup(proposals: SnapProposal[]) {
  const set = {
    id: "birthday-party",
    config: {
      statuses: [
        { id: "package", in_package: true },
        { id: "recommended", decided: true, in_package: true },
        { id: "rejected", decided: true },
      ],
    },
    proposals,
  } as SetSnapshot;
  const current = () => set;
  const stop = vi.fn<() => string | undefined>(() => undefined);
  const post = vi.fn(async (_path: string, _body: Record<string, unknown>): Promise<Outcome> => ({ ok: true, status: 201, data: {} }));
  const save = vi.fn(async (request: WriteRequest) => {
    const out = await request(post, "owner");
    return out.ok ? { kind: "saved" as const, data: out.data } : { kind: "refused" as const, refusal: out.refusal };
  });
  return { set, current, stop, post, save };
}

describe("Update all", () => {
  it("counts for its button the proposals a run then updates", async () => {
    const env = setup([
      draft("1"),
      draft("2", { parentId: "1" }),
      draft("3", { behind: undefined }),
      draft("4", { state: "withdrawn" }),
      draft("5", { locked: true }),
      draft("6", { locked: true, status: "recommended" }),
      draft("7", { minorityReport: { for: "1" } as SnapProposal["minorityReport"] }),
      draft("8", { locked: true }),
      draft("9", { parentId: "8" }),
      draft("10", { state: "closed" }),
      draft("11", { parentId: "10" }),
      draft("12", { behind: { onto: "adopted", result: "empty" } }),
      draft("13", { parentId: "12" }),
    ]);
    // A saved update is no longer behind, so its amendments can follow it.
    env.post.mockImplementation(async (path) => {
      const p = env.set.proposals.find((p) => path === `/api/proposal/${p.number}/rebase`)!;
      if (p.behind?.result === "empty") return { ok: false, refusal: { status: 409, error: "already-in-base" } };
      p.behind = undefined;
      return { ok: true, status: 201, data: {} };
    });
    const count = behindCount(env.set, "all");
    const { items } = await updateAll(env.set, "all", env);
    expect(items.filter((i) => i.outcome === "Updated")).toHaveLength(count);
    expect(count).toBe(3); // 1, 2 and 6
    // The rest of those on an earlier text are listed as skipped; the minority report (7) and what is closed (4, 10) are not taken up.
    expect(items.map((i) => i.id).sort()).toEqual(["1", "11", "12", "13", "2", "5", "6", "8", "9"]);
  });

  it("takes up neither a proposal decided against nor the amendments under it", async () => {
    const env = setup([
      draft("1", { status: "rejected", locked: true }),
      draft("2", { parentId: "1", behind: { onto: "1", result: "rebased" } }),
      draft("3", { parentId: "2", behind: { onto: "2", result: "rebased" } }),
    ]);
    expect(behindCount(env.set, "all")).toBe(0);
    expect((await updateAll(env.set, "all", env)).items).toEqual([]);
  });

  it("sends nothing for one decided against while the run was going", async () => {
    const env = setup([draft("1"), draft("2")]);
    env.post.mockImplementationOnce(async () => {
      Object.assign(env.set.proposals[1]!, { status: "rejected", locked: true });
      return { ok: true, status: 201, data: {} };
    });
    const { items } = await updateAll(env.set, "all", env);
    expect(env.post).toHaveBeenCalledTimes(1);
    expect(items[1]).toMatchObject({ id: "2", outcome: "Skipped", reason: "It, or a proposal it amends, has been decided against." });
  });

  it("counts only the rows marked Earlier text, and tells apart what no longer fits", async () => {
    const env = setup([draft("1"), draft("2", { behind: { onto: "adopted", result: "conflict" } })]);
    expect(behindCount(env.set, "all")).toBe(1);
    expect(behindCount({ ...env.set, proposals: [env.set.proposals[1]!] }, "all")).toBe(0);
    const { items } = await updateAll(env.set, "all", env);
    expect(env.post).toHaveBeenCalledTimes(1);
    expect(items[1]).toMatchObject({ id: "2", outcome: "Skipped", reason: "No longer fits: it must be fitted by hand." });
  });

  it("sends a decided proposal that is behind, and skips one whose vote is open", async () => {
    const env = setup([draft("1", { locked: true, status: "recommended" }), draft("2", { locked: true })]);
    const { items } = await updateAll(env.set, "all", env);
    expect(env.post.mock.calls.map(([path]) => path)).toEqual(["/api/proposal/1/rebase"]);
    expect(items).toMatchObject([
      { id: "1", outcome: "Updated" },
      { id: "2", outcome: "Skipped", reason: "The vote on this proposal is open." },
    ]);
  });

  it("names the parent that already has an amendment's wording, and the adopted text for a proposal", async () => {
    const env = setup([
      draft("1", { behind: undefined }),
      draft("2", { parentId: "1", behind: { onto: "1", result: "empty" } }),
      draft("3", { behind: { onto: "adopted", result: "empty" } }),
    ]);
    env.post.mockResolvedValue({ ok: false, refusal: { status: 409, error: "already-in-base" } });
    const { items } = await updateAll(env.set, "all", env);
    expect(items).toMatchObject([
      { id: "2", outcome: "Skipped", reason: "#1 already has this wording." },
      { id: "3", outcome: "Skipped", reason: "Its change is already in the adopted text." },
    ]);
  });

  it("processes a parent ahead of a child that becomes behind, retaining the captured revisions", async () => {
    const child = draft("2", { parentId: "1", behind: undefined, revision: 4 });
    const parent = draft("1", { revision: 3 });
    const env = setup([child, parent]);
    env.post.mockImplementation(async (path) => {
      if (path.endsWith("/1/rebase")) {
        parent.behind = undefined;
        child.behind = { onto: "1", result: "rebased" };
      }
      return { ok: true, status: 201, data: {} };
    });
    const result = await updateAll(env.set, "all", env);
    expect(env.post.mock.calls).toEqual([
      ["/api/proposal/1/rebase", { set: "birthday-party", expectedRev: 3, expectedId: "1", scope: "all" }],
      ["/api/proposal/2/rebase", { set: "birthday-party", expectedRev: 4, expectedId: "2", scope: "all" }],
    ]);
    expect(result.items.map((item) => item.outcome)).toEqual(["Updated", "Updated"]);
  });

  it("blocks descendants of a stale parent and continues the independent branch", async () => {
    const env = setup([draft("2", { parentId: "1" }), draft("1"), draft("3")]);
    env.post.mockResolvedValueOnce({ ok: false, refusal: { status: 409, error: "stale-revision" } });
    const result = await updateAll(env.set, "all", env);
    expect(env.post.mock.calls.map(([path]) => path)).toEqual(["/api/proposal/1/rebase", "/api/proposal/3/rebase"]);
    expect(result.items.map(({ id, outcome }) => [id, outcome])).toEqual([
      ["1", "Failed"],
      ["2", "Skipped"],
      ["3", "Updated"],
    ]);
    expect(result.items[1]?.reason).toContain("#1");
  });

  it("stops sending after the Worker rate-limits an update", async () => {
    const env = setup([draft("1"), draft("2")]);
    env.post.mockResolvedValueOnce({ ok: false, refusal: { status: 429, error: "rate-limited" } });
    const result = await updateAll(env.set, "all", env);
    expect(env.post).toHaveBeenCalledTimes(1);
    expect(result.items.map((item) => item.outcome)).toEqual(["Failed", "Not attempted"]);
  });

  it("reports an initially behind proposal that becomes current before its turn", async () => {
    const second = draft("2");
    const env = setup([draft("1"), second]);
    env.post.mockImplementationOnce(async () => {
      second.behind = undefined;
      return { ok: true, status: 201, data: {} };
    });
    const result = await updateAll(env.set, "all", env);
    expect(env.post).toHaveBeenCalledTimes(1);
    expect(result.items[1]).toMatchObject({ id: "2", outcome: "Skipped", reason: "It is already up to date." });
  });

  it.each(["locked", "outside the package"])("skips the child when its behind parent is %s", async (why) => {
    const env = setup([draft("2", { parentId: "1" }), draft("1", why === "locked" ? { locked: true } : { status: "pending" })]);
    const result = await updateAll(env.set, "package", env);
    expect(env.post).not.toHaveBeenCalled();
    expect(result.items.at(-1)).toMatchObject({ id: "2", outcome: "Skipped", reason: expect.stringContaining("#1") });
    if (why === "locked")
      expect(result.items[0]).toMatchObject({
        id: "1",
        outcome: "Skipped",
        reason: "The vote on this proposal is open.",
      });
  });

  it("cancels before POST when navigation happens during preflight", async () => {
    const env = setup([draft("1"), draft("2")]);
    env.save.mockImplementationOnce(async (request) => {
      env.stop.mockReturnValue("You left this screen.");
      return { kind: "saved", data: await request(env.post, "owner") };
    });
    const result = await updateAll(env.set, "all", env);
    expect(env.post).not.toHaveBeenCalled();
    expect(result.items.map((item) => item.outcome)).toEqual(["Not attempted", "Not attempted"]);
  });

  it.each(["preflight-failed", "saved-refresh-failed", "uncertain"] as const)(
    "stops after %s and can start again from a refreshed snapshot",
    async (kind) => {
      const env = setup([draft("1"), draft("2")]);
      const save = vi
        .fn<typeof import("./client").saveWrite>(env.save)
        .mockResolvedValueOnce(
          kind === "preflight-failed"
            ? { kind, message: "Couldn't check the version." }
            : kind === "saved-refresh-failed"
              ? { kind, data: {} }
              : { kind },
        );
      const result = await updateAll(env.set, "all", { ...env, save });
      const outcome = kind === "preflight-failed" ? "Not attempted" : kind === "uncertain" ? "Unconfirmed" : "Updated";
      expect(result.items.map((item) => item.outcome)).toEqual([outcome, "Not attempted"]);
      expect(result.message).toBeTruthy();
      env.set.proposals[0]!.behind = undefined;
      await updateAll(env.set, "all", env);
      expect(env.post.mock.calls.map(([path]) => path)).toEqual(["/api/proposal/2/rebase"]);
    },
  );
});
