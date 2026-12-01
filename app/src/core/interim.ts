import { countOf, mannerText, PLACEMENT_PHRASE, placementOf } from "./decision";
import { markdownToDocx } from "./docx";
import { sha256Hex } from "./hash";
import { reportsAgainst } from "./minority";
import { appliedRationales, docTitle, packageEntries, packageParts, proposalEntry, type PackageEntry } from "./report";
import { rationaleFor } from "./editionOutput";
import { cycleProposals, isWithdrawn } from "./select";
import type { Correction, SetSnapshot, Snapshot, SnapProposal } from "./snapshot";
import { storeZip } from "./zip";

// Snapshot prose stays literal so it cannot introduce headings, links, or HTML into the report.
export const inline = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, " ")
  .replace(/[\\`*_\[\]<>#&~|]/g, "\\$&")
  .replace(/^(\d+)?([-+.)])(?=\s)/, "$1\\$2");
export const block = (text: string): string => text.split(/\r\n|[\r\n]/).map((line) => `    ${line}`).join("\n");
const proposalTitle = (p: SnapProposal): string => `#${inline(p.id)} — ${inline(p.title)}`;
const status = (set: SetSnapshot, id: string): string => inline(set.config.statuses.find((s) => s.id === id)?.label ?? id);
const proposalStatus = (set: SetSnapshot, p: SnapProposal): string => {
  const state = isWithdrawn(p) ? " (withdrawn)" : p.folded ? " (folded)" : p.state === "closed" ? " (closed)" : "";
  const placed = placementOf(set, p);
  const where = placed?.placement === "reserve" ? " (if time permits)"
    : placed?.placement === "cut" ? ` — removed from report by vote${placed.vote?.date ? ` of ${inline(placed.vote.date)}` : ""}` : "";
  return status(set, p.status) + state + where;
};
const corrected = (list: Correction[] | undefined): string[] => (list ?? []).map((c) =>
  `Count corrected to ${c.tally.yes} yes, ${c.tally.no} no, ${c.tally.abstain} abstain by ${inline(c.by)} on ${inline(c.date)}. Reason: ${inline(c.reason)}. Source: ${inline(c.source)}.`);

export function passageText(lines: string[], empty: string): string {
  if (!lines.length) return empty;
  if (lines.every((line) => line.trim() === "")) return lines.length === 1 ? "(blank line)" : `(${lines.length} blank lines)`;
  return block(lines.join("\n"));
}

const BEHIND = {
  rebased: "rebased onto the current text in the snapshot",
  conflict: "rebase conflict with affected wording unavailable",
  empty: "rebased with no remaining change against the current text",
} as const;

function age(generatedAt: Date, snapshotAt: string): string {
  const seconds = Math.floor((generatedAt.getTime() - Date.parse(snapshotAt)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "unavailable";
  const [amount, unit] = seconds >= 86400 ? [Math.floor(seconds / 86400), "day"]
    : seconds >= 3600 ? [Math.floor(seconds / 3600), "hour"]
    : seconds >= 60 ? [Math.floor(seconds / 60), "minute"] : [seconds, "second"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

function proposalDetails(set: SetSnapshot, { p, decision, wordingProblem, passages, numberingProblems, citations }: PackageEntry, heading: string): string[] {
  const lines = [`Status: ${proposalStatus(set, p)}`, `Proposed by: ${inline(p.author)}`];
  if (p.origin) lines.push("Origin:\n\n" + block(p.origin));
  if (p.passedFirst) lines.push(`Passed first: ${inline(p.passedFirst)}; up for ratification as it stands`);
  if (p.condition) lines.push("Condition:\n\n" + block(p.condition));
  if (decision) {
    const counted = countOf(decision); // the latest correction's count, when there is one; a roll's own count without a tally
    const { tally } = counted;
    lines.push(`Decision: ${status(set, decision.status)}${decision.asAmended ? " as amended" : ""}`);
    if (decision.withoutObjection) lines.push("Vote: without objection");
    if (decision.consensus) lines.push("Manner: by consensus");
    if (tally) lines.push(`Tally: ${tally.yes} yes, ${tally.no} no, ${tally.abstain} abstain`);
    if (counted.roll?.length) lines.push("Roll call:\n\n" + counted.roll.map((r) => `- ${inline(r.member)} — ${r.vote}`).join("\n"));
    lines.push(...corrected(decision.corrections));
    if (decision.by) lines.push(`Recorded by: ${inline(decision.by)}`);
    if (decision.date) lines.push(`Recorded on: ${inline(decision.date)}`);
    if (decision.boundRev !== undefined) lines.push(`Decision bound revision ${decision.boundRev}.`);
    if (decision.ballot) lines.push("Ballot:\n\n" + block(decision.ballot));
    if (decision.note) lines.push("Decision note:\n\n" + block(decision.note));
  } else if (!wordingProblem) {
    lines.push("No standing decision is recorded.");
  }
  for (const v of p.placementHistory ?? []) {
    const manner = mannerText(v);
    lines.push(`Placement vote: ${inline(v.question)} — ${PLACEMENT_PHRASE[v.placement]}, ${v.carried ? "carried" : "did not carry"}${manner ? ` (${manner})` : ""}${v.date ? `, ${inline(v.date)}` : ""}, recorded by ${inline(v.by)}.`);
    const roll = countOf(v).roll;
    if (roll?.length) lines.push("Roll call:\n\n" + roll.map((r) => `- ${inline(r.member)} — ${r.vote}`).join("\n"));
    lines.push(...corrected(v.corrections));
  }

  for (const agreed of p.considerationHistory.filter((e) => e.action === "agree")) {
    lines.push(`Wording agreed by consensus: revision ${agreed.fromRev} to ${agreed.boundRev}, recorded by ${inline(agreed.by)} on ${inline(agreed.date)}.`);
    if (agreed.authorization) lines.push("Note on agreed wording:\n\n" + block(agreed.authorization));
  }
  if (p.behind) lines.push(`Behind the current text: ${BEHIND[p.behind.result]}.`);
  for (const message of numberingProblems ?? []) lines.push(`Numbering review required. ${inline(message)}`);
  for (const citation of citations ?? []) lines.push(`Review citation in ${inline(docTitle(set, citation.sourceDoc))} at line ${citation.sourceLine + 1}. Adopted ${inline(citation.from)} ${citation.to ? `becomes ${inline(citation.to)}` : "is deleted"} in ${inline(docTitle(set, citation.targetDoc))}.`);
  for (const passage of passages) {
    lines.push(`${heading} ${inline(docTitle(set, passage.doc))}`, inline(passage.statement));
    lines.push("Current text:\n\n" + passageText(passage.current, "(insertion point)"));
    lines.push("Proposed text:\n\n" + passageText(passage.proposed, "(deletion)"));
  }
  if (wordingProblem) lines.push(wordingProblem);
  else if (!passages.length && p.behind?.result !== "conflict") lines.push("No change against the current text.");
  const accepted = appliedRationales(set, p);
  for (const section of p.body) {
    lines.push(`${heading} ${inline(section.heading)}`, block(section.text));
    const note = rationaleFor(accepted, section.heading);
    if (note) lines.push(inline(note));
  }
  if (p.comments.length) lines.push(`${heading} Comments`);
  for (const c of p.comments) {
    lines.push(`Comment by ${inline(c.by)} — ${inline(c.createdAt)}`);
    if (c.quote) lines.push("Quoted text:\n\n" + block(c.quote));
    lines.push(block(c.body));
  }
  if (p.minorityReport) {
    const { for: target, declaredBy, declaredAt } = p.minorityReport;
    // Earlier snapshots carried only signer names and the proposal the report answered.
    const signers = p.minorityReport.signers.map((s) => typeof s === "string" ? { name: s, note: undefined } : s);
    lines.push(`Minority report on #${inline(target)}.`);
    if (declaredAt) lines.push(`Declared ${inline(declaredAt)}${declaredBy ? ` by ${inline(declaredBy)}` : ""}.`);
    lines.push(signers.length ? "Signers:\n\n" + signers.map((s) => `- ${inline(s.name)}`).join("\n") : "No signers recorded.");
    for (const s of signers) if (s.note) lines.push(`Note from ${inline(s.name)}:\n\n${block(s.note)}`);
  }
  return lines;
}

export function reportMarkdown(snapshot: Snapshot, set: SetSnapshot, generatedAt: Date): string {
  const report = [
    `# Interim committee record — ${inline(set.config.name)}`,
    "This record is interim and unofficial.",
    `Generated ${generatedAt.toISOString()} from the snapshot generated ${inline(snapshot.generatedAt)} (age: ${age(generatedAt, snapshot.generatedAt)}).`,
    "LibreCanon attests roster names for authors, recorders, commenters, and minority-report declarers and signers from their verified sign-ins. Roll calls are entered by the recorder. Imported attributions come from the source record.",
  ];
  if (snapshot.visibility === "redacted") report.push("This snapshot hides structured names and named roll calls. Free prose is preserved.");
  const behind = set.proposals.filter((p) => p.behind !== undefined);
  report.push("## Behind the current text", behind.length
    ? behind.map((p) => `- ${proposalTitle(p)} — ${BEHIND[p.behind!.result]}`).join("\n")
    : "No proposals are behind.");

  const entries = packageEntries(set);
  const included = new Set(entries.map(({ p }) => p.id));
  report.push("## Approved package", "Each change is shown against the current text on its own.");
  if (!entries.length) report.push("No proposals are in the approved package.");
  const parts = packageParts(entries.map(({ p }) => p), (p) => status(set, p.status));
  for (const [i, entry] of entries.entries()) {
    const part = parts.get(i);
    if (part) report.push(`## ${part}`);
    report.push(`### ${proposalTitle(entry.p)}`, ...proposalDetails(set, entry, "####"));
    for (const minority of reportsAgainst(set, entry.p)) {
      if (included.has(minority.id)) report.push(`Minority report: ${proposalTitle(minority)} (in the approved package).`);
      else report.push(`#### Minority report: ${proposalTitle(minority)}`, ...proposalDetails(set, proposalEntry(set, minority), "#####"));
    }
  }
  // This cycle's other proposals: earlier cycles' closed ones are in their own archives (SPEC §11).
  const current = new Set(cycleProposals(set, set.config.cycle).map((p) => p.id));
  const others = set.proposals.filter((p) => !included.has(p.id) && current.has(p.id)).sort((a, b) => a.number - b.number);
  report.push("## Other proposals and amendments", others.length ? others.map((p) => {
    const parent = p.parentId ? ` (amendment to #${inline(p.parentId)})` : "";
    return `- ${proposalTitle(p)}${parent} — ${proposalStatus(set, p)}`;
  }).join("\n") : "None.");
  return report.join("\n\n") + "\n";
}

function proposalRevision(p: SnapProposal) {
  const boundRevs = new Set<number>();
  for (const entry of [...p.statusHistory, ...(p.considerationHistory ?? [])]) {
    const rev = entry.boundRev ?? entry.wording?.boundRev;
    if (rev !== undefined) boundRevs.add(rev);
    if ("fromRev" in entry && entry.fromRev !== undefined) boundRevs.add(entry.fromRev);
  }
  return { id: p.id, number: p.number, revision: p.revision, boundRevs: [...boundRevs].sort((a, b) => a - b) };
}

/** Just the readable report as a Word document, for members who want a document and not the archive. */
export function buildInterimReport(snapshot: Snapshot, setId: string, generatedAt = new Date()): Uint8Array<ArrayBuffer> {
  const set = snapshot.sets.find((s) => s.id === setId);
  if (!set) throw new Error("The ruleset is missing from the snapshot.");
  return markdownToDocx(reportMarkdown(snapshot, set, generatedAt));
}

/** Builds the report and the full snapshot the reader was authorized to load. */
export async function buildInterimRecord(snapshot: Snapshot, setId: string, origin: string, generatedAt = new Date()): Promise<Uint8Array<ArrayBuffer>> {
  const set = snapshot.sets.find((s) => s.id === setId);
  if (!set) throw new Error("The ruleset is missing from the snapshot.");
  const files = {
    "report.md": reportMarkdown(snapshot, set, generatedAt),
    "snapshot.json": JSON.stringify(snapshot, null, 2) + "\n",
  };
  const manifest = {
    generatedAt: generatedAt.toISOString(),
    snapshotGeneratedAt: snapshot.generatedAt,
    revision: snapshot.revision,
    instance: { origin, organization: snapshot.organization, branding: snapshot.branding, visibility: snapshot.visibility },
    reportSet: set.id,
    sets: snapshot.sets.map((s) => ({ id: s.id, name: s.config.name, cycle: s.config.cycle, proposals: s.proposals.map(proposalRevision) })),
    sha256: Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, text]) => [name, await sha256Hex(text)]))),
  };
  return storeZip({ ...files, "manifest.json": JSON.stringify(manifest, null, 2) + "\n" });
}
