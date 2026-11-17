import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fingerprint, isSafeName, memberLookup, parseMembers } from "./members";

const ID1 = "a".repeat(64);
const ID2 = "b".repeat(64);
const file = (members: string, head = "v: 1\n") => `${head}members:\n${members}`;
const admin = `  - { name: Jane Doe, id: ${ID1}, admin: true, roles: { lpo: chair } }\n`;
const plain = `  - { name: Sam Lee, id: ${ID2}, roles: { lpo: member, other: alternate } }\n`;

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

describe("parseMembers", () => {
  it("reads a valid file", () => {
    expect(parseMembers(file(admin + plain))).toEqual([
      { name: "Jane Doe", id: ID1, admin: true, roles: { lpo: "chair" } },
      { name: "Sam Lee", id: ID2, roles: { lpo: "member", other: "alternate" } },
    ]);
  });
  it("accepts a person with no role in any set", () => {
    expect(parseMembers(file(admin + `  - { name: X, id: ${ID2}, roles: {} }\n`))).toHaveLength(2);
  });
  it.each([
    ["empty file", ""],
    ["not YAML", "v: 1\nmembers: [\n"],
    ["a list at the top", "- a\n"],
    ["no version", "members: []\n"],
    ["a newer version", file(admin, "v: 2\n")],
    ["an unknown top key", file(admin, "v: 1\nextra: 1\n")],
    ["members not a list", "v: 1\nmembers: {}\n"],
    ["no members at all (no admin)", "v: 1\nmembers: []\n"],
    ["no admin", file(plain)],
    ["admin: false only", file(`  - { name: A, id: ${ID1}, admin: false, roles: {} }\n`)],
    ["admin not a boolean", file(admin + `  - { name: B, id: ${ID2}, admin: "yes", roles: {} }\n`)],
    ["an entry that is not a mapping", file(admin + "  - plain\n")],
    ["an unknown entry key", file(admin + `  - { name: B, id: ${ID2}, email: a@b.c, roles: {} }\n`)],
    ["a name with markup", file(admin + `  - { name: "<b>B</b>", id: ${ID2}, roles: {} }\n`)],
    ["a name with a line break", file(admin + `  - { name: "B\\n-->", id: ${ID2}, roles: {} }\n`)],
    ["no name", file(admin + `  - { id: ${ID2}, roles: {} }\n`)],
    ["a short id", file(admin + "  - { name: B, id: abc, roles: {} }\n")],
    ["an upper-case id", file(admin + `  - { name: B, id: ${"A".repeat(64)}, roles: {} }\n`)],
    ["a repeated id", file(admin + `  - { name: B, id: ${ID1}, roles: {} }\n`)],
    ["roles missing", file(admin + `  - { name: B, id: ${ID2} }\n`)],
    ["an unknown role", file(admin + `  - { name: B, id: ${ID2}, roles: { lpo: reader } }\n`)],
    ["a bad set id", file(admin + `  - { name: B, id: ${ID2}, roles: { "Not A Set": member } }\n`)],
    ["a repeated YAML key", file(`  - { name: A, id: ${ID1}, admin: true, roles: { lpo: chair, lpo: member } }\n`)],
  ])("refuses %s", (_what, text) => {
    expect(() => parseMembers(text)).toThrow(/members\.yml/);
  });
});

describe("memberLookup", () => {
  it("finds a member by email in any case, and reads the file on every call", async () => {
    const hash = await fingerprint("jane@example.org", "k1");
    let reads = 0;
    let text = file(`  - { name: Jane Doe, id: ${hash}, admin: true, roles: { lpo: chair } }\n`);
    const find = memberLookup(async () => { reads += 1; return text; }, "k1");
    expect(await find("Jane@Example.org")).toMatchObject({ name: "Jane Doe", roles: { lpo: "chair" } });
    expect(await find("other@example.org")).toBeUndefined();
    text = file(`  - { name: Jane Doe, id: ${hash}, admin: true, roles: { lpo: member } }\n`);
    expect((await find("jane@example.org"))?.roles).toEqual({ lpo: "member" }); // a changed role applies at once
    expect(reads).toBe(3);
  });
  it("fails closed on a bad or missing file, and a different key finds nobody", async () => {
    await expect(memberLookup(async () => "nonsense", "k1")("a@b.c")).rejects.toThrow();
    await expect(memberLookup(async () => { throw new Error("no file"); }, "k1")("a@b.c")).rejects.toThrow();
    const hash = await fingerprint("jane@example.org", "k1");
    const find = memberLookup(async () => file(`  - { name: J, id: ${hash}, admin: true, roles: {} }\n`), "k2");
    expect(await find("jane@example.org")).toBeUndefined();
  });
});

describe("isSafeName", () => {
  it("accepts an ordinary name", () => expect(isSafeName("Pat O'Neil-Smith")).toBe(true));
  it("refuses markup, control characters, line and paragraph separators, edge spaces, and bad lengths", () => {
    for (const bad of ["<b>x", "x>y", "a\nb", "a\u0000b", "a\u2028b", "a\u2029b", " Pat", "Pat ", "", "x".repeat(101), 5, null]) expect(isSafeName(bad), String(bad)).toBe(false);
    expect(isSafeName("x".repeat(100))).toBe(true);
  });
});
