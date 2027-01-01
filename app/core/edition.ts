import { chosenLine } from "./chosen";
import { cycleSlug } from "./admin";
import { locationsOf } from "./alsoHere";
import { combineSet, orderIds } from "./compute";
import { upcomingConvention } from "./format";
import { minorityView, ruleFor } from "./minority";
import { splitlines } from "./merge/merge";
import { blocksOf } from "./outline";
import { fillMergedBlanks } from "./redline";
import { asksAdoption, keepsOut, placementOf, standingDecision } from "./decision";
import {
  changeLines,
  diffEditions,
  appliedRationales,
  conflictMap,
  notRecommended,
  standingOf,
  docTitle,
  missingRequiredHeadings,
  packageList,
  packageWordingProblem,
  proposalEntry,
  publicationFieldProblems,
} from "./report";
import { blockAlsoLine, editionGoesWith } from "./editionOutput";
import { conditionWords, standingWords } from "./passageMates";
import { competingIds, isWithdrawn, selectionForMerge } from "./select";
import { numberedSegments } from "./structuralNumbering";
import type { CutItem, EditionDoc, FrozenProposal, SetSnapshot, SnapProposal, Snapshot } from "./snapshot";

/** Current adopted bases and exactly the historical bases needed to render bound wording. */
export function editionBaseShas(documents: EditionDoc["documents"], proposals: FrozenProposal[]): Set<string> {
  const shas = new Set(documents.map((d) => d.sha));
  for (const p of proposals) {
    const bindings = [
      ...p.statusHistory.map((entry) => entry.wording),
      ...p.considerationHistory.flatMap((entry) => [entry.wording, entry.fromWording]),
    ];
    for (const binding of bindings) {
      if (binding?.edits && binding.edits !== "current") {
        for (const edit of Object.values(binding.edits)) shas.add(edit.baseSha);
      }
    }
  }
  return shas;
}

/** One line in the report's closing lists (not recommended, held over): the count or manner, the reason given and the recommended proposals it competed with, and no wording. */
export type ClosingItem = {
  id: string;
  title: string;
  statusLabel: string;
  date?: string;
  to?: string;
  manner?: string;
  reason?: string;
  competes?: string[];
};
/** What an edition freezes beyond `EditionDoc`: the closing lists, the meeting the report goes to, and the label of each status its histories name. */
export type EditionExtras = {
  declined?: ClosingItem[];
  held?: ClosingItem[];
  meeting?: { name: string; date: string };
  statusLabels?: Record<string, string>;
};

export type StoredEdition = EditionExtras & Omit<EditionDoc, "set" | "slug" | "name" | "designation" | "publishedBy" | "publishedAt">;
export type PublishEditionInput = {
  set: string;
  expectedRevision: number;
  slug: string;
  title: string;
  date: string;
  /** The publisher's own calendar day, for what is still held over or ahead; this machine's when absent. */
  today?: string;
  designation: EditionDoc["designation"];
  notes?: string;
  composite:
    | { included: true; ids?: string[]; order?: [string, string]; blanks?: Record<string, Record<string, string>> }
    | { included: false; reason: string };
};
export type PublicationProblem = {
  code: "missing-fields" | "behind" | "unavailable-wording" | "invalid-illustration" | "empty-package" | "not-found";
  id?: string;
  headings?: string[];
};

/** Snapshot summaries carry the server publication instant in date. */
export function editionHistory(editions: SetSnapshot["editions"]): SetSnapshot["editions"] {
  const sequence = { draft: 0, final: 1, supplement: 2 };
  return [...editions].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      sequence[b.designation] - sequence[a.designation] ||
      b.slug.localeCompare(a.slug, undefined, { numeric: true }),
  );
}

/** The year an edition belongs to: its slug without the edition's own name. "" for one published before the year was in the slug. */
export const editionYear = (slug: string): string => slug.replace(/-?(?:final|(?:draft|supplement)-[1-9]\d*)$/, "");

/** The editions of the set's current year (SPEC §18): nothing in a new year is numbered or built from an earlier year's. */
export function yearEditions(set: SetSnapshot): SetSnapshot["editions"] {
  const year = cycleSlug(set.config.cycle ?? "");
  return set.editions.filter((e) => editionYear(e.slug) === year);
}

/** A year as its proposals name it, else as it stands in the address; "" when neither names one. */
export const editionYearLabel = (set: SetSnapshot, year: string): string =>
  set.proposals.find((p) => cycleSlug(p.cycle ?? "") === year)?.cycle || year;

/** Every other year that has editions, newest first, each with its own newest first. */
export function previousYears(set: SetSnapshot): { year: string; label: string; editions: SetSnapshot["editions"] }[] {
  const current = yearEditions(set);
  const earlier = editionHistory(set.editions).filter((e) => !current.includes(e));
  return [...new Set(earlier.map((e) => editionYear(e.slug)))].map((year) => ({
    year,
    label: editionYearLabel(set, year),
    editions: earlier.filter((e) => editionYear(e.slug) === year),
  }));
}

export function nextEditionSlug(set: SetSnapshot, designation: EditionDoc["designation"]): string | undefined {
  const editions = yearEditions(set);
  const inYear = (name: string) => [cycleSlug(set.config.cycle ?? ""), name].filter(Boolean).join("-");
  const hasFinal = editions.some((e) => e.designation === "final");
  if (designation === "final") return hasFinal ? undefined : inYear("final");
  if (hasFinal !== (designation === "supplement")) return undefined;
  const previous = editions.reduce((last, e) => {
    const n = e.designation === designation ? Number(e.slug.split("-").at(-1)) : 0;
    return Number.isSafeInteger(n) ? Math.max(last, n) : last;
  }, 0);
  return inYear(`${designation}-${previous + 1}`);
}

/** The minority reports an edition prints for the proposals in `answered`: open, complete, not reconsidered, and only where the rule allows them. Reports lists the same ones. */
export function publishableMinority(snapshot: Snapshot, set: SetSnapshot, answered: ReadonlySet<string>): SnapProposal[] {
  if (!ruleFor(snapshot, set).allowed) return [];
  return set.proposals
    .filter((p) => {
      if (p.state !== "open" || !p.minorityReport || !(asksAdoption(p) || answered.has(p.minorityReport.for))) return false;
      const report = minorityView(snapshot, set, p);
      return report && !report.needs && !report.reconsidered;
    })
    .sort((a, b) => a.number - b.number);
}

/** The lines that carry a change's mark in the full text: the first of each paragraph and heading it writes, or for a removal the words beside it. */
function markedLines(lines: string[], from: number, length: number): number[] {
  const added = blocksOf(lines, from, from + length).map((b) => (b.kind === "heading" ? b.line : b.start));
  if (added.length) return added;
  const at = from + length;
  if (lines[at]?.trim()) return [at];
  return [
    Math.max(
      0,
      lines.slice(0, at).findLastIndex((l) => l.trim()),
    ),
  ];
}

export function freezeEdition(
  snapshot: Snapshot,
  request: PublishEditionInput,
): { ok: true; payload: StoredEdition } | { ok: false; problems: PublicationProblem[] } {
  const set = snapshot.sets.find((s) => s.id === request.set);
  if (!set) return { ok: false, problems: [{ code: "not-found" }] };
  const rule = ruleFor(snapshot, set);
  const items = packageList(set).filter((p) => !rule.allowed || !p.minorityReport);
  if (!items.length) return { ok: false, problems: [{ code: "empty-package" }] };
  const packageIds = items.map((p) => p.id);
  const idSet = new Set(packageIds);
  const minority = publishableMinority(snapshot, set, idSet);
  const included = [...items, ...minority];
  const missing = [
    ...publicationFieldProblems(set).filter((problem) => idSet.has(problem.id)),
    ...minority
      .map((p) => ({ id: p.id, headings: missingRequiredHeadings(set.config.template, p.body) }))
      .filter((problem) => problem.headings.length),
  ];
  const problems: PublicationProblem[] = [
    ...included.filter((p) => p.behind).map(({ id }) => ({ code: "behind" as const, id })),
    ...missing.map(({ id, headings }) => ({ code: "missing-fields" as const, id, headings })),
    ...included
      .filter(
        (p) =>
          (idSet.has(p.id) && packageWordingProblem(set, p)) ||
          p.statusHistory.some((e) => e.boundRev !== undefined && (!e.wording || e.wording.edits === null)) ||
          p.considerationHistory.some(
            (e) =>
              (e.boundRev > 0 && (!e.wording || e.wording.edits === null)) ||
              (e.fromRev !== undefined && e.fromRev > 0 && (!e.fromWording || e.fromWording.edits === null)),
          ),
      )
      .map(({ id }) => ({ code: "unavailable-wording" as const, id })),
  ];
  if (problems.length) return { ok: false, problems };

  const documents = set.documents.map((d) => {
    const structure = set.config.documents.find((config) => config.id === d.id)?.structure;
    return { id: d.id, sha: d.base.sha, title: docTitle(set, d.id), ...(structure !== undefined && { structure }) };
  });
  const entries = included.map((p) => proposalEntry(set, p, { showContext: false }));
  const byDocument = new Map(set.documents.map((d) => [d.id, splitlines(d.base.text)]));
  const locations = new Map(included.map((p) => [p.id, locationsOf(set, p)]));
  const applied = (p: SnapProposal) => appliedRationales(set, p);
  const proposals = entries.map(({ p, decision, placement, passages, procedure }): FrozenProposal => {
    const {
      id,
      title,
      number,
      author,
      cycle,
      status,
      statusHistory,
      considerationHistory,
      placementHistory,
      reportNumber,
      origin,
      passedFirst,
      minorityReport,
      condition,
      goesWith,
      revision,
      blanks,
      body,
      edits,
    } = p;
    const also = blockAlsoLine(set, p, { rivals: false });
    const printedCondition = condition === undefined ? undefined : conditionWords(set, condition);
    return {
      id,
      title,
      number,
      author,
      cycle,
      status,
      // A frozen edition keeps no status definitions, so a decision that reads "with its amendments" is marked here.
      // What was decided in one go with others is the committee's own record (SPEC §5), not the reader's of an edition.
      statusHistory: statusHistory.map(({ together: _, ...s }) =>
        s.asAmended && keepsOut(set.config.statuses.find((d) => d.id === s.status)) ? { ...s, keptOut: true } : s,
      ),
      considerationHistory,
      revision,
      blanks,
      body,
      edits,
      ...(reportNumber !== undefined && { reportNumber }),
      ...(origin !== undefined && { origin }),
      ...(passedFirst !== undefined && { passedFirst }),
      ...(rule.allowed && minorityReport !== undefined && { minorityReport }),
      // With where each proposal it names stood at publication: an edition never looks that up again.
      ...(printedCondition !== undefined && { condition: printedCondition }),
      ...(printedCondition !== condition && { conditionTyped: condition! }),
      // Where one this edition leaves out stood at publication; one it holds has its own entry.
      ...(goesWith && {
        goesWith: goesWith.map((other) => {
          const q = idSet.has(other) ? undefined : set.proposals.find((x) => x.id === other);
          return { id: other, ...(q && { standing: standingWords(set, q) }) };
        }),
      }),
      alternatives: competingIds(set.proposals, p).filter((a) => idSet.has(a)),
      statusLabel: set.config.statuses.find((s) => s.id === status)?.label ?? status,
      ...(decision && { decisionId: decision.id }),
      ...(procedure && { procedure }),
      passages,
      locations: locations.get(id) ?? [],
      ...(also && { also }),
      ...(chosenLine(p) && { chose: chosenLine(p)! }),
      ...(placementHistory !== undefined && { placementHistory }),
      ...(placement?.placement === "reserve" && { placement: "reserve" as const }),
      // The accepted rationales its body uses, with who accepted each and when (SPEC §5): later corrections reach only a later edition.
      ...(applied(p).length > 0 && { rationales: applied(p) }),
    };
  });
  const current = new Map(set.documents.map((d) => [d.base.sha, d.base.text]));
  const baseTexts: Record<string, string> = {};
  for (const sha of editionBaseShas(documents, proposals)) {
    const text = current.get(sha) ?? set.baseTexts?.[sha];
    if (text === undefined) {
      const proposal = proposals.find((p) => editionBaseShas([], [p]).has(sha));
      return { ok: false, problems: [{ code: "unavailable-wording", ...(proposal && { id: proposal.id }) }] };
    }
    baseTexts[sha] = text;
  }

  let composite: StoredEdition["composite"] = { included: false, reason: "Full text as amended omitted." };
  let compositeTexts: StoredEdition["compositeTexts"];
  const compositeBadges: NonNullable<StoredEdition["compositeBadges"]> = Object.create(null);
  const combinedCitations: string[] = [];
  if (!request.composite.included) composite = request.composite;
  else {
    const ids = request.composite.ids ?? packageIds;
    const picks = request.composite.blanks ?? {};
    const order = request.composite.order;
    const byId = new Map(items.map((p) => [p.id, p]));
    const selected = selectionForMerge(new Map(set.proposals.map((p) => [p.id, p])), ids);
    const selectedSet = new Set(selected);
    if (
      !ids.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !idSet.has(id)) ||
      (order && (order[0] === order[1] || !order.every((id) => selectedSet.has(id)))) ||
      items.some(
        (p) =>
          !ids.includes(p.id) && !items.some((a) => ids.includes(a.id) && (a.alternatives.includes(p.id) || p.alternatives.includes(a.id))),
      ) ||
      Object.entries(picks).some(([id, values]) => {
        const definitions = byId.get(id)?.blanks;
        return (
          !selectedSet.has(id) ||
          !definitions ||
          Object.entries(values).some(([key, value]) => !Object.hasOwn(definitions, key) || !definitions[key]?.candidates.includes(value))
        );
      })
    ) {
      return { ok: false, problems: [{ code: "invalid-illustration" }] };
    }
    const illustrated = orderIds(selected, order);
    const merged = combineSet(set, illustrated);
    const reason = !illustrated.length
      ? "There are no recommendations to illustrate."
      : merged.status === "conflict"
        ? "These recommendations conflict with each other on the same passage."
        : merged.warnings.some((w) => w.startsWith("Competing versions selected"))
          ? "Illustrative choices among the competing versions were not resolved."
          : Object.values(merged.numbering).some((d) => d.diagnostics.length)
            ? "Structural numbering requires review."
            : undefined;
    if (reason) composite = { included: false, reason };
    else {
      const blanks = Object.fromEntries(items.map((p) => [p.id, p.blanks]));
      compositeTexts = Object.fromEntries(
        set.documents.map((d) => {
          const segments = numberedSegments(merged.perDoc[d.id]!.segments, merged.numbering[d.id]!);
          const lines = fillMergedBlanks(byDocument.get(d.id)!, segments, picks, blanks);
          if (lines === null) throw new Error("edition composite could not render");
          let line = 0;
          const badges = new Map<number, Set<string>>();
          for (const segment of segments) {
            if (segment.kind === "base") line += segment.base[1] - segment.base[0];
            if (segment.kind === "edit") {
              for (const at of markedLines(lines, line, segment.lines.length)) {
                const owners = badges.get(at) ?? new Set<string>();
                segment.from.forEach((id) => owners.add(id));
                badges.set(at, owners);
              }
              line += segment.lines.length;
            }
          }
          compositeBadges[d.id] = [...badges].map(([line, ids]) => ({ line, ids: [...ids] }));
          return [d.id, lines.join("\n")];
        }),
      );
      for (const warning of merged.citations)
        combinedCitations.push(
          `Selection from Combined: ${docTitle(set, warning.sourceDoc)}, line ${warning.sourceLine + 1}: ${warning.from} ${warning.to ? `now refers to ${warning.to}` : "needs review"}.`,
        );
      const filled = Object.fromEntries(Object.entries(picks).filter(([, values]) => Object.keys(values).length > 0));
      composite = { included: true, ids: illustrated, ...(Object.keys(filled).length > 0 && { blanks: filled }) };
    }
  }

  const conflicts = conflictMap({ ...set, proposals: items });
  const interactions = items.flatMap((p, i) =>
    items.slice(i + 1).flatMap((other) => {
      const alternative = p.alternatives.includes(other.id) || other.alternatives.includes(p.id);
      const conflict = conflicts.get(p.id)?.includes(other.id);
      const identical = documents.some((d) =>
        (p.edits[d.id] ?? []).some((edit) =>
          (other.edits[d.id] ?? []).some((candidate) => JSON.stringify(edit) === JSON.stringify(candidate)),
        ),
      );
      const shared = (locations.get(p.id) ?? []).filter((location) => locations.get(other.id)?.includes(location));
      const kinds = [
        alternative && "competing versions",
        identical && "identical edits",
        shared.length > 0 && `shared provisions (${shared.join(", ")})`,
      ].filter(Boolean);
      if (!conflict) return kinds.length ? [`#${p.id} and #${other.id}: ${kinds.join(" · ")}`] : [];
      return [`#${p.id} conflicts with #${other.id}${kinds.length ? `: ${kinds.join(" · ")}` : ""}`];
    }),
  );
  for (const { p, citations, numberingProblems } of entries) {
    for (const warning of citations ?? [])
      interactions.push(
        `#${p.id}: ${docTitle(set, warning.sourceDoc)}, line ${warning.sourceLine + 1}: ${warning.from} ${warning.to ? `now refers to ${warning.to}` : "needs review"}.`,
      );
    for (const message of numberingProblems ?? []) interactions.push(`#${p.id}: ${message}`);
  }
  interactions.push(...combinedCitations);
  const inPackageStatus = (p: SnapProposal) => set.config.statuses.find((s) => s.id === p.status)?.in_package === true;
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const live = (p: SnapProposal) => p.state === "open" && !isWithdrawn(p);
  // Left with `top`: every ancestor below it is live, as `packageList` requires. A parent is always an earlier proposal, so the walk ends.
  const leftWith = (a: SnapProposal, top: string): boolean => {
    for (let x = a.parentId ? byId.get(a.parentId) : undefined; x; x = x.parentId ? byId.get(x.parentId) : undefined) {
      if (x.id === top) return true;
      if (!live(x)) return false;
    }
    return false;
  };
  const cut = set.proposals
    .flatMap((p): CutItem[] => {
      const placed = p.state === "open" && !isWithdrawn(p) ? placementOf(set, p) : null;
      const decision = placed?.placement === "cut" ? standingDecision(set, p) : null;
      if (!placed?.vote || !decision) return [];
      const { wording: _bound, ...recorded } = decision;
      const amendments = set.proposals
        .filter((a) => live(a) && inPackageStatus(a) && leftWith(a, p.id))
        .sort((a, b) => a.number - b.number)
        .map(({ id, title }) => ({ id, title }));
      const statusLabel = set.config.statuses.find((s) => s.id === decision.status)?.label ?? decision.status;
      return [
        {
          id: p.id,
          title: p.title,
          number: p.number,
          statusLabel,
          decision: recorded,
          vote: placed.vote,
          ...(amendments.length > 0 && { amendments }),
        },
      ];
    })
    .sort((a, b) => a.number - b.number);
  const printed = new Set(proposals.map((p) => p.id));
  const declined: ClosingItem[] = notRecommended(set)
    .filter(({ p }) => !printed.has(p.id))
    .map(({ p, label, date, manner, reason, competes }) => ({
      id: p.id,
      title: p.title,
      statusLabel: label,
      ...(date && { date }),
      ...(manner && { manner }),
      ...(reason && { reason }),
      ...(competes && { competes }),
    }));
  const held: ClosingItem[] = standingOf(set, request.today, snapshot)
    .held.filter(({ p }) => !printed.has(p.id))
    .map(({ p, to, note }) => ({
      id: p.id,
      title: p.title,
      statusLabel: set.config.statuses.find((s) => s.id === p.status)?.label ?? p.status,
      to,
      ...(note && { reason: note }),
    }));
  const named = new Set(proposals.flatMap((p) => p.statusHistory.map((e) => e.status)));
  const statusLabels = Object.fromEntries(set.config.statuses.filter((x) => named.has(x.id)).map((x) => [x.id, x.label]));
  const meeting = upcomingConvention(set.config, request.today);
  return {
    ok: true,
    payload: {
      v: 2,
      date: request.date,
      ...(request.notes !== undefined && { notes: request.notes }),
      package: packageIds,
      composite,
      committee: set.config.name,
      organization: snapshot.organization?.name ?? "",
      cycle: set.config.cycle,
      documents,
      proposals,
      baseTexts,
      interactions,
      ...(cut.length > 0 && { cut }),
      ...(declined.length > 0 && { declined }),
      ...(held.length > 0 && { held }),
      ...(meeting && { meeting }),
      statusLabels,
      ...(compositeTexts && { compositeTexts, compositeBadges }),
    },
  };
}

/** What changed in the preview since `seen` was read on `seenDay`: both frozen from the same form, so the publisher's own typing is no change. */
export function recordChanges(seen: Snapshot, current: Snapshot, request: PublishEditionInput, seenDay = request.today): string[] {
  const { set, slug, title: name, designation, date } = request;
  const [older, newer] = (
    [
      [seen, seenDay],
      [current, request.today],
    ] as const
  ).map(([snapshot, today]): EditionDoc | undefined => {
    const frozen = freezeEdition(snapshot, { ...request, ...(today && { today }) });
    return frozen.ok ? { ...frozen.payload, set, slug, name, designation, publishedBy: "", publishedAt: date } : undefined;
  });
  if (!older || !newer) return [];
  // The changelog passes over where a named proposal stands; the publisher has still not read the line as it now prints.
  const was = new Map(older.proposals.map((p) => [p.id, { condition: p.condition, goes: editionGoesWith(p) }]));
  const restood = newer.proposals.flatMap((p) => {
    const before = was.get(p.id);
    const goes = editionGoesWith(p);
    return [
      ...(before && p.condition !== undefined && before.condition !== p.condition
        ? [`#${p.id} — ${p.title}: its Depends on line now reads “${p.condition}”`]
        : []),
      ...(before && goes && before.goes !== goes ? [`#${p.id} — ${p.title}: it now reads “${goes}”`] : []),
    ];
  });
  return [...changeLines(diffEditions(older, newer)), ...restood];
}
