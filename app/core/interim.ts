import { chosenLine } from "./chosen";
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
  recordedBy,
} from "./decision";
import type { DecidedEntry } from "./closingReport";
import { markdownToDocx } from "./docx";
import { pluralWord } from "./edit/sections";
import { publishableMinority } from "./edition";
import { sha256Hex } from "./hash";
import { plainBlanks } from "./redline";
import { inParent, inParentChip, shownCarried } from "./proposalView";
import { isNoChange, moreSigners, NO_CHANGE_ASK, signerLine, waitingForSigners } from "./minority";
import {
  appliedRationales,
  docTitle,
  notRecommended,
  packageEntries,
  packageParts,
  proposalEntry,
  reserveLine,
  standingOf,
  waitingAmendmentsLine,
  type PackageEntry,
} from "./report";
import {
  blockAlsoLine,
  minorityPointer,
  NOTHING_REPLACED,
  placePassages,
  rationaleFor,
  type PlacedPassage,
  type PlaceSource,
} from "./editionOutput";
import { shortTitleOf } from "./docLabel";
import { goesWithLine } from "./goesWith";
import { conditionWords } from "./passageMates";
import { splitlines } from "./merge/merge";
import { fmtDate, fmtDateTime, fmtLocalDate, recordHeader } from "./format";
import { cycleProposals, isWithdrawn, underDecidedAgainst } from "./select";
import { ANONYMOUS } from "./redact";
import type { Correction, SetSnapshot, Snapshot, SnapProposal } from "./snapshot";
import { storeZip } from "./zip";

// Snapshot prose stays literal so it cannot introduce headings, links, or HTML into the report.
export const inline = (text: string): string =>
  text
    .replace(/\s*[\r\n]+\s*/g, " ")
    // "#L" names a proposal and is no heading: only a "#" that could open one is escaped.
    .replace(/[\\`*_\[\]<>&~|]|#(?![A-Za-z0-9])/g, "\\$&")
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
  const parent = inParent(set, p);
  if (parent) return inline(inParentChip(parent)); // as every screen says it: nothing is left to decide
  const state = isWithdrawn(p)
    ? " (withdrawn)"
    : p.folded
      ? `, taken into ${inline(`#${p.parentId}`)}`
      : p.state === "closed"
        ? " (closed)"
        : "";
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
      `Count corrected to ${tallyWords(c.tally)}${recordedBy(c.by) ? `, ${inline(recordedBy(c.by)!)}` : ""} on ${dateText(c.date)}. Reason: ${sentence(c.reason)} Source: ${sentence(c.source)}`,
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

/** The proposal an amendment's wording is already in: nothing about it waits on the adopted text. */
const heldByParent = (behind: SnapProposal["behind"]): string | undefined =>
  behind?.result === "empty" && behind.onto !== "adopted" ? behind.onto : undefined;

/**
 * The record a download is made from: a deployed instance's (`live`) is read again first, so the file is as new as the press. Null when that
 * read fails or is refused, and then no file is made from what the page held. A static copy has nothing newer to read.
 */
export async function recordToDownload(live: boolean, read: () => Promise<unknown>, held: () => Snapshot | null): Promise<Snapshot | null> {
  try {
    if (live) await read();
  } catch {
    return null;
  }
  return held();
}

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
  return `${amount} ${amount === 1 ? unit : pluralWord(unit)}`;
}

function commentLines(p: SnapProposal): string[] {
  return p.comments.flatMap((c) => {
    const reply = c.replyTo === undefined ? undefined : p.comments.find((o) => o.id === c.replyTo);
    return [
      `${reply ? `Reply to ${inline(reply.by)}` : "Comment"} by ${inline(c.by)} — ${dateText(c.createdAt)}${c.withdrawnAt ? " (withdrawn by author)" : ""}`,
      ...(c.quote ? ["Quoted text:\n\n" + block(c.quote)] : []),
      ...(c.body ? [block(c.body)] : []),
    ];
  });
}

/** Each hold-over the committee got past: it decided the proposal afterwards. One taken back never held it. */
function pastHolds(set: SetSnapshot, p: SnapProposal): string[] {
  const decision = standingDecision(set, p);
  if (!decision) return [];
  const history = p.stateHistory ?? [];
  const undone = new Set(history.map((e) => e.undoes));
  return history
    .filter((e) => e.event === "held-over" && e.to && !undone.has(e.id) && Number(e.id) < Number(decision.id))
    .map((e) => `Held over until ${dateText(e.to!)} before it was decided.${e.note ? ` Reason: ${sentence(e.note)}` : ""}`);
}

/** A line of a closing list with what belongs to it nested under it. */
const listItem = (line: string, under: string[]): string =>
  [
    `- ${line}`,
    ...under.map((text) =>
      text
        .split("\n")
        .map((l) => (l ? `  ${l}` : ""))
        .join("\n"),
    ),
  ].join("\n\n");

/** A live package entry, or a closing report's, which has its `outcome` and the `bases` its passages were decided on. */
type Entry = PackageEntry & Partial<DecidedEntry>;

/** Where each passage stands, and `also` moved to the block it is about. */
function placed(
  set: SetSnapshot,
  { p, passages, bases }: Entry,
  also: string | undefined,
): { passages: PlacedPassage[]; also: string | undefined } {
  const source: PlaceSource = (doc) => {
    const found = set.documents.find((d) => d.id === doc);
    if (!found) return undefined;
    const structure = set.config.documents.find((d) => d.id === doc)?.structure;
    const short = shortTitleOf(set.documents.map((d) => ({ id: d.id, title: docTitle(set, d.id) })));
    return { title: short.get(doc)!, base: splitlines(bases?.[doc] ?? found.base.text), structure };
  };
  return placePassages(passages, p.edits, source, also, (id) => set.proposals.find((x) => x.id === id)?.edits);
}

function proposalDetails(set: SetSnapshot, entry: Entry, heading: string, comments: boolean, also?: string): string[] {
  const { p, decision, wordingProblem, numberingProblems, citations } = entry;
  // A minority report nobody is to decide has no status to report: its section says what it is.
  const lines = [...(p.minorityReport && !decision ? [] : [`Status: ${proposalStatus(set, p)}`]), `Proposed by: ${inline(p.author)}`];
  if (p.origin) lines.push("Origin:\n\n" + block(shownCarried(p.origin)));
  if (p.passedFirst) lines.push(`Passed first: ${inline(p.passedFirst)}; up for ratification as it stands`);
  if (p.condition) lines.push("Depends on:\n\n" + block(conditionWords(set, p.condition)));
  if (p.goesWith) lines.push(inline(`Goes with ${conditionWords(set, goesWithLine(p))}`));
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
    if (recordedBy(decision.by)) lines.push(`Recorded by: ${inline(decision.by!)}`);
    if (decision.date) lines.push(`Recorded on: ${dateText(decision.date)}`);
    if (decision.boundRev !== undefined)
      lines.push(
        restated(p, decision)
          ? restatedWords(decision.boundRev, p.parentId ? `#${p.parentId}` : undefined)
          : `Wording as decided: revision ${decision.boundRev}.`,
      );
    if (decision.ballot) lines.push("Decided at or by:\n\n" + block(decision.ballot));
    if (decision.note) lines.push("Decision note:\n\n" + block(decision.note));
  } else if (!wordingProblem && !p.minorityReport) {
    lines.push("No standing decision is recorded.");
  }
  // A closing report is final: nothing in it is still to be decided.
  const waiting = entry.outcome === undefined ? waitingAmendmentsLine(set, p) : undefined;
  if (waiting) lines.push(inline(waiting));
  lines.push(...pastHolds(set, p));
  for (const v of p.placementHistory ?? []) {
    const manner = mannerText(v);
    lines.push(
      v.placement === "reserve"
        ? `${[reserveLine(v), recordedBy(v.by)]
            .filter((x) => x !== undefined)
            .map(inline)
            .join(" · ")} · motion: ${inline(v.question)}`
        : `Placement vote: ${inline(v.question)} — ${PLACEMENT_PHRASE[v.placement]}, ${v.carried ? "carried" : "did not carry"}${manner ? ` (${manner})` : ""}${v.date ? `, ${dateText(v.date)}` : ""}${recordedBy(v.by) ? `, ${inline(recordedBy(v.by)!)}` : ""}.`,
    );
    const roll = countOf(v).roll;
    if (roll?.length) lines.push("Roll call:\n\n" + roll.map((r) => `- ${inline(r.member)} — ${r.vote}`).join("\n"));
    lines.push(...corrected(v.corrections));
  }

  for (const agreed of p.considerationHistory.filter((e) => e.action === "agree")) {
    lines.push(
      `Wording agreed: revision ${agreed.fromRev} to ${agreed.boundRev}${recordedBy(agreed.by) ? `, ${inline(recordedBy(agreed.by)!)}` : ""} on ${dateText(agreed.date)}.`,
    );
    if (agreed.authorization) lines.push("Note on agreed wording:\n\n" + block(agreed.authorization));
  }
  const inParent = heldByParent(p.behind);
  if (p.behind && !isWithdrawn(p))
    lines.push(inParent ? `${inline(`#${inParent}`)} already has this wording.` : `On an earlier text: ${BEHIND[p.behind.result]}.`);
  for (const message of numberingProblems ?? []) lines.push(`Numbering review required. ${inline(message)}`);
  for (const citation of citations ?? [])
    lines.push(
      `Review citation in ${inline(docTitle(set, citation.sourceDoc))} at line ${citation.sourceLine + 1}. Adopted ${inline(citation.from)} ${citation.to ? `becomes ${inline(citation.to)}` : "is deleted"} in ${inline(docTitle(set, citation.targetDoc))}.`,
    );
  const words = (text: string[]) => asWords(text.map((line) => plainBlanks(line, () => undefined, p.blanks)));
  const { passages, also: unplaced } = placed(set, entry, also);
  for (const passage of passages) {
    lines.push(`${heading} ${inline(passage.place ?? docTitle(set, passage.doc))}`);
    if (passage.also) lines.push(inline(passage.also));
    lines.push(inline(passage.statement));
    lines.push(
      passage.insertionContext
        ? `${passage.contextLabel ?? "Unchanged context"}:\n\n` + passageText(words(passage.insertionContext), "")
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
  if (comments && p.comments.length) lines.push(`${heading} Comments`, ...commentLines(p));
  if (p.minorityReport) {
    const { for: target, declaredBy, declaredAt, signers } = p.minorityReport;
    lines.push(asksAdoption(p) ? ASKS_ADOPTION : `Minority report on #${inline(target)}.`);
    if (isNoChange(p)) lines.push(NO_CHANGE_ASK);
    lines.push(`Declared ${dateText(declaredAt)}${declaredBy ? ` by ${inline(declaredBy)}` : ""}.`);
    lines.push(signers.length ? "Signers:\n\n" + signers.map((s) => `- ${inline(signerLine(s))}`).join("\n") : "No signers recorded.");
  }
  // What no block could take stays with the item.
  if (unplaced) lines.push(inline(unplaced));
  return lines;
}

/**
 * `comments: false` is the Word file, which gets passed on; the zip's report.md keeps them (SPEC §18 Interim record).
 * A closing report goes without them only when they make it too large to store, and says so.
 * `closing` is the report a new term archives: final for its cycle, written on the server, so its times name UTC. `decided`: its
 * recommendations, each on the text it was decided on and with its outcome (SPEC §19), in place of the live package.
 */
export function reportMarkdown(
  snapshot: Snapshot,
  set: SetSnapshot,
  generatedAt: Date,
  {
    comments = true,
    closing = false,
    today = undefined as string | undefined,
    decided = undefined as readonly DecidedEntry[] | undefined,
  } = {},
): string {
  const when = (iso: string) => (closing ? fmtDateTime(iso) : fmtLocalDate(iso, true));
  const report = [
    `# ${closing ? "Closing" : "Interim"} report — ${inline(set.config.name)}`,
    closing
      ? "The committee's report as it stood when the cycle closed. Outcomes are as recorded at the close."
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
  if (!closing) {
    const earlier = behind.filter((p) => !heldByParent(p.behind));
    if (earlier.length)
      report.push("## On an earlier text", earlier.map((p) => `- ${proposalTitle(p)} — ${BEHIND[p.behind!.result]}`).join("\n"));
    const inParent = behind.filter((p) => heldByParent(p.behind));
    if (inParent.length)
      report.push(
        "## Already in the proposal it amends",
        inParent.map((p) => `- ${proposalTitle(p)} — ${inline(`#${p.behind!.onto}`)} already has this wording`).join("\n"),
      );
  }

  const entries: readonly Entry[] = decided ?? packageEntries(set);
  const included = new Set(entries.map(({ p }) => p.id));
  // What Reports and the editions print: a reopened, under-signed or barred report is left out.
  const published = publishableMinority(snapshot, set, included);
  report.push(
    "## Recommended proposals",
    decided
      ? "Each change is shown on its own, against the text it was decided on. What became of it is beside its title."
      : "Each change is shown against the current text on its own.",
  );
  if (!entries.length) report.push("No proposals are recommended.");
  const parts = packageParts(
    entries.map(({ p }) => p),
    (p) => status(set, p.status),
  );
  for (const [i, entry] of entries.entries()) {
    const part = parts.get(i);
    if (part) report.push(`## ${part}`);
    const reserve = entry.placement?.placement === "reserve" ? " (if time permits)" : "";
    const outcome = entry.outcome ? ` — ${inline(entry.outcome)}` : "";
    const also = decided ? undefined : blockAlsoLine(set, entry.p); // its lines are those of the text it was decided on
    report.push(`### ${proposalTitle(entry.p)}${reserve}${outcome}`, ...proposalDetails(set, entry, "####", comments, also));
    const chose = chosenLine(entry.p);
    if (chose) report.push(inline(chose));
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
    if (p.author !== ANONYMOUS) report.push(`Filed by ${inline(p.author)}.`);
    for (const section of p.body) report.push(`#### ${inline(section.heading)}`, block(section.text));
    if (comments && p.comments.length) report.push("#### Comments", ...commentLines(p));
  }
  // One waiting for signers is said once, there: standingOf counts it held where its vote is open.
  const standing = standingOf(set, today, snapshot);
  const held = standing.held.filter(({ p }) => !waiting.some((w) => w.p.id === p.id));
  const thread = (p: SnapProposal) => (comments ? commentLines(p) : []);
  if (held.length)
    report.push(
      "## Held over",
      held
        .map(({ p, to, note }) =>
          listItem(`${proposalTitle(p)} — until ${dateText(to)}${note ? `. Reason: ${inline(note)}` : ""}`, thread(p)),
        )
        .join("\n"),
    );
  // This cycle's other proposals: earlier cycles' closed ones are in their own archives (SPEC §11).
  const current = new Set(cycleProposals(set, set.config.cycle).map((p) => p.id));
  // A held-over one is listed under "Held over" above, once.
  const onHold = new Set(held.map(({ p }) => p.id));
  const others = set.proposals
    .filter((p) => !included.has(p.id) && !onHold.has(p.id) && current.has(p.id) && !waiting.some((w) => w.p.id === p.id))
    .sort((a, b) => a.number - b.number);
  const turnedDown = new Map(notRecommended(set).map((item) => [item.p.id, item]));
  // A signed minority report on another decision is not a proposal waiting for one.
  const reports = new Set(standing.minority.filter((p) => p.minorityReport!.for !== p.id && !p.locked).map((p) => p.id));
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
            const rival = turnedDown.get(p.id)?.competes;
            const competes = rival ? `, competing version of ${inline(rival.map((id) => `#${id}`).join(", "))}` : "";
            const stands = reports.has(p.id) ? `Minority report on ${inline(`#${p.minorityReport!.for}`)}` : proposalStatus(set, p);
            const line = `${proposalTitle(p)}${parent} — ${stands}${result}${competes}${reason}`;
            // A minority report printed above has its history and comments there.
            const above = minority.includes(p);
            return listItem(line, above ? [] : [...pastHolds(set, p), ...thread(p)]);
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
