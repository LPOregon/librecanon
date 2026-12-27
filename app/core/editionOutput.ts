import { askedSentence, asksAdoption, ASKS_ADOPTION, countOf, tallyWords, mannerText, PLACEMENT_PHRASE } from "./decision";
import { splitlines } from "./merge/merge";
import { hashFor } from "./route";
import { subUnitOf } from "./compute";
import { signerLine } from "./minority";
import { formalStatement } from "./notice";
import { packageParts, type ReportPassage } from "./report";
import { fmtLocalDate } from "./format";
import { markdownToDocx } from "./docx";
import { withoutRawHtml } from "./markdown";
import { insertionParagraph } from "./redline";
import type { AcceptedRationale, Correction, CutItem, EditionDoc, FrozenProposal } from "./snapshot";

/** The line under an item that points to its minority reports: "Minority report: #3", "Minority reports: #3, #4". */
export const minorityPointer = (ids: readonly string[]): string =>
  `Minority report${ids.length > 1 ? "s" : ""}: ${ids.map((id) => `#${id}`).join(", ")}`;

/** Who accepted a report explanation after the vote, and when (SPEC §5): printed under the heading it fills. */
const rationaleNote = (r: AcceptedRationale): string =>
  `Explanation accepted after the vote by ${r.acceptedBy}, ${fmtLocalDate(r.acceptedAt)}.`;
/** The note for the body section `heading`, if an acceptance filled it. */
export const rationaleFor = (rationales: AcceptedRationale[] | undefined, heading: string): string | undefined => {
  const r = rationales?.find((x) => x.heading === heading);
  return r ? rationaleNote(r) : undefined;
};

export type EditionView = "report" | "notice" | "composite" | "supplement";

export const editionDesignation = (e: Pick<EditionDoc, "slug" | "designation">) =>
  e.designation === "final" ? "Final" : `${e.designation === "draft" ? "Draft" : "Supplement"} ${e.slug.split("-").at(-1)}`;
export const editionWarning = (e: EditionDoc, view: EditionView) =>
  [e.designation === "draft" && "DRAFT — not for adoption", view === "composite" && "Unofficial full text as amended — not adopted text"]
    .filter(Boolean)
    .join(" · ");
export const editionIllustrationText = (composite: Extract<EditionDoc["composite"], { included: true }>) => {
  const ids = composite.ids ?? Object.keys(composite.choices ?? {});
  const picks = Object.entries(composite.blanks ?? {}).flatMap(([id, blanks]) =>
    Object.entries(blanks).map(([key, value]) => `#${id} ${key}: ${value}`),
  );
  return [`Illustrated selection: ${ids.map((id) => "#" + id).join(", ")}`, ...picks].join(" · ");
};
export const editionMasthead = (e: EditionDoc) =>
  [e.organization, [e.committee, "Report", e.cycle].join(" "), editionDesignation(e), fmtLocalDate(e.date)].filter(Boolean).join(" · ");
export const editionItems = (e: EditionDoc, view: EditionView) => {
  const byId = new Map(e.proposals.map((p) => [p.id, p]));
  const all = [...new Set([...e.package, ...e.proposals.filter((p) => p.minorityReport).map((p) => p.id)])];
  const ids = view === "notice" ? e.package : view === "supplement" ? (e.supplement?.changed ?? []) : all;
  return ids.flatMap((id) => byId.get(id) ?? []);
};
/** The decisions an edition prints: those that bound wording, the standing one, and any a placement vote targeted (its label names it). */
export const editionDecisions = (p: FrozenProposal) =>
  p.statusHistory.filter((e) => e.wording || e.id === p.decisionId || p.placementHistory?.some((v) => v.decision === e.id));
type DecisionOwner = Pick<FrozenProposal, "statusHistory" | "decisionId" | "status" | "statusLabel">;
type Status = FrozenProposal["statusHistory"][number];
type PlacementVote = NonNullable<FrozenProposal["placementHistory"]>[number];
type Roll = NonNullable<Correction["roll"]>;

/** `manner` defaults to the record's count now (corrected, if it was); an edition's history passes the count first recorded. */
export const editionDecisionText = (p: DecisionOwner, e: Status, manner = mannerText(e)) =>
  [
    p.statusHistory.some((event) => event.reconsiders === e.id)
      ? "Reconsidered decision"
      : p.decisionId === e.id
        ? "Standing decision"
        : "Earlier decision",
    e.status === p.status ? (p.statusLabel ?? p.status) : e.status,
    manner,
    e.date && fmtLocalDate(e.date),
    e.by,
    e.note,
    e.ballot,
  ]
    .filter(Boolean)
    .join(" · ");

/** A placement vote: `label` says whether it applies (see `editionPlacementLabelOf`), then the question, what it proposed, whether it carried, how, when, by whom and on what reference. */
export const editionPlacementText = (e: PlacementVote, label = "Placement vote", manner = mannerText(e)) =>
  [
    label,
    e.question,
    PLACEMENT_PHRASE[e.placement],
    e.carried ? "carried" : "did not carry",
    manner,
    e.date && fmtLocalDate(e.date),
    e.by,
    e.ballot,
  ]
    .filter(Boolean)
    .join(" · ");

/** Whether a frozen placement vote applies to the standing recommendation: only the last carried vote on that decision does (as `placementOf`). */
export function editionPlacementLabelOf(p: DecisionOwner & Pick<FrozenProposal, "placementHistory">, vote: PlacementVote): string {
  if (vote.decision !== p.decisionId) {
    const target = p.statusHistory.find((e) => e.id === vote.decision);
    const kind = p.statusHistory.some((e) => e.reconsiders === vote.decision) ? "a reconsidered" : "an earlier";
    const count = target && countOf(target).tally;
    const which = [target?.date && `of ${fmtLocalDate(target.date)}`, count && `(${tallyWords(count)})`].filter(Boolean).join(" ");
    return `Placement vote on ${kind} decision${which ? ` ${which}` : ""}${vote.carried ? ", no longer applies" : ""}`;
  }
  if (!vote.carried) return "Placement vote";
  return (p.placementHistory ?? []).filter((v) => v.carried && v.decision === p.decisionId).at(-1)?.id === vote.id
    ? "Placement vote in effect"
    : "Placement vote, replaced by a later placement vote";
}

const same = (a: Correction["tally"], b: Correction["tally"]) => tallyWords(a) === tallyWords(b);
const rollText = (roll: Roll) => roll.map((entry) => `${entry.member}: ${entry.vote}`).join(", ");
/** The votes a corrected roll changed ("Name: yes → no"); empty when none did. */
function rollChange(was: Roll, now: Roll): string {
  const before = new Map(was.map((entry) => [entry.member, entry.vote]));
  const after = new Map(now.map((entry) => [entry.member, entry.vote]));
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .filter((m) => before.get(m) !== after.get(m))
    .map((m) => `${m}: ${before.get(m) ?? "not listed"} → ${after.get(m) ?? "not listed"}`);
  return changed.length ? `Roll call corrected: ${changed.join(", ")}` : "";
}

/**
 * A vote as an edition prints it, from its frozen record (SPEC §5, §18): `head` with the count that stands and, when a correction
 * changed it, the one first recorded; the roll call that stands and the one first recorded; then each correction: the count it replaced
 * and the count it made, and what it did to the roll call, the last marked as the count that stands. Redacted editions carry no rolls.
 */
function voteLines(e: Status | PlacementVote, head: (manner: string) => string): string[] {
  const list = e.corrections ?? [];
  if (!list.length) return [head(mannerText(e)), ...(e.roll ? [`Roll call: ${rollText(e.roll)}`] : [])];
  // The count that stands leads (SPEC §18: the effective count as of publication); a correction is always a count (SPEC §5).
  const first = countOf({ tally: e.tally, roll: e.roll }).tally,
    now = countOf(e); // first: the record without its corrections
  const count = `${tallyWords(now.tally!)} · corrected${first && !same(first, now.tally!) ? `, first recorded ${tallyWords(first)}` : ""}`;
  const lines = [
    // The count that stands, then the as-amended mark, worded by the same formatter as a record without corrections.
    head("asAmended" in e && e.asAmended ? `${count} · ${mannerText({ asAmended: true, keptOut: e.keptOut })}` : count),
    ...(now.roll && e.roll && rollText(now.roll) === rollText(e.roll)
      ? [`Roll call as first recorded and as corrected: ${rollText(e.roll)}`]
      : [
          ...(now.roll ? [`Roll call as corrected: ${rollText(now.roll)}`] : []),
          ...(e.roll ? [`Roll call as first recorded: ${rollText(e.roll)}`] : []),
        ]),
  ];
  let tally = first,
    roll = e.roll;
  list.forEach((c, i) => {
    const last = i === list.length - 1;
    const what =
      tally && same(tally, c.tally)
        ? `Correction kept the count at ${tallyWords(c.tally)}`
        : `Count corrected ${tally ? `from ${tallyWords(tally)} ` : ""}to ${tallyWords(c.tally)}`;
    lines.push([what, c.reason, `source ${c.source}`, fmtLocalDate(c.date), c.by, last && "this count stands"].filter(Boolean).join(" · "));
    if (c.roll && roll) {
      const change = rollChange(roll, c.roll);
      if (change) lines.push(change);
    } else if (c.roll)
      lines.push(
        last
          ? "Roll call first recorded with this correction (shown as corrected)"
          : `Roll call recorded with this correction: ${rollText(c.roll)}`,
      );
    else if (roll) lines.push("Roll call not recorded with this correction");
    tally = c.tally;
    roll = c.roll;
  });
  return lines;
}
/** A decision's lines in an edition: its record, the roll call and each correction. */
export const editionDecisionLines = (p: DecisionOwner, e: Status) => voteLines(e, (manner) => editionDecisionText(p, e, manner));
/** A placement vote's lines in an edition, labelled by whether it applies to the standing recommendation. */
export const editionPlacementLines = (vote: PlacementVote, label: string) =>
  voteLines(vote, (manner) => editionPlacementText(vote, label, manner));
/** Ids the edition's appendix explains: each cut item and the amendments that left with it. */
export const editionCutIds = (e: EditionDoc) => new Set((e.cut ?? []).flatMap((c) => [c.id, ...(c.amendments ?? []).map((a) => a.id)]));
/** The appendix entries a view shows: all of them, or in a supplement only those its changed list names. */
export const editionCutItems = (e: EditionDoc, view: EditionView): CutItem[] =>
  view === "notice" ? [] : (e.cut ?? []).filter((c) => view !== "supplement" || e.supplement?.changed.includes(c.id));
/** An appendix entry: the recommendation it removed, the placement vote that removed it, each with its roll and corrections, and the amendments that left with it. */
export function editionCutLines(item: CutItem): string[] {
  const { decision, vote } = item;
  return [
    ...editionDecisionLines(
      { statusHistory: [decision], decisionId: decision.id, status: decision.status, statusLabel: item.statusLabel },
      decision,
    ),
    // The vote that removed it is by construction the one in effect on its standing decision.
    ...editionPlacementLines(vote, "Placement vote in effect"),
    ...(item.amendments?.length ? [`With its amendments ${item.amendments.map((a) => `#${a.id} ${a.title}`).join(", ")}`] : []),
  ];
}
/** Where a frozen item sits in the report, for the line under its title. */
export const editionPlacementLabel = (p: FrozenProposal) => (p.placement === "reserve" ? "If time permits" : "");

export const editionBlankCandidates = (blanks: FrozenProposal["blanks"]) =>
  Object.entries(blanks).map(([key, blank]) => `[[${key}]] ${blank.label}: ${blank.candidates.join(", ")}`);
export const editionDocumentTitle = (e: EditionDoc, id: string) => e.documents.find((d) => d.id === id)?.title ?? id;

/** Report passages and their insertion context, from the edition's adopted text and ordered edits. */
export function editionPassages(e: EditionDoc, p: FrozenProposal): ReportPassage[] {
  const inserted = new Map(
    e.documents.flatMap(({ id, sha }) => {
      const text = e.baseTexts[sha];
      const edits = (p.edits[id] ?? []).filter(([start, end, lines]) => start === end && lines.length > 0);
      return text !== undefined && edits.length ? [[id, { base: splitlines(text), edits }] as const] : [];
    }),
  );
  return (p.passages ?? []).map((passage) => {
    if (passage.current.length) return passage;
    const doc = inserted.get(passage.doc);
    // Pair by order, skipping insertions that made no passage; a length mismatch means the pairing can't be trusted.
    const at = doc?.edits.findIndex(([, , lines]) => lines.length === passage.proposed.length) ?? -1;
    const edit = at >= 0 ? doc!.edits.splice(0, at + 1).at(-1) : undefined;
    const insertionContext = doc && edit && insertionParagraph(doc.base, edit);
    return insertionContext ? { ...passage, insertionContext } : passage;
  });
}

export function editionBoundPassages(
  e: EditionDoc,
  p: FrozenProposal,
  event: FrozenProposal["statusHistory"][number],
): ReportPassage[] | undefined {
  const binding = event.wording;
  if (!binding || binding.edits === null) return undefined;
  const edits =
    binding.edits === "current"
      ? Object.fromEntries(e.documents.map((d) => [d.id, { baseSha: d.sha, edits: p.edits[d.id] ?? [] }]))
      : binding.edits;
  return Object.entries(edits).flatMap(([doc, bound]) => {
    const text = e.baseTexts[bound.baseSha];
    if (text === undefined) throw new Error("Published wording base is unavailable");
    const base = splitlines(text);
    return bound.edits.map((edit) => {
      const insertionContext = insertionParagraph(base, edit);
      return {
        doc,
        current: base.slice(edit[0], edit[1]),
        proposed: edit[2],
        statement: formalStatement(base, edit, editionDocumentTitle(e, doc), subUnitOf(e.documents.find((d) => d.id === doc)?.structure)),
        ...(insertionContext && { insertionContext }),
      };
    });
  });
}

export const editionLinks = (e: EditionDoc, browserUrl: string) => {
  const final = e.supplement?.final;
  const url = (edition: string, complete = false) => new URL(hashFor({ kind: "reports", set: e.set, edition, complete }), browserUrl).href;
  return { ...(final && { final: url(final) }), complete: url(e.slug, true) };
};

export function editionOutput(e: EditionDoc, view: EditionView, markdown: boolean, browserUrl?: string): string {
  const heading = (text: string, level: number) => (markdown ? `${"#".repeat(level)} ${text}` : text);
  const lines: string[] = [heading(e.name, 1), editionMasthead(e)];
  const done = () => {
    const out = lines.join("\n\n") + "\n";
    return markdown ? withoutRawHtml(out) : out;
  };
  const warn = editionWarning(e, view);
  if (warn) lines.push(warn);
  if (e.notes) lines.push(e.notes);
  if (view === "composite") {
    if (!e.composite.included || !e.compositeTexts) throw new Error("Composite unavailable");
    lines.push(editionIllustrationText(e.composite));
    for (const doc of e.documents) {
      lines.push(heading(doc.title, 2), e.compositeTexts[doc.id] ?? "");
      for (const badge of e.compositeBadges?.[doc.id] ?? [])
        lines.push(`Line ${badge.line + 1}: ${badge.ids.map((id) => "#" + id).join(", ")}`);
    }
    return done();
  }
  lines.push(
    heading(view === "notice" ? "Notice of proposed amendments" : view === "supplement" ? "Supplement changes" : "Committee Report", 2),
  );
  if (view === "notice") lines.push("This notice covers: the committee’s proposed amendments and competing versions listed below.");
  else lines.push("Each proposal is shown against the current text at publication.");
  lines.push("Deletions precede insertions in each redline.");
  if (view === "supplement" && browserUrl) {
    const links = editionLinks(e, browserUrl);
    if (links.final) lines.push(`Final: ${links.final}`);
    lines.push(`Complete edition: ${links.complete}`);
  }
  const items = editionItems(e, view);
  const primary = items.filter((p) => !p.minorityReport);
  const minority = items.filter((p) => p.minorityReport);
  function addPassage(passage: ReportPassage) {
    lines.push(heading(editionDocumentTitle(e, passage.doc), 4));
    if (view === "notice") lines.push(passage.statement);
    lines.push(
      passage.insertionContext
        ? `Unchanged context:\n${passage.insertionContext.join("\n")}`
        : `Current wording:\n${passage.current.join("\n") || "(insertion point)"}`,
      `Proposed amendment:\n${[...passage.current.map((line) => "− " + line), ...passage.proposed.map((line) => "+ " + line)].join("\n")}`,
      `Will read:\n${passage.proposed.join("\n") || "(deletion)"}`,
    );
    if (passage.consequential && view !== "notice") lines.push(passage.consequential);
  }
  function addItem(p: FrozenProposal) {
    lines.push(heading(`#${p.id} — ${p.title}${p.reportNumber ? ` (Report ${p.reportNumber})` : ""}`, 3));
    if (editionPlacementLabel(p)) lines.push(editionPlacementLabel(p));
    if (p.origin) lines.push(`Origin: ${p.origin}`);
    if (p.passedFirst) lines.push(`Passed first in ${p.passedFirst}: up for ratification as it stands.`);
    if (p.locations?.length) lines.push(p.locations.join(" · "));
    if (p.procedure) lines.push([p.procedure.label, p.procedure.detail].filter(Boolean).join(" · "));
    if (p.condition) lines.push(`Condition: ${p.condition}`);
    if (p.alternatives?.length) lines.push(`Competing versions: ${p.alternatives.map((id) => "#" + id).join(", ")}`);
    const answers = minority.filter((report) => report.minorityReport?.for === p.id && report.id !== p.id);
    if (view !== "notice" && answers.length) lines.push(minorityPointer(answers.map((report) => report.id)));
    if (p.minorityReport)
      lines.push(
        ...(asksAdoption(p)
          ? [ASKS_ADOPTION, askedSentence(p.id)]
          : [`The undersigned, a minority of the committee, present their views on #${p.minorityReport.for} by leave of the convention.`]),
        ...p.minorityReport.signers.map(signerLine),
      );
    if (view !== "notice") {
      for (const part of p.body) {
        lines.push(heading(part.heading, 4), part.text);
        const note = rationaleFor(p.rationales, part.heading);
        if (note) lines.push(note);
      }
      for (const decision of editionDecisions(p)) {
        lines.push(...editionDecisionLines(p, decision));
        if (decision.wording && decision.wording.edits !== "current") {
          lines.push(`Wording as decided: revision ${decision.wording.boundRev}`);
          const bound = editionBoundPassages(e, p, decision);
          if (bound) for (const passage of bound) addPassage(passage);
          else lines.push("Historical wording is unavailable.");
          lines.push(...editionBlankCandidates(decision.wording.blanks));
        }
      }
      for (const vote of p.placementHistory ?? []) lines.push(...editionPlacementLines(vote, editionPlacementLabelOf(p, vote)));
    }
    for (const passage of editionPassages(e, p)) addPassage(passage);
    lines.push(...editionBlankCandidates(p.blanks ?? {}));
  }
  const parts = packageParts(primary, (p) => p.statusLabel ?? p.status);
  primary.forEach((p, i) => {
    const part = parts.get(i);
    if (part) lines.push(heading(part, 2));
    addItem(p);
  });
  if (view !== "notice" && minority.length) {
    lines.push(heading("Minority reports", 2));
    minority.forEach(addItem);
  }
  if (view === "supplement") {
    const explained = editionCutIds(e);
    const removed = e.supplement?.removed.filter((id) => !explained.has(id)) ?? [];
    if (removed.length) lines.push(`Removed from the recommended proposals: ${removed.map((id) => "#" + id).join(", ")}`);
  }
  if (view !== "notice" && e.interactions?.length) lines.push(heading("Interactions", 2), ...e.interactions);
  const cut = editionCutItems(e, view);
  if (cut.length) {
    lines.push(heading("Removed from the report", 2));
    for (const item of cut) lines.push(heading(`#${item.id} — ${item.title}`, 3), ...editionCutLines(item));
  }
  return done();
}

/**
 * The edition as a Word document: the Markdown download, with each "Label:" block (a redline, the current wording) kept as
 * its own lines so a deletion never runs into the insertion after it. The masthead says whose record it is, the footer which edition.
 */
export function editionDocx(e: EditionDoc, view: EditionView, browserUrl?: string): Uint8Array<ArrayBuffer> {
  const markdown = editionOutput(e, view, true, browserUrl)
    .trimEnd()
    .split("\n\n")
    .map((chunk) => {
      const [label, ...rest] = chunk.split("\n");
      // A heading line of the rule text reads as its words on paper, not as Markdown marks.
      return rest.length && label!.endsWith(":")
        ? [label, ...rest.map((line) => "    " + line.replace(/^([−+] )?#{1,6} /, "$1"))].join("\n\n")
        : chunk;
    })
    .join("\n\n");
  return markdownToDocx(markdown, {
    header: [...new Set([e.organization, e.name])].join(" · "),
    footer: [editionDesignation(e), editionWarning(e, view)].filter(Boolean).join(" · "),
  });
}
