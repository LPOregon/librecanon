import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ROLES, ROLE_WORDS, fingerprint, isSafeName } from "./members";

describe("fingerprint", () => {
  it("is HMAC-SHA-256 of the lower-cased email", async () => {
    const expected = createHmac("sha256", "k1").update("jane@example.org").digest("hex");
    expect(await fingerprint("jane@example.org", "k1")).toBe(expected);
  });
  it("matches in any letter case and ignores surrounding space; another key does not", async () => {
    const a = await fingerprint("jane@example.org", "k1");
    expect(await fingerprint("  Jane@Example.ORG ", "k1")).toBe(a);
    expect(await fingerprint("jane@example.org", "k2")).not.toBe(a);
    expect(await fingerprint("jane2@example.org", "k1")).not.toBe(a);
  });
  it("refuses an empty key", async () => {
    await expect(fingerprint("jane@example.org", "")).rejects.toThrow();
  });
});

describe("isSafeName", () => {
  it("accepts an ordinary name", () => expect(isSafeName("Pat O'Neil-Smith")).toBe(true));
  it("refuses markup, control characters, line and paragraph separators, edge spaces, and bad lengths", () => {
    for (const bad of ["<b>x", "x>y", "a\nb", "a\u0000b", "a\u2028b", "a\u2029b", " Pat", "Pat ", "", "x".repeat(101), 5, null])
      expect(isSafeName(bad), String(bad)).toBe(false);
    expect(isSafeName("x".repeat(100))).toBe(true);
  });
});

describe("ROLE_WORDS", () => {
  it("names every role in words, never as its bare token", () => {
    for (const role of ROLES) {
      expect(ROLE_WORDS[role].label.toLowerCase()).not.toBe("nonvoting");
      expect(ROLE_WORDS[role].permits.length).toBeGreaterThan(5);
    }
    expect(Object.keys(ROLE_WORDS).sort()).toEqual([...ROLES].sort());
  });
});
