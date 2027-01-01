import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fromMarkdown } from "mdast-util-from-markdown";
import { expect, it, onTestFinished } from "vitest";
import { readStoredZip as extract } from "../test/read-zip";
import { decidedEntries } from "./closingReport";
import { buildInterimRecord, buildInterimReport, recordToDownload, reportMarkdown } from "./interim";
import { redactSnapshot } from "./redact";
import type { Snapshot } from "./snapshot";
import { addComment, addProposal, addSet, setDocument } from "../worker/seedD1";
import { assembleSnapshot } from "../worker/snapshot";
import { openTestDb } from "../worker/testdb";

const generatedAt = new Date("2026-11-21T12:05:30Z");
const origin = "https://committee.example.org";

function fixture(): Snapshot {
  const snapshot = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot;
  snapshot.generatedAt = "2026-11-21T12:00:00.000Z";
  snapshot.revision = 42;
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.config.report_order = ["2", "1"];
  const first = set.proposals.find((p) => p.id === "1")!;
  const second = set.proposals.find((p) => p.id === "2")!;
  const minority = set.proposals.find((p) => p.id === "3")!;
  const child = { ...minority, id: "3.a1", number: 999, parentId: "3", status: "draft" };
  set.proposals = [first, second, minority, child];
  Object.assign(first, {
    title: "First by number",
    status: "recommended",
    revision: 7,
    author: "Author Hidden",
    locked: true,
    behind: { onto: "adopted", result: "rebased" },
    body: [{ heading: "Justification", text: "Lee Public proposed clearer wording." }],
    origin: "Prior committee report",
    condition: "If the companion proposal passes",
    statusHistory: [
      {
        id: "7",
        status: "recommended",
        date: "2026-11-20",
        by: "Recorder Hidden",
        boundRev: 6,
        wording: {
          boundRev: 6,
          baseShas: {},
          blanks: {},
          edits: { [set.documents[0]!.id]: { baseSha: set.documents[0]!.base.sha, edits: [[0, 1, ["New first line."]]] } },
        },
        roll: [
          { member: "Voter Hidden", vote: "yes" },
          { member: "Absent Hidden", vote: "absent" },
        ],
        tally: { yes: 1, no: 0, abstain: 0 },
      },
    ],
    considerationHistory: [{ action: "begin", by: "Consideration Hidden", date: "2026-11-20", boundRev: 5 }],
    comments: [{ by: "Commenter Hidden", createdAt: "2026-11-20", quote: "clearer wording", body: "A useful change." }],
    edits: { [set.documents[0]!.id]: [[0, 1, ["New first line."]]] },
  });
  Object.assign(second, { title: "First in report order", status: "recommended", behind: { onto: "adopted", result: "conflict" } });
  Object.assign(minority, {
    title: "Minority alternative",
    status: "draft",
    minorityReport: {
      for: "1",
      declaredBy: "Declarer Hidden",
      declaredAt: "2026-11-20",
      signers: [{ name: "Signer Hidden", note: "Lee Public also raised this concern." }],
    },
  });
  return snapshot;
}

it("records the package in report order, rebases, proceedings, and every remaining proposal", async () => {
  const snapshot = fixture();
  const files = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt));
  const report = files["report.md"]!;
  expect(report).toMatch(
    /## Recommended proposals[\s\S]*### #2 .*First in report order[\s\S]*### #1 .*First by number[\s\S]*## Other proposals and amendments/,
  );
  expect(report).toContain("interim and unofficial");
  expect(report).toContain(`Generated ${generatedAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}`);
  expect(report).toContain("5 minutes");
  expect(report).toContain("verified sign-ins");
  expect(report).toMatch(/#1[^\n]*shown as if updated/);
  expect(report).toMatch(/#2[^\n]*no longer fits/);
  expect(report).toContain(snapshot.sets.find((s) => s.id === "birthday-party")!.documents[0]!.base.text.split("\n")[0]);
  for (const text of [
    "New first line.",
    "Recorder Hidden",
    "20 Nov 2026",
    "Voter Hidden",
    "Absent Hidden",
    "1 yes, 0 no, 0 abstain",
    "Prior committee report",
    "If the companion proposal passes",
    "Justification",
    "Lee Public proposed clearer wording.",
    "Commenter Hidden",
    "A useful change.",
    "Minority alternative",
    "Signer Hidden",
    "Lee Public also raised this concern.",
  ])
    expect(report).toContain(text);
  // The minority report has its own section after the package; the item it answers only points to it.
  expect(report).toMatch(
    /### #1 [^\n]*First by number[\s\S]*\nMinority report: #3\n\n## Minority reports\n\n### Minority report: #3 [\s\S]*Signers:\n\n- Signer Hidden · Lee Public also raised this concern\.\n[\s\S]*## Other proposals and amendments/,
  );
  const other = report.split("## Other proposals and amendments\n")[1]!;
  // Signed, it is not a proposal waiting for a decision: nothing calls it one.
  expect(other).toMatch(/#3 — Minority alternative — Minority report on #1\n/);
  const minoritySection = report.split("### Minority report: #3 ")[1]!.split("\n## ")[0]!;
  expect(minoritySection).not.toContain("Status:");
  expect(minoritySection).not.toContain("No standing decision is recorded.");
  // A copy of its parent's words: finished, as every screen says, and not a proposal still to decide.
  expect(other).toMatch(/#3\.a1 .* — In #3$/m);
});

it("prints a minority report on the item's own decision once, in the minority section, and keeps it among the rest", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const own = set.proposals.find((p) => p.id === "3")!;
  Object.assign(own, {
    status: "not-recommended",
    locked: true,
    statusHistory: [{ id: "9", status: "not-recommended", date: "2026-11-20", note: "Too broad.", boundRev: own.revision }],
    minorityReport: { ...own.minorityReport!, for: "3" },
  });
  const report = extract(await buildInterimRecord(snapshot, set.id, origin, generatedAt))["report.md"]!;
  const label = "Minority report: the signers ask that this proposal be adopted.";
  const [before, rest] = report.split("\n## Minority reports\n");
  const [section, other] = rest!.split("\n## Other proposals and amendments\n");
  expect(section).toMatch(/### Minority report: #3 /);
  expect(section!.split(label)).toHaveLength(2);
  expect(before).not.toContain(label);
  expect(report).not.toContain("Minority report: #3\n");
  expect(report).not.toContain("Minority report on #3");
  expect(other).toMatch(/#3 [^\n]*Not recommended/);
});

it.each([
  ["its decision was reopened", { reopened: true }],
  ["it is short of signers", { rule: { min_signers: 5 } }],
  ["the set bars minority reports", { rule: { allowed: false } }],
])("prints no minority report, and no pointer to one, when %s", async (_why, how: { reopened?: boolean; rule?: object }) => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const own = set.proposals.find((p) => p.id === "3")!;
  const history = [{ id: "9", status: "not-recommended", date: "2026-11-20", boundRev: own.revision }];
  Object.assign(own, {
    status: how.reopened ? "discussing" : "not-recommended",
    statusHistory: how.reopened ? [...history, { id: "10", status: "discussing", date: "2026-11-21", reconsiders: "9" }] : history,
    minorityReport: { ...own.minorityReport!, for: "3" },
  });
  // One answering a recommended item too: short or barred, it is pointed to nowhere and printed nowhere.
  if (how.rule) set.proposals.push({ ...own, id: "4", number: 4, minorityReport: { ...own.minorityReport!, for: "1" } });
  if (how.rule) set.config["minority_report"] = how.rule;
  const report = extract(await buildInterimRecord(snapshot, set.id, origin, generatedAt))["report.md"]!;
  expect(report).not.toContain("## Minority reports\n");
  expect(report).not.toContain("Minority report: #");
  expect(report.includes("## Minority reports waiting for signers")).toBe(_why === "it is short of signers");
});

it("prints why, under its own heading, for a minority report short of signers", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.config["minority_report"] = { min_signers: 2 };
  const own = set.proposals.find((p) => p.id === "3")!;
  Object.assign(own, {
    status: "discussing",
    body: [{ heading: "Why", text: "The signers disagree." }],
    minorityReport: { ...own.minorityReport!, for: "2" },
    // Held over as well: said once, with those waiting for signers. Locked, as after a closed vote.
    locked: true,
    stateHistory: [{ id: "h", event: "held-over", by: "Chair", date: "2026-11-20", to: "2999-01-14" }],
  });
  const report = extract(await buildInterimRecord(snapshot, set.id, origin, generatedAt))["report.md"]!;
  expect(report).not.toContain("## Held over");
  const section = report.split("\n## Minority reports waiting for signers\n")[1]!.split("\n## ")[0]!;
  expect(section).toContain("### #3 ");
  expect(section).toContain("it needs 1 more signer.");
  expect(section).toContain("Filed by ");
  expect(section).toContain("#### Why\n\n    The signers disagree.");
  expect(report.split("\n## Other proposals and amendments\n")[1]).not.toMatch(/^- #3 /m);
});

it("says nothing of a withdrawn proposal being behind, and nothing of a conflict's wording", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  Object.assign(
    set.proposals.find((p) => p.id === "1")!,
    { state: "withdrawn" },
  );
  const report = extract(await buildInterimRecord(snapshot, set.id, origin, generatedAt))["report.md"]!;
  const behind = report.split("## On an earlier text")[1]!.split("\n## ")[0]!;
  expect(behind).not.toMatch(/#1\b[^\n]*shown as if updated/);
  expect(behind).toMatch(/#2[^\n]*no longer fits the adopted text$/m);
});

it("does not list as on an earlier text what is decided against, or the amendments under it", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.config.statuses.push({ id: "no", label: "No", applies_to: ["proposal"], decided: true });
  const behind = { onto: "adopted", result: "rebased" } as const;
  Object.assign(
    set.proposals.find((p) => p.id === "3")!,
    { status: "no", statusHistory: [{ id: "n", status: "no" }], locked: true, behind },
  );
  Object.assign(
    set.proposals.find((p) => p.id === "3.a1")!,
    { behind },
  );
  const report = extract(await buildInterimRecord(snapshot, set.id, origin, generatedAt))["report.md"]!;
  expect(report.split("## On an earlier text")[1]!.split("\n## ")[0]).not.toMatch(/^- #3\b/m);
});

it("lists an automatically titled amendment without repeating its parent", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.proposals.find((p) => p.id === "3.a1")!.title = "Amendment to #3: Nominations";
  const report = extract(await buildInterimRecord(snapshot, set.id, origin, generatedAt))["report.md"]!;
  expect(report).toContain("#3.a1 — Amendment to #3: Nominations —");
  expect(report).not.toContain("Nominations (amendment to");
});

it("keeps the tally of an unbound decision in the interim report and withholds its unrecorded wording", async () => {
  const snapshot = fixture();
  const first = snapshot.sets.find((s) => s.id === "birthday-party")!.proposals.find((p) => p.id === "1")!;
  delete first.statusHistory[0]!.boundRev;
  delete first.statusHistory[0]!.wording;
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  expect(report).toContain("Tally: 1 yes, 0 no, 0 abstain");
  expect(report).toContain("Exact wording not recorded");
  expect(report).not.toContain("New first line.");
});

it("prints the rationale the chair accepted after the vote in place of the voted one", async () => {
  const snapshot = fixture();
  const first = snapshot.sets.find((s) => s.id === "birthday-party")!.proposals.find((p) => p.id === "1")!;
  first.rationales = [
    {
      id: "1",
      heading: "Justification",
      text: "Accepted after the vote.",
      decision: "7",
      revision: 6,
      acceptedBy: "Acceptor Shown",
      acceptedAt: "2026-11-21T00:00:00Z",
    },
  ];
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  expect(report).toContain("Accepted after the vote.");
  expect(report).not.toContain("Lee Public proposed clearer wording.");
  expect(report).toContain("Explanation accepted after the vote by Acceptor Shown");
});

it("archives the exact snapshot and binds all proposal revisions and file hashes deterministically", async () => {
  const snapshot = fixture();
  const zip = await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt);
  expect(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt)).toEqual(zip);
  const files = extract(zip);
  expect(Object.keys(files)).toEqual(["report.md", "snapshot.json", "manifest.json"]);
  expect(JSON.parse(files["snapshot.json"]!)).toEqual(snapshot);
  const manifest = JSON.parse(files["manifest.json"]!);
  expect(manifest).toMatchObject({
    generatedAt: generatedAt.toISOString(),
    snapshotGeneratedAt: snapshot.generatedAt,
    revision: 42,
    instance: { origin, visibility: snapshot.visibility },
    reportSet: "birthday-party",
  });
  expect(manifest.sets.map((s: { id: string }) => s.id)).toEqual(snapshot.sets.map((s) => s.id));
  const proposals = manifest.sets.find((s: { id: string }) => s.id === "birthday-party").proposals;
  expect(proposals.map((p: { id: string }) => p.id)).toEqual(["1", "2", "3", "3.a1"]);
  expect(proposals[0]).toEqual({
    id: "1",
    number: snapshot.sets.find((s) => s.id === "birthday-party")!.proposals[0]!.number,
    revision: 7,
    boundRevs: [5, 6],
  });
  expect(manifest.sha256).toEqual(
    Object.fromEntries(["report.md", "snapshot.json"].map((name) => [name, createHash("sha256").update(files[name]!).digest("hex")])),
  );
});

it("preserves free prose and exposes no structured identities in a redacted archive", async () => {
  const snapshot = fixture();
  snapshot.visibility = "redacted";
  const authorized = redactSnapshot(snapshot);
  const files = extract(await buildInterimRecord(authorized, "birthday-party", origin, generatedAt));
  for (const file of Object.values(files))
    expect(file).not.toMatch(/(?:Author|Recorder|Voter|Absent|Consideration|Commenter|Declarer|Signer) Hidden/);
  expect(files["report.md"]).toContain("Lee Public proposed clearer wording.");
  expect(files["report.md"]).toContain("Lee Public also raised this concern.");
  expect(files["report.md"]).toContain("1 yes, 0 no, 0 abstain");
  expect(JSON.parse(files["snapshot.json"]!)).toEqual(authorized);
});

it("says once that a decision was restated on a newer text, and says nothing of it while the item is behind again", async () => {
  const snapshot = fixture();
  const first = snapshot.sets.find((s) => s.id === "birthday-party")!.proposals[0]!;
  const report = async () => extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  Object.assign(first, { wordingRevision: 6, restatedAt: "2026-11-21T00:00:00Z" });
  expect(await report()).not.toContain("restated on");
  delete first.behind;
  expect((await report()).split("Decided on revision 6; restated on the adopted text since.")).toHaveLength(2);
});

it("prints a decision by consensus and each agreed wording with who recorded it, and binds both revisions", async () => {
  const snapshot = fixture();
  const first = snapshot.sets.find((s) => s.id === "birthday-party")!.proposals[0]!;
  first.statusHistory = [{ id: "7", status: "recommended", date: "2026-11-20", by: "Recorder Hidden", boundRev: 6, consensus: true }];
  first.considerationHistory = [
    {
      id: "6",
      action: "agree",
      fromRev: 4,
      boundRev: 5,
      by: "Consideration Hidden",
      date: "2026-11-19",
      authorization: "Agreed after a short discussion.",
    },
  ];
  const files = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt));
  expect(files["report.md"]).toContain("Manner: by consensus");
  expect(files["report.md"]).not.toContain("Vote: without objection");
  expect(files["report.md"]).toContain("Wording agreed: revision 4 to 5, recorded by Consideration Hidden on 19 Nov 2026.");
  expect(files["report.md"]).toContain("Agreed after a short discussion.");
  expect(JSON.parse(files["manifest.json"]!).sets[0].proposals[0].boundRevs).toEqual([4, 5, 6]);
  snapshot.visibility = "redacted";
  const redacted = extract(await buildInterimRecord(redactSnapshot(snapshot), "birthday-party", origin, generatedAt));
  expect(redacted["report.md"]).toMatch(/Wording agreed: revision \d+ to \d+ on 19 Nov 2026\./);
  expect(redacted["report.md"]).not.toContain("recorded by Committee member");
  expect(redacted["report.md"]).not.toContain("Consideration Hidden");
});

it("shows an inserted and a removed blank line as changes against the current text", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const doc = set.documents[0]!;
  doc.base.text = "# First\n\nA paragraph.\n";
  set.proposals[0]!.edits = {
    [doc.id]: [
      [1, 2, []],
      [3, 3, [""]],
    ],
  };
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  expect(report).toContain("Current text:\n\n(blank line)\n\nProposed text:\n\n(deletion)");
  expect(report).toContain("New: nothing is replaced.\n\nProposed text:\n\n(blank line)");
});

it("prints an unfilled blank as its label, and rule text with a < as it stands in Word", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const doc = set.documents[0]!;
  doc.base.text = "The term is <two> years.\n";
  set.proposals[0]!.blanks = { TERM: { label: "Length of term", candidates: ["three"] } };
  set.proposals[0]!.edits = { [doc.id]: [[0, 1, ["The term is [[TERM]] years."]]] };
  const report = reportMarkdown(snapshot, set, generatedAt);
  expect(report).toContain("The term is [Length of term] years.");
  expect(report).not.toContain("[[TERM]]");
  const xml = new TextDecoder().decode(buildInterimReport(snapshot, "birthday-party", generatedAt));
  expect(xml).toContain("The term is &lt;two&gt; years.");
});

it("renders punctuation and carriage returns in names as literal text", async () => {
  const snapshot = fixture();
  snapshot.sets.find((s) => s.id === "birthday-party")!.proposals[0]!.comments[0]!.by = "# Chair\r## Second &copy;";
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  expect(fromMarkdown(report).children).toContainEqual(
    expect.objectContaining({
      type: "paragraph",
      children: [expect.objectContaining({ type: "text", value: "Comment by # Chair ## Second &copy; — 20 Nov 2026" })],
    }),
  );
});

it("the Word report is a well-formed document with real headings and no raw Markdown marks", async () => {
  const snapshot = fixture();
  snapshot.sets[0]!.proposals[0]!.body[0]!.text = "Bad \u0001 char & <tag> *not bold*";
  const files = extract(buildInterimReport(snapshot, "birthday-party", generatedAt));
  expect(Object.keys(files)).toEqual([
    "[Content_Types].xml",
    "_rels/.rels",
    "word/_rels/document.xml.rels",
    "word/styles.xml",
    "word/header1.xml",
    "word/footer1.xml",
    "word/document.xml",
  ]);
  const doc = files["word/document.xml"]!;
  expect(doc).toContain('w:val="Heading1"');
  expect(doc).toContain("interim and unofficial");
  expect(doc).toContain("&amp; &lt;tag&gt; *not bold*");
  expect(doc).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
  expect(doc).toContain("•\t#3.a1 — Let members petition");
  expect(doc).not.toMatch(/<w:t[^>]*>- /);
});

it("the Word report names the organization and convention on every page, numbers its pages and lists its headings in a Word contents field", async () => {
  const snapshot = fixture();
  snapshot.organization = { name: "The Party & Friends" };
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.config.convention = { name: "Spring Convention", date: "2999-03-12" };
  const files = extract(buildInterimReport(snapshot, "birthday-party", generatedAt));
  expect(files["word/header1.xml"]).toContain("The Party &amp; Friends · The Birthday Party · Spring Convention, 12 Mar 2999");
  const footer = files["word/footer1.xml"]!;
  expect(footer).toContain("Interim and unofficial · Record revision 42");
  expect(footer).toContain('w:instr=" PAGE "');
  expect(footer).toContain('w:instr=" NUMPAGES "');
  const doc = files["word/document.xml"]!;
  expect(doc).toContain('<w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/>');
  expect(doc.match(/TOC \\o "2-3"/g)).toHaveLength(1);
  expect(doc.match(/w:fldCharType="(begin|end)"/g)).toEqual(['w:fldCharType="begin"', 'w:fldCharType="end"']);
  // The field is filled with the headings it lists, in order, and sits before the first of them.
  const listed = [...doc.matchAll(/<w:pStyle w:val="TOC[12]"\/>.*?<w:t xml:space="preserve">([^<]*)<\/w:t>/g)].map((m) => m[1]);
  expect(listed.slice(0, 2)).toEqual(["On an earlier text", "Recommended proposals"]);
  expect(doc.indexOf("TOCHeading")).toBeLessThan(doc.indexOf(">On an earlier text<", doc.indexOf('fldCharType="end"')));
  expect(files["word/styles.xml"]).toContain('w:styleId="TOC1"');
  expect(files["[Content_Types].xml"]).toContain("/word/footer1.xml");
});

it("leaves every comment out of the Word report and keeps them in the zip's report.md", async () => {
  const snapshot = fixture();
  const proposals = snapshot.sets.find((s) => s.id === "birthday-party")!.proposals;
  const comment = (body: string) => ({ by: "Commenter Hidden", createdAt: "2026-11-20", quote: `quoted ${body}`, body });
  proposals.find((p) => p.id === "3")!.comments = [comment("on the minority report")];
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  const doc = extract(buildInterimReport(snapshot, "birthday-party", generatedAt))["word/document.xml"]!;
  for (const text of ["A useful change.", "quoted on the minority report", "on the minority report"]) {
    expect(report).toContain(text);
    expect(doc).not.toContain(text);
  }
  expect(doc).not.toContain("Commenter Hidden");
  expect(doc).not.toMatch(/>Comments</);
});

it("gives a turned-down proposal its result, count and recorded reason in the other-proposals line", async () => {
  const snapshot = fixture();
  const third = snapshot.sets.find((s) => s.id === "birthday-party")!.proposals.find((p) => p.id === "3")!;
  Object.assign(third, {
    status: "not-recommended",
    locked: true,
    statusHistory: [{ id: "9", status: "not-recommended", tally: { yes: 1, no: 6, abstain: 0 }, note: "Too wide for one vote" }],
  });
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  expect(report).toMatch(/- #3 — [^\n]*Not recommended, 1 yes, 6 no, 0 abstain\. Reason: Too wide for one vote\n/);
  // One whose words its parent has says only that.
  expect(report).toMatch(/- #3\.a1 — [^\n]*— In #3\n/);
});

it("the interim report is titled as a record of what the system showed, not as a committee document", async () => {
  const report = extract(await buildInterimRecord(fixture(), "birthday-party", origin, generatedAt))["report.md"]!;
  expect(report).toMatch(/^# Interim report — /);
  expect(report).toContain("This record is interim and unofficial.");
});

it("keeps a recommendation removed from the report under other proposals, marks a reserve item, and prints placement votes and corrected counts", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const first = set.proposals.find((p) => p.id === "1")!;
  const second = set.proposals.find((p) => p.id === "2")!;
  first.statusHistory[0]!.corrections = [
    {
      id: "20",
      tally: { yes: 2, no: 1, abstain: 0 },
      reason: "Miscopied",
      source: "Minutes p. 2",
      by: "Recorder Hidden",
      date: "2026-11-21",
      recordedAt: "2026-11-21T09:00:00Z",
    },
  ];
  first.placementHistory = [
    {
      id: "21",
      decision: "7",
      question: "Move #1 to the reserve list?",
      placement: "reserve",
      carried: true,
      boundRev: 6,
      date: "2026-11-21",
      by: "Recorder Hidden",
      tally: { yes: 3, no: 1, abstain: 0 },
      roll: [{ member: "Placement Voter", vote: "yes" }],
    },
  ];
  Object.assign(second, {
    locked: true,
    statusHistory: [{ id: "8", status: "recommended", tally: { yes: 4, no: 0, abstain: 0 } }],
    placementHistory: [
      {
        id: "22",
        decision: "8",
        question: "Remove #2 from the report?",
        placement: "cut",
        carried: true,
        boundRev: 1,
        date: "2026-11-21",
        by: "Recorder Hidden",
        tally: { yes: 5, no: 0, abstain: 0 },
      },
    ],
  });
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  const [pkg, other] = report.split("## Other proposals and amendments\n");
  expect(pkg).not.toContain("### #2");
  expect(other).toMatch(/#2 .*Recommended — removed from report by vote of 21 Nov 2026/);
  expect(pkg).toContain("Status: Recommended (if time permits)");
  expect(pkg).toContain("Tally: 2 yes, 1 no, 0 abstain");
  expect(pkg).toContain(
    "Count corrected to 2 yes, 1 no, 0 abstain, recorded by Recorder Hidden on 21 Nov 2026. Reason: Miscopied. Source: Minutes p. 2.",
  );
  expect(pkg).toContain("- Placement Voter — yes");
  expect(pkg).toContain(
    "Only if there is time · carried, 3 yes, 1 no, 0 abstain · 21 Nov 2026 · recorded by Recorder Hidden · motion: Move #1 to the reserve list?",
  );
});

it("puts items to ratify in their own part before the new ones (SPEC §5, R12)", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const first = set.proposals.find((p) => p.id === "1")!;
  Object.assign(first, {
    status: "ratify",
    passedFirst: "2025",
    statusHistory: first.statusHistory.map((e) => ({ ...e, status: "ratify" })),
  });
  set.config.statuses.find((s) => s.id === "ratify")!.label = "Vote [A]";
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  expect(report).toMatch(
    /## Recommended proposals\n[\s\S]*## Vote \\\[A\\\]\n\n### #1 [\s\S]*Passed first: 2025; up for ratification as it stands[\s\S]*## New proposals\n\n### #2 /,
  );
});

it("lists held-over items with their date and reason", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const held = set.proposals.find((p) => p.id === "3.a1")!;
  Object.assign(held, {
    status: "discussing",
    parentId: undefined,
    stateHistory: [{ id: "h", event: "held-over", by: "Chair", date: "2026-11-20", to: "2999-01-14", note: "Being redrafted." }],
  });
  const report = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt))["report.md"]!;
  expect(report).toMatch(/## Held over\n\n- #3\.a1 — .+ — until 14 Jan 2999\. Reason: Being redrafted\./);
  // Once, under "Held over": not again among the other proposals.
  expect(report.split("#3.a1 ")).toHaveLength(2);
});

it("writes a heading inside a passage as plain words in the Word report", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const first = set.proposals.find((p) => p.id === "1")!;
  const wording = first.statusHistory[0]!.wording!;
  const edits: [number, number, string[]][] = [[0, 1, ["### 2.14 Workplace Safety"]]];
  first.edits = { [set.documents[0]!.id]: edits };
  wording.edits = { [set.documents[0]!.id]: { baseSha: set.documents[0]!.base.sha, edits } };
  const doc = extract(buildInterimReport(snapshot, "birthday-party", generatedAt))["word/document.xml"]!;
  expect(doc).toContain("2.14 Workplace Safety");
  expect(doc).not.toContain("### 2.14");
});

it("keeps a number sign that opens a reason, which is not a heading of the rule text", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.proposals.find((p) => p.id === "1")!.statusHistory[0]!.note = "# 1 priority: cost";
  const doc = extract(buildInterimReport(snapshot, "birthday-party", generatedAt))["word/document.xml"]!;
  expect(doc).toContain("# 1 priority: cost");
});

it("says what became of the amendments of a proposal turned down, under a status of any id", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.config.statuses.push({ id: "declined", label: "Declined", applies_to: ["proposal"], decided: true });
  Object.assign(
    set.proposals.find((p) => p.id === "2")!,
    {
      status: "declined",
      locked: true,
      statusHistory: [{ id: "9", status: "declined", date: "2026-11-20", withoutObjection: true, asAmended: true }],
    },
  );
  const files = extract(await buildInterimRecord(snapshot, "birthday-party", origin, generatedAt));
  expect(files["report.md"]).toContain("— Declined, without objection · with its amendments");
});

it("says what a closing report is, names the time zone and leaves out what is behind", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.config.convention = { name: "Spring Convention", date: "2999-03-12" }; // after a close this is the next meeting, so it is not named
  const report = reportMarkdown(snapshot, set, generatedAt, { closing: true });
  expect(report).toContain("# Closing report — ");
  expect(report).toContain("Outcomes are as recorded at the close.");
  expect(report).toContain("Generated 21 Nov 2026, 12:05 UTC");
  expect(report).not.toContain("## On an earlier text");
});

it("lists an amendment whose wording its parent holds apart from proposals on an earlier text", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.proposals.find((p) => p.id === "3.a1")!.behind = { onto: "3", result: "empty" };
  delete set.proposals.find((p) => p.id === "3.a1")!.minorityReport;
  const report = reportMarkdown(snapshot, set, generatedAt);
  const earlier = report.split("\n## On an earlier text\n")[1]!.split("\n## ")[0]!;
  expect(earlier).not.toContain("#3.a1");
  const inParent = report.split("\n## Already in the proposal it amends\n")[1]!.split("\n## ")[0]!;
  expect(inParent).toMatch(/#3\.a1 [^\n]*#3 already has this wording/);
  expect(report).not.toContain("already fully in the current text");
  // The closing report has neither list.
  expect(reportMarkdown(snapshot, set, generatedAt, { closing: true })).not.toContain("## Already in the proposal it amends");
});

it("prints one decision for a result recorded again, its recorder where names are served, and a reserve vote with its own count", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const first = set.proposals.find((p) => p.id === "1")!;
  const [decision] = first.statusHistory;
  first.statusHistory = [{ ...decision!, id: "5" }, { id: "6", status: "draft", reconsiders: "5" }, decision!];
  first.placementHistory = [
    {
      id: "p",
      decision: "7",
      question: "Hear it last?",
      placement: "reserve",
      carried: true,
      boundRev: 6,
      date: "2026-11-21",
      by: "Recorder Hidden",
      tally: { yes: 7, no: 1, abstain: 0 },
    },
  ];
  const item = (snap: Snapshot) =>
    reportMarkdown(
      snap,
      snap.sets.find((s) => s.id === set.id)!,
      generatedAt,
    )
      .split("\n### #1 ")[1]!
      .split("\n### ")[0]!;
  const named = item(snapshot);
  expect(named.split("\n")[0]).toBe("— First by number (if time permits)");
  expect(named.match(/^Decision: /gm)).toHaveLength(1);
  expect(named).toContain("Recorded by: Recorder Hidden");
  expect(named).toContain(
    "Only if there is time · carried, 7 yes, 1 no, 0 abstain · 21 Nov 2026 · recorded by Recorder Hidden · motion: Hear it last?",
  );
  snapshot.visibility = "redacted";
  expect(item(redactSnapshot(snapshot))).not.toContain("Recorded by:");
});

it("says under an item which other recommended proposals change the same provision", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const [first, second] = set.proposals;
  delete first!.behind;
  delete second!.behind;
  second!.edits = structuredClone(first!.edits);
  second!.locked = true;
  second!.statusHistory = structuredClone(first!.statusHistory);
  const report = reportMarkdown(snapshot, set, generatedAt);
  const item = report.split("\n### #1 ")[1]!.split("\n### ")[0]!;
  expect(item).toMatch(/\nAlso changes this \w+: #2\.\n/);
});

it("reads a deployed record again before a download, and makes none from a read that fails", async () => {
  const old = fixture();
  const fresh = { ...old, revision: 43 };
  let held: Snapshot | null = old;
  const read = async () => {
    held = fresh;
  };
  expect(await recordToDownload(true, read, () => held)).toBe(fresh);
  expect(
    await recordToDownload(
      true,
      () => Promise.reject(new Error("offline")),
      () => old,
    ),
  ).toBeNull();
  // Refused: the record is dropped, so there is nothing to make a file from.
  expect(
    await recordToDownload(
      true,
      async () => {
        held = null;
      },
      () => held,
    ),
  ).toBeNull();
  // A static copy has nothing newer to read.
  expect(
    await recordToDownload(
      false,
      () => Promise.reject(new Error("offline")),
      () => old,
    ),
  ).toBe(old);
});

it("prints the comments under every entry of report.md, and none in the Word file (SPEC §18)", async () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const [, , report3, child] = set.proposals;
  const said = (body: string, by = "Pat Member") => ({ by, createdAt: "2026-11-20", body });
  report3!.comments = [said("Said on the minority report.")];
  child!.comments = [said("Said on a proposal not recommended.")];
  set.proposals.push(
    {
      ...child!,
      id: "5",
      number: 1000,
      parentId: undefined,
      status: "discussing",
      comments: [said("Said on one held over.")],
      stateHistory: [{ id: "90", event: "held-over", by: "Chair", date: "2026-11-20", to: "2999-01-14" }],
    },
    { ...child!, id: "6", number: 1001, parentId: undefined, comments: [{ ...said(""), withdrawnAt: "2026-11-21T00:00:00Z" }] },
  );
  const text = reportMarkdown(snapshot, set, generatedAt);
  const other = text.split("## Other proposals and amendments\n")[1]!;
  // Nested under its own entry, so it is read as that entry's.
  expect(other).toMatch(/- #3\.a1 [^\n]*\n\n {2}Comment by Pat Member — 20 Nov 2026\n\n {6}Said on a proposal not recommended\.\n- #6 /);
  expect(other).toContain("Comment by Pat Member — 20 Nov 2026 (withdrawn by author)");
  expect(text.split("## Held over\n")[1]!.split("\n## ")[0]).toContain("      Said on one held over.");
  // Printed in its own section, not a second time in the closing list.
  expect(text.split("Said on the minority report.")).toHaveLength(2);
  const doc = extract(buildInterimReport(snapshot, "birthday-party", generatedAt))["word/document.xml"]!;
  expect(doc).not.toContain("Said on");
});

it("prints a hold-over the committee got past, and not one it took back (SPEC §18)", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const first = set.proposals.find((p) => p.id === "1")!;
  const hold = { event: "held-over" as const, by: "Chair", date: "2026-11-10", note: "Numbers to check" };
  first.stateHistory = [
    { ...hold, id: "3", to: "2027-02-04" },
    { ...hold, id: "4", to: "2027-03-05" },
    { id: "5", event: "hold-undone", by: "Chair", date: "2026-11-10", undoes: "4" },
  ];
  const text = reportMarkdown(snapshot, set, generatedAt);
  expect(text).toContain("Held over until 4 Feb 2027 before it was decided. Reason: Numbers to check.");
  expect(text).not.toContain("5 Mar 2027");
});

// §20: the download is built from what this reader was served, so it cannot say more than the screens do.
it.each(["private", "redacted", "public"] as const)("prints only comments a %s instance serves its readers", async (visibility) => {
  const t = await openTestDb();
  onTestFinished(() => t.dispose());
  await addSet(t.db);
  await setDocument(t.db, "birthday-party", "bylaws", "# Bylaws\n\n## Article I\n\nThe name is A.\n");
  await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: "# Bylaws\n\n## Article I\n\nThe name is B.\n" } });
  await addComment(t.db, { proposal: "A", body: "An ordinary comment." });
  await addComment(t.db, { proposal: "A", body: "Words taken back." });
  await t.db.prepare("UPDATE comments SET withdrawn_at = ? WHERE body = 'Words taken back.'").bind("2026-11-20T00:00:00Z").run();
  await addComment(t.db, { proposal: "A", body: "A committee-only reply." });
  await t.db.prepare("UPDATE comments SET committee_only = 1, reply_id = 'r1' WHERE body = 'A committee-only reply.'").run();
  await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
  const raw = await assembleSnapshot(t.db);
  const snapshot = visibility === "redacted" ? redactSnapshot(raw) : raw;
  const text = reportMarkdown(snapshot, snapshot.sets[0]!, generatedAt);
  expect(text).toContain("An ordinary comment.");
  expect(text).not.toContain("A committee-only reply.");
  expect(text.includes("Words taken back.")).toBe(visibility === "private");
  if (visibility === "redacted") expect(text).not.toContain("Pat Member");
});

it("labels the Depends on line and the chair's Decided at or by note as the screens do (SPEC §18)", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  set.proposals.find((p) => p.id === "1")!.statusHistory[0]!.ballot = "group chat";
  const text = reportMarkdown(snapshot, set, generatedAt);
  expect(text).toContain("Depends on:\n\n    If the companion proposal passes");
  expect(text).toContain("Decided at or by:\n\n    group chat");
  expect(text).not.toMatch(/^(Condition|Ballot):/m);
});

it("has no heading for proposals on an earlier text when there are none, and says where a folded amendment went", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  for (const p of set.proposals) delete p.behind;
  Object.assign(
    set.proposals.find((p) => p.id === "3.a1")!,
    { state: "closed", folded: true },
  );
  const text = reportMarkdown(snapshot, set, generatedAt);
  expect(text).not.toContain("earlier text");
  expect(text).toMatch(/- #3\.a1 [^\n]*, taken into #3\b/);
  expect(text).not.toContain("(folded)");
});

it("heads each block of a live item with its place, the line about another proposal under it", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const [first, second] = set.proposals;
  delete first!.behind;
  delete second!.behind;
  const lines = set.documents[0]!.base.text.split("\n");
  const article = lines.findIndex((l) => l.startsWith("## "));
  const at = lines.findIndex((l, i) => i > article && l.trim() !== "" && !l.startsWith("#"));
  const edits: [number, number, string[]][] = [[at, at + 1, ["New line."]]];
  first!.edits = { [set.documents[0]!.id]: edits };
  first!.statusHistory[0]!.wording!.edits = { [set.documents[0]!.id]: { baseSha: set.documents[0]!.base.sha, edits } };
  second!.edits = structuredClone(first!.edits);
  second!.statusHistory = structuredClone(first!.statusHistory);
  const report = reportMarkdown(snapshot, set, generatedAt);
  const item = report.split("\n### #1 ")[1]!.split("\n### ")[0]!;
  expect(item).toMatch(/\n#### The Birthday Party[^\n]* · [^\n]+\n\nAlso changes this \w+: #2\.\n/);
  expect(item.split("Also changes this")).toHaveLength(2);
});

it("says where each proposal a Depends on line names stands, and that an amendment to an item waits", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const first = set.proposals.find((p) => p.id === "1")!;
  first.condition = "Only if #2 passes";
  first.goesWith = ["2"];
  const child = set.proposals.find((p) => p.id === "3.a1")!;
  Object.assign(child, { id: "1.a1", parentId: "1", edits: { [set.documents[0]!.id]: [[0, 1, ["Another first line."]]] } });
  const item = (text: string) => text.split("\n### #1 ")[1]!.split("\n### ")[0]!;
  const live = item(reportMarkdown(snapshot, set, generatedAt));
  expect(live).toContain("Depends on:\n\n    Only if #2 (still to decide) passes");
  expect(live).toContain("\nGoes with #2 (still to decide)\n");
  expect(live).toMatch(/\nWording as decided: [^\n]*\n\nAn amendment is not yet decided: #1\.a1\.\n/);
  // Final for its year: nothing in it is still to be decided.
  const decided = decidedEntries(set, () => "Not reached");
  expect(reportMarkdown(snapshot, set, generatedAt, { closing: true, decided })).not.toContain("not yet decided");
});

it("heads a closing report's blocks with their places in the text they were decided on", () => {
  const snapshot = fixture();
  const set = snapshot.sets.find((s) => s.id === "birthday-party")!;
  const first = set.proposals.find((p) => p.id === "1")!;
  delete first.behind;
  const lines = set.documents[0]!.base.text.split("\n");
  const article = lines.findIndex((l) => l.startsWith("## "));
  const at = lines.findIndex((l, i) => i > article && l.trim() !== "" && !l.startsWith("#"));
  const edits: [number, number, string[]][] = [[at, at + 1, ["New line."]]];
  first.edits = { [set.documents[0]!.id]: edits };
  first.statusHistory[0]!.wording!.edits = { [set.documents[0]!.id]: { baseSha: set.documents[0]!.base.sha, edits } };
  const decided = decidedEntries(set, () => "Adopted");
  const report = reportMarkdown(snapshot, set, generatedAt, { closing: true, decided });
  expect(report).toMatch(/\n#### The Birthday Party[^\n]* · [^\n]+\n/);
});
