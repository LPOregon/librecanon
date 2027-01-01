// Pure helpers for Proposals and Reports: the committee's report order, pairwise conflict counts, and the package the Report and Notice show (SPEC §5; §6; §8; §18). No Svelte, no app state.
import { alsoHere } from "./alsoHere";
import { articlesTouched, combineSet, formalCite, procedureFor, ruleRank, subUnitOf } from "./compute";
import { asksAdoption, boundWording, isDecided, mannerText, placedInPackage, placementOf, standingDecision } from "./decision";
import type { Edit } from "./merge/merge";
import { mergedLines, splitlines } from "./merge/merge";
import { notForDecision, reportsAllowed, shortOfSigners, toDecide } from "./meeting";
import { waitingForSigners } from "./minority";
import { fmtDate } from "./format";
import { formalStatement, renumberingStatement } from "./notice";
import { heldNow, inParent, amendmentsToDecide } from "./proposalView";
import { competingIds, decidedAgainst, isAncestor, isWithdrawn, leftOutOfAll, selectionForMerge, type Selection } from "./select";
import { HEADING } from "./outline";
import { numberedSegments, proposalLocations, type Provision } from "./structuralNumbering";
import { headingContext, paragraphPassages, plainBlanks, type ParagraphPassage } from "./redline";
import type { CitationWarning } from "./structuralCitations";
import type {
  AcceptedRationale,
  EditionDoc,
  FrozenPassage,
  PlacementEntry,
  SetConfig,
  SetSnapshot,
  SnapProposal,
  Snapshot,
  StatusEntry,
} from "./snapshot";
import type { EditionExtras } from "./edition";

/** Open top-level proposals in the committee's report order: listed ids first as listed, the rest by number. Never inferred from kind or size. */
export function reportList(set: SetSnapshot): SnapProposal[] {
  const open = set.proposals.filter((p) => p.state === "open" && !p.parentId && !isWithdrawn(p));
  const listed = Array.isArray(set.config.report_order) ? (set.config.report_order as string[]) : [];
  const byId = new Map(open.map((p) => [p.id, p]));
  const first = listed.flatMap((id) => byId.get(id) ?? []);
  const seen = new Set(first.map((p) => p.id));
  const ordered = [...first, ...open.filter((p) => !seen.has(p.id)).sort((a, b) => a.number - b.number)];
  // Items to ratify (passed first at the last convention) come first, each part in the committee's order (SPEC §5, R12).
  return [...ordered.filter((p) => p.passedFirst !== undefined), ...ordered.filter((p) => p.passedFirst === undefined)];
}

/** A copy of `order` with `id` swapped with its neighbour; unchanged at either end or when absent. */
export function moveId(order: string[], id: string, by: -1 | 1): string[] {
  const i = order.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return [...order];
  const out = [...order];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** A copy of `order` with `id` moved to index `to`; unchanged when `id` is absent or `to` is out of range. */
export function moveTo(order: string[], id: string, to: number): string[] {
  const i = order.indexOf(id);
  if (i < 0 || to < 0 || to >= order.length || i === to) return [...order];
  const out = [...order];
  out.splice(i, 1);
  out.splice(to, 0, id);
  return out;
}

/**
 * Whether `p` no longer clashes with the rest: it was decided against, or it is under one that was and so cannot pass while that stands
 * (an amendment to a declared minority report still can). Worked out from the record each time, so a reopened decision brings it back.
 */
export const clashesNoMore = (set: SetSnapshot, p: SnapProposal): boolean =>
  decidedAgainst(set, p) || leftOutOfAll(set, asksAdoption).has(p.id);

/** Hard conflicts between open proposals, optionally limited to pairs involving one proposal. */
export function conflictMap(set: SetSnapshot, proposalId?: string): Map<string, string[]> {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  // A proposal decided against no longer clashes with the rest, nor does an amendment under it; its own page still lists what it would have.
  // An amendment whose words are in its parent is finished: the parent clashes for both.
  const under = leftOutOfAll(set, asksAdoption);
  const open = set.proposals.filter(
    (p) =>
      p.state === "open" && !isWithdrawn(p) && !inParent(set, p) && (p.id === proposalId || !(decidedAgainst(set, p) || under.has(p.id))),
  );
  const map = new Map<string, string[]>(open.map((p) => [p.id, []]));
  const pair = (a: string, b: string) => {
    if (isAncestor(byId, a, b) || isAncestor(byId, b, a)) return;
    if (combineSet(set, [a, b]).status !== "conflict") return;
    map.get(a)!.push(b);
    map.get(b)!.push(a);
  };
  if (proposalId !== undefined) {
    if (map.has(proposalId)) for (const { id } of open) if (id !== proposalId) pair(proposalId, id);
  } else {
    // O(n²) pairwise merges for the complete list.
    for (const [i, { id: a }] of open.entries()) for (const { id: b } of open.slice(i + 1)) pair(a, b);
  }
  return map;
}

/** True when `id` is not selected and conflicts with a selected proposal. */
export const conflictsWith = (map: Map<string, string[]>, id: string, selected: string[]): boolean =>
  !selected.includes(id) && (map.get(id) ?? []).some((o) => selected.includes(o));

/** A proposal whose whole change the adopted text already holds is finished business (SPEC §5): New term closes it, and no report prints it. */
const inAdoptedText = (p: SnapProposal): boolean => p.behind?.onto === "adopted" && p.behind.result === "empty";

/** Its wording is already in the text it changes, so nothing is left to decide; an open vote still has to be closed. */
const settledByText = (p: SnapProposal): boolean => p.behind?.result === "empty" && !p.locked;

/**
 * What leaves the package because the adopted text already holds it (SPEC §5), in report order: the recommendations it holds (`adopted`), and
 * the amendments the committee recommended or adopted that leave with one although their own change is not in the text (`withParent`).
 */
export function leftOut(set: SetSnapshot): { adopted: SnapProposal[]; withParent: Array<{ p: SnapProposal; parent: string }> } {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const adopted: SnapProposal[] = [];
  const withParent: Array<{ p: SnapProposal; parent: string }> = [];
  const under = (id: string, top: string): void => {
    for (const p of set.proposals.filter((c) => c.parentId === id && c.state === "open")) {
      const def = set.config.statuses.find((x) => x.id === p.status);
      if (def?.in_package === true || (isDecided(set, p) && def?.enables_fold === true)) {
        // No edits left and no conflict: the text holds this one's change as well.
        if (p.behind?.result !== "conflict" && Object.values(p.edits).every((edits) => !edits.length)) adopted.push(p);
        else withParent.push({ p, parent: top });
      }
      under(p.id, top);
    }
  };
  for (const p of reportList(set))
    if (inAdoptedText(p) && placedInPackage(set, p, byId)) {
      adopted.push(p);
      under(p.id, p.id);
    }
  return { adopted, withParent };
}

/** The committee's package: open, non-withdrawn proposals whose status is `in_package`, top-level ones in report order, each amendment right after its top-level ancestor. */
export function packageList(set: SetSnapshot): SnapProposal[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  // An item under a withdrawn or closed ancestor is out too (SPEC §5).
  const live = (p: SnapProposal): boolean => {
    for (let a = p.parentId ? byId.get(p.parentId) : undefined; a; a = a.parentId ? byId.get(a.parentId) : undefined) {
      if (a.state !== "open" || isWithdrawn(a) || inAdoptedText(a)) return false;
    }
    return !inAdoptedText(p);
  };
  // A recommendation removed from the report by a placement vote leaves the package, and its amendments with it.
  const inPkg = (p: SnapProposal) => p.state === "open" && !isWithdrawn(p) && placedInPackage(set, p, byId) && live(p);
  const top = (p: SnapProposal): SnapProposal => (p.parentId && byId.has(p.parentId) ? top(byId.get(p.parentId)!) : p);
  const tops = reportList({ ...set, proposals: set.proposals.filter((p) => !p.parentId && inPkg(p)) } as SetSnapshot);
  const kids = set.proposals.filter((p) => p.parentId && inPkg(p)).sort((a, b) => a.number - b.number);
  const under = (t: SnapProposal) => kids.filter((k) => top(k).id === t.id);
  const placed = new Set(tops.flatMap((t) => under(t).map((k) => k.id)));
  return [...tops.flatMap((t) => [t, ...under(t)]), ...kids.filter((k) => !placed.has(k.id))];
}

/** What the committee puts in order and ranks (SPEC §5): the package's top-level items. */
export const packageItems = (set: SetSnapshot): SnapProposal[] => packageList(set).filter((p) => !p.parentId);

/** `ids` with the items to ratify first (SPEC §5); each part keeps its own order. */
export function ratifyFirst(items: readonly SnapProposal[], ids: string[]): string[] {
  const first = new Set(items.filter((p) => p.passedFirst !== undefined).map((p) => p.id));
  return [...ids.filter((id) => first.has(id)), ...ids.filter((id) => !first.has(id))];
}

/** The report order to store for the package as `order`: what is not in it keeps its place in `stored`, while it is still open. */
export function orderToStore(set: SetSnapshot, order: string[], stored: string[] | null): string[] {
  const open = new Set(reportList(set).map((p) => p.id));
  return [...order, ...(stored ?? []).filter((id) => !order.includes(id) && open.has(id))];
}

/**
 * Open top-level proposals the committee decided and left out of the package (not recommended), in report order: the Report closes with them,
 * title, result, count and reason, and the recommended proposals each was a competing version of.
 */
export function notRecommended(
  set: SetSnapshot,
): Array<{ p: SnapProposal; label: string; date?: string; manner?: string; reason?: string; competes?: string[] }> {
  const recommended = new Set(packageList(set).map((p) => p.id));
  return reportList(set)
    .filter((p) => isDecided(set, p) && set.config.statuses.find((x) => x.id === p.status)?.in_package !== true)
    .map((p) => {
      const e = standingDecision(set, p);
      const manner = e
        ? mannerText(
            e,
            set.config.statuses.find((x) => x.id === e.status),
          )
        : "";
      const competes = competingIds(set.proposals, p).filter((id) => recommended.has(id));
      return {
        p,
        label: set.config.statuses.find((x) => x.id === p.status)?.label ?? p.status,
        ...(e?.date && { date: e.date }),
        ...(manner && { manner }),
        ...(e?.note && { reason: e.note }),
        ...(competes.length > 0 && { competes }),
      };
    });
}

/** Under an item of the report (SPEC §18): the other recommended proposals that change the same provision. `rivals: false` where the item names its competing versions itself. */
export function alsoLine(set: SetSnapshot, p: SnapProposal, { rivals = true } = {}): string | undefined {
  const { unit, others } = alsoHere(set, p);
  const listed = others.filter((o) => o.standing === "recommended" && (rivals || !o.competes));
  if (!listed.length) return undefined;
  // Where `p` changes more than one place, "this" would not say which: each is listed with the places it shares.
  return listed.some((o) => o.at)
    ? `Also changed by: ${listed.map((o) => `#${o.p.id}${o.at ? ` at ${o.at}` : ""}`).join("; ")}.`
    : `Also changes this ${unit}: ${listed.map((o) => `#${o.p.id}`).join(", ")}.`;
}

/** Under an item's decision (SPEC §18): the amendments to it still to decide, which may yet change its wording. */
export function waitingAmendmentsLine(set: SetSnapshot, p: SnapProposal): string | undefined {
  const ids = amendmentsToDecide(set, p).map((a) => `#${a.id}`);
  if (!ids.length) return undefined;
  return `${ids.length > 1 ? "Amendments are" : "An amendment is"} not yet decided: ${ids.join(", ")}.`;
}

/** The line under a decision for the vote that heard its item only if there is time: it starts with that vote's own count. */
export const reserveLine = (vote: PlacementEntry): string =>
  [
    "Only if there is time",
    [vote.carried ? "carried" : "did not carry", mannerText(vote)].filter(Boolean).join(", "),
    vote.date && fmtDate(vote.date),
  ]
    .filter(Boolean)
    .join(" · ");

/** The second part's heading when a package holds items to ratify as well as new ones (SPEC §5, R12). */
export const NEW_PART = "New proposals";

/**
 * Where each part of a package starts, by index into `items` (already in package order, passed-first ones first): the passed-first part under
 * its items' status labels (each once), then the rest under `NEW_PART`. Empty when the package has only one kind, so it gets no extra heading.
 */
export function packageParts<T extends { passedFirst?: string }>(items: readonly T[], labelOf: (item: T) => string): Map<number, string> {
  const rest = items.findIndex((p) => p.passedFirst === undefined);
  if (items[0]?.passedFirst === undefined || rest < 0) return new Map();
  return new Map([
    [0, [...new Set(items.slice(0, rest).map(labelOf))].join(" · ")],
    [rest, NEW_PART],
  ]);
}

/** Missing report fields in the order the committee configured them. */
export function missingRequiredHeadings(template: SetConfig["template"], body: SnapProposal["body"]): string[] {
  return template
    .filter((field) => field.required && !body.some((section) => section.heading === field.heading && section.text.trim()))
    .map(({ heading }) => heading);
}

/**
 * The rationales accepted after the vote that the Report uses (SPEC §5): for each heading the template designates as rationale, the
 * latest acceptance bound to the standing decision and the revision it voted. Empty for an amendment or an undecided proposal.
 */
export function appliedRationales(set: SetSnapshot, p: SnapProposal): AcceptedRationale[] {
  // A declared minority report is not the committee's report: it keeps the words its signers voted on.
  const decision = p.parentId === undefined && p.minorityReport === undefined && p.rationales ? standingDecision(set, p) : null;
  if (!decision) return [];
  return set.config.template
    .filter((t) => t.role === "rationale")
    .flatMap(({ heading }) => {
      const latest = p
        .rationales!.filter((r) => r.heading === heading && r.decision === decision.id && r.revision === decision.boundRev)
        .sort((a, b) => Number(a.id) - Number(b.id))
        .at(-1);
      return latest ? [latest] : [];
    });
}

/**
 * The body the Report, its publication check and a frozen edition use: the voted sections, with each accepted rationale replacing that
 * heading's text, or inserted in template order when the revision has none. The voted revision itself is never changed.
 */
export function reportBody(set: SetSnapshot, p: SnapProposal): SnapProposal["body"] {
  const body = p.body.map((section) => ({ ...section }));
  const order = (heading: string) => set.config.template.findIndex((t) => t.heading === heading);
  for (const r of appliedRationales(set, p)) {
    const at = body.find((section) => section.heading === r.heading);
    if (at) at.text = r.text;
    else {
      const before = body.findIndex((section) => order(section.heading) > order(r.heading));
      body.splice(before === -1 ? body.length : before, 0, { heading: r.heading, text: r.text });
    }
  }
  return body;
}

/**
 * Package items whose explanation was written before the committee changed their wording (agreed wording, or an amendment folded in), with
 * no explanation accepted for the Report since.
 */
export function reasonsBeforeChange(set: SetSnapshot): SnapProposal[] {
  const headings = new Set(set.config.template.filter((t) => t.role === "rationale").map((t) => t.heading));
  const changed = (p: SnapProposal) =>
    set.proposals.some((c) => c.parentId === p.id && c.folded) ||
    // Wording saved since the agreed wording is the author's, who had the explanation in front of them.
    p.considerationHistory.some((e) => e.action === "agree" && e.boundRev >= (p.wordingRevision ?? 0));
  return packageList(set).filter(
    (p) => !p.parentId && changed(p) && p.body.some((x) => headings.has(x.heading) && x.text.trim()) && !appliedRationales(set, p).length,
  );
}

/** Run on the same package revisions the edition will freeze. Amendments use the parent's template. */
export function publicationFieldProblems(set: SetSnapshot): Array<{ id: string; headings: string[] }> {
  return packageList(set).flatMap((p) => {
    if (p.parentId) return [];
    const headings = missingRequiredHeadings(set.config.template, reportBody(set, p));
    return headings.length ? [{ id: p.id, headings }] : [];
  });
}

/** The package members that are on an earlier text: the Report and Notice refuse while any exist (committed text only, SPEC §8). */
export const behindInPackage = (set: SetSnapshot): SnapProposal[] => packageList(set).filter((p) => p.behind);

/** The title the set's configuration gives a document; its id when it gives none. */
export const docTitle = (set: SetSnapshot, id: string): string => set.config.documents.find((d) => d.id === id)?.title ?? id;

export type ReportPassage = FrozenPassage & { insertionContext?: string[] };

export type PackageEntry = {
  p: SnapProposal;
  decision: StatusEntry | null;
  wordingProblem?: string;
  /** Where a top-level recommendation sits in the report, and the vote that put it there; null for an amendment. */
  placement: ReturnType<typeof placementOf>;
  procedure: { label: string; detail?: string } | null;
  passages: ReportPassage[];
  numberingProblems?: string[];
  citations?: CitationWarning[];
};

/** A package item needs a standing decision whose bound wording can be reconstructed. */
export function packageWordingProblem(set: SetSnapshot, p: SnapProposal, decision = standingDecision(set, p)): string | undefined {
  if (!decision) return "No standing decision recorded";
  const kind = boundWording(set, p, decision).kind;
  if (kind === "unrecorded") return "Exact wording not recorded";
  if (kind === "unavailable") return "Exact wording unavailable";
  return undefined;
}

/** Edits as the passages a report prints: one per paragraph, but blank lines put in or taken out, which leave its words alone, as they are. */
export const reportPassages = (base: string[], edits: Edit[]): ParagraphPassage[] =>
  paragraphPassages(base, edits).flatMap((g) =>
    g.current.join("\n") === g.proposed.join("\n")
      ? g.edits.map((i) => ({ edits: [i], current: base.slice(edits[i]![0], edits[i]![1]), proposed: edits[i]![2] }))
      : [g],
  );

/** The standing decision, strictest amendment procedure and each edit with its formal statement (Notice, RONR 57:14). */
export function proposalEntry(set: SetSnapshot, p: SnapProposal, { verifyWording = false, showContext = true } = {}): PackageEntry {
  const decision = standingDecision(set, p);
  const placement = placementOf(set, p);
  const wordingProblem = verifyWording ? packageWordingProblem(set, p, decision) : undefined;
  // Procedure, numbering, and citations depend on the withheld passages.
  if (wordingProblem) return { p: { ...p, body: reportBody(set, p) }, decision, placement, wordingProblem, procedure: null, passages: [] };
  const procs: { label: string; detail?: string }[] = [];
  const passages: ReportPassage[] = [];
  const single = !p.behind ? combineSet(set, [p.id]) : undefined;
  const numberingProblems: string[] = [];
  for (const doc of set.documents) {
    const edits = (p.edits[doc.id] ?? []) as unknown as Edit[];
    if (edits.length === 0) continue;
    const lines = splitlines(doc.base.text);
    const structure = set.config.documents.find((d) => d.id === doc.id)?.structure;
    const unit = subUnitOf(structure);
    procs.push(procedureFor(set, doc.id, articlesTouched(lines, edits, unit)));
    const title = set.documents.length > 1 ? docTitle(set, doc.id) : null;
    const projection = single?.numbering[doc.id];
    const merge = single?.perDoc[doc.id];
    const rawHeads = (merge ? (mergedLines(lines, merge) ?? []) : []).filter((l) => HEADING.test(l));
    const proposedHeads = projection?.cleanLines?.filter((l) => HEADING.test(l));
    const problems = projection?.diagnostics.map((d) => d.message) ?? [];
    numberingProblems.push(...problems);
    // The merge can slide edits over blank lines. Follow the heading order through that slide.
    let heading = 0;
    let cursor = 0;
    const groups = new Map<string, Provision[]>();
    if (projection?.cleanLines)
      for (const h of projection.provisions) {
        if (h.adoptedLine === null || !h.adoptedLabel || !h.resultLabel || h.adoptedLabel === h.resultLabel) continue;
        const depth = HEADING.exec(lines[h.adoptedLine]!)?.[1]?.length;
        const parent = depth === 3 ? headingContext(lines, h.adoptedLine).find((l) => l.startsWith("## ")) : undefined;
        const noun = /^Plank /i.test(h.adoptedLabel)
          ? "Plank"
          : depth === 3
            ? (unit ?? "Section")
            : /^Rule /i.test(h.adoptedLabel)
              ? "Rule"
              : typeof structure === "object"
                ? structure.level1
                : "Article";
        const key = JSON.stringify([noun, parent?.slice(3) ?? ""]);
        groups.set(key, [...(groups.get(key) ?? []), h]);
      }
    const consequential = [...groups]
      .map(([key, group]) => {
        const [noun, parent] = JSON.parse(key) as [string, string];
        const sentence = renumberingStatement(group, noun);
        return parent ? `In ${parent}, the following numbers also change. ${sentence}` : sentence;
      })
      .join(" ");
    let first = true;
    const drafts: { edit: Edit; statement: string; consequential?: string }[] = [];
    for (const [start, end, authored] of edits) {
      heading += lines.slice(cursor, start).filter((l) => HEADING.test(l)).length;
      const proposed = authored.map((l) => {
        if (!HEADING.test(l)) return l;
        const n = heading++;
        return rawHeads[n] === l ? (proposedHeads?.[n] ?? l) : l;
      });
      cursor = end;
      const current = lines.slice(start, end);
      if (current.length === proposed.length && current.every((line, i) => line === proposed[i])) continue;
      let statement = formalStatement(lines, [start, end, proposed], title, unit);
      const after = lines.findIndex((line, i) => i >= start && HEADING.test(line));
      if (
        proposedHeads &&
        start === end &&
        proposed.some((l) => HEADING.test(l)) &&
        after >= 0 &&
        lines.slice(start, after).every((l) => !l.trim())
      ) {
        const touched = articlesTouched(lines, [[after, after + 1, []]], unit).at(-1);
        const where = touched ? formalCite(touched) : lines[after]!.replace(HEADING, "$2");
        statement = `To amend ${title ?? "the document"} by inserting “${proposed
          .filter((l) => l.trim())
          .map((l) => l.replace(HEADING, "$2"))
          .join(" ")}” before ${where}.`;
      }
      if (first && consequential) statement += ` ${consequential}`;
      drafts.push({ edit: [start, end, proposed], statement, ...(first && consequential && { consequential }) });
      first = false;
    }
    const words = (text: string) => plainBlanks(text, () => undefined, p.blanks);
    // One passage per paragraph, however many edits it has. Its lines keep their `[[blank]]` markers; each printer words them.
    for (const group of reportPassages(
      lines,
      drafts.map((d) => d.edit),
    )) {
      const mine = group.edits.map((i) => drafts[i]!);
      const renumbered = mine.find((d) => d.consequential)?.consequential;
      passages.push({
        doc: doc.id,
        current: group.current,
        proposed: group.proposed,
        statement: words(mine.map((d) => d.statement).join(" ")),
        ...(renumbered && { consequential: words(renumbered) }),
        ...(showContext && group.context && { insertionContext: group.context }),
      });
    }
  }
  const top = procs.sort((a, b) => ruleRank(set, a.label) - ruleRank(set, b.label))[0];
  return {
    p: { ...p, body: reportBody(set, p) },
    decision,
    placement,
    // Label and detail only: an edition freezes this, and restore refuses any other key (the live badge's `exceptional` flag is one).
    procedure: top?.label ? { label: top.label, ...(top.detail !== undefined && { detail: top.detail }) } : null,
    passages,
    ...(numberingProblems.length && { numberingProblems }),
    ...(single?.citations.length && { citations: single.citations }),
  };
}

export function packageEntries(set: SetSnapshot): PackageEntry[] {
  return packageList(set).map((p) => proposalEntry(set, p, { verifyWording: true }));
}

/** A printable what-if selection. Package entries elsewhere remain standalone. */
export function illustratedReport(set: SetSnapshot, selection: Selection) {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const ids = selectionForMerge(
    byId,
    [...new Set(selection.ids)].filter((id) => byId.has(id)),
  );
  const merged = combineSet(set, ids, selection.order);
  const documents = set.documents.map((d) => {
    const base = splitlines(d.base.text);
    const result = merged.perDoc[d.id]!;
    const numbering = merged.numbering[d.id]!;
    const locations = proposalLocations(
      base,
      numbering,
      ids.map((id) => [id, [...(byId.get(id)?.edits[d.id] ?? [])]]),
    );
    return { id: d.id, base, segments: numberedSegments(result.segments, numbering), locations, diagnostics: numbering.diagnostics };
  });
  const problem = ids.some((id) => byId.get(id)?.behind)
    ? "Update the selected proposals before printing a composite."
    : merged.status === "conflict"
      ? "Resolve the overlapping proposals before printing a composite."
      : documents.some((d) => d.diagnostics.length)
        ? "Review structural numbering before printing a composite."
        : merged.warnings.some((w) => w.startsWith("Competing versions selected"))
          ? "Choose among the selected competing versions before printing a composite."
          : !ids.length
            ? "Choose proposals to illustrate in the composite."
            : "";
  return { ids, documents, problem, citations: merged.citations };
}

/**
 * The proposals in each conflict a printable selection still holds, one group per conflict, split by whether the group is declared
 * alternatives (choose one: SPEC §5) or an overlap nobody declared (needs a ruling). Declared alternatives selected together without
 * overlapping text count too: they are a choice the illustration has to make.
 */
export function conflictGroups(set: SetSnapshot, report: Pick<ReturnType<typeof illustratedReport>, "ids" | "documents">) {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const declared = (a: string, b: string) => !!(byId.get(a)?.alternatives.includes(b) || byId.get(b)?.alternatives.includes(a));
  const seen = new Set<string>();
  const overlaps: string[][] = [];
  const alternatives: string[][] = [];
  const add = (ids: string[]) => {
    const key = [...ids].sort().join("|");
    if (seen.has(key)) return;
    seen.add(key);
    (ids.every((a, i) => ids.every((b, j) => i === j || declared(a, b))) ? alternatives : overlaps).push(ids);
  };
  for (const d of report.documents)
    for (const seg of d.segments) if (seg.kind === "conflict") add([...new Set(seg.sides.map((x) => x.id))]);
  for (const [i, a] of report.ids.entries())
    for (const b of report.ids.slice(i + 1)) if (declared(a, b) && !overlaps.some((g) => g.includes(a) && g.includes(b))) add([a, b]);
  return { overlaps, alternatives };
}

/** Where the committee's work stands (SPEC §18), what the report holds by status, and what is still to decide, amendments counted apart. */
export function standingOf(set: SetSnapshot, today?: string, snap?: Snapshot) {
  const top = packageList(set).filter((p) => !p.parentId);
  const amendments = set.proposals.filter((p) => p.parentId && toDecide(set, p));
  const unsigned = shortOfSigners(set, snap);
  const open = [...reportList(set).filter((p) => !isDecided(set, p) && !top.includes(p)), ...amendments].filter(
    (p) => !settledByText(p) && !unsigned(p),
  );
  const report = notForDecision(set, snap);
  const undecided = open.filter((p) => !heldNow(set, p, today) && !report(p));
  const short = new Set(snap ? waitingForSigners(snap, set).map((w) => w.p.id) : []);
  return {
    /** Declared minority reports with their signers, counted apart from the proposals. */
    minority: reportsAllowed(set, snap)
      ? set.proposals.filter((p) => !p.parentId && p.state === "open" && p.minorityReport !== undefined && !short.has(p.id))
      : [],
    inReport: set.config.statuses
      .filter((s) => s.in_package)
      .map((s) => ({ id: s.id, label: s.label, proposals: top.filter((p) => p.status === s.id) }))
      .filter((g) => g.proposals.length > 0),
    undecided: undecided.filter((p) => !p.parentId),
    amendments: undecided.filter((p) => p.parentId),
    voting: undecided.filter((p) => p.locked),
    held: open.flatMap((p) => {
      const held = heldNow(set, p, today);
      return held ? [{ p, ...held }] : [];
    }),
  };
}

/**
 * What the chair still has to settle before the delegate document (SPEC §18), over the committee's package: the items that stop
 * publication (wording that cannot be verified) and the ones that leave the delegate text open or doubtful. Blanks count as filled when
 * `picks` names a candidate; declared alternatives count as chosen when `chosen` (an illustration's ids) no longer holds them together.
 */
export function publishChecklist(
  set: SetSnapshot,
  entries: PackageEntry[],
  packaged: ReturnType<typeof illustratedReport>,
  picks: Selection["blanks"],
  chosen?: string[],
  snap?: Snapshot,
) {
  const pkg = packageList(set);
  const inPkg = new Set(pkg.map((p) => p.id));
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const topOf = (p: SnapProposal) => {
    let q = p;
    while (q.parentId && byId.has(q.parentId)) q = byId.get(q.parentId)!;
    return q;
  };
  const foldable = (p: SnapProposal) => {
    const def = set.config.statuses.find((x) => x.id === p.status);
    return isDecided(set, p) && def?.enables_fold === true && def.applies_to.includes("amendment");
  };
  const groups = conflictGroups(set, packaged);
  const unsigned = shortOfSigners(set, snap);
  const open = [
    ...reportList(set).filter((p) => !inPkg.has(p.id) && !standingDecision(set, p)),
    // One that amends the package is in `unsettled`.
    ...set.proposals.filter((p) => p.parentId && !inPkg.has(topOf(p).id) && toDecide(set, p)),
  ].filter((p) => !settledByText(p) && !unsigned(p));
  return {
    wording: entries.flatMap(({ p, wordingProblem }) => (wordingProblem ? [{ p, problem: wordingProblem }] : [])),
    overlaps: groups.overlaps,
    alternatives: groups.alternatives.filter((g) => !chosen || g.every((id) => chosen.includes(id))),
    unsettled: set.proposals
      .filter((p) => p.parentId && p.state === "open" && inPkg.has(topOf(p).id) && (foldable(p) || !isDecided(set, p)) && !settledByText(p))
      .map((p) => ({ p, parent: topOf(p).id, folds: foldable(p) })),
    undecided: open.filter((p) => !heldNow(set, p) && !notForDecision(set, snap)(p)),
    /** Minority reports short of signers: publication leaves them out. It warns and stops nothing. */
    unsigned: snap ? waitingForSigners(snap, set).filter(({ p }) => !inPkg.has(p.id)) : [],
    heldOver: open.flatMap((p) => {
      const to = heldNow(set, p)?.to;
      return to ? [{ p, to }] : [];
    }),
    blanks: pkg.flatMap((p) => {
      const names = Object.entries(p.blanks)
        .filter(([name, b]) => b.candidates.length > 0 && !b.candidates.includes(picks[p.id]?.[name] ?? ""))
        .map(([name, b]) => `${name} (${b.label})`);
      return names.length ? [{ p, names }] : [];
    }),
    citations: packaged.citations,
  };
}

const stableJson = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );

/** Held-over items by the date they were put off to, earliest first, each group in the order given. */
export function heldByDate<T extends { to: string }>(held: readonly T[]): Array<{ to: string; items: T[] }> {
  const groups = new Map<string, T[]>();
  for (const item of held) groups.set(item.to, [...(groups.get(item.to) ?? []), item]);
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([to, items]) => ({ to, items }));
}

/** Compare the report's stable working IDs. Report labels and position are independent of identity. */
export function diffEditions(older: EditionDoc & EditionExtras, newer: EditionDoc & EditionExtras) {
  const old = new Map(older.proposals.map((p) => [p.id, p]));
  const next = new Map(newer.proposals.map((p) => [p.id, p]));
  const added = newer.proposals.filter((p) => !old.has(p.id)).map((p) => p.id);
  const removed = older.proposals.filter((p) => !next.has(p.id)).map((p) => p.id);
  const common = newer.proposals.filter((p) => old.has(p.id)).map((p) => p.id);
  const changed = common.flatMap((id) => {
    const before = old.get(id);
    const after = next.get(id);
    if (!before || !after) return [];
    const reasons: string[] = [];
    if (before.reportNumber !== after.reportNumber) reasons.push("renumbered");
    if (before.status !== after.status || before.statusLabel !== after.statusLabel) reasons.push("status changed");
    // As typed: where a proposal the line names now stands is no change to this item.
    if ((before.conditionTyped ?? before.condition) !== (after.conditionTyped ?? after.condition)) reasons.push("Depends on line changed");
    // By who they are: where one left out has since got to is no change to this item.
    const tied = (p: typeof before) => (p.goesWith ?? []).map((other) => other.id);
    if (stableJson(tied(before)) !== stableJson(tied(after))) reasons.push("Goes with changed");
    const wording = (p: typeof before, edition: EditionDoc) =>
      p.passages
        ? p.passages.map((passage) => [passage, edition.documents.find((d) => d.id === passage.doc)?.title])
        : { edits: p.edits, bases: edition.documents.filter((d) => Object.hasOwn(p.edits, d.id)).map((d) => d.sha) };
    if (stableJson(wording(before, older)) !== stableJson(wording(after, newer)) || stableJson(before.blanks) !== stableJson(after.blanks))
      reasons.push("wording revised");
    if (
      stableJson(before.statusHistory) !== stableJson(after.statusHistory) ||
      before.decisionId !== after.decisionId ||
      stableJson(before.placementHistory ?? []) !== stableJson(after.placementHistory ?? [])
    )
      reasons.push("decision record changed");
    if (before.placement !== after.placement) reasons.push("placement changed");
    if (stableJson(before.body) !== stableJson(after.body)) reasons.push("report sections changed");
    const details = (p: typeof before) => [p.title, p.origin, p.minorityReport, p.alternatives, p.procedure, p.locations];
    if (stableJson(details(before)) !== stableJson(details(after))) reasons.push("report details changed");
    return reasons.length ? [{ id, reasons }] : [];
  });
  const previousOrder = older.package.filter((id) => newer.package.includes(id));
  const nextOrder = newer.package.filter((id) => older.package.includes(id));
  const reordered = nextOrder.some((id, index) => id !== previousOrder[index]);
  // The number an edition prints for an item: its stored report number, else its place in the package.
  const printed = (e: EditionDoc, id: string) => e.proposals.find((p) => p.id === id)?.reportNumber ?? e.package.indexOf(id) + 1;
  const moved = nextOrder
    .filter((id, index) => previousOrder.indexOf(id) !== index)
    .map((id) => ({ id, from: printed(older, id), to: printed(newer, id) }))
    .filter((m) => m.from !== m.to);
  const front: Array<[string, (e: EditionDoc & EditionExtras) => unknown]> = [
    ["Title", (e) => e.name],
    ["Date", (e) => e.date],
    ["Cover note", (e) => e.notes],
    ["Organization", (e) => e.organization],
    ["Committee", (e) => e.committee],
    ["Cycle", (e) => e.cycle],
    ["Meeting", (e) => e.meeting],
  ];
  const frontMatter = front.filter(([, of]) => stableJson(of(older)) !== stableJson(of(newer))).map(([label]) => label);
  const newIn = (list: "held" | "declined") => {
    const had = new Set((older[list] ?? []).map((i) => i.id));
    return (newer[list] ?? []).map((i) => i.id).filter((id) => !had.has(id));
  };
  // Entries the older edition listed: gone from the newer list, or listed differently.
  const since = (list: "held" | "declined") => {
    const now = new Map((newer[list] ?? []).map((i) => [i.id, i]));
    const before = older[list] ?? [];
    return {
      left: before.filter((i) => !now.has(i.id)).map((i) => i.id),
      altered: before.flatMap((i) => {
        const next = now.get(i.id);
        return next && stableJson(i) !== stableJson(next) ? [{ id: i.id, redated: i.to !== next.to }] : [];
      }),
    };
  };
  const [held, declined] = [since("held"), since("declined")];
  const appendix = (e: EditionDoc) => e.cut ?? [];
  // Removed ids the newer appendix explains, each with the cut item it left with (itself for the item); appendix entries that are new
  // since the older edition, changed in it, or no longer listed (the item was withdrawn after its cut).
  const cut = Object.fromEntries(
    removed.flatMap((id) => {
      const item = appendix(newer).find((c) => c.id === id || c.amendments?.some((a) => a.id === id));
      return item ? [[id, item.id]] : [];
    }),
  );
  const before = new Map(appendix(older).map((c) => [c.id, c]));
  const cutNew = appendix(newer)
    .filter((c) => !before.has(c.id))
    .map((c) => c.id);
  const cutChanged = appendix(newer)
    .filter((c) => before.has(c.id) && stableJson(before.get(c.id)) !== stableJson(c))
    .map((c) => c.id);
  const listed = new Set([...appendix(newer).map((c) => c.id), ...newer.proposals.map((p) => p.id)]);
  const cutDropped = appendix(older)
    .filter((c) => !listed.has(c.id))
    .map((c) => c.id);
  // The newer edition's titles win.
  const titles: Record<string, string> = Object.fromEntries(
    [older, newer].flatMap((e) =>
      [...(e.declined ?? []), ...(e.held ?? []), ...appendix(e).flatMap((c) => [c, ...(c.amendments ?? [])]), ...e.proposals].map(
        (p): [string, string] => [p.id, p.title],
      ),
    ),
  );
  return {
    titles,
    added,
    removed,
    changed,
    reordered,
    moved,
    frontMatter,
    heldNew: newIn("held"),
    declinedNew: newIn("declined"),
    // One that moved into the report is already listed as added.
    heldLeft: held.left.filter((id) => !next.has(id)),
    declinedLeft: declined.left.filter((id) => !next.has(id)),
    heldChanged: held.altered,
    declinedChanged: declined.altered,
    cut,
    cutNew,
    cutChanged,
    cutDropped,
  };
}

/** The change list between two editions, one line each, as the published page and the publish dialog print it. */
export function changeLines(diff: ReturnType<typeof diffEditions>): string[] {
  const listed = new Set([...diff.heldNew, ...diff.declinedNew]);
  /** One item's line: its title when an edition has one, so it is not a bare letter. `join` is what stands after a bare one. */
  const line = (id: string, words: string, join = " ") =>
    diff.titles[id] ? `#${id} — ${diff.titles[id]}: ${words}` : `#${id}${join}${words}`;
  const lines = [
    ...diff.added.map((id) => line(id, "added")),
    ...diff.removed
      .filter((id) => diff.cut[id] || !listed.has(id))
      .map((id) =>
        line(
          id,
          diff.cut[id] === id
            ? "removed from the report by placement vote"
            : diff.cut[id]
              ? `left the report with #${diff.cut[id]}`
              : "removed",
        ),
      ),
    ...diff.heldNew.map((id) => line(id, "held over")),
    ...diff.declinedNew.map((id) => line(id, "not recommended")),
    ...diff.heldLeft.map((id) => line(id, "no longer held over")),
    ...diff.declinedLeft.map((id) => line(id, "no longer listed as not recommended")),
    ...diff.heldChanged.map(({ id, redated }) =>
      redated ? line(id, "held over to a new date") : line(id, "its held-over entry changed", ": "),
    ),
    ...diff.declinedChanged.map(({ id }) => line(id, "its not-recommended entry changed", ": ")),
    ...diff.changed.map(({ id, reasons }) => line(id, reasons.join(", "))),
    ...(diff.reordered
      ? [
          [
            "Report order changed",
            ...(diff.moved.length ? [diff.moved.map((m) => `#${m.id} moved from ${m.from} to ${m.to}`).join(", ")] : []),
          ].join(": "),
        ]
      : []),
    ...diff.frontMatter.map((label) => `${label} changed`),
    ...diff.cutNew.filter((id) => !diff.removed.includes(id)).map((id) => line(id, "newly removed from the report")),
    ...diff.cutChanged.map((id) => line(id, "the record of its removal from the report changed", ": ")),
    ...diff.cutDropped.map((id) => line(id, "no longer listed as removed")),
  ];
  return lines.length ? lines : ["No report changes"];
}
