/// <reference path="../vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render } from "svelte/server";
import type { Snapshot, SnapProposal, StatusEntry } from "../../core/snapshot";
import { session } from "../../core/session";
import { packageEntries } from "../../core/report";
import Reports from "./Reports.svelte";
import { withoutComments, withoutTags } from "../../test/html";

const data = readFileSync(new URL("../../public/data/snapshot.json", import.meta.url), "utf8");

const decided = (p: SnapProposal, status: string, yes: number, no: number, note?: string): StatusEntry => ({
  id: `${p.id}-d`,
  status,
  date: "2026-03-03",
  by: "Chair",
  tally: { yes, no, abstain: 0 },
  boundRev: p.revision,
  wording: { boundRev: p.revision, baseShas: {}, blanks: p.blanks, edits: "current" },
  ...(note && { note }),
});

/** #2 carried, #1 a minority report against it and itself cut, #3 cut with a reason, #3a held over. */
function report(
  names = ["Ada Signer", "Bea Signer"],
  minorityExtra: Partial<SnapProposal> = {},
  extra: (of: (id: string) => SnapProposal) => void = () => {},
  canPublish = false,
  onSet: (set: Snapshot["sets"][number]) => void = () => {},
): { html: string } {
  const snapshot = JSON.parse(data) as Snapshot;
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const of = (id: string) => set.proposals.find((p) => p.id === id)!;
  const doc = set.documents[0]!;
  doc.base.text = "# Bylaws\n\n## Article I – Purpose\n\nThe term is two years.\n";
  const decide = (id: string, status: string, yes: number, no: number, note?: string) =>
    Object.assign(of(id), { status, locked: true, statusHistory: [decided(of(id), status, yes, no, note)] });
  of("2").edits = { [doc.id]: [[4, 5, ["The term is three years."]]] };
  decide("2", "recommended", 7, 2);
  of("1").edits = { [doc.id]: [[4, 5, ["The term is four years."]]] };
  decide("1", "not-recommended", 2, 6, "Too long.");
  of("1").minorityReport = {
    for: "2",
    declaredAt: "2026-03-04T00:00:00Z",
    signers: [{ name: names[0]! }, { name: names[1]!, note: "the last clause only" }],
  };
  Object.assign(of("1"), minorityExtra);
  set.config["minority_report"] = { allowed: true, min_signers: 1 };
  of("3").edits = {};
  decide("3", "not-recommended", 1, 8, "Covered elsewhere.");
  extra(of);
  of("3a").stateHistory = [{ id: "h", event: "held-over", by: "Chair", date: "2026-03-03", to: "2999-01-14", note: "Being redrafted." }];
  onSet(set);
  const html = withoutComments(render(Reports, { props: { set, snapshot, canPublish } }).body);
  return { html };
}

const text = (html: string) => withoutTags(html, " ").replace(/\s+/g, " ");
const region = (html: string, from: string) => html.slice(html.indexOf(from), html.indexOf("</section>", html.indexOf(from)));

describe("the live Report", () => {
  it("draws a change as a redline, not as two whole paragraphs", () => {
    const { html } = report();
    expect(html).toMatch(/<del>[^<]*two/);
    expect(html).toMatch(/<ins>[^<]*three/);
  });

  it("prints an unfilled blank as its label, never its code name", () => {
    const { html } = report(undefined, {}, (of) => {
      const p = of("2");
      p.blanks = { TERM: { label: "Length of term", candidates: ["three", "four"] } };
      p.edits = { [Object.keys(p.edits)[0]!]: [[4, 5, ["The term is [[TERM]] years."]]] };
      p.statusHistory = [decided(p, "recommended", 7, 2)];
    });
    expect(html).toMatch(/<ins>.*?Length of term/s);
    expect(text(html)).not.toMatch(/\bTERM\b/);
  });

  it("gives a minority report its own wording and count", () => {
    const { html } = report();
    const minority = region(html, 'aria-label="Minority report #1"');
    expect(minority).toMatch(/<ins>[^<]*four/);
    expect(text(minority)).toContain("2 yes, 6 no, 0 abstain");
  });

  it("puts minority reports in their own section after the package, leaving a pointer under the item", () => {
    const { html } = report();
    const item = html.indexOf("<article>");
    const pointer = html.indexOf("Minority report: #1");
    const section = html.indexOf('aria-labelledby="minority-reports"');
    expect(pointer).toBeGreaterThan(item);
    expect(pointer).toBeLessThan(html.indexOf("</article>", item));
    expect(section).toBeGreaterThan(html.lastIndexOf("</article>"));
    expect(section).toBeLessThan(html.indexOf('aria-labelledby="not-recommended"'));
  });

  it("points to several minority reports in the plural", () => {
    const { html } = report(undefined, {}, (of) => {
      of("3").minorityReport = { ...of("1").minorityReport!, for: "2" };
    });
    expect(text(html)).toContain("Minority reports: #1, #3");
  });

  it("tells a recommendation decided on the earlier text, with its next step, from one that only has to be updated", () => {
    const { html } = report(
      undefined,
      {},
      (of) => {
        of("2").behind = { onto: "adopted", result: "conflict" };
      },
      true,
    );
    expect(text(html)).toMatch(/The report cannot be published yet: .*#2 was decided on the earlier text/);
    expect(text(region(html, 'aria-label="On an earlier text"'))).toMatch(/Decided on the earlier text\. Next: \S/);
    const updated = report(undefined, {}, (of) => {
      of("2").behind = { onto: "adopted", result: "rebased" };
    });
    expect(text(updated.html)).toMatch(/#2 is on an earlier text/);
    expect(text(updated.html)).not.toContain("Decided on the earlier text");
  });

  it("says when a minority report is on an earlier text", () => {
    const { html } = report(undefined, { behind: { onto: "adopted", result: "conflict" } });
    expect(text(region(html, 'aria-label="Minority report #1"'))).toContain("On an earlier text: no longer fits the adopted text");
  });

  it("lists each signer on a line of their own, a note beside its author", () => {
    const lines = [...report().html.matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map((m) => text(m[1]!).trim());
    expect(lines).toContain("Ada Signer");
    expect(lines).toContain("Bea Signer · the last clause only");
  });

  it("keeps the stand-in name beside a note on a redacted record, still one per line", () => {
    const lines = [...report(["Committee member", "Committee member"]).html.matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map((m) =>
      text(m[1]!).trim(),
    );
    expect(lines).toContain("Committee member");
    expect(lines).toContain("Committee member · the last clause only");
  });

  it("gives a Not recommended item its count and reason", () => {
    const closing = text(region(report().html, 'aria-labelledby="not-recommended"'));
    expect(closing).toContain("1 yes, 8 no, 0 abstain");
    expect(closing).toContain("Reason: Covered elsewhere.");
  });

  it("lists the held-over items with date and reason", () => {
    const held = text(region(report().html, 'aria-labelledby="held-over"'));
    expect(held).toContain("#3a");
    expect(held).toContain("until 14 Jan 2999");
    expect(held).toContain("Reason: Being redrafted.");
  });

  it("prints what a report that asks for no change asks, with no redline", () => {
    const { html } = report(undefined, {}, (of) => (of("1").edits = {}));
    const minority = region(html, 'aria-label="Minority report #1"');
    expect(text(minority)).toContain("The signers ask that the text stay as it is.");
    expect(minority).not.toMatch(/<ins>|<del>/);
  });

  it("offers to write a minority report to a member, not to a reader", () => {
    expect(report().html).not.toContain("Write a minority report");
    session.set({ name: "Pat", admin: false, roles: { "birthday-party": "member" } });
    try {
      expect(report().html).toContain("Write a minority report");
    } finally {
      session.set(null);
    }
  });
});

describe("the live Report's own lines", () => {
  it("is headed with the set's title", () => {
    expect(report().html).toMatch(/<h1[^>]*>[^<]*Birthday Party[^<]*: Reports<\/h1>/);
  });

  it("names the recorder of a decision as its recorder", () => {
    expect(text(report().html)).toContain("3 Mar 2026 · recorded by Chair");
  });

  it("counts a signed minority report apart from what is still to decide", () => {
    const standing = text(region(report().html, 'aria-label="Where things stand"'));
    expect(standing).toContain("1 minority report, signed.");
  });

  it("names the other recommended proposal in the same provision, and the one a declined proposal competed with", () => {
    const { html } = report(undefined, {}, (of) => {
      of("3").edits = of("2").edits;
      of("3").alternatives = ["2"];
      of("4.0").edits = of("2").edits;
      of("4.0").status = "recommended";
      of("4.0").locked = true;
      of("4.0").statusHistory = [decided(of("4.0"), "recommended", 5, 0)];
    });
    expect(text(html)).toMatch(/Also changes this \w+: #4\.0\./);
    expect(text(region(html, 'aria-labelledby="not-recommended"'))).toContain("competing version of #2");
  });

  it("puts the vote to hear an item only if there is time on a line of its own", () => {
    const { html } = report(undefined, {}, (of) => {
      const p = of("2");
      p.placementHistory = [
        {
          id: "p",
          decision: "2-d",
          question: "Hear it last?",
          placement: "reserve",
          carried: true,
          boundRev: p.revision,
          date: "2026-03-03",
          by: "Chair",
          tally: { yes: 6, no: 3, abstain: 0 },
        },
      ];
    });
    expect(text(html)).toContain("Only if there is time · carried, 6 yes, 3 no, 0 abstain · 3 Mar 2026");
    expect(html).not.toContain("If time permits</p>");
  });

  it("links a proposal on an earlier text to its own page, where Update is", () => {
    const { html } = report(undefined, {}, (of) => (of("2").behind = { onto: "adopted", result: "rebased" }));
    const standing = region(html, 'aria-label="Where things stand"');
    expect(standing).toMatch(/cannot be published yet:[\s\S]*?href="#\/birthday-party\/p\/2"/);
  });
});

describe("where things stand", () => {
  const standing = (html: string) => text(region(html, 'aria-label="Where things stand"'));

  it("counts what was not recommended, and names what is held over before what is still to decide", () => {
    expect(standing(report().html)).toMatch(
      /1 Recommended, 2 not recommended, 1 held over \( #3a until 14 Jan 2999\), \d+ still to decide\./,
    );
  });

  /** #4.0 was recommended, then reopened with nothing recorded since. */
  const reopen = (status: string) => (of: (id: string) => SnapProposal) => {
    const p = of("4.0");
    p.statusHistory = [
      decided(p, status, 5, 0),
      { id: "again", status: p.status, date: "2026-03-04", by: "Chair", reconsiders: "4.0-d", note: "To take up #4.0.a1." },
    ];
  };

  it("lists a reopened item apart from one never decided, and does not say nothing blocks publishing", () => {
    const { html } = report(undefined, {}, reopen("recommended"), true);
    expect(standing(html)).toMatch(/1 item agreed earlier is open again: #4\.0 ?\./);
    expect(standing(html)).not.toContain("Nothing blocks publishing");
    expect(text(region(html, 'aria-label="Reopened, not decided again"'))).toContain(
      "was Recommended on 3 Mar 2026, reopened (To take up #4.0.a1), not decided again",
    );
    const never = text(region(html, 'aria-label="Proposals with no recorded decision"'));
    expect(never).not.toContain("#4.0 ");
  });

  it("lists a reopened one that was not agreed without counting it as agreed", () => {
    const { html } = report(undefined, {}, reopen("not-recommended"), true);
    expect(standing(html)).not.toContain("agreed earlier");
    expect(text(region(html, 'aria-label="Reopened, not decided again"'))).toContain("was Not recommended");
  });
});

describe("the lines a reader follows", () => {
  it("prints a condition as Depends on, in the Report", () => {
    const { html } = report(undefined, {}, (of) => (of("2").condition = "Only if #3 passes."));
    expect(text(html)).toContain("Depends on: Only if");
    expect(text(html)).not.toContain("Condition:");
  });

  it("puts the designation first in the editions list, once", () => {
    const listed = (slug: string, name: string) => ({
      slug,
      name,
      designation: "draft" as const,
      date: "2026-11-24",
      publishedBy: "Chair",
    });
    const { html } = report(undefined, {}, undefined, false, (set) => {
      set.editions = [listed("2027-draft-2", "Town hall packet"), listed("2027-draft-1", "Draft 1")];
    });
    // The rows alone: the compare menus beside them carry the same labels.
    const rows = [...region(html, 'aria-label="Published editions"').matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map((m) => text(m[1]!).trim());
    expect(rows).toEqual(["Draft 2 · Town hall packet · published 24 Nov 2026", "Draft 1 · published 24 Nov 2026"]);
  });
});

describe("an item of the live Report", () => {
  const item = (html: string) => html.slice(html.indexOf("<article"), html.indexOf("</article>"));

  it("prints the rule that adopts it, as the Notice does", () => {
    let rule = "";
    const { html } = report(undefined, {}, undefined, false, (set) => (rule = packageEntries(set)[0]!.procedure!.label));
    expect(rule).not.toBe("");
    expect(text(item(html))).toContain(rule);
  });

  it("names an amendment to it that is not decided, and the count above leads there", () => {
    const { html } = report(undefined, {}, undefined, false, (set) => {
      const two = set.proposals.find((p) => p.id === "2")!;
      const edits = { [set.documents[0]!.id]: [[4, 5, ["The term is six years."]] as [number, number, string[]]] };
      set.proposals.push({ ...two, id: "2.a1", number: 90, parentId: "2", edits, status: "pending", locked: false, statusHistory: [] });
    });
    expect(text(item(html))).toMatch(/An amendment is not yet decided: #2\.a1 ?\./);
    expect(item(html)).toContain('id="amendment-waiting-2"');
    expect(region(html, 'aria-label="Where things stand"')).toMatch(/<a [^>]*>1 amendment<\/a>/);
  });
});
