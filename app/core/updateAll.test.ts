import { describe, expect, it, vi } from "vitest";
import type { Outcome, WriteRequest } from "./client";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { behindCount, updateAll, updating } from "./updateAll";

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

  it("waits out the rate limit and carries on with the same proposal", async () => {
    const env = setup(Array.from({ length: 25 }, (_, i) => draft(String(i + 1))));
    let room = 19;
    const wait = vi.fn(async () => (room = 19));
    env.post.mockImplementation(async () =>
      room-- > 0 ? { ok: true, status: 201, data: {} } : { ok: false, refusal: { status: 429, error: "rate-limited" } },
    );
    const result = await updateAll(env.set, "all", { ...env, wait });
    expect(result.items.map((item) => item.outcome)).toEqual(Array(25).fill("Updated"));
    expect(wait).toHaveBeenCalledTimes(1);
    expect(result.message).toBeUndefined();
  });

  it("stops when the rate limit does not lift, and when the screen is left while it waits", async () => {
    const env = setup([draft("1"), draft("2")]);
    env.post.mockResolvedValue({ ok: false, refusal: { status: 429, error: "rate-limited" } });
    const stuck = await updateAll(env.set, "all", { ...env, wait: async () => {} });
    expect(stuck.items.map((item) => item.outcome)).toEqual(["Failed", "Not attempted"]);
    env.post.mockClear();
    const left = await updateAll(env.set, "all", { ...env, wait: async () => void env.stop.mockReturnValue("You left this screen.") });
    expect(env.post).toHaveBeenCalledTimes(1);
    expect(left.items.map((item) => item.outcome)).toEqual(["Not attempted", "Not attempted"]);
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

describe("the run after an import (SPEC §19)", () => {
  /** A record in which a saved update is no longer behind, as the snapshot read after each save shows it. */
  const live = (proposals: SnapProposal[]) => {
    const env = setup(proposals);
    env.post.mockImplementation(async (path) => {
      const p = env.set.proposals.find((p) => path === `/api/proposal/${p.number}/rebase`)!;
      if (!p.behind) return { ok: false, refusal: { status: 409, error: "not-behind" } };
      p.behind = undefined;
      p.revision++;
      for (const child of env.set.proposals) if (child.parentId === p.id) child.behind = { onto: p.id, result: "rebased" };
      return { ok: true, status: 201, data: {} };
    });
    return env;
  };
  const outcomes = (items: Array<{ id: string; outcome: string }>) => items.map(({ id, outcome }) => [id, outcome]);

  it("stops between two updates when the page is left, and a later run takes up only the rest", async () => {
    const env = live([draft("1"), draft("2"), draft("3", { parentId: "2" })]);
    env.stop.mockImplementation(() => (env.post.mock.calls.length ? "You left this screen." : undefined));
    const first = await updateAll(env.set, "all", env);
    expect(outcomes(first.items)).toEqual([
      ["1", "Updated"],
      ["2", "Not attempted"],
      ["3", "Not attempted"],
    ]);
    // The page read again: its record starts from what was saved.
    env.stop.mockReturnValue(undefined);
    expect(behindCount(env.set, "all")).toBe(2);
    const again = await updateAll(structuredClone(env.set), "all", env);
    expect(outcomes(again.items)).toEqual([
      ["2", "Updated"],
      ["3", "Updated"],
    ]);
    expect(behindCount(env.set, "all")).toBe(0);
  });

  /** One open page: its own copy of the record, read again after each of its saves, and the Worker's answer to a revision that moved. */
  const page = (env: ReturnType<typeof live>) => {
    let held = structuredClone(env.set);
    const refresh = async () => void (held = structuredClone(env.set));
    const post = async (path: string, body: Record<string, unknown>): Promise<Outcome> => {
      const p = env.set.proposals.find((p) => path === `/api/proposal/${p.number}/rebase`)!;
      if (p.revision !== body["expectedRev"]) return { ok: false, refusal: { status: 409, error: "stale-revision" } };
      return env.post(path, body);
    };
    const save = async (request: WriteRequest) => {
      const out = await request(post, "owner");
      if (!out.ok) return { kind: "refused" as const, refusal: out.refusal };
      await refresh();
      return { kind: "saved" as const, data: out.data };
    };
    return { start: held, current: () => held, stop: () => undefined, save, refresh };
  };

  it("two runs at once bring each proposal up to date once, and neither says one failed", async () => {
    const env = live([draft("1"), draft("2", { parentId: "1" }), draft("3")]);
    const [a, b] = [page(env), page(env)];
    const runs = await Promise.all([updateAll(a.start, "all", a), updateAll(b.start, "all", b)]);
    const all = runs.flatMap((r) => r.items);
    expect(["1", "2", "3"].map((id) => all.filter((i) => i.id === id && i.outcome === "Updated").length)).toEqual([1, 1, 1]);
    expect(all.filter((i) => i.outcome !== "Updated").map((i) => [i.outcome, i.reason])).toEqual(
      Array(3).fill(["Skipped", "It is already up to date."]),
    );
    expect(env.set.proposals.map((p) => p.revision)).toEqual([2, 2, 2]);
  });

  it("leaves a proposal somebody edited during the run, says so, and goes on", async () => {
    const env = live([draft("1"), draft("2")]);
    const open = page(env);
    env.set.proposals[0]!.revision = 5; // a new title: still on the earlier text
    const { items } = await updateAll(open.start, "all", open);
    expect(items).toMatchObject([
      { id: "1", outcome: "Failed", reason: "This proposal changed. Refresh the record before trying again." },
      { id: "2", outcome: "Updated" },
    ]);
  });

  it("takes a second import during the run as the text to bring the rest onto", async () => {
    const env = live([draft("1"), draft("2")]);
    const open = page(env);
    env.post.mockImplementationOnce(async () => {
      env.set.proposals[0]!.revision++; // brought along, then behind again: another text was imported meanwhile
      return { ok: true, status: 201, data: {} };
    });
    expect(outcomes((await updateAll(open.start, "all", open)).items)).toEqual([
      ["1", "Updated"],
      ["2", "Updated"],
    ]);
    expect(behindCount(env.set, "all")).toBe(1); // the second import's own run brings it along
  });

  it("leaves the ones that need a person and brings the others along, decided ones included", async () => {
    const env = live([
      draft("1", { locked: true }),
      draft("2", { behind: { onto: "adopted", result: "conflict" } }),
      draft("3", { minorityReport: { for: "5" } as SnapProposal["minorityReport"] }),
      draft("4", { behind: { onto: "adopted", result: "empty" } }),
      draft("5", { locked: true, status: "recommended" }),
      draft("6"),
    ]);
    const { items } = await updateAll(env.set, "all", env);
    expect(outcomes(items).filter(([, outcome]) => outcome === "Updated")).toEqual([
      ["4", "Updated"],
      ["5", "Updated"],
      ["6", "Updated"],
    ]);
    expect(items.filter((i) => i.outcome === "Skipped").map((i) => [i.id, i.reason])).toEqual([
      ["1", "The vote on this proposal is open."],
      ["2", "No longer fits: it must be fitted by hand."],
    ]);
    expect(items.some((i) => i.id === "3")).toBe(false);
  });

  it("says a run is going until it ends, however it ends", async () => {
    const env = live([draft("1")]);
    const seen: boolean[] = [];
    await updateAll(env.set, "all", { ...env, stop: () => void seen.push(updating.get()) });
    expect(new Set(seen)).toEqual(new Set([true]));
    expect(updating.get()).toBe(false);
    const failing = live([draft("1")]);
    failing.save.mockRejectedValueOnce(new Error("offline"));
    await expect(updateAll(failing.set, "all", failing)).rejects.toThrow("offline");
    expect(updating.get()).toBe(false);
  });
});
