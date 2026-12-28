import {
  amendedWords,
  asksAdoption,
  ASKS_ADOPTION,
  countOf,
  mannerText,
  PLACEMENT_PHRASE,
  placementOf,
  standingDecision,
  tallyWords,
  restated,
  restatedWords,
} from "./decision";
import { markdownToDocx } from "./docx";
import { publishableMinority } from "./edition";
import { sha256Hex } from "./hash";
import { plainBlanks } from "./redline";
import { shownCarried } from "./proposalView";
import { isNoChange, moreSigners, NO_CHANGE_ASK, signerLine, waitingForSigners } from "./minority";
import {
  appliedRationales,
  docTitle,
  notRecommended,
  packageEntries,
  packageParts,
  proposalEntry,
  standingOf,
  type PackageEntry,
} from "./report";
import { minorityPointer, NOTHING_REPLACED, rationaleFor } from "./editionOutput";
import { fmtDate, fmtDateTime, fmtLocalDate, recordHeader } from "./format";
import { cycleProposals, isWithdrawn, underDecidedAgainst } from "./select";
import type { Correction, SetSnapshot, Snapshot, SnapProposal } from "./snapshot";
import { storeZip } from "./zip";

// Snapshot prose stays literal so it cannot introduce headings, links, or HTML into the report.
export const inline = (text: string): string =>
  text
    .replace(/\s*[\r\n]+\s*/g, " ")
    .replace(/[\\`*_\[\]<>#&~|]/g, "\\$&")
    .replace(/^(\d+)?([-+.)])(?=\s)/, "$1\\$2");
export const block = (text: string): string =>
  text
    .split(/\r\n|[\r\n]/)
    .map((line) => `    ${line}`)
    .join("\n");
const dateText = (date: string): string => inline(fmtDate(date));
/** Typed text as a sentence: it gets a full stop only if it does not end one itself. */
const sentence = (text: string): string => inline(/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const proposalTitle = (p: SnapProposal): string => `#${inline(p.id)} — ${inline(p.title)}`;
const status = (set: SetSnapshot, id: string): string => inline(set.config.statuses.find((s) => s.id === id)?.label ?? id);
const proposalStatus = (set: SetSnapshot, p: SnapProposal): string => {
  const state = isWithdrawn(p) ? " (withdrawn)" : p.folded ? " (folded)" : p.state === "closed" ? " (closed)" : "";
  const placed = placementOf(set, p);
  const where =
    placed?.placement === "reserve"
      ? " (if time permits)"
      : placed?.placement === "cut"
        ? ` — removed from report by vote${placed.vote?.date ? ` of ${dateText(placed.vote.date)}` : ""}`
        : "";
  return status(set, p.status) + state + where;
};
const corrected = (list: Correction[] | undefined): string[] =>
  (list ?? []).map(
    (c) =>
      `Count corrected to ${tallyWords(c.tally)} by ${inline(c.by)} on ${dateText(c.date)}. Reason: ${sentence(c.reason)} Source: ${sentence(c.source)}`,
  );

export function passageText(lines: string[], empty: string): string {
  if (!lines.length) return empty;
  if (lines.every((line) => line.trim() === "")) return lines.length === 1 ? "(blank line)" : `(${lines.length} blank lines)`;
  return block(lines.join("\n"));
}

/** A heading line of the rule text reads as its words in the Report, not as Markdown marks. */
const asWords = (lines: string[]) => lines.map((line) => line.replace(/^#{1,6} /, ""));

export const BEHIND = {
  rebased: "shown as if updated to the current text",
  conflict: "no longer fits the adopted text",
  empty: "already fully in the current text",
} as const;

function age(generatedAt: Date, snapshotAt: string): string {
  const seconds = Math.floor((generatedAt.getTime() - Date.parse(snapshotAt)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return "unavailable";
  const [amount, unit] =
    seconds >= 86400
      ? [Math.floor(seconds / 86400), "day"]
      : seconds >= 3600
        ? [Math.floor(seconds / 3600), "hour"]
        : seconds >= 60
          ? [Math.floor(seconds / 60), "minute"]
          : [seconds, "second"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

function proposalDetails(
  set: SetSnapshot,
  { p, decision, wordingProblem, passages, numberingProblems, citations }: PackageEntry,
  heading: string,
  comments: boolean,
): string[] {
  const lines = [`Status: ${proposalStatus(set, p)}`, `Proposed by: ${inline(p.author)}`];
  if (p.origin) lines.push("Origin:\n\n" + block(shownCarried(p.origin)));
  if (p.passedFirst) lines.push(`Passed first: ${inline(p.passedFirst)}; up for ratification as it stands`);
  if (p.condition) lines.push("Condition:\n\n" + block(p.condition));
  if (decision) {
    const counted = countOf(decision); // the latest correction's count, when there is one; a roll's own count without a tally
    const { tally } = counted;
    lines.push(
      `Decision: ${status(set, decision.status)}${decision.asAmended ? amendedWords(set.config.statuses.find((s) => s.id === decision.status)) : ""}`,
    );
    if (decision.withoutObjection) lines.push("Vote: without objection");
    if (decision.consensus) lines.push("Manner: by consensus");
    if (tally) lines.push(`Tally: ${tallyWords(tally)}`);
    if (counted.roll?.length) lines.push("Roll call:\n\n" + counted.roll.map((r) => `- ${inline(r.member)} — ${r.vote}`).join("\n"));
    lines.push(...corrected(decision.corrections));
    if (decision.by) lines.push(`Recorded by: ${inline(decision.by)}`);
    if (decision.date) lines.push(`Recorded on: ${dateText(decision.date)}`);
    if (decision.boundRev !== undefined)
      lines.push(
        restated(p, decision)
          ? restatedWords(decision.boundRev, p.parentId ? `#${p.parentId}` : undefined)
          : `Wording as decided: revision ${decision.boundRev}.`,
      );
    if (decision.ballot) lines.push("Ballot:\n\n" + block(decision.ballot));
    if (decision.note) lines.push("Decision note:\n\n" + block(decision.note));
  } else if (!wordingProblem) {
    lines.push("No standing decision is recorded.");
  }
  for (const v of p.placementHistory ?? []) {
    const manner = mannerText(v);
    lines.push(
      `Placement vote: ${inline(v.question)} — ${PLACEMENT_PHRASE[v.placement]}, ${v.carried ? "carried" : "did not carry"}${manner ? ` (${manner})` : ""}${v.date ? `, ${dateText(v.date)}` : ""}, recorded by ${inline(v.by)}.`,
    );
    const roll = countOf(v).roll;
    if (roll?.length) lines.push("Roll call:\n\n" + roll.map((r) => `- ${inline(r.member)} — ${r.vote}`).join("\n"));
    lines.push(...corrected(v.corrections));
  }

  for (const agreed of p.considerationHistory.filter((e) => e.action === "agree")) {
    lines.push(
      `Wording agreed: revision ${agreed.fromRev} to ${agreed.boundRev}, recorded by ${inline(agreed.by)} on ${dateText(agreed.date)}.`,
    );
    if (agreed.authorization) lines.push("Note on agreed wording:\n\n" + block(agreed.authorization));
  }
  if (p.behind && !isWithdrawn(p)) lines.push(`On an earlier text: ${BEHIND[p.behind.result]}.`);
  for (const message of numberingProblems ?? []) lines.push(`Numbering review required. ${inline(message)}`);
  for (const citation of citations ?? [])
    lines.push(
      `Review citation in ${inline(docTitle(set, citation.sourceDoc))} at line ${citation.sourceLine + 1}. Adopted ${inline(citation.from)} ${citation.to ? `becomes ${inline(citation.to)}` : "is deleted"} in ${inline(docTitle(set, citation.targetDoc))}.`,
    );
  const words = (text: string[]) => asWords(text.map((line) => plainBlanks(line, () => undefined, p.blanks)));
  for (const passage of passages) {
    lines.push(`${heading} ${inline(docTitle(set, passage.doc))}`, inline(passage.statement));
    lines.push(
      passage.insertionContext
        ? "Unchanged context:\n\n" + passageText(words(passage.insertionContext), "")
        : passage.current.length
          ? "Current text:\n\n" + passageText(words(passage.current), "")
          : NOTHING_REPLACED,
    );
    lines.push("Proposed text:\n\n" + passageText(words(passage.proposed), "(deletion)"));
  }
  if (wordingProblem) lines.push(wordingProblem);
  else if (!passages.length && !isNoChange(p) && p.behind?.result !== "conflict") lines.push("No change against the current text.");
  const accepted = appliedRationales(set, p);
  for (const section of p.body) {
    lines.push(`${heading} ${inline(section.heading)}`, block(section.text));
    const note = rationaleFor(accepted, section.heading);
    if (note) lines.push(inline(note));
  }
  const thread = comments ? p.comments : [];
  if (thread.length) lines.push(`${heading} Comments`);
  for (const c of thread) {
    const reply = c.replyTo === undefined ? undefined : p.comments.find((o) => o.id === c.replyTo);
    lines.push(
      `${reply ? `Reply to ${inline(reply.by)}` : "Comment"} by ${inline(c.by)} — ${dateText(c.createdAt)}${c.withdrawnAt ? " (withdrawn by author)" : ""}`,
    );
    if (c.quote) lines.push("Quoted text:\n\n" + block(c.quote));
    if (c.body) lines.push(block(c.body));
  }
  if (p.minorityReport) {
    const { for: target, declaredBy, declaredAt, signers } = p.minorityReport;
    lines.push(asksAdoption(p) ? ASKS_ADOPTION : `Minority report on #${inline(target)}.`);
    if (isNoChange(p)) lines.push(NO_CHANGE_ASK);
    lines.push(`Declared ${dateText(declaredAt)}${declaredBy ? ` by ${inline(declaredBy)}` : ""}.`);
    lines.push(signers.length ? "Signers:\n\n" + signers.map((s) => `- ${inline(signerLine(s))}`).join("\n") : "No signers recorded.");
  }
  return lines;
}

/**
 * `comments: false` is the Word file, which gets passed on; the zip's report.md keeps them (SPEC §18 Interim record).
 * A closing report goes without them only when they make it too large to store, and says so.
 * `closing` is the report a new term archives: final for its cycle, written on the server, so its times name UTC.
 */
export function reportMarkdown(
  snapshot: Snapshot,
  set: SetSnapshot,
  generatedAt: Date,
  { comments = true, closing = false, today = undefined as string | undefined } = {},
): string {
  const when = (iso: string) => (closing ? fmtDateTime(iso) : fmtLocalDate(iso, true));
  const report = [
    `# ${closing ? "Closing" : "Interim"} report — ${inline(set.config.name)}`,
    closing
      ? "The committee's report as it stood when the cycle closed. What the adopting meeting decided is in handover.md."
      : "This record is interim and unofficial.",
    `Generated ${when(generatedAt.toISOString())} from data as of ${inline(when(snapshot.generatedAt))} (age: ${age(generatedAt, snapshot.generatedAt)}).`,
    "Names of authors, recorders, commenters, and those who declared or signed a minority report come from the committee's list, matched to their verified sign-ins. Roll calls are entered by the recorder. Imported attributions come from the source record.",
  ];
  if (snapshot.visibility === "redacted")
    report.push("This record hides the names in name fields and roll calls. Names typed into free text are not hidden.");
  if (closing && !comments)
    report.push(
      "Comments are left out of this report to keep it small enough to store. The archive's proposals.md and backup.json have them.",
    );
  const behind = set.proposals.filter((p) => p.behind !== undefined && !isWithdrawn(p) && !underDecidedAgainst(set, p));
  if (!closing)
    report.push(
      "## On an earlier text",
      behind.length
        ? behind.map((p) => `- ${proposalTitle(p)} — ${BEHIND[p.behind!.result]}`).join("\n")
        : "No proposals are on an earlier text.",
    );

  const entries = packageEntries(set);
  const included = new Set(entries.map(({ p }) => p.id));
  // What Reports and the editions print: a reopened, under-signed or barred report is left out.
  const published = publishableMinority(snapshot, set, included);
  report.push("## Recommended proposals", "Each change is shown against the current text on its own.");
  if (!entries.length) report.push("No proposals are recommended.");
  const parts = packageParts(
    entries.map(({ p }) => p),
    (p) => status(set, p.status),
  );
  for (const [i, entry] of entries.entries()) {
    const part = parts.get(i);
    if (part) report.push(`## ${part}`);
    report.push(`### ${proposalTitle(entry.p)}`, ...proposalDetails(set, entry, "####", comments));
    const answers = published.filter((m) => m.minorityReport!.for === entry.p.id && m.id !== entry.p.id);
    if (answers.length) report.push(minorityPointer(answers.map((m) => inline(m.id))));
  }
  // One recorded as recommended is already printed above.
  const minority = published.filter((m) => !included.has(m.id));
  if (minority.length) report.push("## Minority reports");
  for (const m of minority)
    report.push(`### Minority report: ${proposalTitle(m)}`, ...proposalDetails(set, proposalEntry(set, m), "####", comments));
  // Short of signers: not printed as minority reports, but what its filer wrote is kept in the record.
  const waiting = waitingForSigners(snapshot, set).filter(({ p }) => !included.has(p.id));
  if (waiting.length) report.push("## Minority reports waiting for signers");
  for (const { p, needs } of waiting) {
    report.push(`### ${proposalTitle(p)}`, `Not printed as a minority report: it ${moreSigners(needs)}.`);
    for (const section of p.body) report.push(`#### ${inline(section.heading)}`, block(section.text));
  }
  // One waiting for signers is said once, there: standingOf counts it held where its vote is open.
  const held = standingOf(set, today, snapshot).held.filter(({ p }) => !waiting.some((w) => w.p.id === p.id));
  if (held.length)
    report.push(
      "## Held over",
      held.map(({ p, to, note }) => `- ${proposalTitle(p)} — until ${dateText(to)}${note ? `. Reason: ${inline(note)}` : ""}`).join("\n"),
    );
  // This cycle's other proposals: earlier cycles' closed ones are in their own archives (SPEC §11).
  const current = new Set(cycleProposals(set, set.config.cycle).map((p) => p.id));
  // A held-over one is listed under "Held over" above, once.
  const onHold = new Set(held.map(({ p }) => p.id));
  const others = set.proposals
    .filter((p) => !included.has(p.id) && !onHold.has(p.id) && current.has(p.id) && !waiting.some((w) => w.p.id === p.id))
    .sort((a, b) => a.number - b.number);
  const turnedDown = new Set(notRecommended(set).map(({ p }) => p.id));
  report.push(
    "## Other proposals and amendments",
    others.length
      ? others
          .map((p) => {
            const namedParent = /^amendment to #([\w-]+)/i.exec(p.title)?.[1];
            const parent = p.parentId && p.parentId !== namedParent ? ` (amendment to #${inline(p.parentId)})` : "";
            const decision = turnedDown.has(p.id) ? standingDecision(set, p) : null;
            const manner = decision
              ? mannerText(
                  decision,
                  set.config.statuses.find((s) => s.id === decision.status),
                )
              : "";
            const result = manner ? `, ${manner}` : "";
            const reason = decision?.note ? `. Reason: ${inline(decision.note)}` : "";
            return `- ${proposalTitle(p)}${parent} — ${proposalStatus(set, p)}${result}${reason}`;
          })
          .join("\n")
      : "None.",
  );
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
  if (!set) throw new Error("The set is missing from the snapshot.");
  return markdownToDocx(reportMarkdown(snapshot, set, generatedAt, { comments: false }), {
    header: recordHeader(snapshot.organization?.name, set.config),
    footer: `Interim and unofficial · Record revision ${snapshot.revision}`,
    at: generatedAt,
  });
}

/** Builds the report and the full snapshot the reader was authorized to load. */
export async function buildInterimRecord(
  snapshot: Snapshot,
  setId: string,
  origin: string,
  generatedAt = new Date(),
): Promise<Uint8Array<ArrayBuffer>> {
  const set = snapshot.sets.find((s) => s.id === setId);
  if (!set) throw new Error("The set is missing from the snapshot.");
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
    sets: snapshot.sets.map((s) => ({
      id: s.id,
      name: s.config.name,
      cycle: s.config.cycle,
      proposals: s.proposals.map(proposalRevision),
    })),
    sha256: Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name, text]) => [name, await sha256Hex(text)]))),
  };
  return storeZip({ ...files, "manifest.json": JSON.stringify(manifest, null, 2) + "\n" }, generatedAt);
}
