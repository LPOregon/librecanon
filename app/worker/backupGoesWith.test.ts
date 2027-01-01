// What goes with what (SPEC §5, §7) in a backup: it goes out and comes back, an archive from before the column restores with none, and a
// group the routes could not have made is refused.
import { beforeEach, describe, expect, it } from "vitest";
import { Archive, CHAIR, build, call, exported, find, refused, restore, rowsOf, seed, t, tampered } from "./backupKit";

/** A seed of one proposal for each id. */
const more = (ids: readonly string[]) =>
  seed(
    `set: mini\nproposals:\n${ids.map((id) => `  - id: "${id}"\n    title: Change ${id}\n    edits:\n      - { find: "One.", replace: "${id}." }\n`).join("")}`,
  );
/** B and C tied through the route, E beside them, on top of the built set (A, its amendment A.a1, and D, the declared report on A). */
const withAPair = async (): Promise<Archive> => {
  await build();
  expect((await more(["B", "C", "E"])).status).toBe(201);
  expect((await call("/api/proposal/4/goes-with", { set: "mini", add: "C", seen: 0 }, CHAIR)).status).toBe(201);
  return exported();
};
const groupsIn = (a: Archive) =>
  rowsOf(a, "proposals")
    .filter((p) => p["group_id"] !== null)
    .map((p) => [p["id"], p["group_id"]]);
const group = (c: Archive, id: string, to: number | null) => void (find(c, "proposals", { id })["group_id"] = to);

describe("goes with in a backup", { timeout: 60_000 }, () => {
  let a: Archive;
  beforeEach(async () => void (a = await t.fixture(withAPair)));

  it("goes out and comes back, its history with it", async () => {
    expect(groupsIn(a)).toEqual([
      ["B", 1],
      ["C", 1],
    ]);
    expect(rowsOf(a, "statusEvents").filter((e) => e["event_kind"] === "goes-with")).toHaveLength(2);
    expect((await restore({ ...a, confirmOpen: true })).status).toBe(201);
    const { exportedAt: _, ...after } = await exported();
    const { exportedAt: __, ...before } = a;
    expect(groupsIn(after)).toEqual(groupsIn(a));
    expect(after["statusEvents"]).toEqual(before["statusEvents"]);
  });

  it("restores an archive without the column as going with nothing", async () => {
    const old = tampered(a, (c) => rowsOf(c, "proposals").forEach((p) => delete p["group_id"]));
    expect((await restore({ ...old, confirmOpen: true })).status).toBe(201);
    expect(groupsIn(await exported())).toEqual([]);
  });

  it.each<[string, (c: Archive) => void, RegExp]>([
    ["a group of one", (c) => group(c, "C", null), /proposals\[\d+\] is in a group of one/],
    ["an amendment in a group", (c) => group(c, "A.a1", 1), /proposals\[\d+\] goes with others and is not a filed top-level proposal/],
    ["a group number no route gives", (c) => (group(c, "B", 0), group(c, "C", 0)), /proposals\[\d+\] has an invalid group/],
    ["a declared minority report in a group", (c) => group(c, "D", 1), /proposals\[\d+\] is a minority report in a group/],
    [
      "two competing versions in one group",
      (c) => void (find(c, "proposalRevisions", { proposal_id: "B" })["alternatives_json"] = '["C"]'),
      /proposalRevisions\[\d+\] names a competing version that it goes with/,
    ],
    [
      "a change that does not say what it is",
      (c) => void (find(c, "statusEvents", { proposal_id: "B", event_kind: "goes-with" })["note"] = null),
      /statusEvents\[\d+\]: a change of what it goes with says what it is/,
    ],
  ])("refuses %s", async (_name, change, why) => {
    await refused({ ...tampered(a, change), confirmOpen: true }, why);
  });

  /** Two of B and C's group and `extra` others in it, as an archive. */
  const grouped = async (extra: number) => {
    const ids = Array.from({ length: extra }, (_, i) => `G${i}`);
    expect((await more(ids)).status).toBe(201);
    return { ...tampered(await exported(), (c) => ids.forEach((id) => group(c, id, 1))), confirmOpen: true };
  };

  it("refuses a group of more than twenty", async () => {
    await refused(await grouped(19), /proposals\[\d+\] is in a group of more than 20/);
  });

  it("takes twenty", async () => {
    expect((await restore(await grouped(18))).status).toBe(201);
    expect(groupsIn(await exported())).toHaveLength(20);
  });
});
