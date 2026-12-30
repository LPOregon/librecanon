import { describe, expect, it } from "vitest";
import { fingerprint } from "./members";
import { memberSql } from "./memberSql";

const KEY = "a-long-enough-fingerprint-key";
const base = { email: "Pat@Example.org", name: "Pat Member", key: KEY, now: "2026-11-17T00:00:00Z" };

describe("memberSql", () => {
  it("fingerprints the lower-cased email under the key, and puts only the fingerprint in the SQL", async () => {
    const out = await memberSql({ ...base, admin: true, roles: { "birthday-party": "chair" } });
    expect(out.fingerprint).toBe(await fingerprint("pat@example.org", KEY));
    expect(out.sql).not.toMatch(/example\.org/i);
    expect(out.sql).not.toContain(KEY);
    expect(out.sql).toContain(out.fingerprint);
  });

  it("lower-cases A to Z only, as the Worker's lookup does", async () => {
    const { fingerprint: print } = await memberSql({ ...base, email: "\u212Aim@Example.org", admin: true });
    expect(print).toBe(await fingerprint("\u212Aim@example.org", KEY));
    expect(print).not.toBe(await fingerprint("kim@example.org", KEY));
  });

  it("writes the member and one role row per set, as upserts so running it twice is safe", async () => {
    const { sql } = await memberSql({ ...base, admin: true, roles: { "birthday-party": "chair", "lp-national": "member" } });
    const lines = sql.trim().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(
      /^INSERT INTO members .* VALUES \('[0-9a-f]{64}', 'Pat Member', 1, '2026-11-17T00:00:00Z'\) ON CONFLICT \(fingerprint\) DO UPDATE/,
    );
    expect(lines[1]).toContain("'birthday-party', 'chair'");
    expect(lines[2]).toContain("'lp-national', 'member'");
  });

  it("is not an admin unless asked", async () => {
    expect((await memberSql({ ...base, roles: { "birthday-party": "member" } })).sql).toContain("'Pat Member', 0,");
  });

  it("escapes single quotes in a name", async () => {
    expect((await memberSql({ ...base, name: "Pat O'Neil", admin: true })).sql).toContain("'Pat O''Neil'");
  });

  it.each([
    ["a short key", { key: "short" }, /key must be at least/],
    ["a bad email", { email: "not-an-email" }, /email address is not valid/],
    ["a name with markup", { name: "<b>Pat</b>" }, /name must be/],
    ["a name with a line break", { name: "Pat\nMember" }, /name must be/],
    ["an empty name", { name: "" }, /name must be/],
    ["an email address as the name", { name: "pat@example.org" }, /name must be .* not an email address/],
    ["a bad set id", { admin: true, roles: { "BIRTHDAY-PARTY": "chair" } }, /not a valid set id/],
    ["an unknown role", { admin: true, roles: { "birthday-party": "reader" } }, /not a role/],
    ["no admin flag and no role", {}, /--admin or at least one --role/],
  ])("refuses %s, without repeating the email or key", async (_label, over, message) => {
    const err = await memberSql({ ...base, ...over }).then(
      () => null,
      (e: Error) => e,
    );
    expect(err?.message).toMatch(message);
    expect(err?.message).not.toContain(KEY);
    expect(err?.message).not.toMatch(/example\.org/i);
  });
});
