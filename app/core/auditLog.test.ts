import { describe, expect, it } from "vitest";
import { AUDIT_ACTIONS, MAX_DETAIL, detailWords, listed, type AuditAction } from "./auditLog";
import { loadAdminLog } from "./client";

const title = (doc: string) => (doc === "bylaws" ? "Bylaws" : undefined);
const words = (action: AuditAction, detail: string) => detailWords(action, detail, title);

describe("detailWords", () => {
  it.each<[AuditAction, string, string]>([
    ["add", "role nonvoting, admin, founding", "Non-voting, admin, may import a set"],
    ["remove", "role chair", "Chair"],
    ["remove", "whole instance", "from the whole site"],
    ["remove", "role member, whole instance", "Member, from the whole site"],
    ["clear-set", "2 roles", "2 roles"],
    ["new-term", "2027 to 2029", "2027 to 2029"],
    ["new-term", "2027 to 2029, convention, committee_rules", "2027 to 2029, adopting meeting, committee rules"],
    ["set-role", "member to alternate", "Member to Alternate"],
    ["set-role", "first role member", "first role: Member"],
    ["set-admin", "on", "on"],
    ["rename", "to Lee Member", "to Lee Member"],
    ["settings", "visibility private to public, easterEggs", "visibility private to public, Easter eggs"],
    ["committee-settings", "convention, committee_rules", "adopting meeting, committee rules"],
    ["review-settings", "enabled on, personHourlyLimit, third-party consent", "turned on, hourly limit per person, third-party consent"],
    ["review-settings", "enabled off", "turned off"],
    ["settings", "visibility redacted to private, machine review off", "visibility redacted to private, machine review off"],
    ["import-set", "founding chair, bylaws, platform, and 3 more", "became its chair, Bylaws, platform, and 3 more"],
    ["import-set", "config, the configuration", "config, configuration"],
    ["import-set", "no change", "nothing changed"],
    ["import-document", "bylaws", "Bylaws"],
  ])("%s %s reads %s", (action, detail, expected) => expect(words(action, detail)).toBe(expected));

  it("says which backup a restore brought back, by its date", () => {
    expect(words("restore", "2026-11-17T09:00:00Z")).toMatch(/^backup of 17 Nov 2026, \d{2}:\d{2}$/);
  });

  it("has words for every action", () => {
    for (const action of Object.keys(AUDIT_ACTIONS) as AuditAction[]) expect(words(action, "x")).toBeTruthy();
  });
});

describe("listed", () => {
  it("joins what fits, and counts the rest without cutting a name", () => {
    expect(listed(["a", "b"])).toBe("a, b");
    const parts = ["founding chair", ...Array.from({ length: 20 }, (_, i) => `document-number-${i}`.padEnd(40, "x"))];
    const out = listed(parts);
    expect(out.length).toBeLessThanOrEqual(MAX_DETAIL);
    const shown = out.split(", ");
    expect(shown.slice(0, -1)).toEqual(parts.slice(0, shown.length - 1));
    expect(shown.at(-1)).toBe(`and ${parts.length - shown.length + 1} more`);
    const long = "x".repeat(MAX_DETAIL - 5);
    expect(listed([long, "convention"])).toBe(long);
  });
});

describe("loadAdminLog", () => {
  const answer = (status: number, body = "", type = "application/json") => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      return new Response(body, { status, headers: { "content-type": type } });
    }) as typeof fetch;
    return { asked, fetchImpl };
  };

  it("asks for the newest rows, or those before one", async () => {
    const { asked, fetchImpl } = answer(200, '{"rows":[],"more":false}');
    expect(await loadAdminLog(null, fetchImpl)).toEqual({ rows: [], more: false });
    await loadAdminLog("abc", fetchImpl);
    expect(asked).toEqual(["/api/admin/log", "/api/admin/log?before=abc"]);
  });

  it("gives nothing to a caller who is signed out or no admin, and throws when there is no answer to believe", async () => {
    for (const status of [401, 403]) expect(await loadAdminLog(null, answer(status).fetchImpl)).toBeNull();
    for (const bad of [answer(503), answer(200, "<html>", "text/html"), answer(200, '{"rows":1}')])
      await expect(loadAdminLog(null, bad.fetchImpl)).rejects.toThrow("admin log");
  });
});
