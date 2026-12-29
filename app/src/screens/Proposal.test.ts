/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { splitlines } from "../../core/merge/merge";
import { session } from "../../core/session";
import { snapshot } from "../../core/state";
import type { SetSnapshot, Snapshot, SnapProposal } from "../../core/snapshot";
import Proposal from "./Proposal.svelte";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

function page(patch: (set: SetSnapshot) => void, id: string): string {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  const all = JSON.parse(data) as Snapshot;
  const set = all.sets.find((s) => s.id === "birthday-party")!;
  patch(set);
  snapshot.set(all);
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

  it("records agreed wording only once nothing below waits for a vote or a fold", () => {
    const at = (below: Partial<SnapProposal>) =>
      actions((set) => {
        chain(set, "open");
        Object.assign(get(set, "1a"), below);
      }, "1")("Record as agreed wording");
    expect([at({}), at({ locked: true }), at({ locked: true, status: "adopted" })]).toEqual([true, false, false]);
  });

  it("links the wording the vote was opened on only while it is the one being voted on", () => {
    const at = (revision: number) =>
      actions((set) => {
        const considerationHistory = [{ action: "begin", id: "90", boundRev: 3, by: "Chair", date: "2026-11-20" }];
        Object.assign(get(set, "2"), { locked: true, revision, considerationHistory });
      }, "2")("View wording being voted on");
    // A fold since then wrote revision 4, which the page itself shows.
    expect([at(3), at(4)]).toEqual([true, false]);
  });

  it("does not declare a minority report on a proposal another one answers, withdrawn or not", () => {
    const at = (state?: "open" | "withdrawn") =>
      actions((set) => {
        // Decided against, so its own signers could ask for it.
        Object.assign(get(set, "2"), {
          locked: true,
          status: "not-recommended",
          statusHistory: [{ id: "90", status: "not-recommended", by: "Chair", date: "2026-11-20" }],
        });
        if (state) Object.assign(get(set, "3"), { state, minorityReport: { for: "2", declaredAt: "2026-11-20T00:00:00Z", signers: [] } });
      }, "2")("Declare as minority report");
    expect([at(), at("open"), at("withdrawn")]).toEqual([true, false, false]);
  });

  it("withdraws a declaration as its declarer only while alone on it, and as the author when someone else declared it", () => {
    const at = (declaredBy: string, ...signers: string[]) =>
      actions((set) => {
        Object.assign(get(set, "2"), {
          author: "Ada Chair",
          minorityReport: { for: "1", declaredAt: "2026-11-20T00:00:00Z", declaredBy, signers: signers.map((name) => ({ name })) },
        });
      }, "2")("Withdraw the declaration");
    expect([at("Ada Chair", "Ada Chair"), at("Ada Chair", "Ada Chair", "Sam Signer"), at("Dee", "Dee", "Sam Signer")]).toEqual([
      true,
      false,
      true,
    ]);
  });
});
