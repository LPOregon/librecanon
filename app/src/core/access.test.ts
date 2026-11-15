import { describe, expect, it, beforeEach } from "vitest";
import { accessChanged, forgetAccess, getAccess, joinWithToken, loadAccess, saveAccess, discardOn401 } from "./access";
import { resetInstanceRepo, setInstanceRepo } from "./api";

beforeEach(() => {
  resetInstanceRepo();
  forgetAccess("lpo");
});

describe("token storage", () => {
  it("Leave clears remembered and memory credentials", async () => {
    saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, true);
    expect(getAccess("lpo")?.name()).toBe("Jane");
    forgetAccess("lpo");
    expect(getAccess("lpo")).toBeNull();
    saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, false);
    forgetAccess("lpo");
    expect(loadAccess("lpo")).toBeNull();
  });

  it("discards credentials on a 401", () => {
    saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, false);
    expect(discardOn401("lpo", 401)).toBe(true);
    expect(getAccess("lpo")).toBeNull();
  });

  it("joinWithToken validates push permission and stores the token", async () => {
    setInstanceRepo("o", "r");
    try {
      const fetchImpl = (async () =>
        ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ permissions: { push: true } }) }) as unknown as Response) as typeof fetch;
      await joinWithToken("lpo", "Jane", "tok", false, fetchImpl);
      expect(getAccess("lpo")?.name()).toBe("Jane");
      expect(loadAccess("lpo")).toMatchObject({ mode: "personal-token" });
      forgetAccess("lpo");
    } finally {
      resetInstanceRepo();
    }
  });

  it("joinWithToken rejects without push permission", async () => {
    setInstanceRepo("o", "r");
    try {
      const fetchImpl = (async () =>
        ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ permissions: { push: false } }) }) as unknown as Response) as typeof fetch;
      await expect(joinWithToken("lpo", "Jane", "tok", false, fetchImpl)).rejects.toThrow(/rejected/);
    } finally {
      resetInstanceRepo();
    }
  });
});

it("notifies consumers when credentials change or a 401 discards them", () => {
  const start = accessChanged.get();
  saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, false);
  expect(accessChanged.get()).toBe(start + 1);
  discardOn401("lpo", 403);
  expect(accessChanged.get()).toBe(start + 1);
  discardOn401("lpo", 401);
  expect(accessChanged.get()).toBe(start + 2);
  forgetAccess("lpo");
  expect(accessChanged.get()).toBe(start + 3);
});
