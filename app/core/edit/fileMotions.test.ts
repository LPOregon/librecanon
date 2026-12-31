import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { session } from "../session";
import { snapshot, writeRecovery } from "../state";
import { fileMotions } from "./fileMotions";
import type { Motion } from "./motions";
import type { Snapshot } from "../snapshot";
import { sha256Hex } from "../hash";

const mocks = vi.hoisted(() => ({ loadVersion: vi.fn(), checkVersion: vi.fn(), refreshSnapshot: vi.fn() }));
vi.mock("../snapshot", async (original) => ({ ...(await original<typeof import("../snapshot")>()), ...mocks }));
vi.mock("../state", async (original) => ({ ...(await original<typeof import("../state")>()), refreshSnapshot: mocks.refreshSnapshot }));

const rowsOf = (): Motion[] =>
  ["first", "second"].map((filingKey) => ({
    filingKey,
    wording: "Wording",
    title: filingKey,
    sections: [],
    blanks: [],
    competing: "",
  }));
const bodyFor = async (row: Motion) => ({ filingKey: row.filingKey, title: row.title });
const reply = (id: string, number: number) => Response.json({ id, number }, { status: 201 });

beforeEach(() => {
  mocks.loadVersion.mockResolvedValue({});
  mocks.checkVersion.mockReturnValue(true);
  mocks.refreshSnapshot.mockResolvedValue({});
  writeRecovery.set(null);
  session.set({ name: "A", roles: {}, admin: true, activityOwner: "a".repeat(64) });
});
afterEach(() => vi.unstubAllGlobals());

it("checkpoints before sending and stops on an interrupted response", async () => {
  const rows = rowsOf();
  const checkpoints: Motion[][] = [];
  const fetch = vi.fn(async () => {
    expect(checkpoints.at(-1)?.[0]?.pendingHash).toMatch(/^[a-f0-9]{64}$/);
    throw new Error("disconnected");
  });
  vi.stubGlobal("fetch", fetch);
  expect(
    await fileMotions(
      rows,
      bodyFor,
      () => true,
      (state) => !!checkpoints.push(structuredClone(state)),
    ),
  ).toMatchObject({ key: "first" });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(rows[0]?.pendingHash).toBeDefined();
  expect(rows[1]?.pendingHash).toBeUndefined();
  expect(writeRecovery.get()).toBe("uncertain");
});

it("keeps the first receipt after the second draft is refused", async () => {
  const rows = rowsOf();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(reply("A", 1))
    .mockResolvedValueOnce(Response.json({ error: "stale-base" }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  expect(
    await fileMotions(
      rows,
      bodyFor,
      () => true,
      () => true,
    ),
  ).toMatchObject({ key: "second" });
  expect(rows[0]?.filed).toEqual({ id: "A", number: 1 });
  expect(rows[1]?.pendingHash).toBeUndefined();
  expect(rows[1]?.wording).toBe("Wording");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("sends nothing when it cannot checkpoint the draft", async () => {
  const rows = rowsOf();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(
    await fileMotions(
      rows,
      bodyFor,
      () => true,
      () => false,
    ),
  ).toMatchObject({ key: "first" });
  expect(rows[0]?.pendingHash).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps the first receipt and stops when its snapshot refresh fails", async () => {
  const rows = rowsOf();
  const fetch = vi.fn().mockResolvedValue(reply("A", 1));
  vi.stubGlobal("fetch", fetch);
  mocks.refreshSnapshot.mockRejectedValueOnce(new Error("offline"));
  expect(
    await fileMotions(
      rows,
      bodyFor,
      () => true,
      () => true,
    ),
  ).toMatchObject({ key: "first", refresh: true });
  expect(rows[0]?.filed).toEqual({ id: "A", number: 1 });
  expect(rows[1]?.filed).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(writeRecovery.get()).toBe("refresh");
});

it("does not send a draft after a target or session change between writes", async () => {
  const rows = rowsOf();
  const fetch = vi.fn().mockResolvedValue(reply("A", 1));
  vi.stubGlobal("fetch", fetch);
  let eligible = true;
  mocks.refreshSnapshot.mockImplementationOnce(async () => {
    eligible = false;
  });
  expect(
    await fileMotions(
      rows,
      bodyFor,
      () => eligible,
      () => true,
    ),
  ).toMatchObject({ key: "second" });
  expect(rows[0]?.filed).toEqual({ id: "A", number: 1 });
  expect(rows[1]?.wording).toBe("Wording");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("sends who could read the site beside the draft, and keeps it out of what the draft is recognised by", async () => {
  const rows = rowsOf().slice(0, 1);
  const hashes: (string | undefined)[] = [];
  const fetch = vi.fn().mockResolvedValue(reply("A", 1));
  vi.stubGlobal("fetch", fetch);
  snapshot.set({ visibility: "private", sets: [] } as unknown as Snapshot);
  await fileMotions(
    rows,
    bodyFor,
    () => true,
    (state) => !!hashes.push(state[0]!.pendingHash),
  );
  snapshot.set(null);
  expect(JSON.parse(String(fetch.mock.calls[0]![1].body))).toEqual({ filingKey: "first", title: "first", expectedVisibility: "private" });
  expect(hashes[0]).toBe(await sha256Hex(JSON.stringify({ filingKey: "first", title: "first" })));
});
