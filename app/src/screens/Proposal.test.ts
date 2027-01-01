/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { render } from "svelte/server";
import { splitlines } from "../../core/merge/merge";
import { session } from "../../core/session";
import { snapshot } from "../../core/state";
import type { SetSnapshot, Snapshot, SnapProposal } from "../../core/snapshot";
import Proposal from "./Proposal.svelte";
import { withoutComments, withoutTags } from "../../test/html";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

function page(patch: (set: SetSnapshot) => void, id: string): string {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  const all = JSON.parse(data) as Snapshot;
  const set = all.sets.find((s) => s.id === "birthday-party")!;
  patch(set);
  snapshot.set(all);
  return withoutComments(render(Proposal, { props: { set, id } }).body);
}

const text = (html: string) => withoutTags(html, " ").replace(/\s+/g, " ");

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

describe("how a settled or superseded proposal reads (SPEC §5, §19)", () => {
  const get = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id)!;
  const as = (who: object | null, patch: (set: SetSnapshot) => void, id: string) => {
    session.set(who as never);
    const html = page(patch, id);
    session.set(null);
    return html;
  };
  const CHAIR = { name: "Ada Chair", roles: { "birthday-party": "chair" } };
  const button = (html: string, label: string) => new RegExp(`<button[^>]*>\\s*${label}\\s*</button>`).test(html);
  /** 1a amends 1, whose author has taken its words in. */
  const taken = (set: SetSnapshot) => {
    const parent = get(set, "1");
    Object.assign(get(set, "1a"), { parentId: "1", depth: 1, edits: parent.edits, blanks: parent.blanks });
  };

  it("says an amendment's words are in what it amends, on its page and in the list there, and offers no Accept", () => {
    const own = text(as(null, taken, "1a"));
    expect(own).toContain("In #1");
    expect(own).toContain("#1 now has this wording. Nothing is left to decide.");
    expect(own).not.toMatch(/Its author can still change it|can withdraw it/);
    const above = text(
      as(
        {
          name: get(
            JSON.parse(data).sets.find((x: SetSnapshot) => x.id === "birthday-party"),
            "1",
          ).author,
          roles: { "birthday-party": "member" },
        },
        taken,
        "1",
      ),
    );
    expect(above).toMatch(/Amendments \(1\).*In #1/);
    expect(above).not.toContain("Accept into #1");
  });

  const CLOSED = (note?: string) => (set: SetSnapshot) =>
    Object.assign(get(set, "2"), {
      state: "closed",
      status: "recommended",
      locked: true,
      statusHistory: [{ id: "80", status: "recommended", date: "2026-12-01", tally: { yes: 8, no: 0, abstain: 0 } }],
      stateHistory: [{ id: "90", event: "cycle-closed", by: "Marta", date: "2026-12-31", ...(note && { note }) }],
    });
  it("shows a closed proposal's outcome as its chip and the committee's decision as a plain line", () => {
    const html = as(null, CLOSED("Failed"), "2");
    expect(html).toMatch(/<span class="chip[^"]*">Failed<\/span>/);
    expect(text(html)).toContain("Committee: Recommended · 8 yes, 0 no, 0 abstain");
    expect(html).not.toMatch(/class="chip is-gold/);
    expect(text(html)).not.toContain("The status above is");
  });

  it("offers an admin the outcome, to add or to correct, and nobody else", () => {
    const ADMIN = { ...CHAIR, admin: true };
    expect(button(as(ADMIN, CLOSED(), "2"), "Add outcome")).toBe(true);
    expect(button(as(ADMIN, CLOSED("Failed"), "2"), "Correct outcome")).toBe(true);
    expect(button(as({ name: "Out", admin: true, roles: {} }, CLOSED(), "2"), "Add outcome")).toBe(true);
    expect(button(as(CHAIR, CLOSED(), "2"), "Add outcome")).toBe(false);
  });

  it("tells a corrected outcome in History with the new words under it", () => {
    const html = as(
      null,
      (set) => {
        CLOSED("Failed")(set);
        get(set, "2").stateHistory.push({
          id: "91",
          event: "outcome",
          closes: "90",
          by: "Marta",
          date: "2028-01-03",
          note: "Adopted as recommended",
        });
      },
      "2",
    );
    expect(text(html)).toMatch(/Outcome corrected by Marta, 3 Jan 2028: was “Failed”\. Adopted as recommended/);
  });

  it("offers the chair the title of a decided proposal, not while its vote is open, and members never", () => {
    const decided = (set: SetSnapshot) =>
      Object.assign(get(set, "2"), {
        status: "recommended",
        locked: true,
        statusHistory: [{ id: "80", status: "recommended", date: "2026-12-01" }],
      });
    expect(button(as(CHAIR, decided, "2"), "Change title")).toBe(true);
    expect(
      button(
        as(CHAIR, (set) => Object.assign(get(set, "2"), { locked: true }), "2"),
        "Change title",
      ),
    ).toBe(false);
    expect(button(as({ ...CHAIR, roles: { "birthday-party": "member" } }, decided, "2"), "Change title")).toBe(false);
  });

  it("ends the decision line with the way to answer it, and shows the decided wording once, under History", () => {
    const html = as(
      { ...CHAIR, roles: { "birthday-party": "member" } },
      (set) =>
        Object.assign(get(set, "2"), {
          status: "recommended",
          locked: true,
          statusHistory: [
            {
              id: "80",
              status: "recommended",
              date: "2026-12-01",
              boundRev: 1,
              wording: { boundRev: 1, baseShas: {}, blanks: {}, edits: "current" },
            },
          ],
        }),
      "2",
    );
    expect(/<p class="stage[^"]*">[^]*?<\/p>/.exec(html)![0]).toContain("Write a minority report");
    expect(html.match(/View decided wording/g)).toHaveLength(1);
  });

  it("offers the author Edit in view and Amend under More; anyone else Amend in view", () => {
    const author = get(
      JSON.parse(data).sets.find((x: SetSnapshot) => x.id === "birthday-party"),
      "2",
    ).author;
    const rail = (who: object) => /<div class="actions[^"]*">([^]*?)popovertarget="proposal-more"/.exec(as(who, () => {}, "2"))![1]!;
    const own = rail({ name: author, roles: { "birthday-party": "member" } });
    expect([button(own, "Edit"), button(own, "Amend")]).toEqual([true, false]);
    expect(own.indexOf("Comment")).toBeLessThan(own.indexOf("Edit"));
    expect(button(rail({ name: "Someone", roles: { "birthday-party": "member" } }), "Amend")).toBe(true);
  });

  it("offers the chair to start the meeting on an item still to decide", () => {
    const chair = { ...CHAIR, activityOwner: "o" };
    expect(
      button(
        as(chair, () => {}, "2"),
        "Start meeting on this item",
      ),
    ).toBe(true);
    expect(button(as(chair, CLOSED(), "2"), "Start meeting on this item")).toBe(false);
    expect(
      button(
        as({ ...chair, roles: { "birthday-party": "member" } }, () => {}, "2"),
        "Start meeting on this item",
      ),
    ).toBe(false);
  });
});

it("puts a proposal's own reasons under its wording, and each competing version after them in a box with its own reasons", () => {
  const html = page((set) => {
    const own = set.proposals.find((p) => p.id === "4.0")!;
    const rival = set.proposals.find((p) => p.id === "4.1")!;
    own.body = [{ heading: "Why", text: "Reason of 4.0." }] as never;
    rival.body = [{ heading: "Why", text: "Reason of 4.1." }] as never;
  }, "4.0");
  expect(html.indexOf("Reason of 4.0.")).toBeLessThan(html.indexOf("Competing versions</h2>"));
  const section = /<h2[^>]*>Competing versions<\/h2>[^]*?<\/section>/.exec(html)![0];
  expect(text(section)).toContain("Only one of these can be adopted.");
  expect(section).toContain("Reason of 4.1.");
  expect(section).toContain('class="rival');
});

it("shows a proposal that no longer fits beside the passage as it is adopted now, cited by its number today", () => {
  const html = page((set) => {
    const p = set.proposals.find((x) => x.id === "2")!;
    const doc = set.documents[0]!;
    const lines = splitlines(doc.base.text);
    const at = lines.findIndex((l) => l.startsWith("This body is called"));
    const was = lines.with(at, "This body was once called something else.").join("\n") + "\n";
    p.behind = {
      onto: "adopted",
      result: "conflict",
      written: { [doc.id]: { base: was, edits: [[at, at + 1, ["This body is called the Council."]]] } },
    };
    p.edits = { [doc.id]: [] };
  }, "2");
  expect(text(html)).toMatch(/Written on the earlier text.*Council.*The text today.*This body is called/);
});

it("hides the wording switch where there is no wording to draw, and says the text has it now", () => {
  const html = page((set) => {
    const p = set.proposals.find((x) => x.id === "2")!;
    p.behind = { onto: "adopted", result: "empty" };
    p.edits = {};
  }, "2");
  expect(html).not.toContain('name="wording-view"');
  expect(text(html)).toMatch(/This is in the adopted text now\. See it in the text today/);
});

it("draws a blank in a quoted passage by its label, and tags a comment older than the wording", () => {
  const html = page((set) => {
    const p = set.proposals.find((x) => x.id === "2")!;
    Object.assign(p, {
      revision: 2,
      wordingRevision: 2,
      revisedAt: "2026-12-12T10:00:00Z",
      rewordedAt: "2026-12-12T10:00:00Z",
      blanks: { nights: { label: "Nights a guest may stay", candidates: ["30"] } },
    });
    p.comments = [
      { id: 1, by: "Dev", createdAt: "2026-12-01T10:00:00Z", quote: "[[nights]] nights in any three months", body: "Too many." },
      { id: 2, by: "Dev", createdAt: "2026-12-20T10:00:00Z", body: "Better." },
    ];
  }, "2");
  const [first, second] = html.split('id="comment-2"').map(text) as [string, string];
  expect(first).toContain("[Nights a guest may stay] nights in any three months");
  expect(first).not.toContain("[[nights]]");
  expect(first).toContain("before the wording changed on 12 Dec 2026");
  expect(second).not.toContain("before the wording changed");
});

it("says of one that gives the same words in the same place that it makes the same change, not that they conflict", () => {
  const html = page((set) => {
    const at = splitlines(set.documents[0]!.base.text).findIndex((l) => l.startsWith("This body is called"));
    const bylaws = set.documents[0]!.id;
    const edit = (id: string, lines: string[]) =>
      (set.proposals.find((p) => p.id === id)!.edits = { [bylaws]: [[at, at + lines.length, lines]] } as never);
    edit("2", ["This body is called the Council.", "It meets monthly."]);
    edit("3", ["This body is called the Council."]);
  }, "2");
  expect(text(html)).toMatch(/#3 makes the same change here\./);
  expect(text(html)).not.toMatch(/Conflicts with #3/);
});

it("heads a turned-down proposal's wording as turned down, opens it marked up and says the current rule stands", () => {
  const html = page((set) => {
    const p = set.proposals.find((x) => x.id === "2")!;
    p.status = "not-recommended";
    p.locked = true;
    // The note on a decision is read in History, as in the draft.
    p.statusHistory = [{ id: "91", status: "not-recommended", date: "2026-11-20", by: "Chair", note: "Group chat, Monday" }];
  }, "2");
  expect(text(html)).toContain("Wording the committee turned down");
  expect(text(html)).toMatch(/The current rule stands\. See it in the text today/);
  expect(/<input[^>]*value="redline"[^>]*>/.exec(html)?.[0]).toContain("checked");
  expect(/<ol class="timeline[^]*?<\/ol>/.exec(html)?.[0]).toContain("Group chat, Monday");
});

it("leaves an open proposal's wording as proposed", () => {
  const html = page(() => {}, "2");
  expect(text(html)).not.toMatch(/turned down|The current rule stands/);
  expect(/<input[^>]*value="proposed"[^>]*>/.exec(html)?.[0]).toContain("checked");
});

/** A second document, so that a proposal can change both. */
const POLICIES = "## 1. Members\n\n### 1.1 Cards\n\nCards are issued in May.\n\n### 1.2 Fees\n\nFees are due in June.\n";
function withPolicies(set: SetSnapshot): { bylaws: string; at: number; fees: number } {
  set.config.documents.push({
    id: "policies",
    title: "The Birthday Party Policies",
    structure: { level1: "Part", level2: "Policy" },
    default_rule: { label: "Majority", detail: "A majority of the Board." },
  } as never);
  set.documents.push({ id: "policies", base: { sha: "p", text: POLICIES } } as never);
  return {
    bylaws: set.documents[0]!.id,
    at: splitlines(set.documents[0]!.base.text).findIndex((l) => l.startsWith("This body is called")),
    fees: splitlines(POLICIES).indexOf("Fees are due in June."),
  };
}

it("names each document a proposal changes, its places on one line and its own adopting rule", () => {
  const html = page((set) => {
    const { bylaws, at, fees } = withPolicies(set);
    set.proposals.find((p) => p.id === "2")!.edits = {
      [bylaws]: [[at, at + 1, ["This body is called the Council."]]],
      policies: [[fees, fees + 1, ["Fees are due in July."]]],
    } as never;
  }, "2");
  expect(text(html)).toMatch(/Policies\s1\.2/);
  expect(html).toMatch(/<h2[^>]*>\s*The Birthday Party Policies\s*<\/h2>/);
  expect(text(html)).toMatch(/Bylaws, Art\.\sI: Two-thirds vote/);
  expect(text(html)).toMatch(/Policies, [^:]*Members: A majority of the Board\./);
});

it("names the place of a conflict and of the others on a proposal that changes several, and offers them combined", () => {
  const html = page((set) => {
    const { bylaws, at, fees } = withPolicies(set);
    const edit = (id: string, edits: object) => (set.proposals.find((p) => p.id === id)!.edits = edits as never);
    edit("2", {
      [bylaws]: [[at, at + 1, ["This body is called the Council."]]],
      policies: [[fees, fees + 1, ["Fees are due in July."]]],
    });
    edit("3", { policies: [[fees, fees + 1, ["Fees are due in August."]]] });
    edit("5", { [bylaws]: [[at + 1, at + 1, ["It is open to all."]]] });
  }, "2");
  expect(text(html)).toMatch(/Conflicts with #3 at [^,]*1\.2[^,]*, which rewrites the paragraph\./);
  expect(text(html)).toMatch(/Also changed by: #5 at /);
  expect(text(html)).toContain("See them combined");
});

it("says above the wording which other proposal's Depends on line names this one", () => {
  const html = page((set) => (set.proposals.find((p) => p.id === "3")!.condition = "#2 needs this"), "2");
  const head = html.slice(0, html.indexOf('id="proposal-wording"'));
  expect(text(head)).toMatch(/Named in #3 ’s Depends on line: #2 \(still to decide\) needs this/);
});

it("says under the title what the proposal goes with, and where each of those stands (SPEC §5)", () => {
  const html = page((set) => {
    set.proposals.find((p) => p.id === "2")!.goesWith = ["6", "7"];
  }, "2");
  expect(text(html.slice(0, html.indexOf('id="proposal-wording"')))).toMatch(/Goes with #6 \(still to decide\) and #7 \(still to decide\)/);
});
