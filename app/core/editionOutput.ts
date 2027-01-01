import {
  askedSentence,
  asksAdoption,
  ASKS_ADOPTION,
  countOf,
  tallyWords,
  mannerText,
  printedDecisions,
  recordedBy,
  restatedWords,
} from "./decision";
import { splitlines, type Edit } from "./merge/merge";
import { hashFor } from "./route";
import { articlesTouched, subUnitOf, type Touched } from "./compute";
import { placesLine, shortTitleOf } from "./docLabel";
import { listed } from "./edit/inline";
import { unitWords } from "./edit/sections";
import { isNoChange, NO_CHANGE_ASK, signerLine } from "./minority";
import { formalStatement } from "./notice";
import { alsoLine, packageParts, reportPassages, type ReportPassage } from "./report";
import { fmtDate } from "./format";
import { markdownToDocx, type DocxRun } from "./docx";
import { withoutRawHtml } from "./markdown";
import { plainLine, startsBlock, textBlocks } from "./outline";
import { ANONYMOUS } from "./redact";
import { placeCite, shownCarried } from "./proposalView";
import { blankWords, BREAK, changedSentences, insertionContext, lineParts, plainBlanks, type BlankDef, type DiffPart } from "./redline";
import type { EditionExtras } from "./edition";
import type {
  AcceptedRationale,
  Correction,
  CutItem,
  DocStructure,
  EditionDoc,
  FrozenProposal,
  SetSnapshot,
  SnapProposal,
} from "./snapshot";

/** "Goes with #4 and #7 (not recommended)": where one stood is said only of one the edition leaves out. "" for none. */
export const editionGoesWith = ({ goesWith }: Pick<FrozenProposal, "goesWith">): string =>
  goesWith?.length ? `Goes with ${listed(goesWith.map((g) => (g.standing ? `${g.id} (${g.standing})` : g.id)))}` : "";

/** The line under an item that points to its minority reports: "Minority report: #3", "Minority reports: #3, #4". */
export const minorityPointer = (ids: readonly string[]): string =>
  `Minority report${ids.length > 1 ? "s" : ""}: ${ids.map((id) => `#${id}`).join(", ")}`;

/** The same line in an edition, with who signed each: "Minority report: #3, signed by Ada and Ben". Empty where none answers it. */
export function editionAnswersLine(e: EditionDoc, p: FrozenProposal): string {
  const signed = e.proposals
    .filter((report) => report.minorityReport?.for === p.id && report.id !== p.id)
    .map(({ id, minorityReport }) => {
      const names = minorityReport!.signers.map((s) => s.name).filter((name) => name !== ANONYMOUS);
      return `#${id}${names.length ? `, signed by ${listOf(names)}` : ""}`;
    });
  return signed.length ? `Minority report${signed.length > 1 ? "s" : ""}: ${signed.join("; ")}` : "";
}
const listOf = (words: string[]): string => new Intl.ListFormat("en", { type: "conjunction" }).format(words);

/** Said on the page of an edition whose year has closed, and first in every file made from one since: never stored in the edition (SPEC §18). */
export const pastYearLine = (e: Pick<EditionDoc, "cycle">): string =>
  `This is an edition of the committee’s ${e.cycle} report. It does not say what was adopted.`;

/** Text with each `#id` of a proposal in `known` apart, for a page to link. */
export function idParts(text: string, known: ReadonlySet<string>): Array<{ text: string } | { id: string }> {
  const out: Array<{ text: string } | { id: string }> = [];
  let last = 0;
  for (const m of text.matchAll(/#([\w.-]+)/g)) {
    const id = m[1]!.replace(/[.-]+$/, ""); // what ends a sentence is no part of the id
    if (!known.has(id)) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ id });
    last = m.index + 1 + id.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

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

const reasonOf = (i: { reason?: string }) => i.reason?.trim() && `Reason: ${i.reason.trim().replace(/\s+/g, " ")}`;
const rivalsOf = (i: { competes?: string[] }) =>
  i.competes?.length && `competing version of ${i.competes.map((id) => `#${id}`).join(", ")}`;
/** The report's closing lists, one line an item: what the committee decided against, and what it put off, each with the reason it gave. */
export const editionClosingLists = (e: EditionDoc & EditionExtras): Array<{ heading: string; lines: string[] }> =>
  [
    {
      heading: "Not recommended",
      lines: (e.declined ?? []).map((i) =>
        [`#${i.id} — ${i.title}`, i.statusLabel, rivalsOf(i), i.date && fmtDate(i.date), i.manner, reasonOf(i)].filter(Boolean).join(" · "),
      ),
    },
    {
      heading: "Held over",
      lines: (e.held ?? []).map((i) => [`#${i.id} — ${i.title}`, `until ${fmtDate(i.to ?? "")}`, reasonOf(i)].filter(Boolean).join(" · ")),
    },
  ].filter((list) => list.lines.length > 0);

/**
 * A combined text's stored lines as a copy of it prints them: front matter and the document's own "# Title" are left out.
 * `level` is a line's heading depth, 0 for text.
 */
export function editionCompositeLines(text: string): Array<{ level: number; text: string }> {
  const all = text.split("\n");
  let start = all[0] === "---" ? all.indexOf("---", 1) + 1 : 0;
  const skipBlank = () => {
    while (all[start]?.trim() === "") start++;
  };
  skipBlank();
  if (all[start]?.startsWith("# ")) start++;
  skipBlank();
  return all.slice(start).map((line) => {
    const heading = /^(#{1,6}) +(.*)$/.exec(line);
    return { level: heading ? heading[1]!.length : 0, text: heading ? heading[2]! : line };
  });
}

/** A heading or paragraph of the full text as amended, its sentences run on, and the proposals that changed it. `at` is its first stored line. */
type CompositeBlock = { at: number; level: 0 | 2 | 3; text: string; item: boolean; ids: string[] };
/**
 * A document of the full text as an edition shows it: front matter and the document's own "# Title" are left out, and `titleIds` are the
 * proposals that changed those.
 */
export function editionComposite(e: EditionDoc, doc: string): { titleIds: string[]; blocks: CompositeBlock[] } {
  const badges = e.compositeBadges?.[doc] ?? [];
  const idsIn = (from: number, to: number) => [...new Set(badges.filter((b) => b.line >= from && b.line < to).flatMap((b) => b.ids))];
  const found = textBlocks((e.compositeTexts?.[doc] ?? "").split("\n"));
  const first = (b: (typeof found)[number]) => (b.kind === "heading" ? b.line : b.start);
  const after = (b: (typeof found)[number]) => (b.kind === "heading" ? b.line + 1 : b.start + b.lines.length);
  const blocks = found.map((b, i): CompositeBlock => {
    // A mark stored on a blank line belongs to what follows it, or at the end to what is above: none is left out.
    const ids = idsIn(i ? after(found[i - 1]!) : first(b), i === found.length - 1 ? Infinity : after(b));
    return b.kind === "heading"
      ? { at: b.line, level: b.level, text: b.text, item: false, ids }
      : { at: b.start, level: 0, text: b.lines.join(" "), item: startsBlock(b.lines[0]!), ids };
  });
  return { titleIds: idsIn(0, blocks[0]?.at ?? 0), blocks };
}
export const editionItems = (e: EditionDoc, view: EditionView) => {
  const byId = new Map(e.proposals.map((p) => [p.id, p]));
  const all = [...new Set([...e.package, ...e.proposals.filter((p) => p.minorityReport).map((p) => p.id)])];
  const ids = view === "notice" ? e.package : view === "supplement" ? (e.supplement?.changed ?? []) : all;
  return ids.flatMap((id) => byId.get(id) ?? []);
};
/**
 * The decisions an edition prints: those that bound wording, the standing one, and any a placement vote targeted (its label names it). One
 * reopened and recorded again just as it was is one decision (`printedDecisions`).
 */
export const editionDecisions = (p: FrozenProposal) => {
  const targeted = (e: Status) => !!p.placementHistory?.some((v) => v.decision === e.id);
  const printed = new Set(printedDecisions(p.statusHistory, p.decisionId));
  return p.statusHistory.filter((e) => targeted(e) || (printed.has(e) && (e.wording || e.id === p.decisionId)));
};
type DecisionOwner = Pick<FrozenProposal, "statusHistory" | "decisionId" | "status" | "statusLabel">;
type Status = FrozenProposal["statusHistory"][number];
type PlacementVote = NonNullable<FrozenProposal["placementHistory"]>[number];
type Roll = NonNullable<Correction["roll"]>;

type Labels = EditionExtras["statusLabels"];

/** `manner` defaults to the record's count now (corrected, if it was); an edition's history passes the count first recorded. */
export const editionDecisionText = (p: DecisionOwner, e: Status, manner = mannerText(e), labels: Labels = {}) =>
  [
    p.statusHistory.some((event) => event.reconsiders === e.id)
      ? "Reconsidered decision"
      : p.decisionId === e.id
        ? "Standing decision"
        : "Earlier decision",
    (e.status === p.status && p.statusLabel) || (Object.hasOwn(labels, e.status) ? labels[e.status] : e.status),
    manner,
    e.date && fmtDate(e.date),
    recordedBy(e.by),
    e.ballot,
  ]
    .filter(Boolean)
    .join(" · ");

const PLACED: Record<PlacementVote["placement"], string> = {
  primary: "In the main report",
  reserve: "Only if there is time",
  cut: "Removed from the report",
};
/** A placement vote: what it says of the item, whether it carried and how, when, by whom and on what reference; `label` says of one that does not apply why (`editionPlacementLabelOf`). */
export const editionPlacementText = (e: PlacementVote, label = "", manner = mannerText(e)) =>
  [
    label,
    PLACED[e.placement],
    [e.carried ? "carried" : "did not carry", manner].filter(Boolean).join(", "),
    e.date && fmtDate(e.date),
    recordedBy(e.by),
    e.ballot,
  ]
    .filter(Boolean)
    .join(" · ");

/** Why a frozen placement vote does not apply to the standing recommendation, empty for the one that does (the last carried on that decision, as `placementOf`) and one that failed. */
export function editionPlacementLabelOf(p: DecisionOwner & Pick<FrozenProposal, "placementHistory">, vote: PlacementVote): string {
  if (vote.decision !== p.decisionId) {
    const target = p.statusHistory.find((e) => e.id === vote.decision);
    const kind = p.statusHistory.some((e) => e.reconsiders === vote.decision) ? "a reconsidered" : "an earlier";
    const count = target && countOf(target).tally;
    const which = [target?.date && `of ${fmtDate(target.date)}`, count && `(${tallyWords(count)})`].filter(Boolean).join(" ");
    return `Placement vote on ${kind} decision${which ? ` ${which}` : ""}${vote.carried ? ", no longer applies" : ""}`;
  }
  if (!vote.carried) return "";
  return (p.placementHistory ?? []).filter((v) => v.carried && v.decision === p.decisionId).at(-1)?.id === vote.id
    ? ""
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
    lines.push(
      [what, c.reason, `source ${c.source}`, fmtDate(c.date), recordedBy(c.by), last && "this count stands"].filter(Boolean).join(" · "),
    );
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
export const editionDecisionLines = (p: DecisionOwner, e: Status, labels?: Labels) =>
  voteLines(e, (manner) => editionDecisionText(p, e, manner, labels));
/** A placement vote's lines in an edition: its own line under the decision, then the motion as it was voted on, the roll call and corrections. */
export function editionPlacementLines(vote: PlacementVote, label = ""): string[] {
  const [head, ...rest] = voteLines(vote, (manner) => editionPlacementText(vote, label, manner));
  return [head!, `Motion: ${vote.question}`, ...rest];
}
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
    ...editionPlacementLines(vote),
    ...(item.amendments?.length ? [`With its amendments ${item.amendments.map((a) => `#${a.id} ${a.title}`).join(", ")}`] : []),
  ];
}
/** Where a frozen item sits in the report, for the line under its title. */
export const editionPlacementLabel = (p: FrozenProposal) => (p.placement === "reserve" ? "If time permits" : "");

export const editionBlankCandidates = (blanks: FrozenProposal["blanks"]) =>
  Object.entries(blanks).map(([key, blank]) => `${blankWords(key, blank)}: ${blank.candidates.join(", ")}`);
export const editionDocumentTitle = (e: EditionDoc, id: string) => e.documents.find((d) => d.id === id)?.title ?? id;

/** A document as an item's passages stand in it: its short title, the lines they change and how its headings are named. */
export type PlaceSource = (doc: string) => { title: string; base: string[]; structure?: DocStructure | string | undefined } | undefined;

/**
 * A passage and where it stands: the heading of its block, the line for the other items that change its section, and, where one of them
 * changes what it quotes beside an insertion, the name that text goes by in place of "Unchanged context".
 */
export type PlacedPassage = ReportPassage & { place?: string; also?: string; contextLabel?: string };

/** Without the edits that change nothing: they make no passage. */
const written = (base: string[], edits: Edit[]): Edit[] =>
  edits.filter(([start, end, lines]) => base.slice(start, end).join("\n") !== lines.join("\n") || end - start !== lines.length);
const provisionKeys = (doc: string, at: Touched[]): string[] => at.map((t) => `${doc}|${t.article}|${t.section}`);
/** A block's heading: its document, then the places its passage changes, cited as the screens cite them. "" where none can be cited. */
function placeHeading(title: string, at: Touched[]): string {
  const cites = at.map(placeCite).filter(Boolean).join(", ");
  return cites && `${title} · ${cites}`;
}
/** The paragraph a passage's lone insertion is read beside, as an edit that only names it. */
const quotedBy = (base: string[], edits: Edit[], passage: { edits: number[]; context?: string[] }): Edit | undefined => {
  const near = passage.context && insertionContext(base, edits[passage.edits[0]!]![0]);
  return near ? [near[0], near[1], []] : undefined;
};

/** `alsoLine`, counting too the sections a lone insertion quotes beside it: another item's change to one is news to its reader. */
export function blockAlsoLine(set: SetSnapshot, p: SnapProposal, options?: { rivals?: boolean }): string | undefined {
  const edits = Object.fromEntries(
    Object.entries(p.edits).map(([doc, own]) => {
      const base = splitlines(set.documents.find((d) => d.id === doc)?.base.text ?? "");
      const kept = written(base, own as Edit[]);
      const quoted = reportPassages(base, kept).flatMap((g) => {
        const near = quotedBy(base, kept, g);
        return near ? [near] : [];
      });
      return [doc, [...(own as Edit[]), ...quoted]];
    }),
  );
  return alsoLine(set, { ...p, edits }, options);
}

/**
 * Places each passage of an item and moves `also` to the blocks it is about; what no block takes is returned for the item. A document whose
 * passages cannot be paired with its edits keeps its name for a heading. `others` gives the edits of an item `also` names.
 */
export function placePassages(
  passages: ReportPassage[],
  edits: SnapProposal["edits"],
  source: PlaceSource,
  also: string | undefined,
  others: (id: string) => SnapProposal["edits"] | undefined,
): { passages: PlacedPassage[]; also: string | undefined } {
  const spots = new Map(
    [...new Set(passages.map((x) => x.doc))].flatMap((doc) => {
      const found = source(doc);
      if (!found) return [];
      const { title, base, structure } = found;
      const unit = subUnitOf(structure);
      const own = written(base, (edits[doc] ?? []) as Edit[]);
      const groups = reportPassages(base, own);
      if (groups.length !== passages.filter((x) => x.doc === doc).length) return [];
      const list = groups.map((g) => {
        const at = articlesTouched(
          base,
          g.edits.map((i) => own[i]!),
          unit,
        );
        const quoted = quotedBy(base, own, g);
        return {
          structure,
          place: placeHeading(title, at),
          keys: provisionKeys(doc, at),
          quoted: quoted && {
            lines: g.context!,
            before: quoted[0] < own[g.edits[0]!]![0],
            keys: provisionKeys(doc, articlesTouched(base, [quoted], unit)),
          },
        };
      });
      return [[doc, list] as const];
    }),
  );
  // The ids `alsoLine` lists, in either of its two forms.
  const ids = [...(also ?? "").matchAll(/[:;,] #([\w.-]+?)(?=[,;]| at |\.$)/g)].map((m) => m[1]!);
  const changedBy = new Map(
    ids.map((id) => [
      id,
      new Set(
        Object.entries(others(id) ?? {}).flatMap(([doc, list]) => {
          const found = source(doc);
          return found ? provisionKeys(doc, articlesTouched(found.base, list as Edit[], subUnitOf(found.structure))) : [];
        }),
      ),
    ]),
  );
  const changes = (id: string, keys: string[]) => keys.some((key) => changedBy.get(id)!.has(key));
  const unplaced = new Set(ids);
  const next = new Map<string, number>();
  const placed = passages.map((passage): PlacedPassage => {
    const i = next.get(passage.doc) ?? 0;
    next.set(passage.doc, i + 1);
    const spot = spots.get(passage.doc)?.[i];
    if (!spot) return passage;
    const { place, keys, quoted, structure } = spot;
    const here = ids.filter((id) => changes(id, keys) || (quoted && changes(id, quoted.keys)));
    for (const id of here) unplaced.delete(id);
    // "this article" only where what is shared is no section: a key ends bare where no section was touched.
    const { top, sub } = unitWords(structure);
    const unit = [...keys, ...(quoted?.keys ?? [])].filter((key) => here.some((id) => changes(id, [key]))).every((key) => key.endsWith("|"))
      ? top
      : sub;
    return {
      ...passage,
      ...(!passage.current.length && quoted && { insertionContext: quoted.lines }),
      ...(place && { place }),
      ...(here.length > 0 && { also: `Also changes this ${unit}: ${here.map((id) => `#${id}`).join(", ")}.` }),
      ...(quoted &&
        here.some((id) => changes(id, quoted.keys)) && { contextLabel: `Current wording ${quoted.before ? "before" : "after"} it` }),
    };
  });
  // One that no block took keeps the whole line with the item.
  return { passages: placed, also: ids.length && !unplaced.size ? undefined : also };
}

/** A frozen item's passages placed from the edition's own texts, and what is left of its "Also changes" line. */
export function editionPlaced(e: EditionDoc, p: FrozenProposal): { passages: PlacedPassage[]; also: string | undefined } {
  const source: PlaceSource = (id) => {
    const d = e.documents.find((x) => x.id === id);
    return d && { title: shortTitleOf(e.documents).get(id)!, base: splitlines(e.baseTexts[d.sha] ?? ""), structure: d.structure };
  };
  return placePassages(p.passages ?? [], p.edits, source, p.also, (id) => e.proposals.find((x) => x.id === id)?.edits);
}
const editionPassages = (e: EditionDoc, p: FrozenProposal): PlacedPassage[] => editionPlaced(e, p).passages;

/** The places a frozen item changes, for the line under its title: the same line as the screens' (`placesLine`). */
export function editionPlaces(e: EditionDoc, p: FrozenProposal): string {
  return placesLine(
    e.documents,
    e.documents.map((d) => ({
      docId: d.id,
      touched: articlesTouched(splitlines(e.baseTexts[d.sha] ?? ""), (p.edits[d.id] ?? []) as Edit[], subUnitOf(d.structure)),
    })),
  );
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
    return reportPassages(base, bound.edits).map((g): PlacedPassage => {
      const at = articlesTouched(
        base,
        g.edits.map((i) => bound.edits[i]!),
        unit,
      );
      const place = placeHeading(shortTitleOf(e.documents).get(doc) ?? doc, at);
      return {
        ...(place && { place }),
        doc,
        current: g.current,
        proposed: g.proposed,
        statement: g.edits.map((i) => formalStatement(base, bound.edits[i]!, editionDocumentTitle(e, doc), unit)).join(" "),
        ...(g.context && { insertionContext: g.context }),
      };
    });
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

/** A download's pieces: text as it stands, a labelled block of rule text, a labelled redline, or a composite document's blocks. */
type Chunk = string | { label: string; text: string[] } | { label: string; changes: DocxRun[][] } | { composite: CompositeBlock[] };

const idMarks = (ids: string[]) => (ids.length ? ` (${ids.map((id) => "#" + id).join(", ")})` : "");
/** A block of the composite text with the proposals that changed it; a heading is one level under the edition's document heading, plain words without Markdown. */
const compositeText = (b: CompositeBlock, markdown: boolean) =>
  `${b.level && markdown ? `${"#".repeat(b.level + 1)} ` : ""}${b.text}${idMarks(b.ids)}`;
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
        : chunk.composite
            // In plain text a list stays together.
            .map((b, i, all) => (!i ? "" : !markdown && b.item && all[i - 1]!.item ? "\n" : "\n\n") + compositeText(b, markdown))
            .join("");

/** `pastYear`: the edition's year has closed since. `doc`: only this document of the full text as amended. */
type OutputOptions = { pastYear?: boolean; doc?: string | undefined };
type Format = "md" | "txt" | "docx";

export function editionOutput(
  e: EditionDoc & EditionExtras,
  view: EditionView,
  markdown: boolean,
  browserUrl?: string,
  options: OutputOptions = {},
): string {
  const out = editionChunks(e, view, markdown ? "md" : "txt", browserUrl, options)
    .map((chunk) => chunkText(chunk, markdown))
    .join("\n\n");
  return (markdown ? withoutRawHtml(out) : out) + "\n";
}

/** How to read the redline: Word and the page strike and underline, text and Markdown sign each sentence. The break sign is explained only where one is printed. */
export function editionKey(e: EditionDoc, view: EditionView, signs = false): string {
  const breaks = editionItems(e, view).some((p) =>
    editionPassages(e, p).some((x) =>
      editionAmendment(x).some((parts) =>
        parts.some((d) => d.change !== "same" && d.tokens.some((t) => "text" in t && t.text.includes(BREAK))),
      ),
    ),
  );
  return [
    signs
      ? "In each proposed amendment, “−” marks the old sentence and “+” the new one."
      : "Strikethrough marks deletions. Underlining marks insertions.",
    breaks && `“${BREAK}” marks a paragraph break added or taken out.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function editionChunks(
  e: EditionDoc & EditionExtras,
  view: EditionView,
  format: Format,
  browserUrl: string | undefined,
  { pastYear, doc: only }: OutputOptions,
): Chunk[] {
  const markdown = format !== "txt";
  const heading = (text: string, level: number) => (markdown ? `${"#".repeat(level)} ${text}` : text);
  // What a member typed: a line starting with "#" must not become a heading of the report.
  const typed = (text: string) => (markdown ? text.replace(/^( {0,3})(?=#{1,6}(?:[ \t]|$))/gm, "$1\\") : text);
  const lines: Chunk[] = [...(pastYear ? [pastYearLine(e)] : []), heading(e.name, 1), editionMasthead(e)];
  const warn = editionWarning(e, view);
  if (warn) lines.push(warn);
  if (view === "composite") {
    if (e.notes) lines.push(e.notes);
    if (!e.composite.included || !e.compositeTexts) throw new Error("Composite unavailable");
    lines.push(editionIllustrationText(e.composite));
    for (const doc of e.documents.filter((d) => only === undefined || d.id === only)) {
      const { titleIds, blocks } = editionComposite(e, doc.id);
      lines.push(heading(doc.title + idMarks(titleIds), 2), { composite: blocks });
    }
    return lines;
  }
  lines.push(
    heading(view === "notice" ? "Notice of proposed amendments" : view === "supplement" ? "Supplement changes" : "Committee Report", 2),
  );
  if (e.notes) lines.push(e.notes);
  if (view === "notice") lines.push("This notice covers: the committee’s proposed amendments and competing versions listed below.");
  else lines.push("Each proposal is shown against the current text at publication.");
  lines.push(editionKey(e, view, format !== "docx"));
  if (view === "supplement" && browserUrl) {
    const links = editionLinks(e, browserUrl);
    if (links.final) lines.push(`Final: ${links.final}`);
    lines.push(`Complete edition: ${links.complete}`);
  }
  const items = editionItems(e, view);
  const primary = items.filter((p) => !p.minorityReport);
  const minority = items.filter((p) => p.minorityReport);
  function addPassage(passage: PlacedPassage, blanks: Record<string, BlankDef> = {}) {
    const words = (line: string) => plainBlanks(line, () => undefined, blanks);
    const block = (list: string[]) =>
      list
        .slice(
          list.findIndex((l) => l.trim()),
          list.findLastIndex((l) => l.trim()) + 1,
        )
        .map(words);
    lines.push(heading(passage.place ?? editionDocumentTitle(e, passage.doc), 4));
    if (passage.also) lines.push(passage.also);
    if (view === "notice") lines.push(words(passage.statement));
    lines.push(
      passage.insertionContext
        ? { label: `${passage.contextLabel ?? "Unchanged context"}:`, text: block(passage.insertionContext) }
        : passage.current.some((line) => line.trim())
          ? { label: "Current wording:", text: block(passage.current) }
          : { label: NOTHING_REPLACED, text: [] },
      { label: "Will read:", text: passage.proposed.some((line) => line.trim()) ? block(passage.proposed) : ["(deletion)"] },
      {
        label: "Proposed amendment:",
        changes: editionAmendment(passage).map((parts) =>
          parts.map(({ change, tokens }) => ({
            change,
            text: tokens.map((t) => ("text" in t ? t.text : words(`[[${t.blank}]]`))).join(""),
          })),
        ),
      },
    );
    if (passage.consequential && view !== "notice") lines.push(words(passage.consequential));
  }
  function addItem(p: FrozenProposal) {
    const placed = editionPlacementLabel(p);
    // Word builds its contents from the headings, so there the heading says it.
    const inHeading = format === "docx" && placed ? ` (${placed.toLowerCase()})` : "";
    lines.push(heading(editionItemHeading(e, p) + inHeading, 3));
    if (placed && !inHeading) lines.push(placed);
    if (p.origin) lines.push(`Origin: ${shownCarried(p.origin)}`);
    if (p.passedFirst) lines.push(`Passed first in ${p.passedFirst}: up for ratification as it stands.`);
    if (p.locations?.length) lines.push(editionPlaces(e, p));
    if (p.procedure) lines.push([p.procedure.label, p.procedure.detail].filter(Boolean).join(" · "));
    if (p.condition) lines.push(typed(`Depends on: ${p.condition}`));
    if (p.goesWith) lines.push(typed(editionGoesWith(p)));
    if (p.alternatives?.length) lines.push(`Competing versions: ${p.alternatives.map((id) => "#" + id).join(", ")}`);
    const { passages, also } = editionPlaced(e, p);
    if (also) lines.push(also);
    if (p.chose) lines.push(typed(p.chose));
    const answers = view === "notice" ? "" : editionAnswersLine(e, p);
    if (answers) lines.push(answers);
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
        lines.push(...editionDecisionLines(p, decision, e.statusLabels));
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
    for (const passage of passages) addPassage(passage, p.blanks);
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
export function editionDocx(
  e: EditionDoc & EditionExtras,
  view: EditionView,
  browserUrl?: string,
  options: OutputOptions = {},
): Uint8Array<ArrayBuffer> {
  const blocks = editionChunks(e, view, "docx", browserUrl, options).flatMap((chunk): (string | DocxRun[])[] => {
    if (typeof chunk !== "string" && "changes" in chunk) return [chunk.label, ...chunk.changes];
    // A heading line of the rule text reads as its words on paper, not as Markdown marks. These lines are printed as they stand, never unescaped.
    if (typeof chunk !== "string" && "label" in chunk)
      return [[chunk.label, ...chunk.text.map((line) => "    " + line.replace(/^#{1,6} /, ""))].join("\n\n")];
    if (typeof chunk !== "string") return chunk.composite.map((b) => withoutRawHtml(compositeText(b, true)));
    return [withoutRawHtml(chunk.replace(/^\n+|\n+$/g, ""))];
  });
  return markdownToDocx(blocks, {
    header: [...new Set([e.organization, e.name].filter(Boolean))].join(" · "),
    footer: [editionDesignation(e), editionWarning(e, view)].filter(Boolean).join(" · "),
    at: new Date(),
  });
}
