/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { splitlines } from "../../core/merge/merge";
import { session } from "../../core/session";
import type { SetSnapshot, Snapshot } from "../../core/snapshot";
import Proposal from "./Proposal.svelte";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

function page(patch: (set: SetSnapshot) => void, id: string): string {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  const set = (JSON.parse(data) as Snapshot).sets.find((s) => s.id === "birthday-party")!;
  patch(set);
  return render(Proposal, { props: { set, id } }).body.replace(/<!--.*?-->/g, "");
}

const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

it("says what a conflicting proposal does here, and links to that proposal", () => {
  const html = page((set) => {
    const at = splitlines(set.documents[0]!.base.text).findIndex((l) => l.startsWith("This body is called"));
    const bylaws = set.documents[0]!.id;
    const edit = (id: string, lines: string[]) =>
      (set.proposals.find((p) => p.id === id)!.edits = { [bylaws]: [[at, at + 1, lines]] } as never);
    edit("2", ["This body is called the Council."]);
    edit("3", []);
  }, "2");
  expect(text(html)).toMatch(/Conflicts with #3 , which strikes this paragraph\./);
  expect(html).toContain('href="#/birthday-party/p/3"');
  expect(html).not.toContain("combine?sel=2,3");
});

it("shows each competing version's wording under this one's, by that one name", () => {
  const html = page(() => {}, "4.0");
  expect(html).not.toMatch(/Alternatives|alternative:/);
  const section = /<h2[^>]*>Competing versions<\/h2>[^]*?<\/section>/.exec(html)?.[0] ?? "";
  expect(section).toContain('href="#/birthday-party/p/4.1"');
  expect(section).toContain('class="doc');
});

it("says what a report that asks for no change asks, in place of wording", () => {
  const html = page((set) => {
    const p = set.proposals.find((x) => x.id === "2")!;
    p.edits = {};
    p.minorityReport = { for: "1", declaredAt: "2026-11-20T00:00:00Z", signers: [{ name: "Ada Signer" }] };
  }, "2");
  expect(text(html)).toContain("The signers ask that the text stay as it is.");
  expect(html).not.toContain('name="wording-view"');
  expect(html).not.toContain('class="doc');
});

it("names what a withdrawn proposal was replaced by, and where that one stands", () => {
  const html = page((set) => {
    const p = set.proposals.find((x) => x.id === "2")!;
    p.state = "withdrawn";
    p.stateHistory = [{ id: "90", event: "withdraw", by: "Chair", date: "2026-11-20", note: "Merged; replaced by #3" }];
    set.proposals.find((x) => x.id === "3")!.state = "withdrawn";
  }, "2");
  expect(text(html)).toMatch(/Withdrawn\. Replaced by #3/);
  expect(text(html)).toContain("(withdrawn since)");
});

describe("what the page offers under a proposal that is not open, or with a vote open below", () => {
  const actions = (patch: (set: SetSnapshot) => void, id: string) => {
    session.set({ name: "Ada Chair", roles: { "birthday-party": "chair" } } as never);
    const html = page(patch, id);
    session.set(null);
    return (label: string) => new RegExp(`>\\s*${label}\\s*<`).test(html);
  };
  const get = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id)!;
  const chain = (set: SetSnapshot, above: "open" | "withdrawn") => {
    Object.assign(get(set, "1a"), { parentId: "1", depth: 1 });
    get(set, "1").state = above;
  };

  it("restores only under an open proposal", () => {
    const at = (above: "open" | "withdrawn") =>
      actions((set) => {
        chain(set, above);
        Object.assign(get(set, "1a"), { state: "withdrawn", cycle: set.config.cycle });
      }, "1a")("Restore");
    expect([at("open"), at("withdrawn")]).toEqual([true, false]);
  });

  it("does not withdraw while an amendment below has its vote open", () => {
    const at = (locked: boolean) =>
      actions((set) => {
        chain(set, "open");
        get(set, "1a").locked = locked;
      }, "1")("Withdraw");
    expect([at(false), at(true)]).toEqual([true, false]);
  });

  it("does not update under a grandparent that is not open", () => {
    const at = (above: "open" | "withdrawn") =>
      actions((set) => {
        chain(set, above);
        Object.assign(get(set, "1b"), { parentId: "1a", depth: 2, behind: { onto: "1a", result: "rebased" } });
      }, "1b")("Update to the current text");
    expect([at("open"), at("withdrawn")]).toEqual([true, false]);
  });
});
