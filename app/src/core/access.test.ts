import { beforeEach, describe, expect, it } from "vitest";
import {
  checkGeneration,
  checkGenerations,
  ctFingerprint,
  decryptAccess,
  expiryState,
  forgetAccess,
  getAccess,
  joinWithPassphrase,
  loadAccess,
  loadAccessFile,
  saveAccess,
  type AccessFile,
} from "./access";
import { resetInstanceRepo, setInstanceRepo } from "./api";
beforeEach(() => {
  resetInstanceRepo();
  forgetAccess("lpo");
});

// Golden vector from tools/make_access.py:
//   --token ghp_test --passphrase "correct horse battery staple extra"
//   --salt-hex 000102030405060708090a0b0c0d0e0f --iv-hex 000102030405060708090a0b
const GOLDEN: AccessFile = {
  v: 1,
  kdf: "PBKDF2-SHA256",
  iter: 600000,
  salt: "AAECAwQFBgcICQoLDA0ODw==",
  iv: "AAECAwQFBgcICQoL",
  ct: "LbttTa0Iavu34A7NsAAUuz7hiT+BhnZ3",
  cycle: "2027",
  expires: "2027-04-30",
};

// Far-future date for credentials that must not expire mid-test.
const FUTURE = "2099-12-31";

describe("decryptAccess", () => {
  it("decrypts the golden vector", async () => {
    await expect(decryptAccess("correct horse battery staple extra", GOLDEN)).resolves.toBe("ghp_test");
  });

  it("rejects a wrong passphrase", async () => {
    await expect(decryptAccess("wrong horse battery staple extra", GOLDEN)).rejects.toThrow();
  });

  it("refuses unexpected file params", async () => {
    await expect(decryptAccess("correct horse battery staple extra", { ...GOLDEN, iter: 1000 })).rejects.toThrow(
      "unsupported",
    );
  });
});

describe("expiryState", () => {
  it("is ok well before expiry", () => {
    expect(expiryState("2027-04-30", Date.parse("2027-01-01T00:00:00Z"))).toBe("ok");
  });

  it("warns 10 days before expiry", () => {
    expect(expiryState("2027-04-30", Date.parse("2027-04-20T00:00:00Z"))).toBe("warn");
  });

  it("is expired after the date", () => {
    expect(expiryState("2027-04-30", Date.parse("2027-05-01T00:00:00Z"))).toBe("expired");
  });
});

describe("ctFingerprint", () => {
  it("is a stable 64-hex sha256 that changes with ct", async () => {
    const a = await ctFingerprint(GOLDEN.ct);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await ctFingerprint(GOLDEN.ct)).toBe(a);
    expect(await ctFingerprint("AAAA")).not.toBe(a);
  });
});

describe("review fixes", () => {
  it("tolerates an absent file version as 1", async () => {
    const { v: _dropped, ...unversioned } = GOLDEN;
    await expect(decryptAccess("correct horse battery staple extra", unversioned)).resolves.toBe("ghp_test");
  });

  it("Leave clears remembered and memory credentials", async () => {
    saveAccess("lpo", { mode: "passphrase", name: "Jane", token: "t", fp: await ctFingerprint(GOLDEN.ct), expires: FUTURE }, true);
    expect(getAccess("lpo")?.name()).toBe("Jane");
    forgetAccess("lpo");
    expect(getAccess("lpo")).toBeNull();
    // Memory-only (remember off) clears too.
    saveAccess("lpo", { mode: "passphrase", name: "Jane", token: "t", fp: "x", expires: FUTURE }, false);
    forgetAccess("lpo");
    expect(loadAccess("lpo")).toBeNull();
  });

  it("refuses cached credentials past expiry", async () => {
    saveAccess("lpo", { mode: "passphrase", name: "Jane", token: "t", fp: "x", expires: "2020-01-01" }, false);
    expect(loadAccess("lpo")).toBeNull();
    expect(getAccess("lpo")).toBeNull();
  });

  it("checkGeneration fails closed on an expired file", async () => {
    setInstanceRepo("o", "r");
    try {
      saveAccess("lpo", { mode: "passphrase", name: "Jane", token: "t", fp: await ctFingerprint(GOLDEN.ct), expires: "2099-12-31" }, false);
      const fetchImpl = (async () => ({ ok: true, status: 200, headers: new Headers(), json: async () => ({ content: btoa(JSON.stringify({ ...GOLDEN, expires: "2020-01-01" })) }) }) as unknown as Response) as typeof fetch;
      await expect(checkGeneration("lpo", fetchImpl)).resolves.toBe(false);
      expect(getAccess("lpo")).toBeNull();
    } finally {
      resetInstanceRepo();
    }
  });

  it("joinWithPassphrase fetches the access file once", async () => {
    setInstanceRepo("o", "r");
    try {
      let accessFetches = 0;
      const fetchImpl = (async (url: unknown) => {
        const u = String(url);
        if (u.includes("/contents/access/")) {
          accessFetches += 1;
          return { ok: true, status: 200, headers: new Headers(), json: async () => ({ content: btoa(JSON.stringify(GOLDEN)) }) } as unknown as Response;
        }
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({ permissions: { push: true } }) } as unknown as Response;
      }) as typeof fetch;
      await joinWithPassphrase("lpo", "Jane", "correct horse battery staple extra", false, fetchImpl);
      expect(accessFetches).toBe(1);
      expect(getAccess("lpo")?.name()).toBe("Jane");
      expect(loadAccess("lpo")).toMatchObject({ expires: GOLDEN.expires });
      forgetAccess("lpo");
    } finally {
      resetInstanceRepo();
    }
  });

  it("missing access file says no committee is active (SPEC §11)", async () => {
    setInstanceRepo("o", "r");
    try {
      const fetchImpl = (async () => ({ ok: false, status: 404, headers: new Headers(), json: async () => ({}) }) as unknown as Response) as typeof fetch;
      await expect(loadAccessFile("lpo", fetchImpl)).rejects.toThrow("No committee is active.");
    } finally {
      resetInstanceRepo();
    }
  });

});
