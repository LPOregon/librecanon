import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ROLES, ROLE_WORDS, fingerprint, foldAddress, isNewName, isStoredName } from "./members";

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
  it("lower-cases A to Z in an address of ASCII characters, as String.toLowerCase does", async () => {
    const printable = String.fromCharCode(...Array.from({ length: 95 }, (_, i) => i + 32));
    for (const email of [
      "jane@example.org",
      "Jane.Doe+Tag@Example.ORG",
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ@EXAMPLE.ORG",
      "o'neil_{x}|~`^@sub.example.co.uk",
      "\t 42-Z@EXAMPLE.org \r\n",
      `${printable}@Example.org`,
    ]) {
      expect(foldAddress(email)).toBe(email.trim().toLowerCase());
      expect(await fingerprint(email, "k1")).toBe(createHmac("sha256", "k1").update(email.trim().toLowerCase()).digest("hex"));
    }
  });
  it("keeps every letter outside A to Z as it is, so another address is another fingerprint", async () => {
    for (const [other, ascii] of [
      ["\u212Aim@example.org", "kim@example.org"], // the Kelvin sign
      ["kim@example.org".replace("k", "\uFF2B"), "\uFF4Bim@example.org"], // full-width K and k
      ["\u0130da@example.org", "i\u0307da@example.org"], // dotted capital I
      ["\u00C9va@example.org", "\u00E9va@example.org"], // E and e with an acute accent
    ] as const) {
      expect(foldAddress(other)).toBe(other);
      expect(await fingerprint(other, "k1")).not.toBe(await fingerprint(ascii, "k1"));
    }
  });
  it("refuses an empty key", async () => {
    await expect(fingerprint("jane@example.org", "")).rejects.toThrow();
  });
});

describe("isStoredName", () => {
  it("accepts an ordinary name", () => expect(isStoredName("Pat O'Neil-Smith")).toBe(true));
  it("refuses markup, control characters, line and paragraph separators, edge spaces, and bad lengths", () => {
    for (const bad of ["<b>x", "x>y", "a\nb", "a\u0000b", "a\u2028b", "a\u2029b", " Pat", "Pat ", "", "x".repeat(101), 5, null])
      expect(isStoredName(bad), String(bad)).toBe(false);
    expect(isStoredName("x".repeat(100))).toBe(true);
  });
  it("refuses an email address as a new name only, and accepts a name that only holds an @", () => {
    for (const bad of ["a@b.org", "Pat.Member+x@mail.example.org"]) expect([isNewName(bad), isStoredName(bad)], bad).toEqual([false, true]);
    for (const good of ["Ana @ HQ", "Ana@HQ", "@ana", "Pat (pat@example.org)", "J. Q. Public"]) expect(isNewName(good), good).toBe(true);
    expect(isNewName("Pat\nMember")).toBe(false);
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
