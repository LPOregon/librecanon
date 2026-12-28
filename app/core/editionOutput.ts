import { askedSentence, asksAdoption, ASKS_ADOPTION, countOf, tallyWords, mannerText, PLACEMENT_PHRASE, restatedWords } from "./decision";
import { splitlines } from "./merge/merge";
import { hashFor } from "./route";
import { subUnitOf } from "./compute";
import { isNoChange, NO_CHANGE_ASK, signerLine } from "./minority";
import { formalStatement } from "./notice";
import { packageParts, reportPassages, type ReportPassage } from "./report";
import { fmtDate } from "./format";
import { markdownToDocx, type DocxRun } from "./docx";
import { withoutRawHtml } from "./markdown";
import { plainLine } from "./outline";
import { shownCarried } from "./proposalView";
import { blankWords, changedSentences, lineParts, plainBlanks, type BlankDef, type DiffPart } from "./redline";
import type { EditionExtras } from "./edition";
import type { AcceptedRationale, Correction, CutItem, EditionDoc, FrozenProposal, SnapProposal } from "./snapshot";

/** The line under an item that points to its minority reports: "Minority report: #3", "Minority reports: #3, #4". */
export const minorityPointer = (ids: readonly string[]): string =>
  `Minority report${ids.length > 1 ? "s" : ""}: ${ids.map((id) => `#${id}`).join(", ")}`;

/** Who accepted a report explanation after the vote, and when (SPEC §5): printed under the heading it fills. */
const rationaleNote = (r: AcceptedRationale): string => `Explanation accepted after the vote by ${r.acceptedBy}, ${fmtDate(r.acceptedAt)}.`;
/** The note for the body section `heading`, if an acceptance filled it. */
export const rationaleFor = (rationales: AcceptedRationale[] | undefined, heading: string): string | undefined => {
  const r = rationales?.find((x) => x.heading === heading);
  return r ? rationaleNote(r) : undefined;
};

export type EditionView = "report" | "notice" | "composite" | "supplement";

/** Stands where the current wording would for an added passage. */
export const NOTHING_REPLACED = "New: nothing is replaced.";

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
  return [`Applied in the full text as amended: ${ids.map((id) => "#" + id).join(", ")}`, ...picks].join(" · ");
};
export const editionMasthead = (e: EditionDoc & EditionExtras) =>
  [
    e.organization,
    [e.committee, "Report", e.cycle].join(" "),
    editionDesignation(e),
    fmtDate(e.date),
    e.meeting && `for the ${e.meeting.name}, ${fmtDate(e.meeting.date)}`,
  ]
    .filter(Boolean)
    .join(" · ");

/** The number and title an item is headed by: its stored report number, or its place in the package (minority reports have none). */
export function editionItemHeading(e: EditionDoc, p: FrozenProposal): string {
  if (p.reportNumber) return `#${p.id} — ${p.title} (Report ${p.reportNumber})`;
  const at = p.minorityReport ? -1 : e.package.indexOf(p.id);
  return `${at < 0 ? "" : `${at + 1}. `}#${p.id} — ${p.title}`;
}

/** The report's closing lists, one line an item: what the committee decided against, and what it put off. */
export const editionClosingLists = (e: EditionDoc & EditionExtras): Array<{ heading: string; lines: string[] }> =>
  [
    {
      heading: "Not recommended",
      lines: (e.declined ?? []).map((i) => [`#${i.id} — ${i.title}`, i.statusLabel, i.date && fmtDate(i.date)].filter(Boolean).join(" · ")),
    },
    { heading: "Held over", lines: (e.held ?? []).map((i) => `#${i.id} — ${i.title} · until ${fmtDate(i.to ?? "")}`) },
  ].filter((list) => list.lines.length > 0);

/**
 * A composite document's lines as an edition shows them: front matter and the document's own "# Title" are left out.
 * `at` is the line's place in the stored text, which the badges index; `level` is its heading depth, 0 for text.
 */
export function editionCompositeLines(text: string): Array<{ at: number; level: number; text: string }> {
  const all = text.split("\n");
  let start = all[0] === "---" ? all.indexOf("---", 1) + 1 : 0;
  const skipBlank = () => {
    while (all[start]?.trim() === "") start++;
  };
  skipBlank();
  if (all[start]?.startsWith("# ")) start++;
  skipBlank();
  return all.slice(start).map((line, i) => {
    const heading = /^(#{1,6}) +(.*)$/.exec(line);
    return { at: start + i, level: heading ? heading[1]!.length : 0, text: heading ? heading[2]! : line };
  });
}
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
    e.date && fmtDate(e.date),
    e.by,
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
    e.date && fmtDate(e.date),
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
    const which = [target?.date && `of ${fmtDate(target.date)}`, count && `(${tallyWords(count)})`].filter(Boolean).join(" ");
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
  const count = `${tallyWords(now.tally!)} · count corrected${first && !same(first, now.tally!) ? `, first recorded ${tallyWords(first)}` : ""}`;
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
    lines.push([what, c.reason, `source ${c.source}`, fmtDate(c.date), c.by, last && "this count stands"].filter(Boolean).join(" · "));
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
  Object.entries(blanks).map(([key, blank]) => `${blankWords(key, blank)}: ${blank.candidates.join(", ")}`);
export const editionDocumentTitle = (e: EditionDoc, id: string) => e.documents.find((d) => d.id === id)?.title ?? id;

/** The frozen passages, each lone insertion with the paragraph it follows, from the edition's adopted text and edits. */
export function editionPassages(e: EditionDoc, p: FrozenProposal): ReportPassage[] {
  const contexts = new Map(
    e.documents.map(({ id, sha }) => {
      const base = splitlines(e.baseTexts[sha] ?? "");
      // An edit that changes nothing made no passage.
      const edits = (p.edits[id] ?? []).filter(
        ([start, end, lines]) => base.slice(start, end).join("\n") !== lines.join("\n") || end - start !== lines.length,
      );
      const lone = reportPassages(base, edits).filter((g) => !g.current.length);
      const frozen = (p.passages ?? []).filter((x) => x.doc === id && !x.current.length);
      // A count that differs means the pairing can't be trusted.
      return [id, lone.length === frozen.length ? lone.map((g) => g.context) : []] as const;
    }),
  );
  return (p.passages ?? []).map((passage) => {
    const insertionContext = passage.current.length ? undefined : contexts.get(passage.doc)?.shift();
    return insertionContext ? { ...passage, insertionContext } : passage;
  });
}

/**
 * The changed sentences of a passage, each as struck, inserted and kept words. A change with no changed words (a blank line, a
 * heading's level) is struck and inserted whole.
 */
export function editionAmendment({ current, proposed }: Pick<ReportPassage, "current" | "proposed">): DiffPart[][] {
  const [was, now] = [current.map(plainLine), proposed.map(plainLine)];
  const changed = changedSentences(was, now);
  if (changed.length) return changed;
  const whole = (change: "del" | "ins", lines: string[]): DiffPart[][] =>
    lines.length ? [[{ change, tokens: lineParts(lines.join("\n").trim() || "(blank line)") }]] : [];
  return [...whole("del", was), ...whole("ins", now)];
}

function editionBoundPassages(
  e: EditionDoc,
  p: FrozenProposal,
  event: FrozenProposal["statusHistory"][number],
): ReportPassage[] | undefined {
  const binding = event.wording;
  if (!binding || binding.edits === null) return undefined;
  const edits =
    binding.edits === "current"
      ? Object.fromEntries(e.documents.flatMap((d) => (p.edits[d.id]?.length ? [[d.id, { baseSha: d.sha, edits: p.edits[d.id]! }]] : [])))
      : binding.edits;
  return Object.entries(edits).flatMap(([doc, bound]) => {
    const text = e.baseTexts[bound.baseSha];
    if (text === undefined) throw new Error("Published wording base is unavailable");
    const base = splitlines(text);
    const unit = subUnitOf(e.documents.find((d) => d.id === doc)?.structure);
    return reportPassages(base, bound.edits).map((g) => ({
      doc,
      current: g.current,
      proposed: g.proposed,
      statement: g.edits.map((i) => formalStatement(base, bound.edits[i]!, editionDocumentTitle(e, doc), unit)).join(" "),
      ...(g.context && { insertionContext: g.context }),
    }));
  });
}

/**
 * Whether the standing decision was taken on an earlier adopted text and an Update has since placed the same change on this one (SPEC §5).
 * Read edit by edit: a neighbouring sentence the new text changed is not a change to what was decided.
 */
export function editionRestated(e: EditionDoc, p: FrozenProposal, decision: Status): boolean {
  const bound = decision.wording?.edits;
  if (decision.id !== p.decisionId || !bound || bound === "current" || decision.wording!.boundRev >= p.revision) return false;
  const sha = new Map(e.documents.map((d) => [d.id, d.sha]));
  if (!Object.entries(bound).some(([doc, b]) => b.edits.length && b.baseSha !== sha.get(doc))) return false;
  const words = (lines: string[]) => lines.filter((line) => line.trim());
  const changes = (doc: string, base: string | undefined, edits: SnapProposal["edits"][string] = []) =>
    edits
      .map(([start, end, lines]) => [doc, words(splitlines(base ?? "").slice(start, end)), words(lines)])
      .filter(([, was, now]) => JSON.stringify(was) !== JSON.stringify(now));
  const docs = [...new Set([...Object.keys(bound), ...Object.keys(p.edits)])].sort();
  return (
    JSON.stringify(docs.flatMap((doc) => changes(doc, e.baseTexts[bound[doc]?.baseSha ?? ""], bound[doc]?.edits))) ===
      JSON.stringify(docs.flatMap((doc) => changes(doc, e.baseTexts[sha.get(doc) ?? ""], p.edits[doc]))) &&
    editionBlankCandidates(decision.wording!.blanks).join("\n") === editionBlankCandidates(p.blanks ?? {}).join("\n")
  );
}

/**
 * What an earlier decision prints under its line (SPEC §18): only the passages and blanks that differ from the item's own, so
 * the wording is printed once. A reconsidered decision is its one-line record only: the standing one prints the wording.
 * Null when there is nothing to print; `passages` is undefined when the bound wording cannot be read.
 */
export function editionEarlierWording(e: EditionDoc, p: FrozenProposal, decision: Status) {
  const binding = decision.wording;
  if (!binding || binding.edits === "current" || editionRestated(e, p, decision)) return null;
  if (p.statusHistory.some((event) => event.reconsiders === decision.id)) return null;
  const bound = editionBoundPassages(e, p, decision);
  const blanks = editionBlankCandidates(binding.blanks);
  if (!bound) return { rev: binding.boundRev, passages: bound, blanks };
  // The item's own wording read the same way as the bound one: its frozen passages carry the package's heading numbers.
  const own = editionBoundPassages(e, p, { ...decision, wording: { ...binding, edits: "current" } })!;
  const place = (x: ReportPassage) => JSON.stringify([x.doc, x.current, x.insertionContext]);
  const words = (x: ReportPassage) => JSON.stringify([x.doc, x.current, x.proposed]);
  const [left, kept] = [bound.map(place), new Set(own.map(words))];
  // A passage gained since (counted by place: new insertions share one): what was decided is all of the bound wording.
  const gained = own.some((x) => {
    const i = left.indexOf(place(x));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
  const passages = gained ? bound : bound.filter((x) => !kept.has(words(x)));
  const sameBlanks = blanks.join("\n") === editionBlankCandidates(p.blanks ?? {}).join("\n");
  return passages.length || !sameBlanks ? { rev: binding.boundRev, passages, blanks: sameBlanks ? [] : blanks } : null;
}

export const editionLinks = (e: EditionDoc, browserUrl: string) => {
  const final = e.supplement?.final;
  const url = (edition: string, complete = false) => new URL(hashFor({ kind: "reports", set: e.set, edition, complete }), browserUrl).href;
  return { ...(final && { final: url(final) }), complete: url(e.slug, true) };
};

/** A download's pieces: text as it stands, a labelled block of rule text, a labelled redline, or a composite document's lines. */
type Chunk =
  | string
  | { label: string; text: string[] }
  | { label: string; changes: DocxRun[][] }
  | { composite: ReturnType<typeof editionCompositeLines> };

/** A heading of the composite text, one level under the edition's document heading; plain words without Markdown. */
const compositeLine = (line: { level: number; text: string }, markdown: boolean) =>
  line.level && markdown ? `${"#".repeat(Math.min(line.level + 1, 5))} ${line.text}` : line.text;
/** A changed sentence without strikethrough or underlining: the old one after "−", the new one after "+". */
const changeLinesOf = (runs: DocxRun[]): string[] => {
  const side = (mark: string, skip: "del" | "ins") => {
    const text = runs.flatMap((r) => (r.change === skip ? [] : r.text)).join("");
    // Leaving one side out can leave the spaces around it together.
    return text
      .replace(/ {2,}/g, " ")
      .replace(/ +(?=[.,;:!?](\s|$))/g, "")
      .split("\n")
      .flatMap((line) => (line.trim() ? `${mark} ${line.trim()}` : []));
  };
  return [...side("−", "ins"), ...side("+", "del")];
};
const chunkText = (chunk: Chunk, markdown: boolean) =>
  typeof chunk === "string"
    ? chunk
    : "changes" in chunk
      ? [chunk.label, ...chunk.changes.flatMap(changeLinesOf)].join("\n")
      : "label" in chunk
        ? // In plain text a heading line of the rule text reads as its words, as it does in the redline above it.
          [chunk.label, ...(markdown ? chunk.text : chunk.text.map(plainLine))].join("\n")
        : chunk.composite.map((line) => compositeLine(line, markdown)).join("\n");

export function editionOutput(e: EditionDoc & EditionExtras, view: EditionView, markdown: boolean, browserUrl?: string): string {
  const out = editionChunks(e, view, markdown, browserUrl)
    .map((chunk) => chunkText(chunk, markdown))
    .join("\n\n");
  return (markdown ? withoutRawHtml(out) : out) + "\n";
}

function editionChunks(e: EditionDoc & EditionExtras, view: EditionView, markdown: boolean, browserUrl?: string): Chunk[] {
  const heading = (text: string, level: number) => (markdown ? `${"#".repeat(level)} ${text}` : text);
  // What a member typed: a line starting with "#" must not become a heading of the report.
  const typed = (text: string) => (markdown ? text.replace(/^( {0,3})#/gm, "$1\\#") : text);
  const lines: Chunk[] = [heading(e.name, 1), editionMasthead(e)];
  const warn = editionWarning(e, view);
  if (warn) lines.push(warn);
  if (view === "composite") {
    if (e.notes) lines.push(e.notes);
    if (!e.composite.included || !e.compositeTexts) throw new Error("Composite unavailable");
    lines.push(editionIllustrationText(e.composite));
    for (const doc of e.documents) {
      const text = editionCompositeLines(e.compositeTexts[doc.id] ?? "");
      lines.push(heading(doc.title, 2), { composite: text });
      // Badges index the stored text; the number printed counts the lines shown under the document's heading.
      const first = text[0]?.at ?? 0;
      for (const badge of e.compositeBadges?.[doc.id] ?? [])
        lines.push(`${badge.line < first ? "Title" : `Line ${badge.line - first + 1}`}: ${badge.ids.map((id) => "#" + id).join(", ")}`);
    }
    return lines;
  }
  lines.push(
    heading(view === "notice" ? "Notice of proposed amendments" : view === "supplement" ? "Supplement changes" : "Committee Report", 2),
  );
  if (e.notes) lines.push(e.notes);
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
  function addPassage(passage: ReportPassage, blanks: Record<string, BlankDef> = {}) {
    const words = (line: string) => plainBlanks(line, () => undefined, blanks);
    lines.push(heading(editionDocumentTitle(e, passage.doc), 4));
    if (view === "notice") lines.push(words(passage.statement));
    lines.push(
      passage.insertionContext
        ? { label: "Unchanged context:", text: passage.insertionContext.map(words) }
        : passage.current.length
          ? { label: "Current wording:", text: passage.current.map(words) }
          : { label: NOTHING_REPLACED, text: [] },
      {
        label: "Proposed amendment:",
        changes: editionAmendment(passage).map((parts) =>
          parts.map(({ change, tokens }) => ({
            change,
            text: tokens.map((t) => ("text" in t ? t.text : words(`[[${t.blank}]]`))).join(""),
          })),
        ),
      },
      { label: "Will read:", text: passage.proposed.length ? passage.proposed.map(words) : ["(deletion)"] },
    );
    if (passage.consequential && view !== "notice") lines.push(words(passage.consequential));
  }
  function addItem(p: FrozenProposal) {
    lines.push(heading(editionItemHeading(e, p), 3));
    if (editionPlacementLabel(p)) lines.push(editionPlacementLabel(p));
    if (p.origin) lines.push(`Origin: ${shownCarried(p.origin)}`);
    if (p.passedFirst) lines.push(`Passed first in ${p.passedFirst}: up for ratification as it stands.`);
    if (p.locations?.length) lines.push(p.locations.join(" · "));
    if (p.procedure) lines.push([p.procedure.label, p.procedure.detail].filter(Boolean).join(" · "));
    if (p.condition) lines.push(typed(`Condition: ${p.condition}`));
    if (p.alternatives?.length) lines.push(`Competing versions: ${p.alternatives.map((id) => "#" + id).join(", ")}`);
    const answers = minority.filter((report) => report.minorityReport?.for === p.id && report.id !== p.id);
    if (view !== "notice" && answers.length) lines.push(minorityPointer(answers.map((report) => report.id)));
    if (p.minorityReport)
      lines.push(
        ...(asksAdoption(p)
          ? [ASKS_ADOPTION, askedSentence(p.id)]
          : [`The undersigned, a minority of the committee, present their views on #${p.minorityReport.for}.`]),
        ...(isNoChange(p) ? [NO_CHANGE_ASK] : []),
        ...p.minorityReport.signers.map((signer) => typed(signerLine(signer))),
      );
    if (view !== "notice") {
      for (const part of p.body) {
        lines.push(heading(part.heading, 4), typed(part.text));
        const note = rationaleFor(p.rationales, part.heading);
        if (note) lines.push(typed(note));
      }
      for (const decision of editionDecisions(p)) {
        lines.push(...editionDecisionLines(p, decision));
        if (editionRestated(e, p, decision)) lines.push(restatedWords(decision.wording!.boundRev));
        const earlier = editionEarlierWording(e, p, decision);
        if (earlier) {
          lines.push(`Wording as decided then: revision ${earlier.rev}`);
          if (earlier.passages) for (const passage of earlier.passages) addPassage(passage, decision.wording?.blanks);
          else lines.push("Historical wording is unavailable.");
          lines.push(...earlier.blanks);
        }
      }
      for (const vote of p.placementHistory ?? []) lines.push(...editionPlacementLines(vote, editionPlacementLabelOf(p, vote)));
    }
    for (const passage of editionPassages(e, p)) addPassage(passage, p.blanks);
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
  if (view === "report")
    for (const list of editionClosingLists(e)) lines.push(heading(list.heading, 2), list.lines.map((line) => `- ${line}`).join("\n"));
  return lines;
}

/**
 * The edition as a Word document: the Markdown download, with each "Label:" block (a redline, the current wording) kept as
 * its own lines so a deletion never runs into the insertion after it, and a blank line in it never ends the block. The
 * masthead says whose record it is, the footer which edition.
 */
export function editionDocx(e: EditionDoc & EditionExtras, view: EditionView, browserUrl?: string): Uint8Array<ArrayBuffer> {
  const blocks = editionChunks(e, view, true, browserUrl).flatMap((chunk): (string | DocxRun[])[] => {
    if (typeof chunk !== "string" && "changes" in chunk) return [chunk.label, ...chunk.changes];
    // A heading line of the rule text reads as its words on paper, not as Markdown marks. These lines are printed as they stand, never unescaped.
    if (typeof chunk !== "string" && "label" in chunk)
      return [[chunk.label, ...chunk.text.map((line) => "    " + line.replace(/^#{1,6} /, ""))].join("\n\n")];
    const text = (() => {
      if (typeof chunk === "string") return chunk.replace(/^\n+|\n+$/g, "");
      // Each heading stands alone, or the document would read it as part of the paragraph around it.
      return chunk.composite
        .map((line) => (line.level ? `\n\n${compositeLine(line, true)}\n\n` : `${line.text}\n`))
        .join("")
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.replace(/^\n+|\n+$/g, ""))
        .filter(Boolean)
        .join("\n\n");
    })();
    return [withoutRawHtml(text)];
  });
  return markdownToDocx(blocks, {
    header: [...new Set([e.organization, e.name])].join(" · "),
    footer: [editionDesignation(e), editionWarning(e, view)].filter(Boolean).join(" · "),
    at: new Date(),
  });
}
