// Redaction for `redacted` instances (SPEC.md §15, Visibility). Plain TypeScript, no Svelte.
// Every output object is REBUILT from the fields listed here, never copied and pruned: a field added to the
// snapshot later is hidden until someone decides it is safe to show. Names become ANONYMOUS; free prose (notes,
// comments, justifications, quotes) is left as written, which is what the setup warning to committees says.
import { SUGGESTED_BY } from "./passageIdeas";
import { rollTally } from "./decision";
import type { ClosingItem, EditionExtras } from "./edition";
import type {
  AcceptedRationale,
  ConsiderationEntry,
  Correction,
  EditionDoc,
  FrozenProposal,
  SetSnapshot,
  SnapComment,
  SnapEdition,
  SnapProposal,
  Snapshot,
  StateEvent,
  StatusEntry,
  PlacementEntry,
  Wording,
} from "./snapshot";

export const ANONYMOUS = "Committee member";

/** The exact wording a decision bound (SPEC §5): edits and blanks, no names. Rebuilt field by field like the rest. */
const wording = (w: Wording): Wording => ({
  boundRev: w.boundRev,
  baseShas: { ...w.baseShas },
  blanks: blanks(w.blanks),
  edits:
    w.edits === null || w.edits === "current"
      ? w.edits
      : Object.fromEntries(
          Object.entries(w.edits).map(([doc, d]) => [doc, { baseSha: d.baseSha, edits: edits({ [doc]: d.edits })[doc]! }]),
        ),
});

const tally = (t: NonNullable<StatusEntry["tally"]>) => ({ yes: t.yes, no: t.no, abstain: t.abstain });

/** A corrected count: the roll goes, as on the event it corrects; the reason and source are prose and stay. */
const correction = (c: Correction): Correction => ({
  id: c.id,
  tally: tally(c.tally),
  reason: c.reason,
  source: c.source,
  by: ANONYMOUS,
  date: c.date,
  recordedAt: c.recordedAt,
});
const corrections = (list: Correction[] | undefined) => (list !== undefined ? { corrections: list.map(correction) } : {});

/** The count a vote keeps once its roll goes: its tally, or the roll's own count when only a roll was recorded (a restored archive may hold one). */
const counted = (e: { tally?: StatusEntry["tally"]; roll?: StatusEntry["roll"] }) =>
  e.tally !== undefined ? { tally: tally(e.tally) } : e.roll !== undefined ? { tally: rollTally(e.roll) } : {};

/** A placement vote: the question, the placement, the outcome and the count stay; the recorder and the roll go. */
const placementEntry = (e: PlacementEntry): PlacementEntry => ({
  id: e.id,
  decision: e.decision,
  question: e.question,
  placement: e.placement,
  carried: e.carried,
  boundRev: e.boundRev,
  ...(e.date !== undefined && { date: e.date }),
  by: ANONYMOUS,
  ...(e.note !== undefined && { note: e.note }),
  ...(e.ballot !== undefined && { ballot: e.ballot }),
  ...counted(e),
  ...(e.withoutObjection !== undefined && { withoutObjection: e.withoutObjection }),
  ...(e.consensus !== undefined && { consensus: e.consensus }),
  ...corrections(e.corrections),
});
/** An accepted report rationale: the text is prose and stays; the acceptor's name goes. */
const rationales = (list: AcceptedRationale[] | undefined) =>
  list !== undefined
    ? {
        rationales: list.map((r): AcceptedRationale => ({
          id: r.id,
          heading: r.heading,
          text: r.text,
          decision: r.decision,
          revision: r.revision,
          acceptedBy: ANONYMOUS,
          acceptedAt: r.acceptedAt,
        })),
      }
    : {};
const placements = (list: PlacementEntry[] | undefined) => (list !== undefined ? { placementHistory: list.map(placementEntry) } : {});

/** A recorded status. The roll call is only names, so it goes; the tally computed from it stays. */
const status = (e: StatusEntry): StatusEntry => ({
  id: e.id,
  status: e.status,
  ...(e.date !== undefined && { date: e.date }),
  ...(e.by !== undefined && { by: ANONYMOUS }),
  ...(e.note !== undefined && { note: e.note }),
  ...counted(e),
  ...(e.ballot !== undefined && { ballot: e.ballot }),
  ...(e.withoutObjection !== undefined && { withoutObjection: e.withoutObjection }),
  ...(e.consensus !== undefined && { consensus: e.consensus }),
  ...(e.asAmended !== undefined && { asAmended: e.asAmended }),
  ...(e.keptOut !== undefined && { keptOut: e.keptOut }),
  ...(e.reconsiders !== undefined && { reconsiders: e.reconsiders }),
  ...(e.boundRev !== undefined && { boundRev: e.boundRev }),
  ...(e.together !== undefined && { together: { group: e.together.group, with: e.together.with } }),
  ...(e.wording !== undefined && { wording: wording(e.wording) }),
  ...corrections(e.corrections),
});

const consideration = (e: ConsiderationEntry): ConsiderationEntry => ({
  id: e.id,
  action: e.action,
  boundRev: e.boundRev,
  ...(e.wording !== undefined && { wording: wording(e.wording) }),
  ...(e.fromRev !== undefined && { fromRev: e.fromRev }),
  ...(e.fromWording !== undefined && { fromWording: wording(e.fromWording) }),
  by: ANONYMOUS,
  date: e.date,
  ...(e.authorization !== undefined && { authorization: e.authorization }),
});

const state = (e: StateEvent): StateEvent => ({
  id: e.id,
  event: e.event,
  by: ANONYMOUS,
  date: e.date,
  ...(e.recordedAt !== undefined && { recordedAt: e.recordedAt }),
  // The app writes both authors' names into this one (SPEC §20).
  ...(e.note !== undefined && e.event !== "assigned" && { note: e.note }),
  ...(e.to !== undefined && { to: e.to }),
  ...(e.undoes !== undefined && { undoes: e.undoes }),
  ...(e.closes !== undefined && { closes: e.closes }),
});

// A credit written while the instance was not redacted names its suggester (SPEC §20).
const origin = (o: string | undefined): { origin?: string } => (o === undefined || o.startsWith(SUGGESTED_BY) ? {} : { origin: o });

const comment = (c: SnapComment): SnapComment => ({
  ...(c.id !== undefined && { id: c.id }),
  by: ANONYMOUS,
  createdAt: c.createdAt,
  ...(c.quote !== undefined && { quote: c.quote }),
  body: c.body,
  ...(c.replyTo !== undefined && { replyTo: c.replyTo }),
  ...(c.withdrawnAt !== undefined && { withdrawnAt: c.withdrawnAt }),
});

// A signer's note is free prose, kept as a comment body is (SPEC §20); every name goes.
const minority = (m: NonNullable<SnapProposal["minorityReport"]>): NonNullable<SnapProposal["minorityReport"]> => ({
  for: m.for,
  ...(m.declaredBy !== undefined && { declaredBy: ANONYMOUS }),
  declaredAt: m.declaredAt,
  signers: m.signers.map((x) => ({ name: ANONYMOUS, ...(x.note !== undefined && { note: x.note }) })),
});

const blanks = (b: SnapProposal["blanks"]): SnapProposal["blanks"] =>
  Object.fromEntries(Object.entries(b).map(([k, v]) => [k, { label: v.label, candidates: [...v.candidates] }]));

const body = (b: SnapProposal["body"]): SnapProposal["body"] => b.map((s) => ({ heading: s.heading, text: s.text }));

const edits = (e: SnapProposal["edits"]): SnapProposal["edits"] =>
  Object.fromEntries(
    Object.entries(e).map(([doc, list]) => [doc, list.map(([i1, i2, rep]): [number, number, string[]] => [i1, i2, [...rep]])]),
  );

// `written` and `included` are wording, nothing private: an amendment's own lines, which `/api/proposal-wording` serves this reader anyway,
// and the parent's wording or an earlier adopted text they were written on.
const read = (w: NonNullable<NonNullable<SnapProposal["behind"]>["written"]>) =>
  Object.fromEntries(Object.entries(w).map(([doc, v]) => [doc, { base: v.base, edits: edits({ [doc]: v.edits })[doc]! }]));

const behind = (b: NonNullable<SnapProposal["behind"]>): NonNullable<SnapProposal["behind"]> => ({
  onto: b.onto,
  result: b.result,
  ...(b.written && { written: read(b.written) }),
  ...(b.included && { included: read(b.included) }),
});

function proposal(p: SnapProposal): SnapProposal {
  return {
    id: p.id,
    title: p.title,
    number: p.number,
    state: p.state,
    ...(p.folded !== undefined && { folded: p.folded }),
    author: ANONYMOUS,
    cycle: p.cycle,
    status: p.status,
    statusHistory: p.statusHistory.map(status),
    considerationHistory: p.considerationHistory.map(consideration),
    stateHistory: p.stateHistory.map(state),
    ...placements(p.placementHistory),
    ...rationales(p.rationales),
    ...(p.reportNumber !== undefined && { reportNumber: p.reportNumber }),
    ...origin(p.origin),
    ...(p.passedFirst !== undefined && { passedFirst: p.passedFirst }),
    ...(p.minorityReport !== undefined && { minorityReport: minority(p.minorityReport) }),
    revision: p.revision,
    ...(p.wordingFrom !== undefined && { wordingFrom: p.wordingFrom }),
    ...(p.wordingRevision !== undefined && { wordingRevision: p.wordingRevision }),
    ...(p.revisedAt !== undefined && { revisedAt: p.revisedAt }),
    ...(p.rewordedAt !== undefined && { rewordedAt: p.rewordedAt }),
    ...(p.restatedAt !== undefined && { restatedAt: p.restatedAt }),
    ...(p.parentId !== undefined && { parentId: p.parentId }),
    depth: p.depth,
    alternatives: [...p.alternatives],
    ...(p.condition !== undefined && { condition: p.condition }),
    ...(p.goesWith !== undefined && { goesWith: [...p.goesWith] }),
    locked: p.locked,
    blanks: blanks(p.blanks),
    body: body(p.body),
    edits: edits(p.edits),
    ...(p.behind !== undefined && { behind: behind(p.behind) }),
    comments: p.comments.map(comment),
    updatedAt: p.updatedAt,
  };
}

function frozen(p: FrozenProposal): FrozenProposal {
  return {
    id: p.id,
    title: p.title,
    number: p.number,
    author: ANONYMOUS,
    cycle: p.cycle,
    status: p.status,
    statusHistory: p.statusHistory.map(status),
    considerationHistory: p.considerationHistory.map(consideration),
    ...placements(p.placementHistory),
    ...rationales(p.rationales),
    ...(p.reportNumber !== undefined && { reportNumber: p.reportNumber }),
    ...origin(p.origin),
    ...(p.passedFirst !== undefined && { passedFirst: p.passedFirst }),
    ...(p.minorityReport !== undefined && { minorityReport: minority(p.minorityReport) }),
    ...(p.condition !== undefined && { condition: p.condition }),
    ...(p.conditionTyped !== undefined && { conditionTyped: p.conditionTyped }),
    revision: p.revision,
    blanks: blanks(p.blanks ?? {}),
    body: body(p.body),
    edits: edits(p.edits),
    ...(p.alternatives !== undefined && { alternatives: [...p.alternatives] }),
    ...(p.goesWith !== undefined && {
      goesWith: p.goesWith.map(({ id, standing }) => ({ id, ...(standing !== undefined && { standing }) })),
    }),
    ...(p.statusLabel !== undefined && { statusLabel: p.statusLabel }),
    ...(p.decisionId !== undefined && { decisionId: p.decisionId }),
    ...(p.locations !== undefined && { locations: [...p.locations] }),
    ...(p.also !== undefined && { also: p.also }),
    ...(p.chose !== undefined && { chose: p.chose }),
    ...(p.placement === "reserve" && { placement: p.placement }),
    ...(p.procedure !== undefined && {
      procedure: { label: p.procedure.label, ...(p.procedure.detail !== undefined && { detail: p.procedure.detail }) },
    }),
    ...(p.passages !== undefined && {
      passages: p.passages.map(({ doc, current, proposed, statement, consequential }) => ({
        doc,
        current: [...current],
        proposed: [...proposed],
        statement,
        ...(consequential !== undefined && { consequential }),
      })),
    }),
  };
}

const edition = (e: SnapEdition): SnapEdition => ({
  slug: e.slug,
  name: e.name,
  designation: e.designation,
  date: e.date,
  publishedBy: ANONYMOUS,
});

// shortcut: a set's config passes through as written. It is organization configuration (statuses, template, document rules),
// written by an admin, and holds no member names; re-check this when config gains a contact or person field.
const set = (s: SetSnapshot): SetSnapshot => ({
  id: s.id,
  config: s.config,
  documents: s.documents.map((d) => ({
    id: d.id,
    base: { sha: d.base.sha, text: d.base.text },
    ...(d.changed && { changed: true as const }),
  })),
  ...(s.baseTexts !== undefined && { baseTexts: { ...s.baseTexts } }),
  proposals: s.proposals.map(proposal),
  editions: s.editions.map(edition),
});

export function redactSnapshot(s: Snapshot): Snapshot {
  return {
    v: s.v,
    revision: s.revision,
    generatedAt: s.generatedAt,
    visibility: s.visibility,
    minorityReport: {
      allowed: s.minorityReport.allowed,
      minSigners: s.minorityReport.minSigners,
      ...(s.minorityReport.basis !== undefined && { basis: s.minorityReport.basis }),
    },
    easterEggs: s.easterEggs,
    // Organization and branding name the organization, not a person; rebuilt field by field like everything else.
    ...(s.organization !== undefined && {
      organization: {
        ...(s.organization.name !== undefined && { name: s.organization.name }),
        ...(s.organization.short !== undefined && { short: s.organization.short }),
        ...(s.organization.url !== undefined && { url: s.organization.url }),
        ...(s.organization.timeZone !== undefined && { timeZone: s.organization.timeZone }),
      },
    }),
    ...(s.branding !== undefined && {
      branding: {
        ...(s.branding.title !== undefined && { title: s.branding.title }),
        ...(s.branding.accent !== undefined && { accent: s.branding.accent }),
        ...(s.branding.logo !== undefined && { logo: s.branding.logo }),
      },
    }),
    sets: s.sets.map(set),
  };
}

// The reason is the decision's or the hold's note: free prose, kept as those are.
const closingItem = ({ id, title, statusLabel, date, to, manner, reason, competes }: ClosingItem): ClosingItem => ({
  id,
  title,
  statusLabel,
  ...(date !== undefined && { date }),
  ...(to !== undefined && { to }),
  ...(manner !== undefined && { manner }),
  ...(reason !== undefined && { reason }),
  ...(competes !== undefined && { competes: [...competes] }),
});

export function redactEdition(e: EditionDoc & EditionExtras): EditionDoc & EditionExtras {
  return {
    set: e.set,
    slug: e.slug,
    name: e.name,
    designation: e.designation,
    date: e.date,
    publishedBy: ANONYMOUS,
    ...(e.notes !== undefined && { notes: e.notes }),
    package: [...e.package],
    composite: e.composite.included
      ? {
          included: true,
          ...(e.composite.choices !== undefined && { choices: { ...e.composite.choices } }),
          ...(e.composite.ids !== undefined && { ids: [...e.composite.ids] }),
          ...(e.composite.blanks !== undefined && {
            blanks: Object.fromEntries(Object.entries(e.composite.blanks).map(([id, picks]) => [id, { ...picks }])),
          }),
        }
      : { included: false, reason: e.composite.reason },
    proposals: e.proposals.map(frozen),
    v: 2,
    publishedAt: e.publishedAt,
    organization: e.organization,
    committee: e.committee,
    cycle: e.cycle,
    documents: e.documents.map((d) => ({
      id: d.id,
      sha: d.sha,
      title: d.title,
      ...(d.structure !== undefined && {
        structure:
          typeof d.structure === "string"
            ? d.structure
            : {
                level1: d.structure.level1,
                level2: d.structure.level2,
                numbering: d.structure.numbering,
                level2_marker: d.structure.level2_marker,
                item_markers: [...d.structure.item_markers],
              },
      }),
    })),
    baseTexts: { ...e.baseTexts },
    ...(e.compositeTexts !== undefined && { compositeTexts: { ...e.compositeTexts } }),
    ...(e.compositeBadges !== undefined && {
      compositeBadges: Object.fromEntries(
        Object.entries(e.compositeBadges).map(([doc, badges]) => [doc, badges.map(({ line, ids }) => ({ line, ids: [...ids] }))]),
      ),
    }),
    ...(e.interactions !== undefined && { interactions: [...e.interactions] }),
    ...(e.cut !== undefined && {
      cut: e.cut.map(({ id, title, number, statusLabel, decision, vote, amendments }) => ({
        id,
        title,
        number,
        statusLabel,
        decision: status(decision),
        vote: placementEntry(vote),
        ...(amendments !== undefined && { amendments: amendments.map(({ id, title }) => ({ id, title })) }),
      })),
    }),
    ...(e.declined !== undefined && { declined: e.declined.map(closingItem) }),
    ...(e.held !== undefined && { held: e.held.map(closingItem) }),
    ...(e.meeting !== undefined && { meeting: { name: e.meeting.name, date: e.meeting.date } }),
    ...(e.statusLabels !== undefined && { statusLabels: { ...e.statusLabels } }),
    ...(e.supplement !== undefined && {
      supplement: {
        final: e.supplement.final,
        previous: e.supplement.previous,
        changed: [...e.supplement.changed],
        removed: [...e.supplement.removed],
      },
    }),
  };
}
