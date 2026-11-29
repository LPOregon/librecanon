import { countOf, mannerText, PLACEMENT_PHRASE } from "./decision";
import { splitlines } from "./merge/merge";
import { hashFor } from "./route";
import { formalStatement } from "./notice";
import { fmtDate } from "./format";
import type { AcceptedRationale, Correction, CutItem, EditionDoc, FrozenPassage, FrozenProposal } from "./snapshot";

/** Who accepted a report explanation after the vote, and when (SPEC §5, #65): printed under the heading it fills. */
export const rationaleNote = (r: AcceptedRationale): string => `Explanation accepted after the vote by ${r.acceptedBy}, ${fmtDate(r.acceptedAt)}.`;
/** The note for the body section `heading`, if an acceptance filled it. */
export const rationaleFor = (rationales: AcceptedRationale[] | undefined, heading: string): string | undefined => {
  const r = rationales?.find(x => x.heading === heading);
  return r ? rationaleNote(r) : undefined;
};

export type EditionView = "report" | "notice" | "composite" | "supplement";

export const editionDesignation = (e: Pick<EditionDoc, "slug" | "designation">) =>
  e.designation === "final" ? "Final" : `${e.designation === "draft" ? "Draft" : "Supplement"} ${e.slug.split("-").at(-1)}`;
export const editionWarning = (e: EditionDoc, view: EditionView) =>
  [e.designation === "draft" && "DRAFT — not for adoption", view === "composite" && "Unofficial composite — not adopted text"].filter(Boolean).join(" · ");
export const editionIllustrationText = (composite: Extract<EditionDoc["composite"], { included: true }>) => {
  const ids = composite.ids ?? Object.keys(composite.choices ?? {});
  const picks = Object.entries(composite.blanks ?? {}).flatMap(([id, blanks]) => Object.entries(blanks).map(([key, value]) => `#${id} ${key}: ${value}`));
  return [`Illustrated selection: ${ids.map(id => "#" + id).join(", ")}`, ...picks].join(" · ");
};
export const editionMasthead = (e: EditionDoc) =>
  [e.v === 2 && e.organization, e.v === 2 && [e.committee, "Report", e.cycle].join(" "), editionDesignation(e), e.date].filter(Boolean).join(" · ");
export const editionItems = (e: EditionDoc, view: EditionView) => {
  const byId = new Map(e.proposals.map(p => [p.id, p]));
  const all = [...new Set([...e.package, ...e.proposals.filter(p => p.minorityReport).map(p => p.id)])];
  const ids = view === "notice" ? e.package : view === "supplement" && e.v === 2 ? e.supplement?.changed ?? [] : all;
  return ids.flatMap(id => byId.get(id) ?? []);
};
export const editionDecisions = (p: FrozenProposal) => p.statusHistory.filter(e => e.wording || e.id === p.decisionId);
export const editionDecisionText = (p: Pick<FrozenProposal, "statusHistory" | "decisionId" | "status" | "statusLabel">, e: FrozenProposal["statusHistory"][number]) =>
  [
    p.statusHistory.some(event => event.reconsiders === e.id) ? "Reconsidered decision" : p.decisionId === e.id ? "Standing decision" : "Earlier decision",
    e.status === p.status ? p.statusLabel ?? p.status : e.status, mannerText(e), e.date, e.by, e.note, e.ballot,
  ].filter(Boolean).join(" · ");

/** A placement vote as published: the question, what it proposed, whether it carried, how, when, by whom and on what reference. */
export const editionPlacementText = (e: NonNullable<FrozenProposal["placementHistory"]>[number]) =>
  ["Placement vote", e.question, PLACEMENT_PHRASE[e.placement], e.carried ? "carried" : "did not carry", mannerText(e), e.date, e.by, e.ballot].filter(Boolean).join(" · ");
/** A count correction as published: the corrected count, why, from what source, when and by whom. */
export const editionCorrectionText = (c: Correction) =>
  [`Count corrected to ${c.tally.yes} yes, ${c.tally.no} no, ${c.tally.abstain} abstaining`, c.reason, `source ${c.source}`, c.date, c.by].join(" · ");
/** A recorded roll call as published ("Name: yes, …"); empty when there is none. */
export const editionRollText = (e: Parameters<typeof countOf>[0]) => countOf(e).roll?.map(entry => `${entry.member}: ${entry.vote}`).join(", ") ?? "";
/** Ids the edition's appendix explains: each cut item and the amendments that left with it. */
export const editionCutIds = (e: EditionDoc) => new Set(e.v === 2 ? (e.cut ?? []).flatMap(c => [c.id, ...(c.amendments ?? []).map(a => a.id)]) : []);
/** The appendix entries a view shows: all of them, or in a supplement only those its changed list names. */
export const editionCutItems = (e: EditionDoc, view: EditionView): CutItem[] =>
  e.v !== 2 || view === "notice" ? [] : (e.cut ?? []).filter(c => view !== "supplement" || e.supplement?.changed.includes(c.id));
/** An appendix entry (#13): the recommendation it removed, the placement vote that removed it, each with its roll and corrections, and the amendments that left with it. */
export function editionCutLines(item: CutItem): string[] {
  const { decision, vote } = item;
  const roll = (e: Parameters<typeof countOf>[0]) => [editionRollText(e)].filter(Boolean);
  return [
    editionDecisionText({ statusHistory: [decision], decisionId: decision.id, status: decision.status, statusLabel: item.statusLabel }, decision),
    ...roll(decision), ...(decision.corrections ?? []).map(editionCorrectionText),
    editionPlacementText(vote), ...roll(vote), ...(vote.corrections ?? []).map(editionCorrectionText),
    ...(item.amendments?.length ? [`With its amendments ${item.amendments.map(a => `#${a.id} ${a.title}`).join(", ")}`] : []),
  ];
}
/** Where a frozen item sits in the report, for the line under its title. */
export const editionPlacementLabel = (p: FrozenProposal) => (p.placement === "reserve" ? "If time permits" : "");

export const editionBlankCandidates = (blanks: FrozenProposal["blanks"]) =>
  Object.entries(blanks).map(([key, blank]) => `[[${key}]] ${blank.label}: ${blank.candidates.join(", ")}`);
export const editionDocumentTitle = (e: EditionDoc, id: string) => e.v === 2 ? e.documents.find(d => d.id === id)?.title ?? id : id;

export function editionBoundPassages(e: EditionDoc, p: FrozenProposal, event: FrozenProposal["statusHistory"][number]): FrozenPassage[] | undefined {
  const binding = event.wording;
  if (!binding || binding.edits === null || e.v !== 2) return undefined;
  const edits = binding.edits === "current" ? Object.fromEntries(e.documents.map(d => [d.id, { baseSha: d.sha, edits: p.edits[d.id] ?? [] }])) : binding.edits;
  return Object.entries(edits).flatMap(([doc, bound]) => {
    const text = e.baseTexts[bound.baseSha];
    if (text === undefined) throw new Error("Published wording base is unavailable");
    const base = splitlines(text);
    return bound.edits.map(edit => ({
      doc, current: base.slice(edit[0], edit[1]), proposed: edit[2],
      statement: formalStatement(base, edit, editionDocumentTitle(e, doc)),
    }));
  });
}

export const editionLinks = (e: EditionDoc, browserUrl: string) => {
  const final = e.v === 2 ? e.supplement?.final : undefined;
  const url = (edition: string, complete = false) =>
    new URL(hashFor({ kind: "reports", set: e.set, edition, complete }), browserUrl).href;
  return { ...(final && { final: url(final) }), complete: url(e.slug, true) };
};

export function editionOutput(e: EditionDoc, view: EditionView, markdown: boolean, browserUrl?: string): string {
  const heading = (text: string, level: number) => markdown ? `${"#".repeat(level)} ${text}` : text;
  const lines: string[] = [heading(e.name, 1), editionMasthead(e)];
  const warn = editionWarning(e, view);
  if (warn) lines.push(warn);
  if (e.notes) lines.push(e.notes);
  if (view === "composite") {
    if (!e.composite.included || e.v !== 2 || !e.compositeTexts) throw new Error("Composite unavailable");
    lines.push(editionIllustrationText(e.composite));
    for (const doc of e.documents) {
      lines.push(heading(doc.title, 2), e.compositeTexts[doc.id] ?? "");
      for (const badge of e.compositeBadges?.[doc.id] ?? []) lines.push(`Line ${badge.line + 1}: ${badge.ids.map(id => "#" + id).join(", ")}`);
    }
    return lines.join("\n\n") + "\n";
  }
  lines.push(heading(view === "notice" ? "Notice of proposed amendments" : view === "supplement" ? "Supplement changes" : "Committee Report", 2));
  if (view === "notice") lines.push("Scope of notice: the committee’s proposed amendments and alternatives listed below.");
  else lines.push("Each proposal is shown against the current text at publication. Vote counts are yes–no–abstain.");
  lines.push("Deletions precede insertions in each redline.");
  if (view === "supplement" && browserUrl) {
    const links = editionLinks(e, browserUrl);
    if (links.final) lines.push(`Final: ${links.final}`);
    lines.push(`Complete package: ${links.complete}`);
  }
  if (e.v === 1) lines.push("Historical base text is unavailable for this edition.");
  const items = editionItems(e, view);
  const primary = items.filter(p => !p.minorityReport);
  const minority = items.filter(p => p.minorityReport);
  function addPassage(passage: FrozenPassage) {
    lines.push(heading(editionDocumentTitle(e, passage.doc), 4));
    if (view === "notice") lines.push(passage.statement);
    lines.push(`Current wording:\n${passage.current.join("\n") || "(insertion point)"}`,
      `Proposed amendment:\n${[...passage.current.map(line => "− " + line), ...passage.proposed.map(line => "+ " + line)].join("\n")}`,
      `Will read:\n${passage.proposed.join("\n") || "(deletion)"}`);
    if (passage.consequential && view !== "notice") lines.push(passage.consequential);
  }
  function addItem(p: FrozenProposal) {
    lines.push(heading(`#${p.id} — ${p.title}${p.reportNumber ? ` (Report ${p.reportNumber})` : ""}`, 3));
    if (editionPlacementLabel(p)) lines.push(editionPlacementLabel(p));
    if (p.origin) lines.push(`Origin: ${p.origin}`);
    if (p.locations?.length) lines.push(p.locations.join(" · "));
    if (p.procedure) lines.push([p.procedure.label, p.procedure.detail].filter(Boolean).join(" · "));
    if (p.condition) lines.push(`Condition: ${p.condition}`);
    if (p.alternatives?.length) lines.push(`Alternatives: ${p.alternatives.map(id => "#" + id).join(", ")}`);
    const answers = minority.filter(report => report.minorityReport?.for === p.id);
    if (view !== "notice" && answers.length) lines.push(`Minority report: ${answers.map(report => "#" + report.id).join(", ")}`);
    if (p.minorityReport) lines.push(`The undersigned, a minority of the committee, present their views on #${p.minorityReport.for} by leave of the convention.`,
      p.minorityReport.signers.map(s => s.note ? `${s.name} · ${s.note}` : s.name).join(", "));
    if (view !== "notice") {
      for (const part of p.body) {
        lines.push(heading(part.heading, 4), part.text);
        const note = rationaleFor(p.rationales, part.heading);
        if (note) lines.push(note);
      }
      for (const decision of editionDecisions(p)) {
        lines.push(editionDecisionText(p, decision));
        const roll = editionRollText(decision);
        if (roll) lines.push(roll);
        lines.push(...(decision.corrections ?? []).map(editionCorrectionText));
        if (decision.wording && decision.wording.edits !== "current") {
          lines.push(`Wording bound to revision ${decision.wording.boundRev}`);
          const bound = editionBoundPassages(e, p, decision);
          if (bound) for (const passage of bound) addPassage(passage);
          else lines.push("Historical wording is unavailable.");
          lines.push(...editionBlankCandidates(decision.wording.blanks));
        }
      }
      for (const vote of p.placementHistory ?? []) {
        lines.push(editionPlacementText(vote));
        const roll = editionRollText(vote);
        if (roll) lines.push(roll);
        lines.push(...(vote.corrections ?? []).map(editionCorrectionText));
      }
    }
    for (const passage of p.passages ?? []) addPassage(passage);
    lines.push(...editionBlankCandidates(p.blanks ?? {}));
  }
  primary.forEach(addItem);
  if (view !== "notice" && minority.length) {
    lines.push(heading("Minority reports", 2));
    minority.forEach(addItem);
  }
  if (view === "supplement" && e.v === 2) {
    const explained = editionCutIds(e);
    const removed = e.supplement?.changed.filter(id => !e.proposals.some(p => p.id === id) && !explained.has(id)) ?? [];
    if (removed.length) lines.push(`Removed from the package: ${removed.map(id => "#" + id).join(", ")}`);
  }
  if (view !== "notice" && e.v === 2 && e.interactions?.length) lines.push(heading("Interactions", 2), ...e.interactions);
  const cut = editionCutItems(e, view);
  if (cut.length) {
    lines.push(heading("Removed from the report", 2));
    for (const item of cut) lines.push(heading(`#${item.id} — ${item.title}`, 3), ...editionCutLines(item));
  }
  return lines.join("\n\n") + "\n";
}
