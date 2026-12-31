<script module lang="ts">
  import { DOT, cutText } from "../../core/format";
  import { atom } from "nanostores";
  import type { Seed } from "../../core/edit/selection";
  import { savedAsSent, type PassageRecord } from "../../core/passageIdeas";
  import type { Sources } from "../../core/edit/workbench";
  /** The page of a proposal or amendment an editor has just filed and is leaving for: that page says so once (SPEC §9). */
  export const justFiled = atom<{ hash: string; text?: string } | null>(null);
  // Landing anywhere else drops the note, so a later visit does not announce a filing.
  route.listen((r) => {
    if (justFiled.get() && hashFor(r) !== justFiled.get()!.hash) justFiled.set(null);
  });
  /** What the editor opens on: the passages (source-line ranges of a document's text) it starts with, and the changes already chosen to borrow from (Combined's selection). */
  export type EditOpen = {
    passages: Seed[];
    sources?: Sources;
    idea?: { ideaId: string; read: () => Promise<PassageRecord | null>; currentRevision: () => number | undefined };
    suggestionOffer?: { suggestionId: string; expectedRev: number; range: SuggestionRange; replacement: string; suggestedBy: string };
    /** Try out a wording against `proposal` and, for the chair, record it as agreed (SPEC §9). `suggestion` is a saved suggestion the preview was opened from. */
    agree?: {
      suggestion?: { suggestionId: string; expectedRev: number; range: SuggestionRange; replacement: string; suggestedBy: string };
    };
    /** A new proposal re-filing this passed-first proposal's wording as a new first passage (SPEC §5): the Worker records where it came from. */
    refiledFrom?: number;
    /** What a withdrawn amendment filed again starts with besides its wording (SPEC §5). */
    prefill?: { title: string; body: SnapProposal["body"]; blanks: SnapProposal["blanks"] };
    /** Opened from the Text on someone else's proposal: the wording is filed as an amendment to it. */
    amend?: true;
    /** What "Update and keep my words" takes from the editor it replaces, in memory (SPEC §9). */
    carried?: {
      drafts: ReadonlyMap<Seed, SavedDraft>;
      included: ReadonlyMap<Seed, Record<string, boolean>>;
      /** The passages whose words were changed in the text as well: both are there to be compared. */
      clash: ReadonlySet<Seed>;
      blanks: Array<{ name: string; label: string; options: string[] }>;
      competing: string;
      known: ReadonlySet<string>;
      sentKeys: ReadonlySet<string>;
      /** The record's Depends on line theirs was typed over; null where they typed none. */
      dependsOver: string | null;
    };
  };
</script>

<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { Action } from "svelte/action";
  import { recoveryFocus } from "../recoveryFocus";
  import Toast from "../Toast.svelte";
  import { readFiling, refusalText, saveWrite, type WriteRequest } from "../../core/client";
  import { hashFor } from "../../core/route";
  import { ensureWorkerSession, loadSession, mayPropose, notOnList, session, sessionEpoch } from "../../core/session";
  import { checkWriteRecord, guardTraversal, readPassively, refreshSnapshot, route, snapshot, writeRecovery } from "../../core/state";
  import { watchPassage } from "../../core/passageUpdates";
  import { autoTitle } from "../../core/autoTitle";
  import { filedOnSince, listed, reasonLabel, rivalsOf, titled, oneLine } from "../../core/edit/inline";
  import { titleWarning } from "../../core/titleWarning";
  import { carryOver } from "../../core/edit/carryOver";
  import { roleNow } from "../../core/edit/roleNow";
  import { voteNeeded } from "../../core/edit/voteNeeded";
  import { visible } from "../stripHidden";
  import { noBreak, typedTitle } from "../titleBox";
  import Again from "./Editor.svelte";
  import { editsOf } from "../../core/merge/difflib";
  import { mergeEdits, splitlines, type Edit, type Segment } from "../../core/merge/merge";
  import {
    acceptSource,
    freshOffers,
    keptPicks,
    pinnedSet,
    pinSources,
    sourceUpdates,
    wordingOver,
    type Pins,
  } from "../../core/edit/passageSources";
  import { votedBelow } from "../../core/chairStep";
  import { recordable, recordWaitsWords } from "../../core/proposalActions";
  import { articlesTouched, combineSet, isSwappable, placeOf, shortCite, softText, subUnitOf } from "../../core/compute";
  import { docTitle, missingRequiredHeadings } from "../../core/report";
  import {
    adoptedRange,
    struckRange,
    comparePassage,
    conflictStates,
    conflictWords,
    LOCAL,
    lineageOf,
    mergeIdsFor,
    offersFor,
    overlappingSpans,
    overTarget,
    passageView,
    sameWording,
    type Comparison,
    type ConflictState,
    type Offer,
    type PassageView,
  } from "../../core/edit/workbench";
  import Redline from "../Redline.svelte";
  import Help from "../Help.svelte";
  import Sheet from "../Sheet.svelte";
  import Icon from "../Icon.svelte";
  import Chooser from "./Chooser.svelte";
  import EditorBlankCard from "./EditorBlankCard.svelte";
  import { headingPrefix, projectNumbering, proposalLocations, provisionAt } from "../../core/structuralNumbering";
  import { paragraphAt, plainLine } from "../../core/outline";
  import { capitalize, placesOf, setUnitWords, unitWords } from "../../core/edit/sections";
  import CitationWarnings from "./CitationWarnings.svelte";
  import CitedElsewhere from "./CitedElsewhere.svelte";
  import { citationQuery, citedBy, ownEdits, type CitationQuery, type CitedAt } from "../../core/citations";
  import { lineNow, passageEdits, type Place } from "../../core/edit/cited";
  import EditorSources from "./EditorSources.svelte";
  import EditorThroughout from "./EditorThroughout.svelte";
  import EditorReview, { reviewRows } from "./EditorReview.svelte";
  import EditorMotions from "./EditorMotions.svelte";
  import DependsField from "./DependsField.svelte";
  import { motionBlanks, motionBody, splitMotion, writtenSections, type Motion } from "../../core/edit/motions";
  import { checkMotion, fileMotions } from "../../core/edit/fileMotions";
  import { applyChanges, filedBy, filedEntry, wordChanges, type WordChange } from "../../core/edit/changes";
  import type { SnapProposal, SetSnapshot } from "../../core/snapshot";
  import {
    baseTextFor,
    blockingParent,
    buildFileText,
    draftKey,
    draftRanges,
    editChanges,
    editedOn,
    effectiveText,
    onlyPlaced,
    retypable,
    newChanges,
    ownParent,
    relatedMeanwhile,
    stillWorded,
    thirdDegreeWarning,
    wordedAt,
    workingText,
  } from "../../core/edit/draft";
  import { editorPreviewContext, type PreviewScope } from "../../core/edit/context";
  import { isDecided } from "../../core/decision";
  import { highlightIn, mergeRanges, ownTitled, removalsOf } from "../../core/edit/selection";
  import { markOwnActivity } from "../../core/proposalActivity";
  import { applySuggestion } from "../../core/edit/suggestionTarget";
  import type { SuggestionRange } from "../../core/passageIdeas";
  import { spliceRange, wordingOf } from "../../core/edit/split";
  import { PASTE_NOTE, pastePlain } from "../pastePlain";
  import { findThroughout, replaceRows, sameRows, type Query, type Searched, type ThroughoutRow } from "../../core/edit/throughout";
  import {
    amendmentTitle,
    blankNamesIn,
    checkBlank,
    credit,
    defaultTitle,
    headingText,
    MAX_LABEL,
    MAX_OPTION,
    MAX_OPTIONS,
    nextBlankName,
    openAdvice,
    fillBlank,
    fillProblem,
    groundOf,
    standsOn,
    stillMarked,
    withKept,
    readDraft,
    sectionParts,
    sectionWording,
    tidy,
    touches,
    typedDirty,
    usesOutside,
    widened,
    type Filed,
    type SavedDraft,
    type Passage,
    placeLabel,
  } from "../../core/edit/passage";

  type Section = { heading: string; text: string };
  /** `name` is the stored `[[name]]`; it is assigned here and never shown or typed. */
  type Blank = { name: string; label: string; options: string[] };
  type Conflict = Extract<Segment, { kind: "conflict" }>;

  let {
    set: liveSet,
    parent,
    proposal,
    open,
    onClose,
    inPlace = false,
    onCoverage,
  }: {
    set: SetSnapshot;
    /** The proposal being amended. */
    parent?: SnapProposal;
    /** The proposal being edited. */
    proposal?: SnapProposal;
    open: EditOpen;
    onClose: () => void;
    /** Render where the passage sat in Text or Combined. */
    inPlace?: boolean;
    onCoverage?: (docId: string, range: [number, number]) => void;
  } = $props();

  const phoneSheet = new MediaQuery("width < 48rem");

  // The proposals borrowed from stay at the revision they were ticked at; a newer one is reviewed before it is used. `set` is the
  // record as this editor reads it (pinned sources over the live proposals); `liveSet` is what is shared now.
  // The target and its ancestors are pinned too, silently: what the motion is written on never moves under the member (a changed target is the
  // stale banner's business), and they are never offered for review as sources are.
  const targetSet = $derived(
    open.idea && proposal
      ? { ...liveSet, proposals: [...liveSet.proposals, proposal] }
      : open.suggestionOffer && parent
        ? { ...liveSet, proposals: liveSet.proposals.map((item) => (item.id === parent?.id ? parent : item)) }
        : liveSet,
  );
  const lineageIds = untrack(() =>
    lineageOf(targetSet, liveSet.proposals.find((x) => x.id === (proposal ?? parent)?.id) ?? proposal ?? parent),
  );
  const lineagePins: Pins = untrack(() => pinSources(targetSet, {}, [...lineageIds]));
  const sourceIds = (ids: readonly string[]): string[] => ids.filter((id) => !lineageIds.has(id));
  let pins = $state.raw<Pins>(untrack(() => pinSources(liveSet, {}, sourceIds(open.sources?.ids ?? []))));
  const set = $derived(pinnedSet(targetSet, { ...lineagePins, ...pins }));
  const titleOf = (id: string): string => set.config.documents.find((d) => d.id === id)?.title ?? id;
  // Try out a wording (SPEC §9): any member or the chair may read the comparison; only the chair, on an item that is still open and undecided, may record it.
  const agreeing = $derived(open.agree !== undefined && proposal !== undefined);
  const undecided = (p: SnapProposal | undefined): boolean => p !== undefined && p.state === "open" && !isDecided(liveSet, p);
  const openedUndecided = untrack(() => undecided(proposal));
  const live = $derived(liveSet.proposals.find((p) => p.id === proposal?.id));
  const isChair = $derived($session?.roles[set.id] === "chair");
  const canRecord = $derived(agreeing && isChair && openedUndecided && (!live || recordable(liveSet, live)));
  const recordHeld = $derived(agreeing && isChair && live ? recordWaitsWords(liveSet, live) : "");
  const pendingBelow = $derived(proposal && votedBelow(liveSet, proposal));
  const mode = $derived(agreeing ? "agree" : proposal ? "edit" : parent ? "amend" : "new");
  // What it depends on is a proposal's own line: an amendment already depends on its parent, and recording carries it over (SPEC §9).
  const asksDepends = $derived(!agreeing && !parent && !proposal?.parentId);
  // The record can move while the editor is open: its own vote or result locks everything the Worker would refuse at Save.
  // Set by a `locked` refusal whose re-read failed, so the lock does not depend on that read; the next record read replaces it.
  let refusedLocked = $state(false);
  $effect(() => {
    void liveSet;
    untrack(() => (refusedLocked = false));
  });
  const locked = $derived(mode === "edit" && (refusedLocked || !!liveSet.proposals.find((x) => x.id === proposal?.id)?.locked));
  /** The wording and its blanks cannot be saved while that vote is open (the Worker refuses): the fields are locked, not refused after typing. */
  const frozen = $derived(locked || (mode === "edit" && !!pendingBelow));
  const uid = $props.id();
  // The title box moves with the width (a phone turned on its side): the one typing in it stays in it.
  $effect.pre(() => {
    void phoneSheet.current;
    const id = `${uid}-title-input`;
    const box = document.getElementById(id) as HTMLTextAreaElement | null;
    if (!box || box !== document.activeElement) return;
    const { selectionStart, selectionEnd } = box;
    void tick().then(() => {
      const moved = document.getElementById(id) as HTMLTextAreaElement | null;
      moved?.focus();
      moved?.setSelectionRange(selectionStart, selectionEnd);
    });
  });

  // The text a passage is written on: the adopted text, the amended proposal's, or the edited proposal's own. Taken when the passage
  // is opened and kept: line numbers and the revision belong to what the person saw, not to whatever a later refresh brings.
  const captured = new Map<string, string>();
  const capturedLines = new Map<string, string[]>();
  // The target's edits are taken with its text: line numbers and edits must describe the same text, whatever a later refresh brings.
  const capturedEdits = new Map<string, Edit[]>();
  const working = (doc: string): string => {
    if (!captured.has(doc)) {
      captured.set(
        doc,
        untrack(() => workingText(set, parent, proposal, doc)),
      );
      capturedEdits.set(
        doc,
        untrack(() => [...((proposal ? editedOn(set, proposal, doc) : parent)?.edits[doc] ?? [])] as unknown as Edit[]),
      );
    }
    return captured.get(doc)!;
  };
  /** Its lines, split once: they are read for every passage on every keystroke. Never changed in place. */
  const workingLines = (doc: string): string[] => {
    const text = working(doc);
    if (!capturedLines.has(doc)) capturedLines.set(doc, splitlines(text));
    return capturedLines.get(doc)!;
  };
  const adoptedSplit = new Map<string, { text: string; lines: string[] }>();
  /** Split once for each text: they are read for every passage on every keystroke. Never changed in place. */
  const adoptedLines = (doc: string): string[] => {
    const text = set.documents.find((d) => d.id === doc)?.base.text ?? "";
    const had = adoptedSplit.get(doc);
    if (had?.text === text) return had.lines;
    const lines = splitlines(text);
    adoptedSplit.set(doc, { text, lines });
    return lines;
  };
  const targetEditsOf = (doc: string): Edit[] => (working(doc), capturedEdits.get(doc) ?? []);
  const openedRevision = untrack(() => proposal?.revision);
  /** The proposal as it was opened, for telling what was typed here from what the record brought since. */
  const opened = untrack(() => proposal);

  // A draft survives a refused save, a stale tab and a signed-out session. It is kept per passage (set, document, thing edited, mode, lines
  // and the text they were written on), written only from the person's own typing, and cleared on Cancel and on a save the Worker accepted
  // (SPEC §20: the draft is the only thing in browser storage, and it is the person's own words).
  /** Whose words these are: fixed at opening, so a passage added after the session lapsed is still kept under that person. */
  const draftOwner = untrack(() => session.get()?.activityOwner);
  /** Opened with nobody known (a chooser left open as the session lapsed), nothing is read or stored: the next person here would be shown it. */
  const draftStore = (): Pick<Storage, "getItem" | "setItem" | "removeItem"> =>
    draftOwner ? localStorage : { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  // With no owner this only tells passages apart in memory.
  const draftKeyOf = (seed: Seed): string =>
    draftKey({
      owner: draftOwner ?? "",
      set: set.id,
      doc: seed.docId,
      target: proposal ? `${proposal.id}-r${wordedAt(proposal)}` : parent ? `${parent.id}-r${wordedAt(parent)}` : "adopted",
      mode,
      start: seed.start,
      end: seed.end,
      baseSha: set.documents.find((d) => d.id === seed.docId)?.base.sha ?? "",
    }) + (seed.section === "article" ? "/article" : "");
  function exactSuggestion(docId: string): string | undefined {
    const offer = open.suggestionOffer ?? open.agree?.suggestion;
    if (offer?.range.docId !== docId || offer.range.startColumn === undefined) return undefined;
    return applySuggestion(working(docId), offer.range, offer.replacement)?.nextText;
  }
  let nextKey = 0;
  /** Title and sections a restored draft carried; read once by the initial state of both. */
  let restored: SavedDraft | null = null;
  /** The key `restored` was stored under. */
  let restoredFrom = "";
  let restoredBy: number | undefined;
  const hasGroup = (draft: SavedDraft | null) => !!(draft?.motions || draft?.motionsInvalid);
  const readPassageDraft = (key: string, doc: string) => readDraft(key, workingLines(doc).length, draftStore());
  // Opened from a suggestion, an earlier unsent draft on the same lines does not replace it.
  const storedDraftOf = (seed: Seed) =>
    open.agree?.suggestion || open.suggestionOffer ? null : readPassageDraft(draftKeyOf(seed), seed.docId);
  /** The one rule for opening, clearing or keeping what is stored for a passage: the words it was typed on are still there. */
  const mayOpen = (saved: SavedDraft, at: { docId: string; start: number; end: number }) => standsOn(saved, workingLines(at.docId), at);
  // A stored removal holds no wording to restore.
  const savedDraftOf = (seed: Seed) => {
    const carried = open.carried?.drafts.get(seed);
    if (carried) return carried;
    const saved = storedDraftOf(seed);
    return !saved || saved.removed || !mayOpen(saved, seed) ? null : saved;
  };
  const makePassage = (seed: Seed, saved: SavedDraft | null): Passage => {
    const initial = seed.section ? "" : wordingOf(workingLines(seed.docId), seed.start, seed.end);
    const draft = draftKeyOf(seed);
    const section = !!seed.section;
    if (
      saved &&
      !restored &&
      (saved.title !== undefined || saved.condition !== undefined || saved.body || saved.motions || saved.motionsInvalid)
    ) {
      restored = saved;
      restoredBy = nextKey;
      restoredFrom = draft;
    }
    // A restored draft counts as typing, begun from the text the passage is written on.
    const offer = open.suggestionOffer ?? open.agree?.suggestion;
    let suggested: string | null = null;
    if (!section && offer?.range.docId === seed.docId && offer.range.start === seed.start && offer.range.end === seed.end) {
      const exact = exactSuggestion(seed.docId);
      if (exact === undefined) suggested = offer.replacement;
      else {
        const original = workingLines(seed.docId);
        const updated = splitlines(exact);
        suggested = wordingOf(updated, seed.start, updated.length - (original.length - seed.end));
      }
    }
    // A preview starts typed from the item's own wording: the selected changes feed only the comparison, never the wording that is recorded.
    const typedStart = open.agree !== undefined && !section;
    return {
      key: nextKey++,
      seed,
      kind: section ? "section" : "wording",
      initial,
      draft,
      heading: saved?.heading ?? "",
      text: section ? (saved?.text ?? "") : (saved?.text ?? suggested ?? seed.text ?? (seed.strike ? "" : typedStart ? initial : null)),
      from: initial,
      span:
        section || (!saved && suggested === null && seed.text === undefined && !typedStart && !seed.strike)
          ? null
          : (saved?.span ?? [seed.start, seed.end]),
      filed: section ? [] : (saved?.filed ?? []),
    };
  };
  const forget = (p: Passage, ownGroup = false) => {
    try {
      const stored = readPassageDraft(p.draft, p.seed.docId);
      // Words from before that could not open here are shown to be copied: only "Discard" clears them.
      if (!ownGroup && (hasGroup(stored) || (stored && !mayOpen(stored, p.seed)))) return;
      draftStore().removeItem(p.draft);
    } catch {
      /* ignore */
    }
  };
  // Opened from a suggestion, an earlier draft on the same lines was never shown or read, so it is not this editor's to delete.
  const forgetOwn = (p: Passage) => {
    if (!open.agree?.suggestion && !open.suggestionOffer) forget(p);
  };
  // The filing key of a Propose is kept with the stored draft: this editor, the Text card and other tabs all write there.
  const keyIn = (p: Passage): string | undefined => {
    try {
      return readPassageDraft(p.draft, p.seed.docId)?.filingKey;
    } catch {
      return undefined;
    }
  };
  const setKey = (p: Passage, filingKey?: string) => {
    try {
      const stored: unknown = JSON.parse(draftStore().getItem(p.draft) ?? "null");
      if (stored && typeof stored === "object") draftStore().setItem(p.draft, JSON.stringify({ ...stored, filingKey }));
    } catch {
      /* storage is a convenience */
    }
  };
  // Keys these words may have gone out under that storage may no longer hold: sent from here, or cleared by another tab.
  const sentKeys = new Set<string>(untrack(() => open.carried?.sentKeys));
  const onStorage = (e: StorageEvent) => {
    if (e.newValue !== null || !passages.some((p) => p.draft === e.key)) return;
    const key = readDraft(e.key!, 0, { getItem: () => e.oldValue })?.filingKey;
    if (key) sentKeys.add(key);
  };
  /**
   * A Propose that got no answer, here, on Text or in another tab, may have filed these words already (SPEC §7).
   * Throws naming one that landed; otherwise gives the key to send with, if there is one.
   */
  const unanswered = async (rows: Passage[], again: string): Promise<string | undefined> => {
    // Opened from a suggestion, a draft on these lines is not this editor's (see forgetOwn).
    if (open.suggestionOffer || open.agree?.suggestion) return;
    const epoch = sessionEpoch();
    const held = [...new Set([...rows.flatMap((p) => keyIn(p) ?? []), ...sentKeys])];
    for (const key of held) {
      const landed = await readFiling(set.id, key, draftOwner ?? "");
      if (sessionEpoch() !== epoch) throw new Error("Your sign-in changed while the record was being checked. Nothing was sent.");
      if (!landed) continue;
      sentKeys.delete(key);
      for (const p of rows) if (keyIn(p) === key) setKey(p);
      // Shown if it can be; the message below stands either way.
      await refreshSnapshot().catch(() => {});
      throw new Error(
        `Your earlier try reached the record as #${landed.id}. Press ${again} again only to file these words as a second proposal.`,
      );
    }
    return held[0];
  };
  // Stored only when typed and differing from the record's, so a draft never holds a line nobody typed.
  const keptDepends = () =>
    asksDepends && dependsOver !== null && depends !== (proposal?.condition ?? "") ? { condition: depends, dependsWas: dependsOver } : {};
  const draftMeta = () => ({
    title,
    ...(!titleTyped && { autoTitle: true }),
    ...keptDepends(),
    body: sections.filter((x) => x.text.trim()),
  });
  /** The title, a section or the Depends on line says something the record does not: typed here, or kept from before a reload. */
  const metaTyped = (): boolean =>
    (titleTyped && title !== (proposal?.title ?? open.prefill?.title ?? "")) ||
    (asksDepends && dependsOver !== null && depends !== recordLine) ||
    JSON.stringify(sections) !== JSON.stringify(sectionsOf(proposal?.body ?? open.prefill?.body ?? []));
  // Only called from the person's typing: the passage the editor opened on is already in the record, so nothing is written on mount.
  // Nothing is stored until the person types; then the whole field is their wording (SPEC §9 Working passage, §20), with what it already filed.
  let accepted = false;
  /** What the passages of one change are stored under, so opening any of them opens them all: the first one it was begun on. Read once, since `draftKeyOf` follows the revision of the wording and that can change under an open sheet. */
  const openedKey = untrack(() => open.passages[0] && (storedDraftOf(open.passages[0])?.with ?? draftKeyOf(open.passages[0])));
  /** Title and sections restored from another passage's draft than the first's go to the first's at the first write, and only there: not on opening, when this tab may yet find the words are another's. */
  const settleMeta = () => {
    if (restoredBy === undefined || open.carried || motions || motionsInvalid || elsewhere) return;
    const held = passages.find((x) => x.key === restoredBy);
    restoredBy = undefined;
    if (held && passages[0] && held !== passages[0] && persist(passages[0])) persist(held);
  };
  /** Passages a wider box took in while the browser had no room for it: their stored words stay until it is stored, or cleared. */
  let outgrown: Passage[] = [];
  /** `p`'s words are stored or removed: so are the drafts it had outgrown. */
  const clearOutgrown = (p: Passage) => {
    const under = outgrown.filter(
      (o) => o.draft !== p.draft && o.seed.docId === p.seed.docId && o.seed.start < p.seed.end && p.seed.start < o.seed.end,
    );
    under.forEach(forgetOwn);
    outgrown = outgrown.filter((o) => !under.includes(o));
  };
  /** False when the browser would not keep it. */
  const persist = (p: Passage): boolean => {
    if (accepted || elsewhere || motions || motionsInvalid || open.suggestionOffer || open.agree?.suggestion) return true;
    settleMeta();
    // A title, reason or Depends on line typed alone is kept too, beside the wording as it stands in the box.
    const meta = p.key === passages[0]?.key && metaTyped();
    try {
      if (hasGroup(readPassageDraft(p.draft, p.seed.docId))) return true;
      const filingKey = keyIn(p);
      if (!typedDirtyNow(p) && !meta && !filingKey) forget(p);
      else
        draftStore().setItem(
          p.draft,
          JSON.stringify({
            heading: p.heading,
            text: p.text ?? shown(p),
            ...((p.span ?? (p.text === null && p.kind === "wording")) && { span: fspan(p) }),
            ...(p.filed.length > 0 && { filed: p.filed }),
            ...(filingKey && { filingKey }),
            // Title and sections ride with the first passage's draft.
            ...(p.key === passages[0]?.key && (agreeing ? titleTyped && { title } : draftMeta())),
            ground: groundOf(workingLines(p.seed.docId), p.seed),
            with: openedKey,
            ...(p.seed.strike && { strike: true }),
            ...(p.seed.rename && { rename: true }),
            ...(p.seed.over && { over: p.seed.over }),
          }),
        );
      clearOutgrown(p);
      return true;
    } catch {
      return false;
    }
  };

  // The proposal's own change under an opened passage, put back as the lines stood before it; spliced into what is saved.
  const undoOf = (gone: Seed) => {
    const p = proposal;
    // Never in agree mode: what is recorded as agreed keeps the author's changes.
    if (!p || open.agree) return [];
    const { docId } = gone;
    return removalsOf(splitlines(baseTextFor(set, p, docId)), workingLines(docId), open.passages, gone).map(({ seed, lines }) => ({
      docId,
      start: seed.start,
      end: seed.end,
      lines,
      draft: draftKeyOf(seed),
    }));
  };
  // A removal kept in the browser from before a reload. One passage always stays: opened on the removed ones alone, they show again.
  const storedRemovals = untrack(() =>
    open.passages.filter((seed) => {
      const saved = proposal && storedDraftOf(seed);
      return saved?.removed && mayOpen(saved, seed);
    }),
  );
  const restoredRemovals = untrack(() => (storedRemovals.length < open.passages.length ? storedRemovals : []));
  // Passages stored before a reload that the opened ones do not find: added, widened or opened to fill a blank, or typed on words that
  // have changed since.
  const kept = untrack(() => {
    // Separate motions stand alone.
    if (open.carried || open.passages.some((seed) => hasGroup(storedDraftOf(seed)))) return [];
    const asked = new Set(open.passages.map(draftKeyOf));
    try {
      return set.documents.flatMap(({ id: docId, base }) =>
        ([true, "article"] as const).flatMap((section) =>
          draftRanges(
            draftOwner ? Object.keys(localStorage) : [],
            draftKeyOf({ docId, start: 0, end: 1e9, ...(section === "article" && { section }) }),
          ).flatMap(([start, end]) => {
            const at: Seed = { docId, start, end, baseSha: base.sha, ...(section === "article" && { section }) };
            const draft = draftKeyOf(at);
            const saved = storedDraftOf(at);
            if (saved?.ground === undefined || hasGroup(saved)) return [];
            const fits = mayOpen(saved, at);
            // In place, and for wording not yet filed, only what belongs to the change the chosen paragraph is part of.
            if (asked.has(draft) ? fits : ((inPlace || !proposal) && saved.with !== openedKey) || (saved.removed && fits)) return [];
            const seed: Seed = {
              ...at,
              // Only wording stores the lines it replaces.
              ...(start === end && !saved.span && { section }),
              ...(saved.strike && { strike: true }),
              ...(saved.rename && { rename: true }),
              ...(saved.over && { over: saved.over }),
            };
            return [{ seed, saved, draft, fits }];
          }),
        ),
      );
    } catch {
      return [];
    }
  });
  const { open: openPassages, aside } = untrack(() =>
    withKept(
      open.passages.filter((s) => !restoredRemovals.includes(s)),
      kept.filter((k) => k.fits).map((k) => k.seed),
    ),
  );
  /** What is kept from before and cannot be opened: the text under it has changed, or it only overlaps what is open. */
  let misplaced = $state.raw(
    untrack(() =>
      kept
        .filter((k) => !k.fits || aside.includes(k.seed))
        .map(({ draft, saved }) => {
          const words = [saved.heading, saved.text].filter((x) => x?.trim()).join("\n\n");
          return {
            draft,
            words,
            note: words
              ? "You typed these words here earlier, and they no longer fit what is open. Copy what you need."
              : saved.removed
                ? "The text under a change you removed has changed since, so the change is not removed now."
                : "A passage you struck has changed since, or overlaps what is open, so it is not struck now.",
          };
        }),
    ),
  );
  const discardKept = (m: (typeof misplaced)[number]) => {
    // Typed or removed again on the same lines since: what is stored there now is that.
    const again = [...passages, ...reverted].find((x) => x.draft === m.draft);
    const stored = again && readPassageDraft(m.draft, "seed" in again ? again.seed.docId : again.docId);
    if (!again || (stored && !mayOpen(stored, "seed" in again ? again.seed : again))) dropRemoval(m.draft);
    misplaced = misplaced.filter((x) => x !== m);
    const first = ordered[0];
    void tick().then(() =>
      focusId(
        misplaced.length ? `${uid}-kept-0` : first ? `${uid}-p${first.key}${first.kind === "section" ? "-heading" : ""}` : `${uid}-add`,
      ),
    );
  };
  const initialDrafts = untrack(() => openPassages.map(savedDraftOf));
  const groupRestoreBlocked = (initialDrafts.length > 1 || untrack(() => open.refiledFrom !== undefined)) && initialDrafts.some(hasGroup);
  let passages = $state<Passage[]>(untrack(() => openPassages.map((seed, i) => makePassage(seed, initialDrafts[i] ?? null))));
  // A removed first passage kept the Title and sections.
  untrack(() => {
    const seed = restored ? undefined : restoredRemovals.find((x) => storedDraftOf(x)?.title !== undefined);
    if (!seed) return;
    restored = storedDraftOf(seed);
    restoredFrom = draftKeyOf(seed);
  });
  let motions = $state<Motion[] | null>(untrack(() => (groupRestoreBlocked ? null : (restored?.motions ?? null))));
  const motionsInvalid = groupRestoreBlocked || untrack(() => restored?.motionsInvalid === true);
  const openedParent = untrack(() => parent);
  const pinnedMotionTarget = JSON.stringify(
    Object.keys(lineagePins)
      .sort()
      .map((id) => [id, wordedAt(lineagePins[id]!)]),
  );
  let motionsTarget = $state(untrack(() => restored?.motionTarget ?? (openedParent ? undefined : pinnedMotionTarget)));
  let editorAlive = true;
  onDestroy(() => {
    editorAlive = false;
  });
  let motionStorageFailed = $state(false);
  let motionIssue = $state<{ key: string; message: string; href?: string } | null>(null);
  let motionStatus = $state("");
  let motionNeedsRefresh = $state(untrack(() => motions?.some((row) => row.filed) ?? false));
  let checkedMotion = $state<string | null>(null);
  let motionButton: HTMLButtonElement | undefined = $state();
  let motionCloseButton: HTMLButtonElement | undefined = $state();
  let motionPanel: HTMLElement | undefined = $state();
  const motionOwnerChanged = $derived(!!$session?.activityOwner && $session.activityOwner !== draftOwner);
  // The person could propose when they opened this, and cannot now: a role changed under their words (SPEC §9).
  const role = $derived($session?.roles[set.id]);
  const began = untrack(() => mayPropose($session, set.id));
  const lowered = $derived(began && !agreeing && $session !== null && !motionOwnerChanged && !mayPropose($session, set.id));
  /** Their change to the adopted text can still go to the chair as suggested wording, the write the Text screen's card makes. */
  const asIdea = $derived(
    lowered &&
      role !== undefined &&
      mode === "new" &&
      open.refiledFrom === undefined &&
      !open.suggestionOffer &&
      !motions &&
      !motionsInvalid,
  );
  const mayWrite = $derived(agreeing ? canRecord : asIdea || mayPropose($session, set.id));
  let motionsSpan = $state<[number, number] | undefined>(untrack(() => restored?.span));
  let motionsWorking = $state(untrack(() => restored?.text ?? ""));
  const persistMotions = (rows: Motion[]): boolean => {
    const passage = passages[0];
    if (!editorAlive || !passage || !draftOwner || session.get()?.activityOwner !== draftOwner || elsewhere) return false;
    try {
      localStorage.setItem(
        passage.draft,
        JSON.stringify({
          span: motionsSpan,
          text: motionsWorking,
          title,
          body: sections,
          ...keptDepends(),
          filed: passage.filed,
          motions: rows,
          motionTarget: motionsTarget,
        }),
      );
      motionStorageFailed = false;
      return true;
    } catch {
      motionStorageFailed = true;
      return false;
    }
  };
  // Two tabs on one draft would overwrite each other's typing and saves. Storage holds only the draft (SPEC §20), so no lock is kept
  // there: a same-origin channel asks whether another tab has this draft open, and if one answers, this tab is read-only.
  let elsewhere = $state(false);
  $effect(() => {
    if (again || !draftOwner || typeof BroadcastChannel === "undefined") return;
    // Read when asked: passages are added after this opened, and another tab may open on one of those.
    const keysNow = () => new Set([...(openedKey ? [openedKey] : []), ...passages.map((p) => p.draft), ...reverted.map((r) => r.draft)]);
    const channel = new BroadcastChannel("librecanon/editor");
    channel.onmessage = (e: MessageEvent) => {
      const m = e.data as { type?: unknown; key?: unknown } | null;
      if (!m || typeof m.key !== "string" || !keysNow().has(m.key)) return;
      if (m.type === "open?" && !elsewhere) channel.postMessage({ type: "open", key: m.key });
      else if (m.type === "open") elsewhere = true;
    };
    for (const key of untrack(keysNow)) channel.postMessage({ type: "open?", key });
    told = new Set(untrack(keysNow));
    tell = (key) => channel.postMessage({ type: "open", key });
    return () => {
      tell = undefined;
      channel.close();
    };
  });
  /** A tab opened earlier never asks about a passage added here since: it is told, and turns read-only if it holds the same one. */
  let told = new Set<string>();
  let tell: ((key: string) => void) | undefined;
  $effect(() => {
    const keys = [...passages.map((p) => p.draft), ...reverted.map((r) => r.draft)];
    untrack(() => {
      if (!elsewhere) for (const key of keys) if (!told.has(key)) tell?.(key);
      // What has left the change is told again if it comes back.
      told = new Set(keys);
    });
  });
  const suggestionSeedText = untrack(() => new Map(passages.map((p) => [p.seed.docId, p.text])));
  /** The passage last begun: the preview shows its change. */
  let following = $state<number | null>(null);
  /** The first keystroke makes the wording the person's: it no longer follows the selection. */
  const begun = (p: Passage): Partial<Pick<Passage, "from" | "span">> => {
    if (p.kind !== "wording" || p.text !== null) return {};
    const v = views.get(p.key);
    return { from: v?.wording ?? p.initial, span: v?.targetSpan ?? [p.seed.start, p.seed.end] };
  };
  const change = (key: number, patch: Partial<Pick<Passage, "text" | "heading">>) => {
    const before = passages.find((p) => p.key === key);
    const wasDirty = !!before && dirty(before);
    if (patch.text !== undefined) {
      noteSeen(key);
      pasteNote = null;
      pasteAnnounce = "";
    }
    passages = passages.map((p) => {
      if (p.key !== key) return p;
      return { ...p, ...(patch.text !== undefined && begun(p)), ...patch };
    });
    const now = passages.find((p) => p.key === key)!;
    persist(now);
    // The first word of a change brings the preview to it, where it is not in view already, unless the reader has scrolled off to read
    // elsewhere ("Show the change" is on offer). After the redraw has put its scroll back.
    if (!wasDirty && dirty(now)) {
      const reading = away;
      following = key;
      void tick()
        .then(tick)
        .then(() => {
          checkFocus();
          if (away && !reading) backToChange();
        });
    }
  };
  /** The passage whose typed wording the person is being asked to replace with the selected changes' wording. */
  let confirmUse = $state<number | null>(null);
  /** Back to the selected changes' wording: what was typed here is dropped (after the person confirmed). */
  const useSelected = (key: number) => {
    if (frozen) return;
    confirmUse = null;
    const gone = passages.find((p) => p.key === key);
    if (gone) forgetOwn(gone);
    passages = passages.map((p) => (p.key === key ? { ...p, text: null, span: null } : p));
    if (passages[0]) persist(passages[0]);
    void tick().then(() => focusId(`${uid}-p${key}`));
  };
  const keepMine = (key: number) => {
    if (frozen) return;
    confirmUse = null;
    const v = views.get(key);
    if (v) passages = passages.map((p) => (p.key === key ? { ...p, from: v.wording } : p));
    void tick().then(() => focusId(`${uid}-p${key}`));
  };
  /** "Remove this change" on a proposal's own edit: the window opens on the proposal's own text, so dropping the passage alone would leave the change in what is saved. */
  let reverted = $state(untrack(() => restoredRemovals.flatMap(undoOf)));
  const dropRemoval = (draft: string) => {
    try {
      draftStore().removeItem(draft);
    } catch {
      /* ignore */
    }
  };
  const forgetRemovals = () => {
    reverted.forEach((r) => dropRemoval(r.draft));
    outgrown.forEach(forgetOwn);
  };
  /** The amended proposal, and those above it, that changed these adopted lines, the top one first: an amendment's edits carry its parent's. */
  const changersOf = (docId: string, [a, b]: readonly [number, number]): string[] => {
    const base = adoptedLines(docId);
    const ids: string[] = [];
    for (let q = parent; q; q = ownParent(set, q)) {
      const edits = q === parent ? targetEditsOf(docId) : ((q.edits[docId] ?? []) as unknown as Edit[]);
      const above = (ownParent(set, q)?.edits[docId] ?? []) as unknown as Edit[];
      // What is added at either end of the lines counts as on them.
      if (ownEdits(base, edits, above).some(([s, t]) => (s < b && a < t) || (s === t && a <= s && s <= b) || (a === b && s <= a && a <= t)))
        ids.unshift(q.id);
    }
    return ids.length > 0 ? ids : parent ? [parent.id] : [];
  };
  /**
   * In Amend, what the amended proposal does to a box's passage (SPEC §9): an amendment that leaves the box out leaves that standing.
   * `change` names whose it is, `they` takes a plural verb, and `adopted` is the adopted wording for the box, absent where the change
   * runs past it. Undefined where the passage reads as adopted.
   */
  const parentsChange = (p: Passage): { change: string; they: boolean; adopted?: string } | undefined => {
    if (mode !== "amend" || p.kind !== "wording") return;
    const { docId } = p.seed;
    const [edits, adopted, span] = [targetEditsOf(docId), adoptedLines(docId), fspan(p)];
    const range = struckRange(edits, span, adopted) ?? adoptedRange(edits, span);
    const words = wordingOf(adopted, ...range);
    if (sameWording(words, currentOf(p))) return;
    const ids = changersOf(docId, range);
    const they = ids.length > 1;
    const change = they ? `the changes of ${listed(ids)}` : `#${ids[0]}’s change`;
    // A box on part of a change cannot take the adopted words: the rest of that change would stand beside them.
    let shift = 0;
    const past = [...edits]
      .sort((a, b) => a[0] - b[0] || a[1] - b[1])
      .some(([from, to, added]) => {
        // The blank lines at either end of what was added set it off from its neighbours, and are no box's words.
        const first = added.findIndex((l) => l.trim());
        const last = added.findLastIndex((l) => l.trim());
        const at = from + shift + Math.max(0, first);
        const end = from + shift + last + 1;
        shift += added.length - (to - from);
        return first >= 0 && ((at < span[0] && end > span[0]) || (at < span[1] && end > span[1]));
      });
    return past ? { change, they } : { change, they, adopted: words };
  };
  /** Nothing of the person's is in the box: not typed, not borrowed, and no piece of it filed. */
  const untouched = (p: Passage): boolean => !typedDirtyNow(p) && !dirty(p) && p.filed.length === 0;
  const putAdopted = (p: Passage, words: string) => {
    if (frozen || busy || elsewhere) return;
    // A change unticked before would leave its words out again.
    included = { ...included, [p.key]: {} };
    change(p.key, { text: words });
    void tick().then(() => focusId(`${uid}-p${p.key}`));
  };
  /** Boxes closed with the parent's change left standing: the preview keeps their place and heading. */
  let closedBoxes = $state.raw<Passage[]>([]);
  /** Those whose place no box is open on again. */
  const standingBoxes = $derived(closedBoxes.filter((b) => !passages.some((p) => touches(p.seed, b.seed))));
  /** The change just removed, until something else is added, removed or saved: what "Put it back" restores. `leaves`: what the line says of the parent's change, which stays. */
  let removed = $state<{ passage: Passage; at: number; label: string; leaves?: string; filingKey: string | undefined } | null>(null);
  const removePassage = (key: number) => {
    settleMeta();
    const gone = passages.find((p) => p.key === key);
    if (!gone) return;
    const label = reviewPassages.find((r) => r.key === key)?.label ?? (sectionParts(gone).heading || titleOf(gone.seed.docId));
    // Typed in or not, an amendment that leaves the box out leaves the parent's change standing.
    const theirs = parentsChange(gone);
    removed = {
      passage: gone,
      at: passages.indexOf(gone),
      label,
      ...(theirs && { leaves: `Your amendment leaves ${theirs.change} to ${label} as ${theirs.they ? "they are" : "it is"}.` }),
      filingKey: keyIn(gone),
    };
    if (theirs) closedBoxes = [...closedBoxes.filter((b) => !touches(b.seed, gone.seed)), gone];
    forgetOwn(gone);
    clearOutgrown(gone);
    const undo = undoOf(gone.seed);
    for (const r of undo) {
      try {
        draftStore().setItem(
          r.draft,
          JSON.stringify({
            removed: true,
            text: "",
            ground: groundOf(workingLines(r.docId), r),
            ...(!agreeing && gone.key === passages[0]?.key && draftMeta()),
          }),
        );
      } catch {
        /* storage is a convenience */
      }
    }
    reverted = [...reverted, ...undo];
    passages = passages.filter((p) => p.key !== key);
    // The Title and sections are kept with the first passage's draft, which may be another one now.
    if (removed.at === 0 && passages[0]) persist(passages[0]);
    addedNote = "";
    void tick().then(() => focusId(`${uid}-put-back`));
  };
  /** The passages under `seed` are changed again: what "Remove this change" put back there no longer is. */
  const unrevert = (seed: Seed) => {
    for (const r of reverted.filter((r) => touches(r, seed))) dropRemoval(r.draft);
    reverted = reverted.filter((r) => !touches(r, seed));
  };
  const putBack = () => {
    if (!removed || frozen || busy) return;
    const { passage, at, filingKey } = removed;
    removed = null;
    closedBoxes = closedBoxes.filter((b) => b.key !== passage.key);
    unrevert(passage.seed);
    passages = passages.toSpliced(at, 0, passage);
    persist(passage);
    if (filingKey) {
      sentKeys.add(filingKey);
      setKey(passage, filingKey);
    }
    void tick().then(() => focusId(`${uid}-p${passage.key}${passage.kind === "section" ? "-heading" : ""}`));
  };
  const order = (a: Passage, b: Passage) =>
    set.documents.findIndex((d) => d.id === a.seed.docId) - set.documents.findIndex((d) => d.id === b.seed.docId) ||
    a.seed.start - b.seed.start ||
    a.seed.end - b.seed.end;
  const ordered = $derived([...passages].sort(order));
  /** Where in its document the removed change's box was; -1 in any other. */
  const removedAt = (docId: string): number =>
    removed?.passage.seed.docId === docId ? ordered.filter((p) => p.seed.docId === docId && order(p, removed!.passage) < 0).length : -1;

  // The proposals borrowed from: a local copy, so choosing, ticking and typing here never touch Combined's selection or the route
  // (SPEC §9 Working passage). The target is what the motion is written against; it is always part of the merge.
  const against = $derived(proposal ?? parent);
  // Behind and still to be decided: the box may hold earlier wording. One already in the adopted text has nothing left to mark.
  const behind = $derived(proposal?.behind?.result === "empty" ? undefined : proposal?.behind);
  let sources = $state<Sources>(
    untrack(() => ({
      ids: [...(open.sources?.ids ?? [])],
      blanks: structuredClone($state.snapshot(open.sources?.blanks ?? {})),
      ...(open.sources?.order && { order: [...open.sources.order] as [string, string] }),
    })),
  );
  let choices = $state<Record<string, string>>({});
  // Which of the changes from the target's wording to the person's go in this proposal (D9): all, unless unticked; a change already
  // filed in an earlier motion from this editor stays out of the next one.
  let included = $state<Record<number, Record<string, boolean>>>(
    untrack(() => Object.fromEntries(passages.map((p) => [p.key, open.carried?.included.get(p.seed) ?? {}]))),
  );
  // Filed pieces are matched by content, because typing next to a filed change gives it a new key.
  const filedIdOf = (p: Passage, c: WordChange): string | undefined => filedEntry(c, p.filed)?.id;
  const isIncluded = (p: Passage, c: WordChange): boolean => filedIdOf(p, c) === undefined && (included[p.key]?.[c.key] ?? true);
  const wordingPassages = $derived(ordered.filter((p) => p.kind === "wording"));
  // Typing replaces `passages` on every keystroke, so everything that merges is built from this string, which only changes when a
  // passage is added, removed or moved: a keystroke recomputes no merge (SPEC §15 budget).
  const seedKey = $derived(JSON.stringify(wordingPassages.map((p) => [p.key, p.seed.docId, p.seed.start, p.seed.end])));
  const seeds = $derived(JSON.parse(seedKey) as Array<[number, string, number, number]>);
  const mergeIds = $derived(mergeIdsFor(set, against, sources));
  const combined = $derived(combineSet(set, mergeIds));
  const structureOf = (docId: string) => set.config.documents.find((d) => d.id === docId)?.structure;
  function amendmentTitleFor(id: string, passage: Passage | undefined): string {
    if (!passage) return amendmentTitle(id, [], undefined, undefined, "");
    const { docId } = passage.seed;
    return amendmentTitle(id, workingLines(docId), structureOf(docId), fspan(passage)[0], titleOf(docId));
  }
  const locations = (p: Passage, v: PassageView) => {
    const docId = p.seed.docId;
    const projection = combined.numbering[docId]!;
    return proposalLocations(
      adoptedLines(docId),
      projection,
      mergeIds.map((id) => [id, [...(set.proposals.find((x) => x.id === id)?.edits[docId] ?? [])]]),
      v.span,
    );
  };
  const lineage = $derived(lineageOf(set, against));
  const blankDefs = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.blanks])));
  const titles = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.title])));
  const views = $derived(
    new Map(
      seeds.map(([key, docId, start, end]): [number, PassageView] => [
        key,
        passageView({
          docId,
          base: adoptedLines(docId),
          target: workingLines(docId),
          targetEdits: targetEditsOf(docId),
          range: [start, end],
          merged: combined.perDoc[docId]!,
          numbering: combined.numbering[docId],
          lineage,
          choices,
          picks: sources.blanks,
          blanks: blankDefs,
        }),
      ]),
    ),
  );
  const firstVisible = $derived(views.get(passages[0]?.key ?? -1)?.visible);
  const visibleStart = $derived(firstVisible?.[0]);
  const visibleEnd = $derived(firstVisible?.[1]);
  $effect(() => {
    const docId = open.passages[0]?.docId;
    if (docId && visibleStart !== undefined && visibleEnd !== undefined) untrack(() => onCoverage?.(docId, [visibleStart, visibleEnd]));
  });
  const offers = $derived.by(() => {
    const found = offersFor(
      set,
      against,
      seeds.map(([, docId, start, end]) => ({ docId, range: adoptedRange(targetEditsOf(docId), [start, end]) })),
      sources,
    ).filter((o) => (!open.idea || o.id !== proposal?.id) && !passages.some((p) => p.filed.some((f) => f.id === o.id)));
    // A ticked source whose accepted revision no longer touches the passage stays listed, so it can still be unticked.
    const extra = sources.ids
      .filter((id) => !found.some((o) => o.id === id) && !lineageIds.has(id) && set.proposals.some((p) => p.id === id))
      .map((id): Offer => ({ id, state: "selectable" }));
    const order = new Map(set.proposals.map((p, i) => [p.id, i]));
    return extra.length === 0 ? found : [...found, ...extra].sort((x, y) => order.get(x.id)! - order.get(y.id)!);
  });
  const alternatives = $derived(combined.warnings.filter((w) => w.startsWith("Competing versions selected")));
  const passageRanges = $derived(
    seeds.map(([, docId, start, end]) => ({ docId, range: adoptedRange(targetEditsOf(docId), [start, end]) })),
  );
  const updates = $derived(sourceUpdates(liveSet, pins, passageRanges));
  // What was on offer when the editor opened: anything offered later arrived while the member worked.
  const knownOffers = new Set(untrack(() => liveSet.proposals.map((p) => p.id)));
  const reviewWording = (id: string, which: "pinned" | "live"): string[] =>
    passageRanges.map(({ docId, range }) =>
      wordingOver(
        splitlines(liveSet.documents.find((d) => d.id === docId)?.base.text ?? ""),
        ((which === "pinned" ? pins[id] : liveSet.proposals.find((x) => x.id === id))?.edits[docId] ?? []) as unknown as Edit[],
        range,
      ),
    );
  const chooseSources = (next: Sources) => {
    if (frozen) return;
    sources = next;
    pins = pinSources(liveSet, pins, sourceIds(next.ids));
  };
  // A source that is withdrawn (or built on a withdrawn amendment) or gone stops contributing at once and leaves the selection, so
  // restoring it later is a fresh choice; the member's own wording is untouched. Said once in the sources fieldset.
  let gone = $state<string[]>([]);
  $effect(() => {
    const out = updates.filter((u) => u.state === "withdrawn").map((u) => u.id);
    if (out.length === 0) return;
    untrack(() => {
      gone = [...new Set([...gone, ...out])];
      sources = { ...sources, ids: sources.ids.filter((id) => !out.includes(id)) };
      pins = pinSources(liveSet, pins, sourceIds(sources.ids));
    });
  });
  /** Use exactly the revision the member reviewed. Their picks stay unless the new revision no longer offers that value. */
  const acceptUpdate = (id: string, key: string): boolean => {
    if (frozen) return false;
    const got = acceptSource(liveSet, pins, id, key);
    if (!got.accepted) return false;
    pins = got.pins;
    const mine = sources.blanks[id];
    if (mine) sources = { ...sources, blanks: { ...sources.blanks, [id]: keptPicks(mine, got.pins[id]!.blanks) } };
    return true;
  };
  /** The member's own wording together with the selected changes, kept per sources-only view and per wording: a keystroke merges only its own passage. */
  const compared = new WeakMap<PassageView, Map<string, Comparison>>();
  // The conflicts the member has had in front of them while typing: rewording settles those only. One that appears afterwards (a source
  // joined, a revision was accepted) is open again until they choose or reword it knowingly. A restored draft counts what was shown at open.
  const seenKeys = new Map<number, Set<string>>();
  const noteSeen = (key: number) => {
    const set_ = seenKeys.get(key) ?? new Set<string>();
    for (const c of views.get(key)?.conflicts ?? []) set_.add(c.key);
    seenKeys.set(key, set_);
  };
  const seenFor = (p: Passage): Set<string> => {
    if (!seenKeys.has(p.key)) noteSeen(p.key);
    return seenKeys.get(p.key)!;
  };
  const compare = (p: Passage): Comparison | undefined => {
    const v = views.get(p.key);
    if (!v) return undefined;
    const typed = p.text !== null ? { text: motionOf(p), targetSpan: fspan(p), seen: seenFor(p) } : undefined;
    const key = JSON.stringify(typed ? [typed.text, typed.targetSpan, [...typed.seen]] : null);
    let byWording = compared.get(v);
    if (!byWording) compared.set(v, (byWording = new Map()));
    let c = byWording.get(key);
    if (!c) {
      if (byWording.size > 50) byWording.clear();
      const docId = p.seed.docId;
      byWording.set(
        key,
        (c = comparePassage({
          docId,
          base: adoptedLines(docId),
          target: workingLines(docId),
          targetEdits: targetEditsOf(docId),
          view: v,
          structure: structureOf(docId),
          ids: mergeIds,
          lineage,
          ...(against && { targetId: against.id }),
          edits: (id) => (set.proposals.find((x) => x.id === id)?.edits[docId] ?? []) as unknown as Edit[],
          ...(typed && { typed }),
          picks: sources.blanks,
          blanks: blankDefs,
        })),
      );
    }
    return c;
  };
  const named = { [LOCAL]: "Your wording" };
  /**
   * The selected changes of a passage of a proposal, drawn on that proposal's own wording: `sources` alone (null where none changes it), and
   * `together` with what was typed. Null where they cannot be: a conflict, or a blank of theirs to fill, is settled on the adopted text.
   */
  const chosenOver = (
    p: Passage,
  ): { sources: Segment[] | null; together: Segment[] | null; from: string[]; range: [number, number] } | null => {
    const v = views.get(p.key);
    if (!against || !v || v.conflicts.length > 0 || v.borrowed.length > 0) return null;
    const { docId } = p.seed;
    const [adopted, target] = [adoptedLines(docId), workingLines(docId)];
    const sides = mergeIds
      .filter((id) => !lineage.has(id))
      .flatMap((id) => set.proposals.find((x) => x.id === id) ?? [])
      .map((x) => ({ id: x.id, text: splitlines(effectiveText(set, x, docId)), below: x.parentId === against.id }));
    const [start, end] = fspan(p);
    const here = (s: Segment) => s.kind === "edit" && s.base[0] <= end && s.base[1] >= start;
    const beside = (segments: Segment[] | null) => (segments?.some(here) ? segments : null);
    const chosen = overTarget({ adopted, target, sources: sides });
    if (!chosen) return null;
    const mine = p.text === null ? null : spliceRange(target, start, end, motionOf(p));
    const together = mine && overTarget({ adopted, target, sources: sides, mine });
    if (mine && !together) return null;
    const from = [...new Set((together ?? []).flatMap((s) => (s.kind === "edit" && here(s) ? s.from : [])))];
    return { sources: beside(chosen), together: beside(together), from, range: [start, end] };
  };
  /** Lines of the text the passage is written on that this passage replaces. */
  const fspan = (p: Passage): [number, number] => p.span ?? views.get(p.key)?.targetSpan ?? [p.seed.start, p.seed.end];
  /** The fixed start of a renamed heading's line; nothing where the field is not a rename, or a kept draft no longer begins with it. */
  const renaming = (p: Passage): string | undefined => {
    if (!p.seed.rename) return;
    const prefix = headingPrefix(p.initial, set.config.documents.find((d) => d.id === p.seed.docId)?.structure, working(p.seed.docId));
    return prefix && (shown(p) === p.initial || shown(p).startsWith(prefix)) ? prefix : undefined;
  };
  const shown = (p: Passage): string => p.text ?? views.get(p.key)?.wording ?? p.initial;
  const currentOf = (p: Passage): string => wordingOf(workingLines(p.seed.docId), ...fspan(p));
  const states = $derived(
    new Map(
      wordingPassages.map((p): [number, Record<string, ConflictState>] => [
        p.key,
        conflictStates(
          views.get(p.key)!,
          workingLines(p.seed.docId),
          p.text !== null && p.span ? { text: p.text, targetSpan: p.span, seen: seenFor(p) } : undefined,
        ),
      ]),
    ),
  );
  const allConflicts = $derived(
    wordingPassages.flatMap((p) => (views.get(p.key)?.conflicts ?? []).map((c) => ({ p, c, state: states.get(p.key)?.[c.key] ?? "open" }))),
  );
  const openConflicts = $derived(allConflicts.filter((x) => x.state === "open"));
  const conflictStatus = $derived(
    openConflicts.length > 0
      ? `${openConflicts.length} ${openConflicts.length === 1 ? "conflict" : "conflicts"} to reconcile`
      : "All conflicts reconciled.",
  );
  const overlaps = $derived(overlappingSpans(wordingPassages.map((p) => ({ key: p.key, docId: p.seed.docId, span: fspan(p) }))));
  const firstRadio = (p: Passage, c: { base: [number, number]; sides: Array<{ id: string }> }) =>
    `${uid}-p${p.key}-c${c.base[0]}-${c.sides[0]!.id}`;
  const conflictOf = (p: Passage, s: Conflict) =>
    views.get(p.key)?.conflicts.find((c) => c.base[0] === s.base[0] && c.base[1] === s.base[1]);
  const labelFor =
    (p: Passage) =>
    (s: Conflict): string => {
      const c = conflictOf(p, s);
      const st = c ? states.get(p.key)?.[c.key] : undefined;
      return c && st ? conflictWords(c, st) : conflictWords({ sides: [] }, "open");
    };
  const pick = (owner: string, name: string, candidate: string) => {
    if (frozen) return;
    sources = { ...sources, blanks: { ...sources.blanks, [owner]: { ...sources.blanks[owner], [name]: candidate } } };
  };
  const goToConflict = (p: Passage, c: { base: [number, number]; sides: Array<{ id: string }> }) => {
    focusId(firstRadio(p, c));
    document.getElementById(firstRadio(p, c))?.scrollIntoView({ block: "center" });
  };

  // The text changed after the selection (a newer adopted text, or a newer revision of the proposal under it): the line numbers no
  // longer name the same wording, so nothing is saved until the person selects again.
  // Read from the live record by id: an amendment opened from Combined carries a captured parent object that never changes by itself.
  const liveTarget = (p: SnapProposal | undefined) => {
    if (!p) return undefined;
    if (open.idea) return p;
    const live = liveSet.proposals.find((x) => x.id === p.id);
    if (open.suggestionOffer && p === parent) return undecided(live) && stillWorded(live, p.revision) ? p : undefined;
    return live;
  };
  const moved = $derived(
    passages.some(
      (p) => p.seed.baseSha !== undefined && liveSet.documents.find((d) => d.id === p.seed.docId)?.base.sha !== p.seed.baseSha,
    ) ||
      (proposal !== undefined && !stillWorded(liveTarget(proposal), openedRevision!)) ||
      (agreeing && openedUndecided && !undecided(liveTarget(proposal))) ||
      (open.idea !== undefined && open.idea.currentRevision() !== openedRevision) ||
      (parent !== undefined && liveTarget(parent) === undefined) ||
      [...captured].some(
        ([doc, text]) => workingText(liveSet, parent && liveTarget(parent), proposal && liveTarget(proposal), doc) !== text,
      ),
  );
  /** A new proposal filed as a competing version of another (SPEC §5, Alternatives); "" for none. */
  let competing = $state(untrack(() => open.carried?.competing ?? ""));
  // A title the app made is not listed back as the person's own words when the draft goes stale.
  let titleTyped = untrack(() => restored?.title !== undefined && !restored.autoTitle);
  /** The proposal's stored title is one the app wrote. */
  const storedAuto = $derived(!!proposal && proposal.title === autoTitle(ownTitled(set, proposal)));
  /** The box holds a title the app wrote, not one a person typed. */
  const titleIsOurs = (): boolean => !titleTyped && (proposal ? storedAuto : !open.prefill?.title);
  let title = $state(
    // A restored draft's Title is the person's own typing: it wins over the edited proposal's stored one.
    untrack(() => restored?.title ?? proposal?.title ?? open.prefill?.title ?? (parent ? "" : defaultTitle(set, open.passages[0]))),
  );
  /** The record's Depends on line as it reads now. */
  const recordLine = $derived(oneLine((live ?? proposal)?.condition ?? ""));
  /** The record's line a stored one was typed over (`dependsWas`, beside what `readDraft` reads). */
  const storedOver = (key: string): string | undefined => {
    try {
      const was = (JSON.parse(draftStore().getItem(key) ?? "null") as { dependsWas?: unknown } | null)?.dependsWas;
      return typeof was === "string" ? was : undefined;
    } catch {
      return undefined;
    }
  };
  /** The record's line the person typed theirs over; null while they have typed none, and the box then follows the record. */
  let dependsOver = $state<string | null>(
    untrack(() => {
      const kept = restored?.condition;
      if (kept === undefined || oneLine(kept) === recordLine) return null;
      return (open.carried ? open.carried.dependsOver : storedOver(restoredFrom)) ?? recordLine;
    }),
  );
  let depends = $state(untrack(() => (dependsOver === null ? recordLine : oneLine(restored!.condition!))));
  // The chair can change the line while this is open: one nobody typed here is never put back as it was.
  $effect(() => {
    const line = recordLine;
    untrack(() => {
      if (dependsOver === null) depends = line;
    });
  });
  /** A typed line is about to be saved over one the person has not seen in the box. */
  const dependsMoved = $derived(asksDepends && dependsOver !== null && recordLine !== dependsOver && recordLine !== oneLine(depends));
  /** Written sections as the form shows them: every field of the template, then what it does not name. */
  const sectionsOf = (saved: readonly Section[]): Section[] => [
    ...set.config.template.flatMap(({ heading }) => {
      const matches = saved.filter((section) => section.heading === heading);
      return matches.length ? matches.map(({ text }) => ({ heading, text })) : [{ heading, text: "" }];
    }),
    ...saved.filter((s) => !set.config.template.some((f) => f.heading === s.heading)).map(({ heading, text }) => ({ heading, text })),
  ];
  let sections = $state<Section[]>(untrack(() => sectionsOf(restored?.body ?? proposal?.body ?? open.prefill?.body ?? [])));
  const missingFields = $derived(parent || proposal?.parentId ? [] : missingRequiredHeadings(set.config.template, sections));
  const missingNames = $derived(missingFields.map((f) => `“${fieldName(f)}”`).join(", "));
  const isRequired = (heading: string) => set.config.template.some((t) => t.heading === heading && t.required);
  // The reason is asked for under one name (SPEC §9); reports and exports keep the template's heading.
  const fieldName = (heading: string) => reasonLabel(set, heading);
  let openSection = $state(untrack(() => sections.map((s) => s.text.trim() !== "")));
  const proposalBlanks = (): Blank[] =>
    Object.entries(proposal?.blanks ?? open.prefill?.blanks ?? {}).map(([name, b]) => ({
      name,
      label: b.label,
      options: [...b.candidates],
    }));
  const openedBlanks = untrack(() => JSON.stringify(proposalBlanks()));
  // Not kept over a reload: a blank already given its value is listed again then, and Save drops it once no wording uses it.
  let blanks = $state<Blank[]>(untrack(() => open.carried?.blanks ?? proposalBlanks()));
  let blanksOpen = $state(untrack(() => blanks.length > 0));
  /** Something here would be written into the wording: typed, taken from a selected proposal, or a change removed. */
  const rewording = $derived(
    passages.some((p) => typedDirtyNow(p) || dirty(p)) || reverted.length > 0 || JSON.stringify(blanks) !== openedBlanks,
  );
  /** An edit of the title, the reasons or the Depends on line alone rests on none of the text: it is saved on the proposal as it now stands. */
  const restsOnText = $derived(
    mode !== "edit" ||
      !!open.idea ||
      rewording ||
      !onlyPlaced(dependsOver === null ? { ...opened!, condition: live?.condition } : opened!, live),
  );
  const stale = $derived(moved && restsOnText);
  /** What moved, for the line beside Save. */
  const movedWords = $derived.by(() => {
    const id = (proposal ?? parent)?.id;
    const textMoved = [...captured.keys(), ...passages.map((p) => p.seed.docId)].some(
      (doc) => liveSet.documents.find((d) => d.id === doc)?.base.sha !== openedShas.get(doc),
    );
    if (textMoved || id === undefined) return "The adopted text changed while you were typing.";
    return `#${id} changed while you were typing.`;
  });
  const openedShas = new Map(untrack(() => liveSet.documents.map((d) => [d.id, d.base.sha])));
  /** The editor on the text as it reads now, in this one's place, with the words typed here. */
  let again = $state.raw<{ open: EditOpen; parent?: SnapProposal } | null>(null);
  const canUpdate = $derived.by(() => {
    if (!stale || motions || motionsInvalid || agreeing || open.idea || open.suggestionOffer || open.refiledFrom !== undefined)
      return false;
    if (elsewhere || busy || blocked || after !== null || frozen) return false;
    const target = proposal ?? parent;
    return !target || liveTarget(target)?.state === "open";
  });
  const update = async () => {
    if (!canUpdate) return;
    const [nowParent, nowProposal] = [parent && liveTarget(parent), proposal && liveTarget(proposal)];
    // One that no longer fits has no wording in the new text: every passage takes its words along.
    const lost = nowProposal?.behind?.result === "conflict";
    const drafts = new Map<Seed, SavedDraft>();
    const kept = new Map<Seed, Record<string, boolean>>();
    const clash = new Set<Seed>();
    const place = (docId: string, start: number, end: number, text: string) => ({
      ...carryOver(workingLines(docId), splitlines(workingText(liveSet, nowParent, nowProposal, docId)), { start, end, text }),
      baseSha: liveSet.documents.find((d) => d.id === docId)?.base.sha,
    });
    const typed = ({ text, start, end }: { text: string; start: number; end: number }, p?: Passage): SavedDraft => {
      const filingKey = p && keyIn(p);
      return { heading: p?.heading ?? "", text, span: [start, end], filed: p?.filed ?? [], ...(filingKey && { filingKey }) };
    };
    const next = passages.map((p): Seed => {
      const now = place(p.seed.docId, ...fspan(p), p.kind === "section" ? "" : shown(p));
      const { text: _, over: __, highlight: ___, ...rest } = p.seed;
      const seed: Seed = { ...rest, start: now.start, end: now.end, ...(now.baseSha && { baseSha: now.baseSha }) };
      if (p.kind === "section") drafts.set(seed, { ...typed({ ...now, text: p.text ?? "" }, p), span: undefined });
      if (p.kind === "section") {
        if (!now.fits) clash.add(seed);
      } else if (typedDirtyNow(p) || lost) {
        drafts.set(seed, typed(now, p));
        if (!now.fits) clash.add(seed);
      }
      if (included[p.key]) kept.set(seed, included[p.key]!);
      return seed;
    });
    // A change removed here stays out: its place reads as it did before the proposal.
    for (const r of reverted) {
      const now = place(r.docId, r.start, r.end, wordingOf(r.lines, 0, r.lines.length));
      const seed: Seed = { docId: r.docId, start: now.start, end: now.end, ...(now.baseSha && { baseSha: now.baseSha }) };
      next.push(seed);
      drafts.set(seed, typed(now));
    }
    if (next[0] && metaTyped()) {
      // Only what was typed: the rest is the record's, which may have moved on.
      const first = drafts.get(next[0]) ?? typed(place(passages[0]!.seed.docId, ...fspan(passages[0]!), shown(passages[0]!)), passages[0]);
      drafts.set(next[0], {
        ...first,
        ...(titleTyped && { title }),
        ...keptDepends(),
        ...(JSON.stringify(sections) !== JSON.stringify(sectionsOf(proposal?.body ?? open.prefill?.body ?? [])) && {
          body: sections.filter((x) => x.text.trim()),
        }),
      });
    }
    passages.forEach(forgetOwn);
    forgetRemovals();
    again = {
      ...(nowParent && { parent: nowParent }),
      open: {
        ...open,
        passages: next,
        sources: $state.snapshot(sources) as Sources,
        carried: { drafts, included: kept, clash, blanks: $state.snapshot(blanks), competing, known, sentKeys, dependsOver },
      },
    };
  };

  let busy = $state(false);
  // What the record held when this form opened, and what has been warned of since. Kept here only (SPEC §9).
  const known = untrack(() => new Set(open.carried?.known ?? set.proposals.map((x) => x.id)));
  let filedMeanwhile = $state<string[]>([]);
  let heldReason = $state<HTMLElement>();
  // After a result that could not be known the Save stays off until the record has been read again: a second click could write twice.
  const blocked = $derived($writeRecovery !== null);
  const uncertain = $derived($writeRecovery === "uncertain");
  // The write was confirmed but the snapshot read failed: `after` is what closing does once a read succeeds. Save stays off.
  const refreshFailed = $derived($writeRecovery === "refresh");
  let after = $state<{ goTo?: string } | null>(null);
  /** The motion this editor last filed while staying open (SPEC §9 Working passage). */
  let filedNote = $state<{ id: string; href: string } | null>(null);
  let toaster: Toast | undefined = $state();
  let recoverBtn: HTMLButtonElement | undefined = $state();
  let saveBtn: HTMLButtonElement | undefined = $state();
  // When a recovery appears its button takes focus: the control that was just clicked is now disabled.
  const focusRecovery = recoveryFocus(untrack(() => $writeRecovery));
  $effect(() => focusRecovery($writeRecovery, recoverBtn, busy));
  // The message that explains a recovery goes when the recovery does, even if another screen's read cleared it.
  let recoveryNote = $state(false);
  $effect(() => {
    if ($writeRecovery === null && recoveryNote) {
      recoveryNote = false;
      error = null;
    }
  });
  let error = $state<string | null>(null);
  // The chair's agreement (SPEC §9): an optional note, and the day the committee agreed.
  let agreeNote = $state("");
  /** In the preview: the chair's, and one typed before recording had to wait stays in view. */
  const titleShown = $derived(canRecord || (isChair && titleTyped));
  let agreeDate = $state(new Date().toLocaleDateString("en-CA"));
  let sheetOpen = $state(true);
  let confirmDiscard = $state(false);
  // Drafts are deleted only on a decision to discard (or when there is nothing typed): a close that was not asked about keeps them.
  let discarded = false;
  let keepBtn: HTMLButtonElement | undefined = $state();
  // Cancel, Close and Escape on typed wording ask first: the draft is deleted with the editor (unless a save's result is unknown).
  const allowClose = (): boolean => {
    if (again) return true; // the editor in this one's place answers for the words
    if (motions) {
      if (busy) return false;
      return !motionStorageFailed || window.confirm("These changes couldn't be saved in this browser. Close and lose the unsaved changes?");
    }
    if (motionsInvalid) return true;
    if (accepted || elsewhere || $writeRecovery !== null) return true;
    const typed = passages.some(typedHere);
    // A note to the record and a blank's label or options are stored in no draft: closing would lose them.
    const unsaved = agreeNote.trim() !== "" || JSON.stringify(blanks) !== openedBlanks;
    if (!metaTyped() && !reverted.length && !typed && !unsaved) return true;
    confirmDiscard = true;
    void tick().then(() => keepBtn?.focus());
    return false;
  };
  /** The wording as the proposal has it, dropping what was typed, its stored copy included: the way out when the fields are locked (`frozen`). */
  const putWordingBack = () => {
    passages.forEach(forgetOwn);
    forgetRemovals();
    passages = open.passages.map((seed) => makePassage(seed, null));
    reverted = [];
    removed = null;
    blanks = proposalBlanks();
    included = {};
    card = null;
    confirmUse = null;
    if (passages[0]) persist(passages[0]);
  };
  const typedDirtyNow = (p: Passage): boolean => typedDirty(p, currentOf(p));
  /** Typed by the person: wording the editor itself opened with (`Seed.text`) is already in the record. */
  const typedHere = (p: Passage): boolean => typedDirtyNow(p) && p.text !== p.seed.text;
  /** The wording of this passage that goes in this proposal: the person's, with any change they left out kept as it was. */
  const motionOf = (p: Passage): string => {
    const now = shown(p);
    const all = wordChanges(currentOf(p), now);
    return all.every((c) => isIncluded(p, c)) ? now : applyChanges(currentOf(p), now, (c) => isIncluded(p, c));
  };
  /** The passage changes the text this proposal is written on: typed, or borrowed from the selected changes. */
  const dirty = (p: Passage): boolean => (p.kind === "section" ? typedDirtyNow(p) : !sameWording(motionOf(p), currentOf(p)));
  const reviewPassages = $derived(
    wordingPassages.map((p) => ({
      key: p.key,
      // Where the change lands, in the adopted text's headings (SPEC §9 Working passage).
      label: placeLabel(adoptedLines(p.seed.docId), views.get(p.key)?.span ?? [p.seed.start, p.seed.end]) ?? titleOf(p.seed.docId),
      changes: wordChanges(currentOf(p), shown(p)).map((c) => ({
        ...c,
        included: isIncluded(p, c),
        ...(filedIdOf(p, c) !== undefined && { filedAs: filedIdOf(p, c)! }),
      })),
    })),
  );
  /** Suggested wording files nothing, so the review and the preview do not call it a proposal. */
  const written = $derived(open.idea ? "wording" : "proposal");
  const targetSentence = $derived(
    agreeing
      ? canRecord
        ? `Recording replaces the wording of #${proposal?.id} with what the committee agreed; it does not decide #${proposal?.id}.`
        : "Nothing is recorded from this preview."
      : asIdea
        ? "This sends suggested wording to the chair. Nothing is filed."
        : open.idea
          ? "This saves suggested wording. Nothing is filed."
          : proposal
            ? `This revises #${proposal.id}.`
            : parent
              ? `This proposal amends #${parent.id}.`
              : "This proposes a change to the adopted text.",
  );
  /** Said beside Propose: a tick box pressed by mistake shows only as an empty box, far above. */
  const untickedNote = $derived.by(() => {
    if (proposal) return "";
    const rows = reviewPassages.flatMap((r) => reviewRows(r.changes)).filter((c) => c.filedAs === undefined);
    const out = rows.filter((c) => !c.included).length;
    return out ? `${out} of ${rows.length} ${rows.length === 1 ? "change" : "changes"} ${out === 1 ? "is" : "are"} left out.` : "";
  });
  const toggleChange = (passage: number, change: string, on: boolean) =>
    (included = { ...included, [passage]: { ...included[passage], [change]: on } });
  const warnThird = $derived(parent && thirdDegreeWarning(parent.depth));
  const canSplit = $derived(
    passages.length === 1 &&
      passages[0]?.kind === "wording" &&
      mayWrite &&
      !!draftOwner &&
      !proposal &&
      !open.idea &&
      !open.suggestionOffer &&
      open.refiledFrom === undefined &&
      !agreeing &&
      !stale &&
      !warnThird &&
      !elsewhere &&
      !blocked,
  );
  const splitReady = $derived(
    canSplit &&
      openConflicts.length === 0 &&
      reviewPassages[0]?.changes.some((c) => c.included) &&
      reviewPassages[0]?.changes.some((c) => !c.included && c.filedAs === undefined),
  );
  const prepareMotions = async () => {
    const p = passages[0];
    if (busy || !p || !splitReady) return;
    if (hasGroup(readPassageDraft(p.draft, p.seed.docId))) {
      error = "This passage already has separate proposals saved. Close it and reopen to continue.";
      return;
    }
    // Each motion gets its own key, so an unanswered one is settled first.
    busy = true;
    error = null;
    try {
      await unanswered([p], "Prepare separate proposals");
    } catch (e) {
      error = e instanceof Error ? e.message : "Couldn't check the record. Try again.";
      return;
    } finally {
      busy = false;
    }
    if (!editorAlive) return;
    const pair = splitMotion(
      currentOf(p),
      {
        filingKey: crypto.randomUUID(),
        wording: shown(p),
        // An automatic title describes the whole change: a separated motion is named by its place instead.
        title:
          (titleTyped || proposal || open.prefill?.title) && title.trim()
            ? title.trim()
            : parent
              ? amendmentTitleFor(parent.id, p)
              : defaultTitle(set, p.seed),
        sections,
        blanks,
        competing,
        condition: depends,
      },
      new Set(reviewPassages[0]?.changes.filter((c) => c.included).map((c) => c.key)),
      p.filed,
      crypto.randomUUID(),
    );
    if (!pair) return;
    if (parent) pair[1].title = amendmentTitleFor(parent.id, p);
    motionsWorking = shown(p);
    motionsSpan = fspan(p);
    motionsTarget = pinnedMotionTarget;
    motions = pair;
    persistMotions(motions);
    await tick();
    document.getElementById(uid + "-motions-heading")?.focus();
  };
  const returnToPassage = () => {
    const p = passages[0];
    if (!p || motionStale || !window.confirm("Return to the working passage and discard the separate drafts?")) return;
    motions = null;
    motionStorageFailed = false;
    forget(p, true);
    persist(p);
    void tick().then(() => focusId(uid + "-p" + p.key));
  };
  const motionStale = $derived(
    stale ||
      motionsTarget !== pinnedMotionTarget ||
      (openedParent !== undefined && !stillWorded(liveTarget(openedParent), openedParent.revision)) ||
      Object.entries(lineagePins).some(
        ([id, pin]) =>
          !stillWorded(
            liveSet.proposals.find((p) => p.id === id),
            pin.revision,
          ),
      ),
  );
  const motionParentBehind = $derived(blockingParent(openedParent && liveTarget(openedParent)));
  const remainingMotions = $derived(motions?.filter((row) => !row.filed).length ?? 0);
  const pendingMotion = $derived(motions?.find((row) => row.pendingHash));
  const motionRecovery = $derived(motionNeedsRefresh || (!!pendingMotion && checkedMotion !== pendingMotion.filingKey) || blocked);

  const settleMotions = () => {
    const p = passages[0];
    if (!p || !motions || motionNeedsRefresh || motions.some((row) => !row.filed) || motionStorageFailed) return;
    accepted = true;
    forget(p, true);
  };
  const validMotion = (row: Motion, p: Passage): string | undefined => {
    if (!row.title.trim()) return "Enter a title for this proposal.";
    if (sameWording(row.wording, currentOf(p))) return "The proposed wording is unchanged.";
    const defined = new Set(blankNamesIn(currentOf(p)));
    for (const name of new Set(blankNamesIn(row.wording))) {
      const blank = row.blanks.find((b) => b.name === name);
      if (!blank) {
        if (!defined.has(name)) return "This proposal uses an undefined blank. Choose a value or reword it.";
        continue;
      }
      const result = checkBlank(blank);
      if ("error" in result) return result.error;
    }
  };
  const focusMotionAction = async () => {
    await tick();
    if (motionRecovery || !motionIssue) (motionButton ?? motionCloseButton)?.focus();
    else motionPanel?.querySelector<HTMLElement>("[data-motion-issue]")?.focus();
  };
  const submitMotions = async () => {
    const p = passages[0];
    const rows = motions;
    const span = motionsSpan;
    if (busy || !rows || !p || !span || motionRecovery || !draftOwner || motionStale || !mayWrite || elsewhere || warnThird) return;
    const epoch = sessionEpoch();
    const eligible = () =>
      editorAlive &&
      sessionEpoch() === epoch &&
      session.get()?.activityOwner === draftOwner &&
      !motionStale &&
      mayWrite &&
      !elsewhere &&
      !warnThird &&
      !motionParentBehind;
    if (!eligible()) return;
    motionIssue = null;
    motionStatus = "";
    for (const row of rows) {
      if (row.filed) continue;
      const message = validMotion(row, p);
      if (message) {
        motionIssue = { key: row.filingKey, message };
        await focusMotionAction();
        return;
      }
    }
    if (
      !openedParent &&
      rows.some((row) => !row.filed && missingRequiredHeadings(set.config.template, row.sections).length) &&
      !window.confirm("Some proposals are missing reasons required for publication. File anyway?")
    )
      return;
    busy = true;
    checkedMotion = null;
    const alreadyFiled = new Set(rows.flatMap((row) => (row.filed ? [row.filed.number] : [])));
    try {
      const stop = await fileMotions(
        rows,
        (row) => motionBody(set, openedParent, p.seed.docId, working(p.seed.docId), span, row),
        eligible,
        persistMotions,
      );
      if (!editorAlive || epoch !== sessionEpoch()) return;
      motionIssue = stop;
      motionNeedsRefresh = stop?.refresh === true;
      if (openedParent)
        for (const row of rows)
          if (row.filed && !alreadyFiled.has(row.filed.number))
            void markOwnActivity(set.id, openedParent.number, "amendments", row.filed.number);
      settleMotions();
    } finally {
      busy = false;
      await focusMotionAction();
    }
  };
  const checkMotionRecord = async () => {
    if (busy || !motions || !draftOwner || session.get()?.activityOwner !== draftOwner || elsewhere) return;
    const epoch = sessionEpoch();
    const row = pendingMotion;
    busy = true;
    checkedMotion = null;
    motionStatus = "";
    motionIssue = null;
    try {
      const result = row ? await checkMotion(set.id, row, draftOwner) : null;
      await checkWriteRecord();
      if (!editorAlive || epoch !== sessionEpoch()) return;
      if ($writeRecovery !== null) throw new Error("record is still pending");
      motionNeedsRefresh = false;
      if (row && result === "unseen") {
        checkedMotion = row.filingKey;
        motionStatus = motionStale || motionParentBehind ? "No filing found yet." : "No filing found yet. You can retry this submission.";
      } else if (row && result && typeof result !== "string" && result.different) {
        const id = result.different.id;
        motionIssue = {
          key: row.filingKey,
          message: "Filing #" + id + " has different wording or details. Your draft is kept below.",
          href: hashFor({ kind: "proposal", set: set.id, id }),
        };
      } else if (row && result && typeof result !== "string" && result.filed) {
        const filed = result.filed;
        motions = motions.map((r) => (r.filingKey === row.filingKey ? { ...r, pendingHash: undefined, filed } : r));
        persistMotions(motions);
        if (openedParent) void markOwnActivity(set.id, openedParent.number, "amendments", filed.number);
      } else {
        persistMotions(motions);
      }
      settleMotions();
    } catch {
      if (epoch === sessionEpoch()) {
        motionNeedsRefresh = true;
        motionStatus = "Couldn't check the record. Try again.";
      }
    } finally {
      busy = false;
      await focusMotionAction();
    }
  };
  // Cancel after a confirmed save still goes where the save leads.
  $effect(() => {
    if (sheetOpen) return;
    // Read before closing: closing unmounts this editor. Only a read: the new proposal is not in the snapshot yet, so go there once
    // it can be shown; if it cannot, the recovery stays and the screen underneath says so.
    const goTo = after?.goTo;
    // Cancel forgets the unsent wording, unless a save's result is still unknown: then it is the only copy.
    // The draft another tab has open is that tab's to keep or discard.
    if (
      !motions &&
      !motionsInvalid &&
      !accepted &&
      !elsewhere &&
      $writeRecovery === null &&
      (discarded || (!metaTyped() && !passages.some(typedDirtyNow)))
    )
      passages.forEach(forgetOwn);
    if (discarded) forgetRemovals();
    onClose();
    if (goTo)
      void refreshSnapshot().then(
        () => {
          if ($writeRecovery === null) window.location.hash = goTo;
        },
        () => {},
      );
  });

  // The adopted lines struck where a passage stands: the working text no longer holds them, so they are drawn from the adopted one.
  const struckOf = (p: Passage): [number, number] | null =>
    p.seed.section ? null : struckRange(targetEditsOf(p.seed.docId), [p.seed.start, p.seed.end], adoptedLines(p.seed.docId));
  const removalOf = (p: Passage): Segment[] => {
    const cut = struckOf(p)!;
    const edits = targetEditsOf(p.seed.docId).filter(([s, t, added]) => added.length === 0 && cut[0] <= s && t <= cut[1]);
    return mergeEdits(adoptedLines(p.seed.docId), [[proposal?.id ?? "draft", edits]]).segments;
  };

  // One section of preview per document, grouped; the selected change's own section first, widening on request.
  const wordingFor = (p: Passage): string => (p.kind === "section" ? sectionWording(p) : motionOf(p));
  const docIds = $derived([...new Set(ordered.map((p) => p.seed.docId))]);
  const docs = $derived(
    [...new Set([...docIds, ...reverted.map((r) => r.docId), ...standingBoxes.map((b) => b.seed.docId)])].map((id) => {
      const base = workingLines(id);
      // Bottom-up, so an earlier passage's line numbers stay true while a later one is spliced.
      let built = base;
      const entries = ordered.filter((entry) => entry.seed.docId === id);
      const entry = entries[0];
      const undone = reverted.filter((r) => r.docId === id);
      const seeded =
        !undone.length && entries.length === 1 && entry && entry.text === suggestionSeedText.get(id) && wordingFor(entry) === entry.text
          ? exactSuggestion(id)
          : undefined;
      if (seeded !== undefined) {
        built = splitlines(seeded);
      } else {
        const edits = [
          ...entries.filter(dirty).map((e) => {
            const [start, end] = fspan(e);
            return { start, end, splice: (into: string[]) => spliceRange(into, start, end, wordingFor(e)) };
          }),
          ...undone.map(({ start, end, lines }) => ({
            start,
            end,
            splice: (into: string[]) => [...into.slice(0, start), ...lines, ...into.slice(end)],
          })),
        ].sort((a, b) => b.start - a.start || b.end - a.end);
        for (const edit of edits) built = edit.splice(built);
      }
      const changed =
        seeded !== undefined ? seeded !== working(id) : built.length !== base.length || built.some((line, i) => line !== base[i]);
      // Over a strike the preview is drawn against the adopted text, so it shows the place struck and not what now sits beside it.
      const struck = [...entries, ...standingBoxes.filter((b) => b.seed.docId === id)].some(struckOf);
      // An edit shows the whole of the proposal's change to it, not only what was typed here.
      const shownBase = proposal ? splitlines(baseTextFor(set, proposal, id)) : struck ? adoptedLines(id) : base;
      const preview = changed || struck || proposal ? mergeEdits(shownBase, [["draft", editsOf(shownBase, built)]]) : null;
      return { id, base: shownBase, built, changed, seeded, struck, preview };
    }),
  );
  /** The whole text of every document an edit of the proposal sends, those not open here included. */
  const sentTexts = (): Array<{ id: string; text: string }> =>
    set.documents
      .filter(({ id }) => id in (proposal?.edits ?? {}) || docs.some((d) => d.id === id))
      .map(({ id }) => {
        const d = docs.find((x) => x.id === id);
        return { id, text: d ? (d.seeded ?? buildFileText(working(id), d.built)) : workingText(set, parent, proposal, id) };
      });
  /** The title the app writes for a new proposal or an amendment: from the same text that is sent, so the Worker later finds the stored one automatic. */
  const autoNow = (): string =>
    autoTitle(docs.flatMap((d) => titled(set, d.id, working(d.id), d.seeded ?? buildFileText(working(d.id), d.built))));
  // It follows the wording until the person types one.
  $effect(() => {
    const auto = autoNow();
    if (titleTyped) return;
    // One the chair gave meanwhile is not put back by an author who typed none.
    if (mode === "edit" && !open.idea && live) title = live.title;
    else if (!proposal && !open.prefill?.title) title = auto || (parent ? "" : defaultTitle(set, open.passages[0]));
    // Recording agreed wording writes an automatic title again: shown as it will be recorded.
    else if (proposal && canRecord && storedAuto)
      title = autoTitle(sentTexts().flatMap(({ id, text }) => titled(set, id, baseTextFor(set, proposal, id), text))) || proposal.title;
  });
  /** A title somebody typed that still says what the wording here no longer does. An automatic one is written again with the save. */
  const titleStays = $derived(
    proposal && !open.idea && (titleTyped || !storedAuto)
      ? titleWarning(
          title,
          docs.filter((d) => d.changed).map((d) => ({ before: working(d.id), after: buildFileText(working(d.id), d.built) })),
        )
      : "",
  );
  /** Every open document as it now reads, as edits of the adopted text. */
  // shortcut: each keystroke compares the changed documents whole, as the preview does; wait for a pause in typing if a long text lags.
  const made = $derived(new Map(docs.map((d) => [d.id, editsOf(adoptedLines(d.id), d.built)])));
  /** The vote this edit now asks for, where that is not the one the proposal asked for before it. */
  const voteChange = $derived(
    proposal && !open.idea && proposal.parentId === undefined && docs.some((d) => d.changed)
      ? voteNeeded(set, proposal.edits, {
          ...proposal.edits,
          ...Object.fromEntries(made),
        })
      : "",
  );
  /** The proposals the wording about to be sent competes with (SPEC §9). */
  const rivals = $derived(
    (mode === "edit" || canRecord) && !open.idea
      ? [...new Set(docs.filter((d) => d.changed).flatMap((d) => rivalsOf(set, d.id, proposal, adoptedLines(d.id), made.get(d.id)!)))]
      : [],
  );
  // Who cites what each passage changes (SPEC §9 In this proposal). An amendment's own changes are those its parent does not make: the
  // parent as it was when an Amend opened, and as it is for an amendment being edited. A string, so the lookup runs only when it differs.
  const placeIn = (p: Passage): Place => ({
    range: p.kind === "section" ? [p.seed.start, p.seed.end] : fspan(p),
    struck: struckOf(p),
  });
  const aloneBefore = new Map<number, { base: string[]; at: string; edits: Edit[] }>();
  /** What the passage alone changes. A keystroke changes one of them; the others' comparisons are kept from the last. */
  const editsAlone = (p: Passage, base: string[], range: readonly [number, number]): Edit[] => {
    const at = `${range}\n${wordingFor(p)}`;
    const had = aloneBefore.get(p.key);
    if (had?.base === base && had.at === at) return had.edits;
    const edits = editsOf(base, spliceRange(workingLines(p.seed.docId), ...range, wordingFor(p)));
    aloneBefore.set(p.key, { base, at, edits });
    return edits;
  };
  const citedKey = $derived.by(() => {
    const parentOf = proposal && ownParent(set, proposal);
    const edited = set.documents.map((d) => ({
      doc: d.id,
      // A document not open here is not read through `working`: that would fix its text now.
      edits: made.get(d.id) ?? (((proposal ? editedOn(set, proposal, d.id) : parent)?.edits[d.id] ?? []) as unknown as Edit[]),
    }));
    // Each passage is set against all the others: their places are worked out once, not once for each.
    const places = new Map(ordered.map((p) => [p, placeIn(p)]));
    const changed = new Set(ordered.filter(dirty));
    return JSON.stringify(
      ordered.map((p): [number, CitationQuery] => {
        const { docId } = p.seed;
        const base = adoptedLines(docId);
        const targetEdits = targetEditsOf(docId);
        const others = [
          ...ordered.filter((x) => x !== p && x.seed.docId === docId).map((x) => places.get(x)!),
          ...reverted
            .filter((r) => r.docId === docId)
            .map(({ start, end }): Place => ({ range: [start, end], struck: struckRange(targetEdits, [start, end], base) })),
        ];
        const alone =
          ordered.every((x) => x === p || x.seed.docId !== docId || !changed.has(x)) && !reverted.some((r) => r.docId === docId);
        const edits = !changed.has(p) ? targetEdits : alone ? made.get(docId)! : editsAlone(p, base, places.get(p)!.range);
        const mine = passageEdits({ base, edits, targetEdits, place: places.get(p)!, others });
        const theirs = proposal ? (parentOf?.edits[docId] as unknown as Edit[] | undefined) : parent ? targetEdits : [];
        return [p.key, citationQuery(set, [{ doc: docId, edits: ownEdits(base, mine, theirs) }], edited)];
      }),
    );
  });
  const cited = $derived.by(() => {
    const list = (JSON.parse(citedKey) as Array<[number, CitationQuery]>).map(([key, { units, edited }], i) => {
      const [first] = units;
      // One section by its own name; several by their article's.
      const at = first && (units.length > 1 ? first.hits.at(-1)! : first.hits[0]!);
      const place = first ? placeOf(set, first.doc, at!, docIds.length > 1) : "";
      return { key, n: i + 1, doc: first?.doc, place, rows: citedBy(set, { units, edited }) };
    });
    // Two passages of one section are told apart by the number their boxes carry.
    return list.map((c) => ({ ...c, of: list.some((x) => x !== c && x.place === c.place) ? `${c.place}, change ${c.n}` : c.place }));
  });
  /** A line the proposal struck, whose strike was removed here, is not in the text the draft is written on: there is no passage to open. */
  const opens = ({ doc, line }: CitedAt): boolean =>
    !made.has(doc) || !targetEditsOf(doc).some(([i, j, lines]) => lines.length === 0 && i <= line && line < j);
  /** Open the paragraph a citing line sits in, in this draft. */
  const addCiting = ({ doc, line }: CitedAt) => {
    const lines = workingLines(doc);
    const at = lineNow(targetEditsOf(doc), line);
    const [start, end] = paragraphAt(lines, at) ?? [at, at + 1];
    const sha = set.documents.find((d) => d.id === doc)?.base.sha;
    void addPassage({ docId: doc, start, end, ...(sha && { baseSha: sha }) });
  };
  const contexts = $derived(
    docs.map((d) => {
      const typed = proposal ? editsOf(d.base, workingLines(d.id)) : undefined;
      return {
        id: d.id,
        list: [...ordered, ...standingBoxes]
          .filter((p) => p.seed.docId === d.id)
          .map((p) => {
            const range: [number, number] = [p.seed.start, p.seed.end];
            // Of a proposal, `d.base` is the text a save is written on, where the adopted text's line numbers (a strike's) do not apply.
            if (typed) return editorPreviewContext(d.base, adoptedRange(typed, range));
            return editorPreviewContext(d.base, d.struck ? (struckOf(p) ?? adoptedRange(targetEditsOf(d.id), range)) : range);
          }),
      };
    }),
  );
  const initialScope = (): PreviewScope => (contexts.every((c) => c.list.every((x) => x.initial === "section")) ? "section" : "document");
  let scope: PreviewScope = $state(untrack(initialScope));
  // The words of the documents this proposal touches; documents that disagree read as article / section.
  const previewWords = $derived(setUnitWords(docIds.map((id) => set.config.documents.find((d) => d.id === id) ?? {})));
  const scoped = $derived(contexts.some((c) => c.list.some((x) => x.initial === "section")));
  const widerArticle = $derived(contexts.some((c) => c.list.some((x) => JSON.stringify(x.article) !== JSON.stringify(x.document))));
  const rangesFor = (id: string): Array<[number, number]> => {
    const d = docs.find((x) => x.id === id);
    const c = contexts.find((x) => x.id === id);
    return mergeRanges([
      ...(c?.list.flatMap((x) => x[scope]) ?? []),
      ...(d?.preview?.segments ?? []).filter((s) => s.kind !== "base").map((s): [number, number] => [...s.base]),
    ]);
  };
  const followed = $derived(ordered.find((p) => p.key === following) ?? ordered[0]);
  const focusDoc = $derived(followed?.seed.docId);
  // The preview opens on the first change, and moves to the one begun last; with none, on where the first passage starts.
  const focusLine = $derived.by(() => {
    const d = docs.find((x) => x.id === focusDoc);
    const changes = d?.preview?.segments.filter((s) => s.kind !== "base") ?? [];
    if (d && followed && following !== null) {
      const range: [number, number] = [followed.seed.start, followed.seed.end];
      const [from, to] = proposal ? adoptedRange(editsOf(d.base, workingLines(d.id)), range) : range;
      const own = changes.find((s) => s.base[0] <= to && s.base[1] >= from);
      if (own) return own.base[0];
    }
    return changes[0]?.base[0] ?? contexts.find((c) => c.id === focusDoc)?.list[0]?.focusLine;
  });
  /** The passage whose box was last typed in; the followed one until there is one. */
  let typing = $state<number>();
  const typingBox = $derived.by(() => {
    const p = passages.find((x) => x.key === typing) ?? followed;
    return p && `${uid}-p${p.key}${p.kind === "section" ? "-text" : ""}`;
  });
  let boxAway = $state(false);
  $effect(() => {
    void passages.length;
    const box = typingBox && document.getElementById(typingBox);
    boxAway = false;
    if (!box) return;
    const seen = new IntersectionObserver((entries) => (boxAway = !entries.at(-1)!.isIntersecting));
    seen.observe(box);
    return () => seen.disconnect();
  });
  const backToWording = () => {
    if (!typingBox) return;
    focusId(typingBox);
    document.getElementById(typingBox)?.scrollIntoView({ block: "center" });
  };
  const anyChange = $derived(docs.some((d) => d.changed));
  const marked = $derived(docs.some((d) => d.struck || d.preview?.segments.some((s) => s.kind !== "base")));
  let previewPane: HTMLDivElement = $state()!;
  let away = $state(false);
  const checkFocus = () => {
    const focus = previewPane?.querySelector<HTMLElement>("[data-editor-preview-focus]");
    if (!focus) {
      away = false;
      return;
    }
    const pane = previewPane.getBoundingClientRect(),
      rect = focus.getBoundingClientRect();
    away = rect.bottom <= pane.top || rect.top >= pane.bottom;
  };
  const backToChange = () => {
    const focus = previewPane?.querySelector<HTMLElement>("[data-editor-preview-focus]");
    if (focus)
      previewPane.scrollTop +=
        focus.getBoundingClientRect().top -
        previewPane.getBoundingClientRect().top -
        parseFloat(getComputedStyle(previewPane).scrollPaddingTop);
    checkFocus();
  };
  const changeScope = async (next: PreviewScope) => {
    scope = next;
    await tick();
    backToChange();
  };
  // The pane turns the browser's scroll anchoring off (ui.css), and a keystroke redraws it from the first changed line down: hold
  // the first block in view here. If its words changed it is being typed in, and the scroll is left alone, which keeps its top
  // (words typed in a part of it scrolled out of sight do move what follows).
  $effect.pre(() => {
    docs;
    const pane = untrack(() => previewPane);
    if (!pane) return;
    const blocks = () => [...pane.querySelectorAll<HTMLElement>("h2, h3, p")];
    const top = pane.getBoundingClientRect().top;
    const all = blocks();
    const held = all.find((el) => el.getBoundingClientRect().bottom - top > 1);
    if (!held) return;
    const words = held.textContent;
    const was = held.getBoundingClientRect().top - top;
    const count = all.filter((el) => el.textContent === words).length;
    void tick().then(() => {
      const same = blocks().filter((el) => el.textContent === words);
      // One fewer and the held block is the one that changed: the same words elsewhere are not it.
      if (same.length !== count) return;
      const now = pane.getBoundingClientRect().top;
      const moved = same.map((el) => el.getBoundingClientRect().top - now - was).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
      if (moved) pane.scrollTop += moved;
    });
  });
  $effect(() => {
    docs;
    void tick().then(checkFocus);
  });
  onMount(() => backToChange());
  // Shared revisions arrive through the same authorized read as every screen; this editor keeps the revisions it is using until the member says otherwise.
  onMount(() => watchPassage((alive) => (again ? Promise.resolve() : readPassively(undefined, alive))));
  // The first of those is 10 s away: read now too, so a lock on this proposal shows before anything is typed.
  onMount(() => {
    if (mode === "edit") void readPassively().catch(() => {});
  });

  // Errors appear on Save, not on first open; required fields are only marked until then.
  const wordsOf = (docId: string) => unitWords(set.config.documents.find((d) => d.id === docId)?.structure);
  let submitted = $state(false);
  type Problem = { id: string; text: string };
  const problems = $derived.by((): Problem[] => {
    if (!submitted) return [];
    const out: Problem[] = [];
    for (const p of ordered.filter((x) => x.kind === "section")) {
      const w = wordsOf(p.seed.docId);
      const noun = p.seed.section === "article" ? w.top : w.sub;
      const { heading, text } = sectionParts(p);
      if (!heading) out.push({ id: `${uid}-p${p.key}-heading`, text: `The new ${noun} needs a heading.` });
      if (!text) out.push({ id: `${uid}-p${p.key}-text`, text: `The new ${noun} needs wording.` });
    }
    for (const p of ordered.filter((x) => renaming(x) !== undefined))
      if (!shown(p).slice(renaming(p)!.length).trim()) out.push({ id: `${uid}-p${p.key}`, text: "The heading needs a name." });
    // A preview's selected changes are for comparison only: a conflict among them has no bearing on what the chair records.
    if (!agreeing)
      for (const x of openConflicts)
        out.push({ id: firstRadio(x.p, x.c), text: `Choose a version at the conflict in ${x.c.heading || "this passage"}, or reword it.` });
    if (canRecord && !title.trim()) out.push({ id: `${uid}-title-input`, text: "The agreed wording needs a title." });
    // An imported title can be longer than the Worker takes.
    else if (canRecord && title.trim().length > 120) out.push({ id: `${uid}-title-input`, text: "Keep the title to 120 characters." });
    if (asksDepends && depends.trim().length > 200) out.push({ id: `${uid}-depends`, text: "Keep Depends on to 200 characters." });
    // A marker counts only when the motion holds more of it than the text it is written on (the target's own blank of that name is not borrowed).
    const count = (text: string, marker: string) => text.split(marker).length - 1;
    // The stored format reads `[[name]]` as a blank, so pasted or typed double brackets that name none would be filed as an undefined blank.
    // A blank given its value is gone: a marker of it left anywhere in what is recorded could never be filled.
    if (canRecord && proposal)
      for (const name of stillMarked(
        sentTexts().map((d) => d.text),
        Object.keys(proposal.blanks).filter((n) => !blanks.some((b) => b.name === n)),
      ))
        out.push({
          id: `${uid}-blanks`,
          text: `“[[${name}]]” is still in the wording, but “${proposal.blanks[name]!.label}” was filled. Put that change back, or write the value there.`,
        });
    const stray = (text: string, was: string, borrowed: readonly { name: string }[], id: string) => {
      const known = new Set([
        ...blanks.map((b) => b.name),
        ...borrowed.map((b) => b.name),
        ...Object.keys((proposal ?? parent)?.blanks ?? {}),
      ]);
      const names = new Set(
        [...text.matchAll(/\[\[([^\[\]]+)\]\]/g)]
          .map((m) => m[1]!)
          .filter((name) => !known.has(name) && count(text, `[[${name}]]`) > count(was, `[[${name}]]`)),
      );
      for (const name of names)
        out.push({ id, text: `“[[${name}]]” reads as a blank. Use Make a blank, or write it with single brackets.` });
    };
    for (const p of ordered.filter((x) => x.kind === "section")) stray(p.text ?? "", "", [], `${uid}-p${p.key}-text`);
    for (const p of wordingPassages) {
      const text = motionOf(p);
      for (const b of views.get(p.key)?.borrowed ?? []) {
        if (count(text, `[[${b.name}]]`) > count(currentOf(p), `[[${b.name}]]`))
          out.push({
            id: `${uid}-p${p.key}`,
            text: `The wording uses #${b.owner}’s blank “${b.label}” without a value. Choose its value under Selected changes, or reword it.`,
          });
      }
      stray(text, currentOf(p), views.get(p.key)?.borrowed ?? [], `${uid}-p${p.key}`);
    }
    blanks.forEach((b, i) => {
      const options = b.options.map(tidy).filter(Boolean);
      const other = tidy(anotherValue[b.name] ?? "");
      if (canRecord && other) out.push({ id: `${uid}-blank-${i}-other`, text: `Press Use it to put in “${other}”, or empty this box.` });
      if (!tidy(b.label)) out.push({ id: `${uid}-blank-${i}-label`, text: "Say what is being chosen." });
      else if (tidy(b.label).length > MAX_LABEL)
        out.push({ id: `${uid}-blank-${i}-label`, text: `Keep what is being chosen under ${MAX_LABEL} characters.` });
      if (options.length === 0)
        out.push({ id: `${uid}-blank-${i}-0`, text: `The blank "${tidy(b.label) || "unnamed"}" needs at least one option.` });
      else if (options.length > MAX_OPTIONS || options.some((o) => o.length > MAX_OPTION))
        out.push({
          id: `${uid}-blank-${i}-0`,
          text: `The blank "${tidy(b.label)}" can have at most ${MAX_OPTIONS} options of ${MAX_OPTION} characters each.`,
        });
    });
    return out;
  });
  const problemFor = (id: string) => problems.find((p) => p.id === id);
  /** Focus an element, opening a collapsed `details` around it first (a hidden control cannot take focus). */
  const focusId = (id: string) => {
    const el = document.getElementById(id);
    const closed = el?.closest("details");
    if (closed && !closed.open) closed.open = true;
    el?.focus();
  };

  let pasteNote = $state<string | null>(null);
  let pasteAnnounce = $state("");
  const pasted = (e: ClipboardEvent & { currentTarget: HTMLTextAreaElement | HTMLInputElement }) => {
    const el = e.currentTarget;
    const changed = pastePlain(e);
    if (changed === undefined) return;
    pasteNote = changed ? el.id : null;
    // A live region announces a change of its text: clear it first, so a second paste with the same result is announced too.
    pasteAnnounce = "";
    if (pasteNote)
      void tick().then(() => {
        pasteAnnounce = PASTE_NOTE;
      });
  };

  // Make a blank: at the cursor or on a selection of whichever wording field was last used; the name is assigned, never typed.
  let cursor: { passage: number; start: number; end: number } | null = null;
  const track: Action<HTMLTextAreaElement, number> = (node, key) => {
    const on = () => {
      typing = key;
      cursor = { passage: key, start: node.selectionStart, end: node.selectionEnd };
    };
    const events = ["select", "keyup", "mouseup", "focus", "input"];
    for (const e of events) node.addEventListener(e, on);
    return {
      destroy: () => {
        for (const e of events) node.removeEventListener(e, on);
      },
    };
  };
  /** A heading line typed at the top of a new section's wording goes into the heading's own box, where it can be seen and changed. */
  // Not between a press and its release: what moves then can slide the button from under the pointer, and the click is lost.
  let pressed = false;
  const afterPress = (run: () => void) => {
    if (!pressed) return void setTimeout(run);
    const over = new AbortController();
    for (const type of ["pointerup", "pointercancel"])
      window.addEventListener(type, () => (over.abort(), setTimeout(run)), { signal: over.signal });
  };
  const takeHeading = (key: number) => {
    const p = passages.find((x) => x.key === key);
    if (!p || p.kind !== "section" || headingText(p.heading) || frozen || busy || elsewhere || !editorAlive) return;
    const { heading, text } = sectionParts(p);
    if (!heading) return;
    // The place kept for a blank moves up with the words.
    const up = p.text!.trimEnd().length - text.length;
    if (cursor?.passage === key)
      cursor = {
        passage: key,
        start: Math.max(0, Math.min(cursor.start - up, text.length)),
        end: Math.max(0, Math.min(cursor.end - up, text.length)),
      };
    change(key, { heading, text });
  };
  function focusHighlight(): boolean {
    const matches = ordered.flatMap((p) => {
      if (p.kind !== "wording" || p.text !== null) return [];
      const at = highlightIn(shown(p), p.seed.highlight);
      return at ? [{ key: p.key, start: at[0], end: at[1] }] : [];
    });
    if (matches.length !== 1) return false;
    const { key, start, end } = matches[0]!;
    const field = document.getElementById(`${uid}-p${key}`);
    if (!(field instanceof HTMLTextAreaElement)) return false;
    field.focus();
    field.setSelectionRange(start, end);
    return true;
  }
  let card = $state<{ passage: number; start: number; end: number; options: string[] } | null>(null);
  const openCard = async () => {
    // The place for a blank is counted in the wording: nothing is replaced under an open card.
    throughout = false;
    // First, so that the place for the blank is counted in the wording as it stays.
    if (cursor) takeHeading(cursor.passage);
    const target = (cursor && passages.find((p) => p.key === cursor!.passage)) ?? passages.find((p) => p.kind === "wording") ?? passages[0];
    if (!target) return;
    const text = shown(target);
    const at = cursor && cursor.passage === target.key ? cursor : { passage: target.key, start: text.length, end: text.length };
    const selected = text.slice(at.start, at.end).trim();
    card = { passage: target.key, start: at.start, end: at.end, options: selected ? [selected, ""] : [""] };
    await tick();
    focusId(`${uid}-card-label`);
  };
  const blankName = (): string =>
    nextBlankName(
      new Set([
        ...blanks.map((b) => b.name),
        ...Object.keys(parent?.blanks ?? {}),
        ...passages.flatMap((p) => blankNamesIn(shown(p))),
        ...set.documents.flatMap((d) => blankNamesIn(working(d.id))),
      ]),
    );
  const confirmCard = ({ label, options }: { label: string; options: string[] }) => {
    // The open card stays when the record locks, with what was typed in it; it just inserts nothing.
    if (!card || frozen) return;
    const target = passages.find((p) => p.key === card!.passage);
    if (!target) {
      card = null;
      return;
    }
    const name = blankName();
    const text = shown(target);
    change(target.key, { text: `${text.slice(0, card.start)}[[${name}]]${text.slice(card.end)}` });
    blanks = [...blanks, { name, label, options }];
    blanksOpen = true;
    card = null;
    void tick().then(() => focusId(`${uid}-p${target.key}${target.kind === "section" ? "-text" : ""}`));
  };

  /** What the chair types for a blank the committee filled with a value not among its options, by the blank's name. */
  let anotherValue = $state<Record<string, string>>({});
  /** The last blank given its value, with what stood before and after it: Undo is there while nothing has been changed since. */
  let filled = $state.raw<{
    note: string;
    before: { passages: Passage[]; blanks: Blank[]; removed: typeof removed; card: typeof card; at: [number, number] };
    after: { passages: Passage[]; blanks: Blank[] };
  } | null>(null);
  const canUnfill = $derived(!!filled && passages === filled.after.passages && blanks === filled.after.blanks);
  /** Writes the value the committee chose into every use of the blank, opening the passages of the proposal that are not on screen. */
  const fill = (b: Blank, chosen: string) => {
    const value = tidy(chosen);
    if (!value || !proposal || busy || frozen) return;
    if (fillProblem(value)) {
      anotherValue[b.name] = value;
      return void tick().then(() => focusId(`${uid}-blank-${blanks.findIndex((x) => x.name === b.name)}-other`));
    }
    const before = { passages, blanks, removed, card, at: [card?.start ?? 0, card?.end ?? 0] as [number, number] };
    // An open "Make a blank" card keeps its typing, and its place in the words.
    const cardOn = card && passages.find((p) => p.key === card!.passage);
    if (card && cardOn)
      [card.start, card.end] = before.at.map((n) => fillBlank(shown(cardOn).slice(0, n), b.name, value).length) as [number, number];
    for (const docId of Object.keys(proposal.edits)) {
      const taken = passages.filter((p) => p.seed.docId === docId && p.kind === "wording").map(fspan);
      for (const [start, end] of usesOutside(workingLines(docId), b.name, taken))
        passages = [...passages, makePassage({ docId, start, end }, null)];
    }
    for (const p of passages)
      if (`${p.heading}\n${shown(p)}`.includes(`[[${b.name}]]`))
        change(p.key, { heading: fillBlank(p.heading, b.name, value), text: fillBlank(shown(p), b.name, value) });
    blanks = blanks.filter((x) => x.name !== b.name);
    delete anotherValue[b.name];
    cursor = null;
    removed = null;
    filled = {
      note: `Filled: ${tidy(b.label)} is now “${value}”. “Record as agreed wording” records it.`,
      before,
      after: { passages, blanks },
    };
    void tick().then(() => focusId(`${uid}-blanks`));
  };
  const unfill = () => {
    if (!filled || !canUnfill || busy || frozen) return;
    const { before } = filled;
    passages.forEach(forgetOwn);
    ({ passages, blanks, removed } = before);
    // A card opened since counts its place in the filled words.
    if (card !== before.card) card = null;
    else if (card) [card.start, card.end] = before.at;
    cursor = null;
    passages.forEach(persist);
    filled = null;
    void tick().then(() => focusId(`${uid}-blanks`));
  };

  // Add another change: another passage of this document or another document, one title and one explanation for all of them.
  let adding = $state(false);
  let addBtn: HTMLButtonElement | undefined = $state();
  let addedNote = $state("");
  const addPassage = async (seed: Seed) => {
    if (frozen) return;
    settleMeta();
    adding = false;
    // Emptied first, so the same sentence twice is announced twice.
    addedNote = "";
    await tick();
    const lines = workingLines(seed.docId);
    const at = (p: Passage): Seed => {
      const [start, end] = p.kind === "section" ? [p.seed.start, p.seed.end] : fspan(p);
      return { docId: p.seed.docId, start, end };
    };
    const touched = passages.filter((p) => touches(at(p), seed));
    const typed = touched.some(typedDirtyNow);
    // Wording that follows the selected changes is kept as shown once the box is the person's.
    const wide = widened(
      lines,
      touched.map((p) => ({ ...at(p), text: typed && !sameWording(shown(p), currentOf(p)) ? shown(p) : null })),
      seed,
    );
    // A new section is never merged; nor is a passage that holds the seed already.
    const section = touched.find((p) => p.kind === "section");
    if (seed.strike && touched.length && !section) {
      const covers = wide.start === seed.start && wide.end === seed.end;
      // Typed words are never dropped by a strike, and half of an open box is struck in the box.
      if (touched.some(typedHere) || !covers) {
        const box = touched.find(typedHere) ?? touched[0]!;
        addedNote = !covers
          ? "Part of this passage is already open for changes. Strike the words in its box instead."
          : `You have typed in this passage. ${passages.length > 1 ? "Remove that change" : "Put its wording back as it was"} first, then strike it.`;
        await tick();
        focusId(`${uid}-p${box.key}`);
        return;
      }
    }
    const same = section ?? (seed.strike ? undefined : touched.find((p) => at(p).start === wide.start && at(p).end === wide.end));
    const over = [...new Set(touched.flatMap((p) => [...(p.seed.over ?? []), ...(p.seed.text === undefined ? [] : [p.seed.text])]))];
    const place: Seed = {
      ...seed,
      ...(touched.length && !seed.strike && { start: wide.start, end: wide.end, rename: undefined }),
      ...(over.length && { over }),
    };
    const saved = same || typed ? null : savedDraftOf(place);
    if (hasGroup(saved)) {
      addedNote = "This passage has separate proposals saved. Open it on its own to continue.";
      await tick();
      addBtn?.focus();
      return;
    }
    // Adding a removed change's passage back takes the removal back.
    unrevert(seed);
    removed = null;
    const target = same ?? makePassage(place, saved);
    if (same) {
      const w = wordsOf(same.seed.docId);
      addedNote =
        same.kind === "section"
          ? `That new ${same.seed.section === "article" ? w.top : w.sub} is already part of this change.`
          : "That passage is already part of this change.";
    } else {
      addedNote = !touched.length ? "" : seed.strike ? "Struck the passage you chose." : "Widened to take in the passage you chose.";
      if (typed && wide.text !== null && !seed.strike) {
        target.text = wide.text;
        target.span = [wide.start, wide.end];
      }
      // An unanswered Propose of one of them may have landed: its key goes on with the wider passage (SPEC §7).
      const key = touched.map(keyIn).find(Boolean);
      if (touched.length) {
        target.filed = touched.flatMap((p) => p.filed);
        included = { ...included, [target.key]: Object.assign({}, ...touched.map((p) => included[p.key])) };
        touched.forEach(forgetOwn);
      }
      // In the place of the first one it takes in: Title and sections are kept with the first passage's draft.
      const first = touched[0];
      passages = first ? passages.flatMap((p) => (p === first ? [target] : touched.includes(p) ? [] : [p])) : [...passages, target];
      if (touched.length || seed.strike) persist(passages.find((p) => p.key === target.key)!);
      if (key) {
        sentKeys.add(key);
        setKey(target, key);
      }
    }
    await tick();
    focusId(`${uid}-p${target.key}${target.kind === "section" ? "-heading" : ""}`);
  };

  // Replace throughout (SPEC §9 Coordinated changes): the rows of one search, and the ticked ones made ordinary changes of this draft.
  /** The document as it would be saved. Its text is not captured for a search: that would tie Save to a document nothing here changes. */
  const searched = (docId: string): Searched => {
    const lines = captured.has(docId) ? workingLines(docId) : splitlines(workingText(set, parent, proposal, docId));
    const here = passages.filter((p) => p.seed.docId === docId);
    const drafts = new Set([...here.map((p) => p.draft), ...reverted.map((r) => r.draft)]);
    const keyAt = (start: number, end: number) => draftKeyOf({ docId, start, end });
    const stored = draftRanges(draftOwner ? Object.keys(localStorage) : [], keyAt(0, 1e9)).filter(([a, b]) => !drafts.has(keyAt(a, b)));
    return {
      id: docId,
      lines,
      structure: structureOf(docId),
      boxes: here.map((p) => {
        const [start, end] = p.kind === "section" ? [p.seed.start, p.seed.end] : fspan(p);
        return { key: p.key, start, end, text: p.kind === "section" ? (p.text ?? "") : shown(p), heading: p.heading };
      }),
      held: [
        ...reverted
          .filter((r) => r.docId === docId)
          .map(({ start, end, lines: words }) => ({ start, end, words, why: "You removed the change here. Add it again to change it." })),
        ...stored.map(([start, end]) => ({ start, end, why: "Other unsent words of yours are kept here. Open or discard them first." })),
      ],
    };
  };
  const searchThroughout = (query: Query): ThroughoutRow[] => set.documents.flatMap((d) => findThroughout(searched(d.id), query));
  const BLANK_FIRST = "Finish or cancel the blank first.";
  let throughout = $state(false);
  let throughoutBtn: HTMLButtonElement | undefined = $state();
  /** The last replacement, with what stood before it: Undo is there while nothing has been changed since. */
  let replaced = $state.raw<{
    note: string;
    before: { passages: Passage[]; included: typeof included; removed: typeof removed };
    after: Passage[];
    ticks: typeof included;
    made: Array<[Passage, Passage[]]>;
    keys: Array<[Passage, string]>;
  } | null>(null);
  const canUnreplace = $derived(!!replaced && passages === replaced.after && included === replaced.ticks);
  /**
   * Makes the ticked rows of `found` changes of this draft: in the wording of an open box, else in a box on the whole paragraph or the
   * heading. False when what was searched reads differently now, so the list has to be read again.
   */
  const replaceThroughout = (query: Query, found: readonly ThroughoutRow[], ticked: ReadonlySet<string>): boolean => {
    if (frozen || busy || elsewhere || card || !query.to.trim() || fillProblem(query.to)) return true;
    if (!sameRows(searchThroughout(query), found)) return false;
    const rows = found.filter((r) => !r.why && ticked.has(r.id));
    if (!rows.length) return true;
    settleMeta();
    const before = { passages, included, removed };
    const keys = passages.flatMap((p): Array<[Passage, string]> => {
      const key = keyIn(p);
      return key ? [[p, key]] : [];
    });
    const touchedKeys = new Set<number>();
    let next = passages.map((p) => {
      const mine = rows.filter((r) => r.box?.key === p.key);
      if (!mine.length) return p;
      touchedKeys.add(p.key);
      const of = (field: "text" | "heading") => mine.filter((r) => r.box!.field === field);
      const words = p.kind === "section" ? (p.text ?? "") : shown(p);
      return {
        ...p,
        ...(of("text").length > 0 && { ...begun(p), text: replaceRows(words.split("\n"), of("text"), query).join("\n") }),
        ...(of("heading").length > 0 && { heading: replaceRows([p.heading], of("heading"), query)[0]! }),
      };
    });
    const made: Array<[Passage, Passage[]]> = [];
    const gone: Passage[] = [];
    const carriedKeys: Array<[Passage, string]> = [];
    for (const { id: docId } of set.documents) {
      const outside = rows.filter((r) => r.open && r.doc === docId);
      if (!outside.length) continue;
      const lines = replaceRows(workingLines(docId), outside, query);
      const sha = set.documents.find((d) => d.id === docId)?.base.sha;
      const spanOf = (p: Passage) => {
        const [start, end] = p.kind === "section" ? [p.seed.start, p.seed.end] : fspan(p);
        return { docId, start, end };
      };
      for (const { start, end, rename } of new Map(outside.map((r) => [r.open!.start, r.open!])).values()) {
        const at: Seed = { docId, start, end };
        // A box open on part of the paragraph is widened to the whole of it, with the words it holds.
        const olds = next.filter((p) => p.kind === "wording" && p.seed.docId === docId && touches(spanOf(p), at));
        const wide = widened(
          lines,
          olds.map((p) => ({ ...spanOf(p), text: p.text !== null || !sameWording(shown(p), currentOf(p)) ? shown(p) : null })),
          at,
        );
        const over = [...new Set(olds.flatMap((p) => [...(p.seed.over ?? []), ...(p.seed.text === undefined ? [] : [p.seed.text])]))];
        const seed: Seed = {
          docId,
          start: wide.start,
          end: wide.end,
          ...(sha && { baseSha: sha }),
          ...(rename && !olds.length && { rename }),
          ...(over.length && { over }),
        };
        const box: Passage = {
          ...makePassage(seed, null),
          text: wide.text ?? wordingOf(lines, wide.start, wide.end),
          span: [wide.start, wide.end],
          filed: olds.flatMap((p) => p.filed),
        };
        if (olds.length) included = { ...included, [box.key]: Object.assign({}, ...olds.map((p) => included[p.key])) };
        // An unanswered Propose of one of them may have landed: its key goes on with the wider passage (SPEC §7).
        const key = [...keys, ...carriedKeys].find(([p]) => olds.some((o) => o.key === p.key))?.[1];
        if (key) carriedKeys.push([box, key]);
        gone.push(...olds);
        made.push([box, olds]);
        next = olds.length ? next.flatMap((p) => (p === olds[0] ? [box] : olds.includes(p) ? [] : [p])) : [...next, box];
      }
    }
    removed = null;
    passages = next;
    const now = passages.filter((p) => touchedKeys.has(p.key) || made.some(([box]) => box.key === p.key));
    const kept = now.map(persist).every(Boolean);
    // The narrower boxes' words are cleared only once the wider ones are stored.
    if (kept) gone.filter((o) => !now.some((p) => p.draft === o.draft)).forEach(forgetOwn);
    else outgrown.push(...gone);
    cursor = null;
    for (const [box, key] of carriedKeys) {
      sentKeys.add(key);
      setKey(box, key);
    }
    const places = new Set(rows.map((r) => `${r.doc}:${r.box?.key ?? ""}:${r.open?.start ?? ""}`)).size;
    replaced = {
      note:
        `Replaced ${rows.length} ${rows.length === 1 ? "time" : "times"} in ${places} ${places === 1 ? "passage" : "passages"}.` +
        (kept ? "" : " This browser has no room to keep them all: a reload would lose some."),
      before,
      after: passages,
      ticks: included,
      made,
      keys,
    };
    throughout = false;
    addedNote = "";
    void tick().then(() => focusId(`${uid}-unreplace`));
    return true;
  };
  const unreplace = () => {
    if (!replaced || !canUnreplace || busy || frozen || elsewhere || card) return;
    const { before, made, keys } = replaced;
    const changed = before.passages.filter((p) => passages.find((x) => x.key === p.key) !== p);
    // A Propose sent since the replacement, and not answered, stored its key on these: it goes back with the words.
    const had = new Set(keys.map(([, key]) => key));
    const sent = [...made.map(([box]) => box), ...passages].map(keyIn).find((key) => key && !had.has(key));
    const boxes = made.map(([box]) => box);
    ({ passages, included, removed } = before);
    const stored = changed.map(persist).every(Boolean);
    if (stored) boxes.filter((b) => !passages.some((p) => p.draft === b.draft)).forEach(forgetOwn);
    else outgrown.push(...boxes);
    outgrown = outgrown.filter((o) => !passages.some((p) => p.draft === o.draft));
    for (const p of passages) {
      const key = sent ?? keys.find(([x]) => x.key === p.key)?.[1];
      if (!key) continue;
      sentKeys.add(key);
      setKey(p, key);
    }
    cursor = null;
    replaced = null;
    addedNote = stored ? "" : "This browser has no room to keep them all: a reload would lose some.";
    void tick().then(() => throughoutBtn?.focus());
  };
  /** A place found with nothing to put there: the box that holds it, else the passage is added as Add another change adds it. */
  const openFound = (row: ThroughoutRow) => {
    if (frozen || busy || elsewhere) return;
    if (row.box) {
      const p = passages.find((x) => x.key === row.box!.key);
      if (p) focusId(`${uid}-p${p.key}${p.kind === "section" ? `-${row.box.field}` : ""}`);
      return;
    }
    const sha = set.documents.find((d) => d.id === row.doc)?.base.sha;
    if (row.open) void addPassage({ docId: row.doc, ...row.open, ...(sha && { baseSha: sha }) });
  };

  /** The id a suggestion goes under from here, so one sent again after a lost answer is the same one. */
  let sentIdea = crypto.randomUUID();
  /** What the last suggestion sent from here left out, while the editor stays open on it. */
  let leftOut = $state<string[] | null>(null);
  /** The amendment this edit was opened to take in, while it is still ticked. */
  const accepting = $derived(
    mode === "edit" && proposal && open.sources?.ids.length === 1 && sources.ids.includes(open.sources.ids[0]!)
      ? set.proposals.find((x) => x.id === open.sources!.ids[0] && x.parentId === proposal.id)
      : undefined,
  );
  /** Said on the page an edit was opened from: the sheet is gone, and what changed may be out of sight. */
  const say = (text: string) => {
    const at = route.get();
    justFiled.set({ hash: hashFor(at.kind === "proposal" ? { kind: "proposal", set: at.set, id: at.id } : at), text });
  };
  const saySaved = () => {
    const [id, taken] = [
      proposal!.id,
      accepting && $snapshot?.sets.find((x) => x.id === set.id)?.proposals.find((x) => x.id === accepting.id),
    ];
    say(
      taken?.behind?.result === "empty"
        ? `Saved. #${taken.id}’s wording is now in #${id}.`
        : route.get().kind === "proposal"
          ? "Saved."
          : `Saved #${id}.`,
    );
  };

  /** Close the sheet, then go to the proposal just made. Read before closing: closing unmounts this editor and its props. */
  const finish = (goTo?: string) => {
    onClose();
    if (goTo) window.location.hash = goTo;
  };

  /** `retried`: this press has been sent once, and only the ground under a title or a reason had moved. */
  const save = async (retried = false): Promise<void> => {
    // Who could read the site as the button was pressed: a read before the send must not change it unseen.
    const seen = $snapshot?.visibility;
    // The role can be read again while this is out: what was sent decides what follows.
    const suggesting = asIdea;
    error = null;
    leftOut = null;
    submitted = true;
    for (const p of passages) takeHeading(p.key);
    await tick();
    if (problems.length > 0) {
      if (problems.some((p) => p.id.includes("-blank-"))) blanksOpen = true;
      await tick();
      focusId(problems[0]!.id);
      return;
    }
    filedMeanwhile = [];
    busy = true;
    // Something new: say first that someone filed on the same sentence meanwhile. A try already sent is settled, not warned about.
    if (!proposal && !parent && !open.idea && !suggesting && !passages.some(keyIn)) {
      const since = sessionEpoch();
      // A failed read is no news: the send says what is wrong.
      await readPassively().catch(() => {});
      await tick();
      busy = false;
      if (!editorAlive || sessionEpoch() !== since) return;
      const read = $snapshot?.sets.find((x) => x.id === set.id);
      if (read) filedMeanwhile = [...new Set(docs.flatMap((d) => filedOnSince(read, d.id, editsOf(workingLines(d.id), d.built), known)))];
      // The read may have changed what can be filed here; why is said above, possibly out of sight.
      if (filedMeanwhile.length || cannotFile) return void tick().then(() => heldReason?.scrollIntoView({ block: "nearest" }));
      busy = true;
    }
    // Placed on a newer text while a title or a reason was typed: read once more what it is saved on.
    if (mode === "edit" && moved && !restsOnText) await readPassively().catch(() => {});
    let retry = false;
    const drafts = passages; // the drafts this save submits, whatever the snapshot does to the keys later
    // A new proposal or an amendment that leaves a change out keeps the editor open on the same passage (D11); an edit always closes.
    // Both are read here, from the screen the person saw, before the request: the refresh inside saveWrite can change what follows.
    const filing = reviewPassages.flatMap((r) =>
      r.changes.filter((c) => c.included).flatMap((c) => c.parts.map((part) => ({ passage: r.key, ...part }))),
    );
    const sectionsFiled = passages.filter((p) => p.kind === "section" && dirty(p));
    const stay = !proposal && reviewPassages.some((r) => r.changes.some((c) => !c.included && c.filedAs === undefined));
    // Preparation runs lazily, after the version check and before the one POST; its errors keep the draft and show as feedback.
    let submittedIdeaDraft: string | undefined;
    const request: WriteRequest = async (post) => {
      // The button is off while the text is stale, but a read can land between the click and here: never write over a revision never seen.
      if (stale) throw new Error("The text this was written on has changed. Your words are kept.");
      const edited = docs.filter((d) => d.changed).map((d) => ({ doc: d.id, text: d.seeded ?? buildFileText(working(d.id), d.built) }));
      const written = writtenSections(sections);
      // Only a blank whose `[[name]]` is still in a text is kept: one the person typed away is not sent.
      const texts = set.documents.map((d) => docs.find((x) => x.id === d.id)?.built.join("\n") ?? working(d.id));
      const metaBlanks = motionBlanks(blanks, texts);
      // An edit of only the title, the explanation or the blanks is a real change; a new proposal or an amendment must change text.
      const metaChanged =
        !!proposal &&
        (title.trim() !== proposal.title ||
          (!agreeing && JSON.stringify(written) !== JSON.stringify(proposal.body.map((s) => ({ heading: s.heading, text: s.text })))) ||
          (asksDepends && dependsOver !== null && depends.trim() !== (proposal.condition ?? "").trim()) ||
          JSON.stringify(metaBlanks) !==
            JSON.stringify(
              Object.fromEntries(Object.entries(proposal.blanks).map(([n, b]) => [n, { label: b.label, candidates: b.candidates }])),
            ));
      if (edited.length === 0 && !metaChanged && !open.idea) throw new Error("Nothing to save: the text is unchanged.");
      if (agreeing && edited.length === 0 && agreeNote.trim() && JSON.stringify(blanks) === openedBlanks)
        throw new Error("Only the title changes here, and a change of title keeps no note. Empty the note, or change the wording as well.");
      if (
        proposal &&
        live &&
        !open.idea &&
        mode === "edit" &&
        !rewording &&
        (moved || (live.behind && live.behind.result !== "conflict"))
      ) {
        // Nothing of the wording was touched here: none is sent, so it stays as it is stored, and so does everything else not typed here.
        const now = live!;
        const condition = asksDepends && dependsOver !== null ? depends.trim() || undefined : now.condition;
        const held = Object.fromEntries(Object.entries(now.blanks).map(([n, b]) => [n, { label: b.label, candidates: b.candidates }]));
        return post(`/api/proposal/${now.number}/edit`, {
          set: set.id,
          expectedVisibility: seen,
          expectedRev: now.revision,
          title: (titleTyped && title.trim()) || now.title,
          sections: written,
          ...(Object.keys(held).length > 0 && { blanks: held }),
          alternatives: now.alternatives,
          ...(condition !== undefined && { condition }),
        });
      }
      const behindTarget = proposal ? proposal.behind : parent?.behind;
      const behindId = proposal ? proposal.id : parent?.id;
      // Editing an amendment in conflict is how it is brought up to date: it is typed over its parent's current text.
      if (behindTarget?.result === "conflict" && !((mode === "edit" || agreeing) && retypable(proposal!))) {
        throw new Error(
          `#${behindId} no longer fits ${behindTarget.onto === "adopted" ? "the adopted text" : `#${behindTarget.onto}`}: update it first, then ${agreeing ? "record it" : proposal ? "edit" : "amend"}.`,
        );
      }
      // The Worker hashes a parent's stored text, not the rebased text on screen, so a change under a parent that is behind is always refused.
      const behindParent = blockingParent(proposal ? ownParent(set, proposal) : parent);
      if (behindParent)
        throw new Error(
          `#${behindParent.id} is on an earlier text. Its author, the chair or an admin must update it before ${agreeing ? "this can be recorded" : proposal ? "it can be edited" : "it can be amended"}.`,
        );
      const first = ordered[0];
      const fallback = first ? (first.kind === "section" ? sectionParts(first).heading : cutText(first.initial.split("\n")[0]!, 80)) : "";
      const firstFiled = ordered.find((p) => sectionsFiled.includes(p) || filing.some((change) => change.passage === p.key));
      const name =
        title.trim() ||
        (proposal
          ? proposal.title
          : autoNow() || (parent ? amendmentTitleFor(parent.id, firstFiled ?? first) : fallback || "Proposed change"));
      // An emptied line is sent as none. Where none was typed here, or none is asked for, the stored one is carried over.
      const condition = !asksDepends
        ? proposal?.condition
        : dependsOver !== null
          ? depends.trim() || undefined
          : liveTarget(proposal)?.condition;
      // The base and revision are the ones this person edited against, from the snapshot on screen: never read afresh at save time.
      if (proposal) {
        // The save writes back the competing versions this browser holds, so it names the revision they are of. Taken before anything is
        // awaited: a read landing meanwhile may bring wording nobody here has seen, which must be refused and not written over.
        const now = liveTarget(proposal);
        const held = now && stillWorded(now, openedRevision!) ? now : { revision: openedRevision, alternatives: proposal.alternatives };
        const { revision: expectedRev, alternatives } = held;
        const changes = await editChanges(set, proposal, edited);
        if (agreeing) {
          // The chair's record of what the committee agreed: wording, blanks and a title they changed; the explanation and the rest carry over (SPEC §5).
          return post(`/api/proposal/${proposal.number}/agree`, {
            set: set.id,
            expectedVisibility: seen,
            expectedRev: openedRevision,
            changes,
            // What the chair saw is what is recorded; an automatic one stays automatic, as it is the one the wording makes.
            title: title.trim(),
            ...(Object.keys(metaBlanks).length > 0 && { blanks: metaBlanks }),
            ...(agreeNote.trim() && { note: agreeNote.trim() }),
            date: agreeDate.trim() || new Date().toLocaleDateString("en-CA"), // never the Worker's UTC day
            ...(open.agree?.suggestion &&
              passages.some((p) => p.kind === "wording" && p.text !== null && p.text !== p.initial) && {
                suggestionId: open.agree.suggestion.suggestionId,
              }),
          });
        }
        if (open.idea) {
          submittedIdeaDraft = JSON.stringify({
            title: name,
            sections: written,
            blanks: metaBlanks,
            alternatives: proposal.alternatives,
            ...(condition !== undefined && { condition }),
            changes: changes.map(({ doc, baseSha, text }) => ({ docId: doc, baseSha, text })),
          });
        }
        return post(open.idea ? `/api/passage-ideas/${open.idea.ideaId}/edit` : `/api/proposal/${proposal.number}/edit`, {
          set: set.id,
          ...(!open.idea && { expectedVisibility: seen }),
          expectedRev,
          title: name,
          sections: written,
          ...(Object.keys(metaBlanks).length > 0 && { blanks: metaBlanks }),
          alternatives,
          ...(condition !== undefined && { condition }),
          changes,
        });
      }
      const held = parent ? undefined : await unanswered(drafts, "Propose");
      const changes = await newChanges(set, parent, edited, working);
      if (suggesting) {
        if (Object.keys(metaBlanks).length > 0 || condition !== undefined || competing)
          throw new Error(
            "Suggested wording cannot carry a blank, a Depends on line or a competing version. Take it out, then send it again.",
          );
        const at = (firstFiled ?? first)!.seed; // the first passage it changes, not one whose change was left out or sent before
        return post("/api/passage-ideas", {
          set: set.id,
          ideaId: sentIdea,
          title: name,
          // A new section stands between two lines: it is anchored to the one before it.
          anchor: {
            docId: at.docId,
            sha: set.documents.find((d) => d.id === at.docId)?.base.sha,
            ...(at.start < at.end ? { start: at.start, end: at.end } : { start: Math.max(0, at.start - 1), end: Math.max(1, at.start) }),
          },
          draft: { sections: written, changes },
        });
      }
      // A new proposal carries a key, so pressing again after a lost answer cannot file it twice.
      // The Worker refuses one on an amendment, a refiling or a suggestion offer (SPEC §7).
      const filingKey =
        parent || open.refiledFrom !== undefined || open.suggestionOffer ? undefined : (held ?? (fresh = crypto.randomUUID()));
      if (filingKey) {
        sentKeys.add(filingKey);
        for (const p of drafts) setKey(p, filingKey);
      }
      return post("/api/propose", {
        set: set.id,
        expectedVisibility: seen,
        ...(filingKey && { filingKey }),
        ...(parent && { parent: parent.number }),
        ...(open.refiledFrom !== undefined && { refiledFrom: open.refiledFrom }),
        ...(open.suggestionOffer && {
          suggestionOffer: {
            suggestionId: open.suggestionOffer.suggestionId,
            expectedRev: open.suggestionOffer.expectedRev,
            range: open.suggestionOffer.range,
          },
        }),
        title: name,
        sections: written,
        ...(Object.keys(metaBlanks).length > 0 && { blanks: metaBlanks }),
        ...(!parent && competing && { alternatives: [competing] }),
        ...(condition !== undefined && { condition }),
        changes,
      });
    };
    let goTo: string | undefined;
    let filedId: string | undefined;
    let fresh: string | undefined; // the filing key made for this try
    // This motion is filed: its changes are marked, and the next one starts empty over the same passage.
    const enterFiled = () => {
      if (filedId === undefined && !suggesting) return false;
      // "" for suggested wording, which has no number.
      const as = filedId ?? "";
      const left = reviewPassages.map((r) => ({
        key: r.key,
        changes: r.changes.filter((c) => !c.included && c.filedAs === undefined && c.spacing !== "none"),
      }));
      const rest = left.flatMap((r) => r.changes);
      const keeps = new Set(left.filter((r) => r.changes.length).map((r) => r.key));
      removed = null;
      // The new sections this proposal filed are done: gone from the editor, drafts included. The wording passages stay.
      for (const gone of sectionsFiled) forget(gone);
      passages = passages
        .filter((p) => !sectionsFiled.includes(p))
        .map((p) => ({
          ...p,
          filed: [
            ...p.filed,
            ...filing.filter((f) => f.passage === p.key).map((f) => ({ before: f.before, after: f.after, n: f.n, id: as })),
          ],
        }));
      if (filedId !== undefined) known.add(filedId);
      if (suggesting) sentIdea = crypto.randomUUID();
      // The key has been used: what is left of the draft would be a new proposal.
      sentKeys.clear();
      passages.forEach((p) => setKey(p));
      included = {};
      title = "";
      titleTyped = false;
      depends = "";
      dependsOver = null;
      sections = sections.map((x) => ({ ...x, text: "" }));
      passages.forEach(persist);
      // A passage with nothing left to send is no longer unsent; one with a change left out keeps its draft.
      if (suggesting) for (const p of passages) if (!keeps.has(p.key)) forgetOwn(p);
      // A blank only the filed change used is not carried into the next motion.
      const texts = docs.map((d) => d.built.join("\n"));
      blanks = blanks.filter((b) => texts.some((t) => t.includes(`[[${b.name}]]`)));
      submitted = false;
      error = null;
      if (filedId === undefined)
        leftOut = rest.map((c) => cutText((c.after.trim() || c.before.trim() || "a paragraph break").replace(/\s+/g, " "), 60));
      else {
        filedNote = { id: filedId, href: hashFor({ kind: "proposal", set: set.id, id: filedId }) };
        toaster?.show(`Filed as #${filedId}.`);
      }
      return true;
    };
    const epoch = sessionEpoch();
    const sentRev = liveTarget(proposal)?.revision;
    const sentLine = recordLine;
    try {
      const out = await saveWrite(
        request,
        (data) => {
          // Before the refresh can change the snapshot: stop persisting and drop only these drafts (not when the editor stays: the
          // wording left out of this proposal is still the person's).
          if (!stay) {
            accepted = true;
            drafts.forEach(forgetOwn);
            forgetRemovals();
          }
          const saved = typeof data["id"] === "string" ? data["id"] : undefined;
          // Suggested wording is not a proposal, so it has no number to show.
          filedId = suggesting ? undefined : saved;
          if (proposal && !open.idea && typeof data["revision"] === "number")
            void markOwnActivity(set.id, proposal.number, "wording", data["revision"]);
          if (parent && typeof data["number"] === "number") void markOwnActivity(set.id, parent.number, "amendments", data["number"]);
          goTo = !proposal && saved && !suggesting ? hashFor({ kind: "proposal", set: set.id, id: saved }) : undefined;
          if (goTo && !stay) justFiled.set({ hash: goTo });
        },
        open.idea
          ? async () => {
              const fresh = await open.idea?.read();
              const saved = fresh?.idea?.revisions.find((revision) => revision.revision === (openedRevision ?? 0) + 1);
              if (!accepted && saved && submittedIdeaDraft && savedAsSent(saved.draft, submittedIdeaDraft, proposal?.title ?? "")) {
                accepted = true;
                drafts.forEach(forgetOwn);
                forgetRemovals();
                after = {};
              }
            }
          : undefined,
      );
      // Nothing was filed, so the key made for this try is dropped; one from an unanswered try is kept. So is one whose sign-in
      // changed on the way: that send may have landed.
      if (fresh && (out.kind === "refused" || (out.kind === "preflight-failed" && sessionEpoch() === epoch))) {
        sentKeys.delete(fresh);
        for (const p of drafts) if (keyIn(p) === fresh) setKey(p);
      }
      switch (out.kind) {
        case "preflight-failed":
          error = out.message;
          break;
        case "refused":
          if (out.refusal.error === "signed-out") session.set(null);
          // The record moved under the editor: read it before Save is live again, so the fields lock and the notice says why.
          if (["locked", "amendment-pending"].includes(out.refusal.error))
            await refreshSnapshot().catch(() => (refusedLocked = out.refusal.error === "locked"));
          else if (["stale-revision", "stale-base"].includes(out.refusal.error)) {
            await refreshSnapshot().catch(() => {});
            // Only the ground under a title or a reason had moved: it goes once more, on the proposal as it now stands.
            if (mode === "edit" && !retried && !restsOnText && liveTarget(proposal)?.revision !== sentRev) {
              retry = true;
              break;
            }
          }
          // The role is read again before anything is said: what the person is now decides what the words can become.
          else if (out.refusal.error === "forbidden") await loadSession().catch(() => {});
          // An earlier try with no answer did land, with other words: these go as a suggestion of their own.
          else if (suggesting && out.refusal.error === "conflict") {
            sentIdea = crypto.randomUUID();
            await refreshSnapshot().catch(() => {});
            error =
              "An earlier try was sent after all, with the words it had then: its card is beside the passage. Press Suggest again to send these as well.";
            break;
          }
          // The lock notice says the same sentence: one copy.
          error =
            (locked && out.refusal.error === "locked") || stale || (lowered && out.refusal.error === "forbidden")
              ? null
              : out.refusal.error === "stale-revision" && proposal && !stale && liveTarget(proposal)?.revision !== sentRev
                ? recordLine === sentLine
                  ? relatedMeanwhile(proposal.id)
                  : `#${proposal.id} changed while you were typing. Your words are kept: send them again.`
                : `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
          break;
        case "uncertain":
          recoveryNote = true;
          error = "The result could not be confirmed. Check the record before trying again.";
          break;
        case "saved-refresh-failed":
          if (!(stay && enterFiled())) after = { goTo };
          recoveryNote = true;
          error = "Saved, but the page could not refresh.";
          break;
        case "saved":
          if (mode === "edit" && !open.idea) saySaved();
          if (stay && enterFiled()) break;
          if (suggesting) say("Sent to the chair.");
          finish(goTo);
          break;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "Save failed.";
    } finally {
      busy = false;
    }
    if (retry) return save(true);
  };

  /** Read the record again, never write: after an unknown result the person looks for their change; after a saved one the sheet closes. */
  const checkRecord = async () => {
    busy = true;
    try {
      await checkWriteRecord();
      if ($writeRecovery !== null) {
        error = "The record could not be read yet. Try again.";
        return;
      }
      error = null;
      if (after) finish(after.goTo);
      else {
        await tick();
        saveBtn?.focus();
      }
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };

  /** The heading of the one whole section this new proposal strikes, number and title, for the form's own title. */
  const struckHeading = $derived.by(() => {
    const seed = passages.length === 1 ? passages[0]!.seed : undefined;
    return seed?.strike
      ? adoptedLines(seed.docId)
          [seed.start]?.replace(/^#+\s*/, "")
          .trim()
      : undefined;
  });
  const heading = $derived(
    agreeing
      ? `${canRecord ? "Record agreed wording" : "Try out a wording"} · #${proposal?.id}`
      : open.idea
        ? "Write the wording"
        : proposal
          ? accepting
            ? `Accept #${accepting.id} into #${proposal.id}`
            : `Edit #${proposal.id}`
          : parent
            ? `Amend #${parent.id}`
            : struckHeading
              ? `Strike ${struckHeading}`
              : "Propose a change",
  );
  // In place the app around the editor is not inert as it is under the sheet: start in the wording, and a link out asks first, as Cancel does.
  onMount(() => {
    const asked = open.passages[0];
    const first = open.carried ? passages[0] : (inPlace && asked && passages.find((p) => touches(p.seed, asked))) || ordered[0];
    if (open.carried) {
      // The words are kept under this text now, and what they were typed over is what the box started from.
      passages = passages.map((p) => (p.text === null || p.kind === "section" ? p : { ...p, from: views.get(p.key)?.wording ?? p.from }));
      for (const p of passages) {
        persist(p);
        const key = open.carried.drafts.get(p.seed)?.filingKey;
        if (key) setKey(p, key);
      }
      void tick().then(() => first && focusId(`${uid}-p${first.key}${first.kind === "section" ? "-heading" : ""}`));
    } else if (motions || motionsInvalid) void tick().then(() => document.getElementById(uid + "-motions-heading")?.focus());
    else if (inPlace || mode === "new" || open.passages.some((p) => p.highlight))
      void tick().then(() => {
        if (!focusHighlight() && (inPlace || mode === "new") && first)
          focusId(`${uid}-p${first.key}${first.kind === "section" ? "-heading" : ""}`);
      });
    if (!inPlace) return;
    const unregister = guardTraversal(allowClose);
    // Bubble phase: a link whose own handler already stopped navigation (Skip to content) is not a way out; a modified click opens another tab.
    const guard = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.("a[href]");
      // "Read #X" after a held Propose is not a way out that drops anything: the typed wording stays stored.
      if (link && !link.hasAttribute("data-keeps-draft") && !link.getAttribute("href")!.startsWith(`#${uid}`) && !allowClose())
        e.preventDefault();
    };
    document.addEventListener("click", guard);
    return () => {
      unregister();
      document.removeEventListener("click", guard);
    };
  });
  const saveLabel = $derived(
    agreeing
      ? "Record as agreed wording"
      : open.idea
        ? "Save wording"
        : proposal
          ? accepting
            ? `Accept #${accepting.id}`
            : `Save edit`
          : asIdea
            ? "Suggest"
            : parent
              ? `Amend #${parent.id}`
              : "Propose",
  );
  // A new proposal with a required reason still empty asks once before filing (SPEC §9); edits only hint.
  const askReasons = $derived(!proposal && !parent && !open.idea && !asIdea && !agreeing && missingFields.length > 0);
  let reasonsAsked = $state(false);
  const showReasonsAsk = $derived(askReasons && reasonsAsked);
  const cannotFile = $derived(
    busy ||
      blocked ||
      locked ||
      after !== null ||
      (!proposal && !parent && !title.trim()) ||
      !mayWrite ||
      elsewhere ||
      stale ||
      motionOwnerChanged ||
      !!warnThird ||
      overlaps.length > 0,
  );
  const firstEmptyReason = () => focusId(`${uid}-section-${sections.findIndex((x) => isRequired(x.heading) && !x.text.trim())}`);
</script>

<!-- Another tab may send the words in a draft this editor still holds, then clear it (SPEC §7). -->
<svelte:window
  onstorage={onStorage}
  onpointerdowncapture={() => (pressed = true)}
  onpointerupcapture={() => (pressed = false)}
  onpointercancelcapture={() => (pressed = false)}
/>

{#snippet footer()}
  {#if motions || motionsInvalid}
    <div class="editor-footer">
      {#if motions && !motionOwnerChanged}
        <p role="status">
          {motions.length - remainingMotions} filed · {remainingMotions} remaining.
          {motionStatus}
        </p>
      {/if}
      <div class="editor-actions">
        <button
          type="button"
          class="btn is-plain"
          bind:this={motionCloseButton}
          disabled={busy}
          onclick={() => {
            if (allowClose()) sheetOpen = false;
          }}
        >
          {motions && !remainingMotions && !motionRecovery ? "Done" : "Close"}
        </button>
        {#if motions && !busy && !motionRecovery && !motionStale && !elsewhere && $session?.activityOwner === draftOwner && !motions.some((row) => row.filed || row.pendingHash)}
          <button type="button" class="btn is-plain" onclick={returnToPassage}>Return to passage</button>
        {/if}
        {#if motions && motionRecovery && !motionOwnerChanged}
          <button
            type="button"
            class="btn is-primary"
            bind:this={motionButton}
            disabled={busy || elsewhere || !$session || $session.activityOwner !== draftOwner}
            onclick={checkMotionRecord}
          >
            {pendingMotion ? "Check the record" : "Retry refresh"}
          </button>
        {:else if motions && remainingMotions && !motionOwnerChanged}
          <button
            type="button"
            class="btn is-primary"
            bind:this={motionButton}
            disabled={busy || motionStale || !!motionParentBehind || !mayWrite || elsewhere || !!warnThird}
            onclick={submitMotions}
          >
            {remainingMotions < motions.length
              ? "File remaining"
              : remainingMotions === 1
                ? "File proposal"
                : "File " + remainingMotions + " proposals"}
          </button>
        {/if}
      </div>
    </div>
  {:else}
    <div class="editor-footer">
      <p class="help">
        {agreeing
          ? canRecord
            ? "Agreed wording is part of the permanent record."
            : ""
          : open.idea || asIdea
            ? "Only people on the committee can see this."
            : ""}{#if !agreeing && !open.idea && !asIdea}{@render filingNotice()}{:else if agreeing && canRecord && $snapshot?.visibility === "redacted"}
          Names are hidden on this site, but a name or email address you type here stays visible.{/if}
      </p>
      <!-- There from the start, so that what comes into it is announced. -->
      <div role="status">
        {#if rivals.length}<p class="notice">
            {agreeing ? "Recorded as agreed wording, this" : "This"} conflicts with {listed(rivals)}.
          </p>{/if}
        {#if voteChange}<p class="notice">{voteChange}</p>{/if}
        {#if untickedNote}<p class="help is-state">{untickedNote}</p>{/if}
      </div>
      <!-- Beside Save, not at the top of a long sheet: a refusal can arrive seconds after the click, and stays until dismissed or saved again. -->
      {#if stale && !agreeing}<div class="notice" role="alert" bind:this={heldReason}>
          <p>
            {movedWords}{#if !canUpdate && !busy}{" Copy your words, then close this and open it again."}{/if}
          </p>
          {#if canUpdate}<div class="toolbar">
              <button type="button" class="btn" onclick={() => void update()}>Update and keep my words</button>
            </div>{/if}
        </div>{/if}
      {#if dependsMoved}<p class="notice" role="alert">
          {recordLine ? `The Depends on line now reads “${recordLine}”.` : "The Depends on line has been taken away."} Saving puts yours in its
          place.
        </p>{/if}
      {#if lowered}<p class="notice" role="alert">
          {roleNow(role, asIdea ? "suggest" : "copy", open.idea ? undefined : (proposal ?? parent)?.id)}
        </p>
      {:else if motionOwnerChanged && $session && draftOwner}<p class="notice" role="alert">
          Somebody else is signed in now. Sign in with the account that typed these words to send them.
        </p>{/if}
      {#if error}<p class="notice" role="alert">
          <span>{error}</span>
          <button type="button" class="btn is-plain" onclick={() => (error = null)}>Dismiss</button>
        </p>{/if}
      {#if filedMeanwhile.length}<div class="notice" role="alert">
          <p>
            {listed(filedMeanwhile)}
            {filedMeanwhile.length === 1 ? "was" : "were"} filed on {passages.length > 1 ? "wording you are changing" : "this sentence"} while
            you were typing.
          </p>
          <div class="toolbar">
            <button
              type="button"
              class="btn"
              disabled={cannotFile}
              onclick={() => {
                filedMeanwhile.forEach((id) => known.add(id));
                void save();
              }}
            >
              Propose anyway
            </button>
            <a class="btn is-plain" href={hashFor({ kind: "proposal", set: set.id, id: filedMeanwhile[0]! })} data-keeps-draft>
              Read #{filedMeanwhile[0]}
            </a>
          </div>
        </div>{/if}
      {#if showReasonsAsk}<p class="notice" role="alert">
          <span>
            No reasons given yet. Add {missingNames} before the report is published. Until then the whole committee sees this proposal.
          </span>
          <button type="button" class="btn is-plain" onclick={firstEmptyReason}>Add reasons</button>
          <button
            type="button"
            class="btn is-plain"
            disabled={cannotFile}
            onclick={() => {
              reasonsAsked = false; // the notice goes at once, so a second click cannot file twice
              void save();
            }}
          >
            File anyway
          </button>
        </p>{/if}
      <div class="editor-actions">
        <button
          class="btn is-plain"
          type="button"
          onclick={() => {
            if (allowClose()) sheetOpen = false;
          }}
        >
          {agreeing && !canRecord ? "Done" : "Cancel"}
        </button>
        {#if !agreeing || canRecord}<button
            class="btn is-primary"
            type="button"
            bind:this={saveBtn}
            disabled={cannotFile || showReasonsAsk}
            onclick={() => {
              if (!askReasons) return void save();
              reasonsAsked = true;
              firstEmptyReason();
            }}
          >
            {saveLabel}
          </button>{/if}
      </div>
    </div>
  {/if}
{/snippet}

{#snippet filingNotice()}
  Your name and this wording become part of the permanent record. {#if $snapshot?.visibility === "redacted"}
    Names are hidden on this site, but a name or email address you type here stays visible.
  {/if}
{/snippet}

{#snippet sectionField(s: Section, index: number)}
  {@const id = `${uid}-section-${index}`}
  {@const problem = problemFor(id)}
  <label class="field" for={id}>
    {fieldName(s.heading)}{#if !parent && !proposal?.parentId && isRequired(s.heading)}
      <span class="help is-state" aria-hidden="true">required for publication</span>{/if}
    <textarea
      {id}
      value={s.text}
      readonly={elsewhere || busy || locked}
      aria-invalid={problem ? true : undefined}
      aria-describedby={problem ? `${id}-error` : undefined}
      oninput={(e) => {
        const text = visible(e.currentTarget);
        sections = sections.map((x, i) => (i === index ? { ...x, text } : x));
        if (isRequired(s.heading)) reasonsAsked = false;
        if (passages[0]) persist(passages[0]);
      }}
      rows={3}></textarea>
    {#if problem}<span class="help is-state" id={`${id}-error`}>{problem.text}</span>{/if}
  </label>
{/snippet}

{#snippet notices()}
  <p role="status" class="visually-hidden">{pasteAnnounce}</p>
  {#if elsewhere}<p role="alert">
      This draft is open in another tab, so it is read-only here. Carry on there, or close it there and open it again here.
    </p>{/if}
  <!-- Stays in view while the form scrolls (ui.css): once the top was gone, nothing said which document this was, or where a new
       section goes. -->
  <p class="editor-context">
    {docIds.map(titleOf).join(", ")}{#each ordered.filter((x) => x.kind === "section" && x.seed.section === true) as x (x.key)}
      {@const after = placesOf(workingLines(x.seed.docId)).findLast((h) => h.line < x.seed.start)}
      {@const w = wordsOf(x.seed.docId)}
      {#if after}{DOT}new {x.seed.section === "article" ? w.top : w.sub}, after {after.text}{/if}{/each}{#if proposal?.parentId}{DOT}amends
      #{proposal.parentId}{/if}{#if proposal && proposal.alternatives.length > 0}{DOT}competing version of {proposal.alternatives
        .map((a) => `#${a}`)
        .join(", ")}{/if}
  </p>
  {#if warnThird}<p role="alert">
      The app supports two levels of amendment. Amend the proposal or the amendment this one amends instead, or ask the chair to record
      agreed wording.
    </p>{/if}
  {#if locked}<p role="status">{refusalText({ status: 409, error: "locked" })}</p>
  {:else if mode === "edit" && pendingBelow}<p role="status">
      The vote on #{pendingBelow.id}, an amendment to this wording, is open.
      {#if proposal?.behind && proposal.behind.result !== "rebased"}The text this was written on has also changed, so nothing can be saved
        here until the vote is decided.
      {:else}Until it is decided you can change the title and explanation, but not the wording or its blanks. To change those, choose Amend
        on the proposal’s page.
        {#if proposal?.behind}The text this was written on has also changed: choose Update to the current text there (it may be under More)
          before you save anything here.{/if}{/if}
    </p>
    <!-- Wording typed before the vote opened (a restored draft) cannot be typed back out of a locked field. -->
    <!-- Wording the editor itself opened with is not typed: putting it back would only open the same words again. -->
    {#if frozen && (passages.some((p) => p.text !== p.seed.text && dirty(p)) || reverted.length > 0 || JSON.stringify(blanks) !== openedBlanks)}<p>
        <button type="button" class="btn" disabled={busy} onclick={putWordingBack}>Put the wording back</button>
      </p>{/if}{/if}
  {#each misplaced as m, i (m.draft)}
    <div class="notice">
      <p>{m.note}</p>
      {#if m.words}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (long words scroll, by the keyboard too) -->
        <blockquote class="editor-quote editor-preview-pane" tabindex="0">{m.words}</blockquote>
      {/if}
      <button type="button" class="btn is-plain" id={`${uid}-kept-${i}`} disabled={elsewhere} onclick={() => discardKept(m)}>
        {m.words ? "Discard these words" : "Discard this note"}
      </button>
    </div>
  {/each}
  {#if (stale && agreeing) || (motions && motionStale)}<p role="alert">
      {agreeing
        ? "This item or its wording changed since you opened the preview. Close it and open it again."
        : "The target changed. The remaining proposals are kept for review."}
    </p>{/if}
  {#if agreeing && proposal}<p class="meta">
      Revision {openedRevision} · {isDecided(liveSet, proposal) ? "decided" : proposal.locked ? "vote open" : "draft"}
    </p>{/if}
  {#if !draftOwner}<p>This wording is not saved in this browser. Copy it before you sign in, reload or leave.</p>{/if}
  {#if !$session}<p>
      {#if !$notOnList}<button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button> to {agreeing
          ? "record or preview"
          : "save"}.{/if}{#if draftOwner}{" Your wording is kept."}{/if}
    </p>
  {:else if agreeing}
    {#if proposal && isDecided(liveSet, proposal)}<p class="help is-state">This item is decided, so this is a preview only.</p>
    {:else if recordHeld}<p class="help is-state" role="status">Preview only: {recordHeld}</p>
    {:else if !canRecord && isChair}<p class="help is-state">Preview only: agreed wording cannot be recorded on #{proposal?.id}.</p>
    {:else if !canRecord}<p class="help is-state">Preview only: the committee's chair records agreed wording.</p>{/if}
  {:else if !mayWrite && (!lowered || motions)}<p bind:this={heldReason}>Your role on this committee can comment but not propose.</p>{/if}
  {#if confirmDiscard}
    <p role="alert" class="toolbar">
      Discard what you typed? It will not be kept.
      <button
        type="button"
        class="btn"
        onclick={() => {
          discarded = true;
          confirmDiscard = false;
          sheetOpen = false;
        }}
      >
        Discard wording
      </button>
      <button type="button" class="btn is-plain" bind:this={keepBtn} onclick={() => (confirmDiscard = false)}>Keep editing</button>
    </p>
  {/if}
  {#if uncertain && !motions}<p>
      <button type="button" class="btn is-plain" bind:this={recoverBtn} disabled={busy} onclick={checkRecord}>Check the record</button> to
      see whether it was saved.{#if draftOwner}{" Your wording is kept."}{/if}
    </p>{/if}
  {#if refreshFailed && !motions}<p>
      <button type="button" class="btn is-plain" bind:this={recoverBtn} disabled={busy} onclick={checkRecord}>Retry refresh</button> to show what
      was saved.
    </p>{/if}
  {#if problems.length}
    <p role="alert">
      Before saving: {#each problems as item, i (`${item.id}|${item.text}`)}<a
          href={`#${item.id}`}
          onclick={(e) => {
            e.preventDefault();
            focusId(item.id);
          }}
        >
          {item.text}
        </a>{i < problems.length - 1 ? " " : ""}{/each}
    </p>
  {/if}
{/snippet}

{#snippet sourcesBlock()}
  {#if wordingPassages.length > 0}
    <CitationWarnings {set} warnings={combined.citations} />
    <!-- The review shows one quote per wording passage, so it names them only when there are several of those; a new section has no quote. -->
    <EditorSources
      {set}
      {offers}
      {sources}
      {alternatives}
      {updates}
      {gone}
      fresh={freshOffers(offers, knownOffers)}
      wordingFor={reviewWording}
      passageLabels={wordingPassages.map((p) => `Change ${ordered.indexOf(p) + 1}`)}
      onAccept={acceptUpdate}
      many={wordingPassages.length > 1}
      locked={frozen}
      fills={!agreeing && !passages.some(typedDirtyNow)}
      onChange={chooseSources}
    />
  {/if}
  {#if allConflicts.length > 0 && !agreeing}
    <div class="editor-conflicts" role="group" aria-label="Conflicts in the selected changes">
      <p role="status">{conflictStatus}</p>
      <ul>
        {#each allConflicts as x (`${x.p.key}|${x.c.key}`)}
          <li>
            <button type="button" class="btn is-plain" onclick={() => goToConflict(x.p, x.c)}>Go to {x.c.heading || "the conflict"}</button>
            <span class="meta">{conflictWords(x.c, x.state)}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  {#each overlaps as [a, b] (`${a}-${b}`)}
    {@const same = (key: number) => ordered.findIndex((x) => x.key === key) + 1}
    <p role="alert">
      <a
        href={`#${uid}-p${b}-remove`}
        onclick={(e) => {
          e.preventDefault();
          focusId(`${uid}-p${b}-remove`);
        }}
      >
        Changes {same(a)} and {same(b)} now cover the same wording. Remove one of them.
      </a>
    </p>
  {/each}
{/snippet}

{#snippet passagesBlock()}
  <!-- A document whose only change was just removed keeps its place while "Put it back" stands there. -->
  {@const blocks = set.documents.map((d) => d.id).filter((id) => docIds.includes(id) || removed?.passage.seed.docId === id)}
  {#each blocks as id (id)}
    {#if blocks.length > 1}<h3 class="label editor-doc">{titleOf(id)}</h3>{/if}
    {@const here = ordered.filter((p) => p.seed.docId === id)}
    {#each here as p, k (p.key)}
      {@const many = passages.length > 1}
      {@const n = ordered.indexOf(p)}
      {@const v = p.kind === "wording" ? views.get(p.key) : undefined}
      {@const over = v?.contributes ? chosenOver(p) : null}
      {@const theirs = parentsChange(p)}
      {@const standing = theirs !== undefined && untouched(p)}
      {@const back = standing ? theirs?.adopted : undefined}
      {#if k === removedAt(id)}{@render putBackLine()}{/if}
      <div class="editor-passage" role="group" aria-label={many ? `Change ${n + 1}` : "Change"}>
        {#if v}
          {#each locations(p, v).filter((loc) => loc.adopted !== loc.projected) as loc (`${loc.id}:${loc.line}`)}
            <p class="meta">
              <a href={hashFor({ kind: "proposal", set: set.id, id: loc.id })}>Proposal {loc.id}</a> ·
              <span>adopted {loc.adopted} → projected {loc.projected}</span>
            </p>
          {/each}
          {#each combined.numbering[id]?.diagnostics ?? [] as issue, i (i)}
            <p class="notice">{issue.message}{issue.owners.length ? ` (${issue.owners.map((owner) => "#" + owner).join(", ")})` : ""}</p>
          {/each}
        {/if}
        {#if v && v.current && !inPlace}
          <!-- Folded: the field below starts as the same words, and an open grey copy above it was taken for the place to type. -->
          <details class="editor-selected">
            <summary>
              {many ? `Change ${n + 1}: compare` : "Compare"} with {against ? `the wording of #${against.id}` : "the wording now"}
            </summary>
            <blockquote class="editor-quote">{v.current.split("\n").map(plainLine).join("\n")}</blockquote>
          </details>
        {/if}
        {#if struckOf(p)}
          {@const adopted = adoptedLines(p.seed.docId)}
          <div class="editor-selected">
            <p class="meta">Struck</p>
            <Redline
              base={adopted}
              structure={set.config.documents.find((c) => c.id === p.seed.docId)?.structure}
              segments={removalOf(p)}
              mode="redline"
              blanks={{}}
              picks={{}}
              onPick={() => {}}
              titles={proposal ? { [proposal.id]: proposal.title } : {}}
              visibleRanges={editorPreviewContext(adopted, struckOf(p)!).section}
            />
          </div>
        {:else if v && against && !behind}
          <!-- What the target's wording started from: the adopted text over the lines this passage covers. -->
          <details class="editor-selected editor-adopted">
            <summary>
              {many ? `Change ${n + 1}: compare` : "Compare"} with adopted wording
            </summary>
            {#if v.span[0] === v.span[1]}
              <p class="meta">Nothing here in the adopted text: this change adds new text.</p>
            {:else}
              <blockquote class="editor-quote">
                {wordingOf(adoptedLines(p.seed.docId), v.span[0], v.span[1]).split("\n").map(plainLine).join("\n")}
              </blockquote>
            {/if}
          </details>
        {/if}
        {#if open.carried?.clash.has(p.seed)}<p class="notice">
            {p.kind === "section"
              ? "The text around this place was changed as well. Check where your new section stands before you save."
              : "The wording here was changed as well. Your words are in the box: compare them before you save."}
          </p>{/if}
        {#if over}
          {#if over.sources}<details class="editor-selected" open>
              <summary>Selected changes</summary>
              {@render overRedline(p, over.sources, over.range)}
            </details>{/if}
        {:else if v?.contributes}
          {#snippet actions(s: Conflict)}
            {@const c = conflictOf(p, s)}
            {#if c}
              <fieldset class="editor-choice">
                <legend>Wording for this passage</legend>
                {#each c.sides as side (side.id)}
                  <label>
                    <input
                      type="radio"
                      id={`${uid}-p${p.key}-c${c.base[0]}-${side.id}`}
                      name={`${uid}-p${p.key}-${c.key}`}
                      checked={c.choice === side.id}
                      disabled={frozen}
                      onchange={() => (choices = { ...choices, [c.key]: side.id })}
                    />
                    Use #{side.id}’s wording{side.current ? " (current wording)" : ""}
                  </label>
                {/each}
                {#if !c.sides.some((side) => side.current)}
                  <label>
                    <input
                      type="radio"
                      name={`${uid}-p${p.key}-${c.key}`}
                      checked={c.choice === "current"}
                      disabled={frozen}
                      onchange={() => (choices = { ...choices, [c.key]: "current" })}
                    /> Keep the current wording
                  </label>
                {/if}
              </fieldset>
            {/if}
          {/snippet}
          <details class="editor-selected" open>
            <summary>Selected changes</summary>
            <Redline
              base={adoptedLines(p.seed.docId)}
              segments={v.displaySegments ?? v.segments}
              mode="redline"
              {titles}
              scopedBlanks={blankDefs}
              scopedPicks={sources.blanks}
              onScopedPick={pick}
              visibleRanges={[v.visible]}
              omitId={against?.id}
              conflictLabel={labelFor(p)}
              conflictActions={agreeing ? undefined : actions}
            />
            {#each v.soft as soft (soft.a + soft.b)}
              {@const swapped = !!sources.order && sources.order.includes(soft.a) && sources.order.includes(soft.b)}
              <p class="meta">
                {softText(docTitle(set, p.seed.docId), soft.a, soft.b)}
                {#if isSwappable(set, p.seed.docId, mergeIds, soft, combined.perDoc[p.seed.docId]!.segments)}
                  <button
                    type="button"
                    class="btn is-plain"
                    disabled={frozen}
                    onclick={() => (sources = { ...sources, order: swapped ? undefined : [soft.a, soft.b] })}
                  >
                    {swapped ? "Restore order" : "Swap order"}
                  </button>
                {/if}
              </p>
            {/each}
          </details>
        {/if}
        {#if renaming(p)}
          {@const prefix = renaming(p)!}
          {@const hp = problemFor(`${uid}-p${p.key}`)}
          <label class="field" for={`${uid}-p${p.key}`}>
            New name for {prefix
              .replace(/^#+/, "")
              .replace(/[\s.:–—-]+$/, "")
              .trim() || "this heading"}
            <input
              id={`${uid}-p${p.key}`}
              value={shown(p).slice(prefix.length)}
              readonly={elsewhere || busy || frozen}
              aria-required="true"
              aria-invalid={hp ? true : undefined}
              aria-describedby={hp ? `${uid}-p${p.key}-error` : undefined}
              onfocus={() => (typing = p.key)}
              oninput={(e) => change(p.key, { text: prefix + visible(e.currentTarget) })}
            />
            {#if hp}<span class="help is-state" id={`${uid}-p${p.key}-error`}>{hp.text}</span>{/if}
          </label>
        {:else if p.kind === "section"}
          {@const hp = problemFor(`${uid}-p${p.key}-heading`)}
          {@const tp = problemFor(`${uid}-p${p.key}-text`)}
          {@const w = wordsOf(p.seed.docId)}
          {@const noun = capitalize(p.seed.section === "article" ? w.top : w.sub)}
          <label class="field" for={`${uid}-p${p.key}-heading`}>
            {noun} heading <span class="help is-state" aria-hidden="true">required</span>
            <input
              class="is-heading"
              id={`${uid}-p${p.key}-heading`}
              aria-required="true"
              value={p.heading}
              readonly={busy || frozen}
              aria-invalid={hp ? true : undefined}
              aria-describedby={hp ? `${uid}-p${p.key}-heading-error` : undefined}
              oninput={(e) => change(p.key, { heading: visible(e.currentTarget) })}
            />
            {#if hp}<span class="help is-state" id={`${uid}-p${p.key}-heading-error`}>{hp.text}</span>{/if}
          </label>
          <label class="field" for={`${uid}-p${p.key}-text`}>
            {noun} wording <span class="help is-state" aria-hidden="true">required</span>
            <textarea
              id={`${uid}-p${p.key}-text`}
              class="is-rule"
              use:track={p.key}
              value={p.text ?? ""}
              readonly={elsewhere || busy || frozen || card?.passage === p.key}
              onpaste={pasted}
              aria-required="true"
              aria-invalid={tp ? true : undefined}
              aria-describedby={tp ? `${uid}-p${p.key}-text-error` : undefined}
              oninput={(e) => change(p.key, { text: visible(e.currentTarget) })}
              onblur={(e) => {
                // Only the window lost focus: the person is still typing here.
                const box = e.currentTarget;
                if (document.activeElement !== box) afterPress(() => document.activeElement !== box && takeHeading(p.key));
              }}
              rows={4}></textarea>
            {#if tp}<span class="help is-state" id={`${uid}-p${p.key}-text-error`}>{tp.text}</span>{/if}
          </label>
          {#if pasteNote === `${uid}-p${p.key}-text`}<p class="help is-state">{PASTE_NOTE}</p>{/if}
        {:else}
          <label class="field" for={`${uid}-p${p.key}`}>
            {many ? `Your wording, change ${n + 1}` : "Your wording"}
            <textarea
              id={`${uid}-p${p.key}`}
              class="is-rule"
              title={p.seed.strike || (struckOf(p) && !currentOf(p)) ? "Leave it empty to remove the passage." : undefined}
              use:track={p.key}
              value={shown(p)}
              readonly={elsewhere || busy || frozen || card?.passage === p.key}
              onpaste={pasted}
              oninput={(e) => change(p.key, { text: visible(e.currentTarget) })}
              rows={4}></textarea>
          </label>
          {#if pasteNote === `${uid}-p${p.key}`}<p class="help is-state">{PASTE_NOTE}</p>{/if}
          {#if v && p.text !== null && p.from !== v.wording && !agreeing}
            <p role="status" class="help is-state">
              The selected changes now read differently here.
              <button type="button" class="btn is-plain" disabled={frozen} onclick={() => (confirmUse = p.key)}>
                Use the selected changes’ wording
              </button>
              <button type="button" class="btn is-plain" disabled={frozen} onclick={() => keepMine(p.key)}>Keep my wording</button>
            </p>
            {#if confirmUse === p.key}
              <p role="alert" class="toolbar">
                Replace what you typed with the selected changes’ wording? What you typed will not be kept.
                <button type="button" class="btn" disabled={frozen} onclick={() => useSelected(p.key)}>Replace my wording</button>
                <button
                  type="button"
                  class="btn is-plain"
                  onclick={() => {
                    confirmUse = null;
                    void tick().then(() => focusId(`${uid}-p${p.key}`));
                  }}
                >
                  Keep editing
                </button>
              </p>
            {/if}
          {/if}
          {#if over}
            {#if over.together}<section class="editor-compare" aria-labelledby={`${uid}-p${p.key}-compare`}>
                <span class="label" id={`${uid}-p${p.key}-compare`}>With selected proposals</span>
                <p class="meta">Changes from {credit({ contributors: over.from }, against?.id)}.</p>
                {@render overRedline(p, over.together, over.range)}
              </section>{/if}
          {:else if v?.contributes}
            {@const c = compare(p)}
            {#if c}
              <section class="editor-compare" aria-labelledby={`${uid}-p${p.key}-compare`}>
                <span class="label" id={`${uid}-p${p.key}-compare`}>With selected proposals</span>
                <p class="meta">Changes from {credit(c, against?.id)}.</p>
                <Redline
                  base={adoptedLines(p.seed.docId)}
                  segments={c.view.displaySegments ?? c.view.segments}
                  mode="redline"
                  {titles}
                  {named}
                  scopedBlanks={blankDefs}
                  scopedPicks={sources.blanks}
                  visibleRanges={[c.view.visible]}
                  omitId={against?.id}
                  conflictLabel={c.view === v ? labelFor(p) : () => "Still in conflict here"}
                />
                {#if c.open > 0}<p class="help is-state">
                    {agreeing
                      ? `${c.open} ${c.open === 1 ? "conflict" : "conflicts"} among the selected proposals here (comparison only).`
                      : `${c.open} ${c.open === 1 ? "conflict is" : "conflicts are"} still open here, so there is no clean wording yet. ${openAdvice(c, against?.id)}`}
                  </p>{/if}
              </section>
            {/if}
          {/if}
        {/if}
        <!-- In a row of its own words' width: as wide as the box, a click beside it removed the change. -->
        {#if many || back !== undefined}<div class="editor-actions">
            {#if many}<button
                class="btn is-plain"
                type="button"
                id={`${uid}-p${p.key}-remove`}
                title={standing ? "Closes this box. Your amendment then says nothing about the passage." : undefined}
                disabled={frozen}
                onclick={() => {
                  removePassage(p.key);
                }}
              >
                {standing ? `Leave ${theirs!.change} as ${theirs!.they ? "they are" : "it is"}` : "Remove this change"}
              </button>{/if}
            {#if back !== undefined}<button
                class="btn is-plain"
                type="button"
                title={back
                  ? `Fills the box with the adopted wording, so your amendment undoes ${theirs!.change} here.`
                  : `The adopted text has nothing here: this empties the box, so your amendment undoes ${theirs!.change} here.`}
                disabled={frozen || busy || elsewhere || card?.passage === p.key}
                onclick={() => putAdopted(p, back)}
              >
                Put the adopted words back
              </button>{/if}
          </div>{/if}
      </div>
    {/each}
    {#if here.length === removedAt(id)}{@render putBackLine()}{/if}
  {/each}
{/snippet}

{#snippet overRedline(p: Passage, segments: Segment[], range: [number, number])}
  <Redline
    base={workingLines(p.seed.docId)}
    structure={structureOf(p.seed.docId)}
    {segments}
    mode="redline"
    blanks={against?.blanks ?? {}}
    picks={{}}
    onPick={() => {}}
    {titles}
    {named}
    visibleRanges={[range]}
  />
{/snippet}

{#snippet putBackLine()}
  <p class="help is-state">
    <!-- Focus lands on the button, which reads this out. -->
    <span id={`${uid}-removed`}>
      {removed?.leaves ?? `Removed the change to ${removed?.label}.`}
    </span>
    <button
      type="button"
      class="btn is-plain"
      id={`${uid}-put-back`}
      aria-describedby={`${uid}-removed`}
      disabled={frozen || busy}
      onclick={putBack}
    >
      Put it back
    </button>
  </p>
{/snippet}

{#snippet restA()}
  <div role="status">
    {#if addedNote}<p class="help is-state">{addedNote}</p>{/if}
  </div>
  {#if replaced && canUnreplace}
    <p class="help is-state">
      <!-- Focus lands on the button, which reads this out. -->
      <span id={`${uid}-replaced`}>{replaced.note}</span>
      <button
        type="button"
        class="btn is-plain"
        id={`${uid}-unreplace`}
        aria-describedby={`${uid}-replaced`}
        title={card ? BLANK_FIRST : undefined}
        disabled={frozen || busy || elsewhere || !!card}
        onclick={unreplace}
      >
        Undo
      </button>
    </p>
  {/if}
  <div class="editor-actions">
    <button
      class="btn"
      type="button"
      bind:this={addBtn}
      aria-expanded={adding}
      aria-controls={`${uid}-add`}
      disabled={frozen}
      onclick={() => {
        adding = !adding;
        throughout = false;
      }}
    >
      Add another change
    </button>
    <button
      class="btn"
      type="button"
      title="Turn the selected words into a gap filled in later by choosing between options, such as an amount."
      disabled={passages.length === 0 || frozen}
      onclick={openCard}
    >
      Make a blank
    </button>
    <button
      class="btn is-plain"
      type="button"
      bind:this={throughoutBtn}
      aria-expanded={throughout}
      aria-controls={`${uid}-throughout`}
      title={card ? BLANK_FIRST : undefined}
      disabled={frozen || busy || elsewhere || !!card}
      onclick={() => {
        throughout = !throughout;
        adding = false;
      }}
    >
      Replace throughout
    </button>
  </div>
  {#if adding && !frozen}
    <div class="editor-card" id={`${uid}-add`} role="group" aria-label="Add another change">
      <Chooser
        {set}
        textOf={working}
        docId={ordered.at(-1)?.seed.docId}
        onChoose={addPassage}
        onCancel={() => {
          adding = false;
          void tick().then(() => addBtn?.focus());
        }}
      />
    </div>
  {/if}
  {#if throughout && !frozen && !elsewhere}
    <EditorThroughout
      id={`${uid}-throughout`}
      search={searchThroughout}
      {titleOf}
      manyDocs={set.documents.length > 1}
      {busy}
      onReplace={replaceThroughout}
      onOpen={openFound}
      onCancel={() => {
        throughout = false;
        void tick().then(() => throughoutBtn?.focus());
      }}
    />
  {/if}
  {#if card}
    <!-- Opening the card again starts a fresh draft, as it always did. -->
    {#key card}
      <EditorBlankCard
        id={uid}
        options={card.options}
        onInsert={confirmCard}
        onCancel={() => {
          const at = card?.passage;
          card = null;
          const t = passages.find((p) => p.key === at);
          void tick().then(() => t && focusId(`${uid}-p${t.key}${t.kind === "section" ? "-text" : ""}`));
        }}
      />
    {/key}
  {/if}
  <Toast bind:this={toaster} top silent />
  {#if leftOut}<p role="status">
      Sent to the chair. Not sent, and still here: {leftOut.map((w) => `“${w}”`).join(", ")}.
    </p>{/if}
  {#if filedNote}<p role="status">Filed as #{filedNote.id}. <a href={filedNote.href}>Go to #{filedNote.id}</a></p>{/if}
  <EditorReview target={targetSentence} passages={reviewPassages} canChoose={!proposal} noun={written} onToggle={toggleChange} />
  {#each cited as c (c.key)}
    <CitedElsewhere
      {set}
      rows={c.rows}
      docs={c.doc ? [c.doc] : []}
      of={ordered.length > 1 ? c.of : ""}
      onAdd={addCiting}
      {opens}
      disabled={frozen}
    />
  {/each}
  {#if canSplit && reviewPassages[0] && reviewPassages[0].changes.filter((c) => c.filedAs === undefined && c.spacing !== "none").length > 1}
    <button
      type="button"
      class="btn"
      title="Make one draft of the ticked changes and another of the rest."
      disabled={!splitReady || busy}
      onclick={prepareMotions}
    >
      Prepare separate proposals
    </button>
    {#if !splitReady}<p class="help is-state">
        {openConflicts.length
          ? "Settle the open conflicts first."
          : reviewPassages[0]?.changes.some((c) => c.included)
            ? "Untick the changes that belong in a second proposal."
            : "Leave at least one change ticked for the first proposal."}
      </p>{/if}
  {/if}
{/snippet}

{#snippet preview()}
  <div class="editor-preview">
    {#if behind && (behind.result === "conflict" || marked)}
      <p>
        {#if behind.result === "conflict"}This is the proposal’s earlier wording.{/if}
        {#if marked}Everything marked below would change {behind.onto === "adopted"
            ? "the adopted text"
            : `the wording of #${behind.onto}`}.{/if}
      </p>
    {/if}
    <span class="label">Preview of this {written}</span>
    <div class="editor-scope">
      {#if scoped}<button class="btn is-plain" type="button" aria-pressed={scope === "section"} onclick={() => changeScope("section")}>
          Show affected {previewWords.sub}
        </button>{/if}
      {#if scoped && widerArticle}<button
          class="btn is-plain"
          type="button"
          aria-pressed={scope === "article"}
          onclick={() => changeScope("article")}
        >
          Show full {previewWords.top}
        </button>{/if}
      {#if scoped}<button class="btn is-plain" type="button" aria-pressed={scope === "document"} onclick={() => changeScope("document")}>
          Show full document
        </button>{/if}
      {#if away}<button class="btn is-plain" type="button" onclick={backToChange}>Show the change</button>{/if}
      {#if boxAway}<button class="btn is-plain" type="button" onclick={backToWording}>Back to your wording</button>{/if}
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex: keyboard users need access to the scrollable region -->
    <div
      class="editor-preview-pane"
      role="region"
      aria-label={`Preview of this ${written}`}
      tabindex="0"
      bind:this={previewPane}
      onscroll={checkFocus}
    >
      {#if proposal && !behind && marked}
        {#if !anyChange}<p class="editor-preview-notice">{agreeing ? "Nothing changed yet." : "Nothing changed in this edit yet."}</p>{/if}
      {:else if !marked && (behind || !anyChange)}<p class="editor-preview-notice">No changes yet.</p>{/if}
      {#each docs as d (d.id)}
        {#if docs.length > 1}<h3 class="label editor-doc">{titleOf(d.id)}</h3>{/if}
        <Redline
          base={d.base}
          segments={d.preview?.segments ?? [{ kind: "base", base: [0, d.base.length] }]}
          mode="redline"
          blanks={{}}
          picks={{}}
          onPick={() => {}}
          titles={{}}
          named={{ draft: "Draft", ...(proposal ? { [proposal.id]: `#${proposal.id}` } : {}) }}
          visibleRanges={rangesFor(d.id)}
          focusBaseLine={d.id === focusDoc ? focusLine : undefined}
        />
      {/each}
    </div>
  </div>
{/snippet}

{#snippet titleBox()}
  <label class="field">
    Title<textarea
      id={`${uid}-title-input`}
      class="is-title"
      rows="2"
      maxlength={120}
      readonly={elsewhere || busy || locked || (agreeing && !canRecord)}
      aria-invalid={problemFor(`${uid}-title-input`) ? true : undefined}
      aria-describedby={problemFor(`${uid}-title-input`) ? `${uid}-title-error` : undefined}
      value={title}
      onfocus={(e) => {
        const box = e.currentTarget;
        // After the click that brought the focus has put its caret down.
        if (titleIsOurs()) setTimeout(() => box === document.activeElement && box.select());
      }}
      onkeydown={noBreak}
      oninput={(e) => {
        title = typedTitle(e.currentTarget);
        titleTyped = true;
        if (passages[0]) persist(passages[0]);
      }}></textarea>
    {#if problemFor(`${uid}-title-input`)}<span class="help is-state" id={`${uid}-title-error`}>
        {problemFor(`${uid}-title-input`)!.text}
      </span>{/if}
  </label>
  {#if title.length >= 100}<p class="meta">{title.length} of 120 characters</p>{/if}
  <!-- There from the start, so that what comes into it is announced. -->
  <div role="status">
    {#if titleStays}<p class="notice">{titleStays}</p>{/if}
  </div>
  {#if agreeing && proposal?.body.some((s) => s.text.trim())}
    <p class="help is-state">The explanation stays as its author wrote it; they can edit it.</p>
  {/if}
{/snippet}

{#snippet restB()}
  {#if open.suggestionOffer ?? open.agree?.suggestion}<p class="meta">
      Suggested by {(open.suggestionOffer ?? open.agree?.suggestion)?.suggestedBy}.
    </p>{/if}
  <!-- A note typed before recording had to wait stays in view: closing asks about it. -->
  {#if canRecord || (agreeing && agreeNote.trim())}
    <fieldset class="field">
      <legend>Committee agreement</legend>
      <label class="field">
        Note (optional)<input
          maxlength="500"
          readonly={busy || !canRecord}
          value={agreeNote}
          oninput={(e) => (agreeNote = e.currentTarget.value)}
        />
      </label>
      <label class="field">
        Date agreed<input
          type="date"
          max={new Date().toLocaleDateString("en-CA")}
          value={agreeDate}
          readonly={busy || !canRecord}
          oninput={(e) => (agreeDate = e.currentTarget.value)}
        />
      </label>
    </fieldset>
  {/if}
  {#if agreeing && titleShown && !phoneSheet.current}{@render titleBox()}{/if}
  {#if !agreeing}
    {#if !phoneSheet.current}{@render titleBox()}{/if}
    {#if missingFields.length && proposal}<p class="help is-state">Add {missingNames} before the report is published.</p>{/if}
    {#each sections as s, index (index)}
      {#if isRequired(s.heading)}
        {@render sectionField(s, index)}
      {:else}
        <details open={openSection[index]} ontoggle={(e) => (openSection[index] = e.currentTarget.open)}>
          <summary>{fieldName(s.heading)}</summary>
          {@render sectionField(s, index)}
        </details>
      {/if}
    {/each}
    {#if asksDepends}
      <DependsField
        id={`${uid}-depends`}
        problem={problemFor(`${uid}-depends`)?.text}
        value={depends}
        readonly={elsewhere || busy || locked}
        onInput={(value) => {
          // Typed back to what the record says, nothing of the person's is left to keep.
          dependsOver = value === recordLine ? null : (dependsOver ?? recordLine);
          depends = value;
          if (passages[0]) persist(passages[0]);
        }}
      />
    {/if}
    {#if mode === "new" && !open.idea}
      <label class="field">
        Competing version of<select
          class="input"
          title="A competing version is a separate proposal for the same place in the text. To change a proposal's wording, amend it."
          value={competing}
          onchange={(e) => (competing = e.currentTarget.value)}
        >
          <option value="">None: this stands on its own</option>
          {#each liveSet.proposals.filter((x) => !x.parentId && x.state === "open") as x (x.id)}
            <option value={x.id}>#{x.id} {x.title}</option>
          {/each}
        </select>
      </label>
    {/if}
  {/if}
  <!-- There from the start, so that what comes into it is announced. -->
  <div role="status">
    {#if filled && canUnfill}<p class="help is-state">{filled.note}</p>{/if}
  </div>
  {#if canUnfill}<button type="button" class="btn is-plain" disabled={busy || frozen} onclick={unfill}>Undo</button>{/if}
  <details bind:open={blanksOpen}>
    <summary id={`${uid}-blanks`}>Blanks{blanks.length ? ` (${blanks.length})` : ""}</summary>
    {#if blanks.length === 0}<p class="help is-state">None yet. Select the words and use Make a blank.</p>{/if}
    {#each blanks as b, i (b.name)}
      {@const lp = problemFor(`${uid}-blank-${i}-label`)}
      <fieldset class="field">
        <legend>{b.label || "Blank"}</legend>
        {#if canRecord}
          <div class="editor-actions" role="group" aria-labelledby={`${uid}-blank-${i}-chose`}>
            <span id={`${uid}-blank-${i}-chose`}>The committee chose:</span>
            {#each [...new Set(b.options.map(tidy).filter(Boolean))] as o (o)}
              <button type="button" class="btn is-wrap" disabled={busy || frozen} onclick={() => fill(b, o)}>{o}</button>
            {/each}
          </div>
          {@const op = fillProblem(anotherValue[b.name] ?? "") ?? problemFor(`${uid}-blank-${i}-other`)?.text}
          <div class="editor-actions">
            <label class="field">
              Another value<input
                id={`${uid}-blank-${i}-other`}
                maxlength={MAX_OPTION}
                value={anotherValue[b.name] ?? ""}
                readonly={busy || frozen}
                aria-invalid={op ? true : undefined}
                aria-describedby={op ? `${uid}-blank-${i}-other-error` : undefined}
                onpaste={pasted}
                oninput={(e) => (anotherValue[b.name] = visible(e.currentTarget))}
                onkeydown={(e) => {
                  if (e.key !== "Enter" || e.isComposing) return;
                  e.preventDefault();
                  fill(b, anotherValue[b.name] ?? "");
                }}
              />
            </label>
            <button
              type="button"
              class="btn"
              disabled={busy || frozen || !anotherValue[b.name]?.trim()}
              onclick={() => fill(b, anotherValue[b.name] ?? "")}
            >
              Use it
            </button>
          </div>
          {#if op}<span class="help is-state" id={`${uid}-blank-${i}-other-error`}>{op}</span>{/if}
        {/if}
        <label class="field">
          What is being chosen?<input
            id={`${uid}-blank-${i}-label`}
            aria-invalid={lp ? true : undefined}
            aria-describedby={lp ? `${uid}-blank-${i}-label-error` : undefined}
            value={b.label}
            readonly={busy || frozen}
            oninput={(e) => (blanks = blanks.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)))}
          />
        </label>
        {#if lp}<span class="help is-state" id={`${uid}-blank-${i}-label-error`}>{lp.text}</span>{/if}
        {#each b.options as o, k (k)}
          {@const bp = k === 0 ? problemFor(`${uid}-blank-${i}-0`) : undefined}
          <span class="editor-actions">
            <input
              id={`${uid}-blank-${i}-${k}`}
              aria-label={`Option ${k + 1}`}
              aria-invalid={bp ? true : undefined}
              aria-describedby={bp ? `${uid}-blank-${i}-0-error` : undefined}
              value={o}
              readonly={busy || frozen}
              oninput={(e) =>
                (blanks = blanks.map((x, j) =>
                  j === i ? { ...x, options: x.options.map((y, m) => (m === k ? e.currentTarget.value : y)) } : x,
                ))}
            />
            {#if b.options.length > 1}<button
                class="btn is-plain"
                type="button"
                disabled={frozen}
                onclick={() => (blanks = blanks.map((x, j) => (j === i ? { ...x, options: x.options.filter((_, m) => m !== k) } : x)))}
              >
                Remove option {k + 1}
              </button>{/if}
          </span>
          {#if bp}<span class="help is-state" id={`${uid}-blank-${i}-0-error`}>{bp.text}</span>{/if}
        {/each}
        <span class="editor-actions">
          <button
            class="btn is-plain"
            type="button"
            disabled={frozen}
            onclick={() => {
              blanks = blanks.map((x, j) => (j === i ? { ...x, options: [...x.options, ""] } : x));
              void tick().then(() => focusId(`${uid}-blank-${i}-${blanks[i]!.options.length - 1}`));
            }}
          >
            Add an option
          </button>
        </span>
      </fieldset>
    {/each}
  </details>
{/snippet}

{#snippet motionCards()}
  <h4 id={uid + "-motions-heading"} tabindex="-1">Review separate proposals</h4>
  {#if motionOwnerChanged}
    <p role="alert">Sign in with the account that prepared these proposals to see them again.</p>
  {:else if groupRestoreBlocked}
    <p role="alert">Open the passage with saved separate proposals on its own to continue.</p>
  {:else if motionsInvalid}
    <p role="alert">The saved proposal drafts could not be read. The saved copy is still in this browser.</p>
  {:else if motions && passages[0]}
    {#if motionParentBehind}<p role="alert">Update #{motionParentBehind.id} to the adopted text before filing these proposals.</p>{/if}
    {#if motionStorageFailed}<p role="alert">
        The drafts couldn't be saved in this browser. Keep this editor open to retain your changes.
      </p>{/if}
    <div bind:this={motionPanel}>
      <EditorMotions
        rows={motions}
        current={currentOf(passages[0])}
        {fieldName}
        target={targetSentence}
        setId={set.id}
        issue={motionIssue}
        stale={motionStale}
        {asksDepends}
        disabled={elsewhere || $session?.activityOwner !== draftOwner || busy || motionRecovery || motionStale}
        onChange={(rows) => {
          motions = rows;
          motionIssue = null;
          persistMotions(rows);
          settleMotions();
        }}
      />
    </div>
    {#if remainingMotions}<p class="meta">{@render filingNotice()}</p>{/if}
  {/if}
{/snippet}

{#if again}
  <Again set={liveSet} {proposal} parent={again.parent} open={again.open} {onClose} {inPlace} {onCoverage} />
{:else if inPlace}
  {#if sheetOpen}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions: Escape closes the in-place editor as it closes the sheet -->
    <section
      class="editor-in-place no-print"
      aria-labelledby={`${uid}-title`}
      onkeydown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || (e.target as Element).closest("dialog")) return;
        e.preventDefault();
        if (allowClose()) sheetOpen = false;
      }}
    >
      <header class="editor-in-place-head">
        <h3 class="label" id={`${uid}-title`}>{heading}</h3>
        <Help page="editor" />
        <button
          type="button"
          class="btn is-plain is-icon"
          aria-label="Close"
          onclick={() => {
            if (allowClose()) sheetOpen = false;
          }}
        >
          <Icon name="close" />
        </button>
      </header>
      <section aria-label="Proposal editor" class="editor">
        {@render notices()}
        {#if motions || motionsInvalid}
          {@render motionCards()}
        {:else}
          {@render passagesBlock()}
          {#if phoneSheet.current && (!agreeing || titleShown)}{@render titleBox()}{/if}
          {@render preview()}
          {#if mode !== "amend"}{@render sourcesBlock()}{/if}
          {@render restA()}
          {@render restB()}
          {#if mode === "amend"}{@render sourcesBlock()}{/if}
        {/if}
      </section>
      {@render footer()}
    </section>
  {/if}
{:else}
  {#snippet help()}<Help page="editor" />{/snippet}
  <Sheet bind:open={sheetOpen} wide beforeClose={allowClose} title={heading} {footer} actions={help}>
    <section aria-label="Proposal editor" class="editor">
      {@render notices()}
      {#if motions || motionsInvalid}
        {@render motionCards()}
      {:else}
        {@render passagesBlock()}
        <!-- On a phone nobody scrolled past the preview to find the title. -->
        {#if phoneSheet.current && (!agreeing || titleShown)}{@render titleBox()}{/if}
        <!-- A proposal that is behind shows what saving would change next to its wording, not past everything else. -->
        {#if behind}{@render preview()}{/if}
        {@render restA()}
        <!-- An edit and an amendment ask for the title and reason before they offer other proposals to borrow from. -->
        {#if mode !== "edit" && mode !== "amend"}{@render sourcesBlock()}{/if}
        {@render restB()}
        {#if mode === "edit" || mode === "amend"}{@render sourcesBlock()}{/if}
        <!-- Last, so Title and the reason are not out of sight below it while the button already shows. -->
        {#if !behind}{@render preview()}{/if}
      {/if}
    </section>
  </Sheet>
{/if}

<style>
  /* The pinned document name covers what scrolls under it: the rule marks where, so half a line reads as scrolled and not as broken. */
  .editor-context {
    border-bottom: 1px solid var(--line);
  }
</style>
