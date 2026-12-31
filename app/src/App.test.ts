/// <reference path="./vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Snapshot } from "../core/snapshot";
import { notOnList, notOnListAddress, refusalAsked, session } from "../core/session";
import { accessRefused, remembered, route, snapshot } from "../core/state";
import App from "./App.svelte";
import { withoutComments, withoutTags } from "../test/html";

const data = readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8");

// Off the Proposals screen nothing has cleaned the remembered selection, so the badge filters it itself (crawl rule 14 cannot see this).
it("leaves a closed, a withdrawn and an unknown proposal out of the nav's Combined count", () => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const record = JSON.parse(data) as Snapshot;
  const set = record.sets.find((s) => s.id === "birthday-party")!;
  set.proposals.find((p) => p.id === "1")!.state = "closed";
  set.proposals.find((p) => p.id === "2")!.state = "withdrawn";
  snapshot.set(record);
  route.set({ kind: "reports", set: set.id });
  remembered.set({ [set.id]: { ids: ["1", "2", "4.2", "gone-from-this-term"], blanks: {} } });
  const html = withoutComments(render(App).body);
  expect(html).toMatch(/Combined\s*<span class="count[^"]*">1<\/span>/);
});

const text = (html: string) => withoutTags(html, " ").replace(/\s+/g, " ");

describe("what the page says about who is signed in", () => {
  const record = JSON.parse(data) as Snapshot;
  beforeEach(() => {
    vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
    route.set({ kind: "reports", set: "birthday-party" });
    snapshot.set(null);
    session.set(null);
    notOnList.set(false);
    notOnListAddress.set(undefined);
    accessRefused.set(false);
  });

  it("names the role beside the initials, and nothing for someone with no role in the set", () => {
    snapshot.set(record);
    session.set({ name: "Sam Weiss", admin: false, roles: { "birthday-party": "alternate" } });
    expect(text(render(App).body)).toMatch(/SW · Alternate/);
    session.set({ name: "Sam Weiss", admin: false, roles: {} });
    expect(text(render(App).body)).not.toMatch(/SW ·/);
  });

  it("tells a person off a private site's list which address is signed in, with Sign out and no Sign in", () => {
    accessRefused.set(true);
    notOnList.set(true);
    notOnListAddress.set("joel@example.org");
    const shown = text(render(App).body);
    expect(shown).toContain(
      "You are signed in as joel@example.org. That address is not on this site’s list. If you were on it before, the chair or an admin may have taken you off. Proposal drafts and comments you typed while signed in are kept on this device, unless you signed out. Sign out to try another address.",
    );
    expect(shown).not.toMatch(/Sign in|cannot read/);
  });

  it("lets a person off an open site's list read as a visitor, with their address and Sign out", () => {
    snapshot.set(record);
    notOnList.set(true);
    notOnListAddress.set("joel@example.org");
    const shown = text(render(App).body);
    expect(shown).toContain("Signed in as joel@example.org, which is not on this site’s list. Sign out");
    expect(shown).not.toContain("Sign in ");
  });

  it("says a refused record cannot be read right now, once it knows no better reason", () => {
    accessRefused.set(true);
    expect(text(render(App).body)).not.toContain("cannot read");
    refusalAsked.set(true);
    expect(text(render(App).body)).toContain(
      "You cannot read this committee’s record right now. The list of people may be changing, or your sign-in ran out. Try again Sign in",
    );
  });
});
