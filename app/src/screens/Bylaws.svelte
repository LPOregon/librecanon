<script lang="ts">
  import { tuck } from "../tuck";
  import RecoveryBar from "../RecoveryBar.svelte";
  import { flushSync, tick, untrack } from "svelte";
  import { mergeEdits, splitlines, type Edit } from "../../core/merge/merge";
  import { drawnBlocks } from "../../core/drawn";
  import {
    articleCounts,
    competing,
    drawnProposals,
    unfittedProposals,
    notedProposals,
    isOwn,
    listed,
    missingReason,
    suggestTo,
    typeOn,
    type Standing,
  } from "../../core/edit/inline";
  import { isDecided } from "../../core/decision";
  import { cutText, DOT, fmtLocalDate, unbroken } from "../../core/format";
  import { addedAt, cardPlace, HEADING, shownUnits, textBlocks, tocOf } from "../../core/outline";
  import { groupHunks } from "../../core/redline";
  import { hashFor } from "../../core/route";
  import DrawnText from "../DrawnText.svelte";
  import ProposalNote from "../ProposalNote.svelte";
  import MeetingBar from "../MeetingBar.svelte";
  import MeetingMinutes, { isCopied } from "../MeetingMinutes.svelte";
  import { echoMeeting, followMeeting, keepMeeting, keptMeetings, meetingKey, newMeeting, presentIn } from "../meeting";
  import { isAhead, minutesOf, minutesText, readMeeting, type Meeting } from "../../core/meeting";
  import { isWorkerSnapshot, type SetSnapshot, type SnapProposal } from "../../core/snapshot";
  import { firstSession, mayComment, mayPropose, pendingResume, session, sessionUnknown } from "../../core/session";
  import { SAMPLE } from "../../core/sample";
  import { restorable, withdrawable } from "../../core/proposalActions";
  import { effectiveText, staleDrafts, stillWorded, unsentDraftAt, unsentDrafts, waitsFor, wordedAt } from "../../core/edit/draft";
  import { readDraft } from "../../core/edit/passage";
  import { selectionActions } from "../popoverActions";
  import { changedSeeds, highlightIn, touchesHunk, type Seed } from "../../core/edit/selection";
  import { wordingOf } from "../../core/edit/split";
  import { adoptedRange, targetRange } from "../../core/edit/workbench";
  import { applySuggestion } from "../../core/edit/suggestionTarget";
  import { foldedTitle, quoteWithin, threadQuote, type IdeaSummary, type WordingSuggestion } from "../../core/passageIdeas";
  import { placeIdea, suggestedAgain, type EarlierTexts } from "../../core/ideaPlace";
  import { sha256Hex } from "../../core/hash";
  import { loadPassages, loadPrivateActivity, SuggestionActivityDenied, type PrivateActivity } from "../../core/passageClient";
  import { watchPassage } from "../../core/passageUpdates";
  import { refusalText, saveWrite } from "../../core/client";
  import {
    getCommentForm,
    hiddenChanges,
    navigate,
    restoreCommentDraft,
    setCommentQuote,
    readPassively,
    snapshot,
    commentPosted,
    textComment,
    textDraft,
    writeRecovery,
    type TextDraft,
    refreshSnapshot,
    lastDoc,
    route,
  } from "../../core/state";
  import { adoptedNote } from "../../core/documentChanges";
  import { adoptedDocx } from "../../core/adoptedDocx";
  import { changesIn, otherDocument, shortTitleOf } from "../../core/docLabel";
  import { MediaQuery } from "svelte/reactivity";
  import { countWords } from "../../core/contentsCounts";
  import { newHeadings, withNumbers } from "../../core/newHeadings";
  import { lineOfLink, linkPlace } from "../../core/passageLink";
  import { markRole, recordStart, roleNotice, updatedWords } from "../../core/news";
  import ChangeCard from "../ChangeCard.svelte";
  import ChangeField from "../ChangeField.svelte";
  import AboveText from "../AboveText.svelte";
  import CommentBox from "../CommentBox.svelte";
  import IdeaCard from "../IdeaCard.svelte";
  import IdeaWording from "../IdeaWording.svelte";
  import { again } from "../suggestAgain";
  import { commentOn } from "../commentOn";
  import { markAt, paint, rangeOf, type Mark } from "../commentMarks";
  import { forgetComment, openComment, restoreComment } from "../textComment";
  import { activityChanged, activityOwner, forgetPrivateActivity, readActivity, readSetMarks } from "../../core/proposalActivity";
  import { withdrawnWith, ownSuggestions, ownTag, updatedProposals } from "../../core/waiting";
  import { afterLine, strikeRange, unitWords } from "../../core/edit/sections";
  import { change, forget, isDirty, keyOf, restore, type How } from "../textDraft";
  import Porcupine from "../Porcupine.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import NewProposal from "./NewProposal.svelte";
  import SavedMotions from "./SavedMotions.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Editor, { justFiled, type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";
  import Contents from "../Contents.svelte";
  import CitedElsewhere from "./CitedElsewhere.svelte";
  import { citesOf } from "../../core/citations";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import LinkField from "../LinkField.svelte";
  import { copyLink } from "../copyLink";
  import { cellHeight } from "../cellHeight";
  import { keepPlace } from "../keepPlace";

  let { set, doc, line, view, note }: { set: SetSnapshot; doc?: string; line?: number; view?: "adopted"; note?: string } = $props();
  const porcupineVisit = Math.random() < 0.25;

  let edit = $state<EditOpen | null>(null);
  // What the full editor saved is said once it is gone and this is the page it led to.
  $effect(() => {
    const said = $justFiled;
    if (edit || !toaster || !said?.text || said.hash !== location.hash) return;
    justFiled.set(null);
    toaster.show(said.text);
  });
  let coverage = $state<{ docId: string; range: [number, number] } | null>(null);
  let printedAt = $state(new Date());
  const download = (name: string, content: Blob) => {
    const url = URL.createObjectURL(content);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const titleOf = (id: string): string => {
    const docDef = set.config.documents.find((d) => d.id === id);
    return docDef ? docDef.title : id;
  };
  const cur = $derived(set.documents.find((d) => d.id === doc) ?? set.documents[0]!);
  const textKey = $derived(`${set.id}/${cur.id}`);
  $effect(() => void lastDoc.set({ ...lastDoc.get(), [set.id]: cur.id === set.documents[0]!.id ? undefined : cur.id }));
  const shortTitles = $derived(shortTitleOf(set.documents.map((d) => ({ id: d.id, title: titleOf(d.id) }))));
  const adopted = $derived(adoptedNote(cur.base.text));
  const base = $derived(splitlines(cur.base.text));
  const blocks = $derived(textBlocks(base));
  const toc = $derived(tocOf(blocks));
  const headLines = $derived(blocks.flatMap((b) => (b.kind === "heading" ? [b.line] : [])));
  let ideas = $state.raw<IdeaSummary[]>([]);
  /** The texts wording in the list was written on that the adopted text has since replaced. */
  let earlierTexts = $state.raw<EarlierTexts>({});
  let showResolved = $state(false);
  const currentSha = $derived(set.documents.find((d) => d.id === cur.id)?.base.sha);
  /** An idea with only a wording suggestion on the current text draws that change, as an idea with wording does. */
  const withSuggestion = (i: IdeaSummary): IdeaSummary => {
    if (i.changes?.length || !i.suggestion || !currentSha || i.suggestion.range.sha !== currentSha || i.suggestion.range.docId !== cur.id)
      return i;
    const text = applySuggestion(cur.base.text, i.suggestion.range, i.suggestion.replacement)?.nextText;
    return text === undefined ? i : { ...i, changes: [{ docId: cur.id, baseSha: currentSha, text }] };
  };
  /** Each idea where it stands in today's text, and its wording for this document placed there. */
  const onToday = $derived(ideas.map((i) => placeIdea(i, cur.id, cur.base, earlierTexts)));
  const placedIdeas = $derived(
    onToday
      .filter(({ idea }) => showResolved || !idea.resolvedAt)
      .map((at) => (view === "adopted" || at.placed ? at : placeIdea(withSuggestion(at.idea), cur.id, cur.base))),
  );
  const visibleIdeas = $derived(placedIdeas.map((at) => at.idea));
  const placements = $derived(new Map(placedIdeas.flatMap(({ idea, placed }) => (placed ? [[idea.ideaId, placed] as const] : []))));
  const spanOf = (b: (typeof blocks)[number]): [number, number] =>
    b.kind === "heading" ? [b.line, b.line + 1] : [b.start, b.start + b.lines.length];
  const paraAt = $derived(new Map(blocks.flatMap((b) => (b.kind === "para" ? [[b.start, b] as const] : []))));
  const paraHolding = (line: number) => blocks.find((b) => b.kind === "para" && b.start <= line && line < b.start + b.lines.length);

  // The change being typed here (SPEC §9): this person's, on this document, and not while the full editor is open.
  const typist = $derived({
    name: $session?.name,
    mayPropose: mayPropose($session, set.id),
    mayComment: mayComment($session, set.id),
    chair: $session?.roles[set.id] === "chair",
    redacted: $snapshot?.visibility === "redacted",
  });
  const typing = $derived(
    !edit &&
      $textDraft &&
      $textDraft.set === set.id &&
      $textDraft.doc === cur.id &&
      (!$session || $session.activityOwner === $textDraft.owner)
      ? $textDraft
      : null,
  );
  $effect(() => {
    if ($session && $textDraft && $session.activityOwner !== $textDraft.owner) textDraft.set(null);
  });
  const typingOn = $derived(typing?.target ? set.proposals.find((p) => p.id === typing.target!.id) : undefined);
  const stale = $derived(
    !!typing &&
      (typing.adopted !== cur.base.text ||
        (typing.target !== null && (typingOn?.state !== "open" || !stillWorded(typingOn, typing.target.revision)))),
  );
  /** The block the field takes the place of; -1 when the adopted text has changed under it, and then it sits above the text. */
  const typingBlock = $derived(
    typing && typing.adopted === cur.base.text
      ? blocks.findIndex((b) => b.kind === "para" && b.start <= typing.start && typing.end <= b.start + b.lines.length)
      : -1,
  );

  /** Someone else's proposal that is still being drafted: its record says whether this person suggests to its author or reviews it. */
  const asking = $derived(
    typing?.target && typingOn && $session && !isOwn(typingOn, typist) && !typingOn.locked && !isDecided(set, typingOn)
      ? `${set.id}:${typingOn.number}:${typing.owner}`
      : null,
  );
  let answer = $state.raw<{ key: string; standing?: Standing; suggestions?: WordingSuggestion[] } | null>(null);
  let askAgain = $state(0);
  $effect(() => {
    void askAgain;
    const key = asking;
    answer = null;
    if (key === null) return;
    const [inSet, number] = untrack(() => [set.id, typingOn!.number] as const);
    let current = true;
    void loadPassages(inSet, { number }, () => current)
      .then((record) => {
        if (current)
          answer = {
            key,
            ...(record && {
              standing: { canSuggest: record.canSuggest, reviews: record.canDismiss, proposer: record.proposer },
              suggestions: record.suggestions,
            }),
          };
      })
      .catch(() => {
        if (current) answer = { key };
      });
    return () => (current = false);
  });
  const standing = $derived(asking !== null && answer?.key === asking ? answer.standing : undefined);
  const reading = $derived(asking === null || standing ? null : answer?.key === asking ? "failed" : "waiting");
  const suggestee = $derived(typingOn && standing ? suggestTo(typingOn, standing, typist.redacted) : "");
  // Suggesting again starts from one's own open suggestion on these lines, as the proposal page does. Words already typed or stored stay.
  $effect(() => {
    const d = typing;
    const list = asking !== null && answer?.key === asking ? answer.suggestions : undefined;
    if (!d || !list || d.mode !== "suggest" || d.suggested !== undefined || d.text !== d.initial || isDirty(d)) return;
    void sha256Hex(d.writtenOn).then((sha) => {
      const own = list.findLast(
        ({ mine, disposition, offeredId, range }) =>
          mine &&
          disposition === "open" &&
          !offeredId &&
          range.startColumn === undefined &&
          range.sha === sha &&
          range.docId === d.doc &&
          range.start === d.span[0] &&
          range.end === d.span[1],
      );
      if (!own || textDraft.get() !== d) return;
      const lines = splitlines(own.replacement);
      const text = wordingOf(lines, 0, lines.length);
      textDraft.set({ ...d, text, suggested: text });
    });
  });
  /** The card is waiting to learn whether a suggestion landed: its words stay as they were sent. */
  let held = $state(false);

  /** Which sends the card offers on a proposal; null when it can no longer be changed here. */
  const typingHow = $derived.by(() => {
    const d = typing;
    if (!d?.target || !typingOn) return null;
    // Signed out, nobody's rights are known: the card keeps the send it was opened with, switched off.
    if (!$session)
      return {
        save: d.mode === "edit",
        agree: d.mode === "agree",
        suggest: d.mode === "suggest",
        amend: d.mode === "amend",
        reopens: false,
      };
    return typeOn(set, typingOn, cur.id, [d.start, d.end], typist, standing);
  });
  // The record's answer can turn a suggestion into an amendment, an edit of one's own, or back. Words whose send was already offered
  // stay what they were typed as, or a private suggestion could turn public under the pointer: the card offers the other way instead.
  let settledKey = "";
  $effect(() => {
    const [d, can] = [typing, typingHow];
    if (!d || !can || !$session || reading) return;
    const offeredNow =
      d.mode === "suggest" ? can.suggest : d.mode === "amend" ? can.amend : d.mode === "edit" ? can.save || !can.amend : true;
    if (offeredNow) return void (settledKey = keyOf(d));
    if (d.filingKey || (isDirty(d) && settledKey === keyOf(d))) return;
    const mode = can.save ? "edit" : can.amend ? "amend" : can.suggest ? "suggest" : null;
    if (mode) untrack(() => switchMode({ ...d, mode }, d));
  });
  /** The words typed as one kind of send carried on as another, unless this browser holds other words there already. */
  function carryOn(d: TextDraft, mode: TextDraft["mode"]): TextDraft | null {
    // An amendment's title is its own: it does not rename the proposal, nor the proposal's title name an amendment.
    const next: TextDraft = {
      ...d,
      mode,
      suggested: undefined,
      filingKey: undefined,
      ...((mode === "edit" || d.mode === "edit") && { title: null }),
    };
    const there = restore(set, { ...next, text: d.initial, title: null, reason: "" }, typingOn);
    if (there === "full" || isDirty(there)) {
      toaster?.show("This browser holds another change for this paragraph. Copy these words, then discard them to go on with it.");
      return null;
    }
    switchMode(next, d);
    settledKey = keyOf(next);
    return next;
  }
  async function switchTo(d: TextDraft, mode: TextDraft["mode"]) {
    if (!carryOn(d, mode)) return;
    await tick();
    document.querySelector<HTMLElement>(".draft-row textarea")?.focus();
  }
  function switchMode(next: TextDraft, was: TextDraft) {
    const kept = isDirty(was) ? next : restore(set, next, typingOn);
    if (kept === "full") return openFull(next);
    forget(was);
    textDraft.set(kept);
    change(set, {}, typingOn);
  }

  // The text with every open proposal drawn in place. Units and notes come from all of them, so hiding one moves nothing.
  const drawn = $derived(drawnProposals(set, cur.id));
  const unfitted = $derived(unfittedProposals(set, cur.id));
  // A proposal decided against keeps its note, where the chair reopens it, and is never drawn: it is left out of the text the way a hidden one is.
  const withNotes = $derived(notedProposals(set, cur.id));
  const offIds = $derived(new Set(withNotes.filter((p) => !drawn.includes(p)).map((p) => p.id)));
  const blankDefs = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.blanks])));
  const editsMap = $derived(new Map(withNotes.map((p) => [p.id, p.edits[cur.id]!] as [string, Edit[]])));
  const hiddenIds = $derived(new Set(($hiddenChanges[set.id] ?? []).filter((id) => editsMap.has(id) && !offIds.has(id))));
  const showChanges = $derived(view !== "adopted" && !edit);
  // While a paragraph is being typed, other people's changes to it are not drawn. They are not touched.
  const shownEdits = $derived.by(() => {
    const d = typing;
    const i = typingBlock;
    if (!d || i < 0) return editsMap;
    const lo = i > 0 ? spanOf(blocks[i - 1]!)[1] : 0;
    const hi = i + 1 < blocks.length ? spanOf(blocks[i + 1]!)[0] : base.length;
    return new Map(
      [...editsMap].map(([id, edits]) => [id, edits.filter((e) => !touchesHunk(e, d) && !(e[0] >= lo && e[1] <= hi))] as const),
    );
  });
  const mergeOf = (entries: Array<[string, Edit[]]>) => mergeEdits(base, entries).segments;
  const everySegment = $derived(showChanges ? mergeOf([...shownEdits]) : []);
  const structure = $derived(set.config.documents.find((d) => d.id === cur.id)?.structure);
  /** The number each new section would take, as its proposal's own page shows it. Drawn only: the change itself has none. */
  const numbersOf = $derived(new Map([...editsMap].map(([id, edits]) => [id, newHeadings(base, structure, edits)] as const)));
  const visibleSegments = $derived(
    withNumbers(
      showChanges && hiddenIds.size + offIds.size
        ? mergeOf([...shownEdits].filter(([id]) => !hiddenIds.has(id) && !offIds.has(id)))
        : everySegment,
      (id) => numbersOf.get(id),
    ),
  );
  const hunks = $derived(groupHunks(everySegment));
  const units = $derived(shownUnits(blocks, hunks));
  const unitAt = $derived(new Map(units.map((u) => [u.first, u])));
  const inUnit = $derived(new Set(units.flatMap((u) => Array.from({ length: u.last - u.first }, (_, k) => u.first + 1 + k))));
  const headingAt = $derived(new Map(blocks.flatMap((b) => (b.kind === "heading" ? [[b.line, b] as const] : []))));
  const headingOf = (start: number) => headLines.filter((h) => h <= start).at(-1);
  const notesOf = (u: (typeof units)[number]) => {
    const ids = new Set(
      u.hunks.flatMap((x) =>
        hunks[x]!.segments.flatMap((seg) => (seg.kind === "edit" ? seg.from : seg.kind === "conflict" ? seg.sides.map((d) => d.id) : [])),
      ),
    );
    return withNotes.filter((p) => ids.has(p.id));
  };
  /**
   * The rows a unit is drawn in: one, or a second for sections added after it, whose notes then stand beside them. A proposal that also
   * changes something above keeps its one note there. `plain`: nothing above is changed, so those blocks are drawn as the rest of the text.
   */
  const rowsOf = (u: (typeof units)[number]) => {
    const added = addedAt(blocks, u, hunks);
    const notes = notesOf(u);
    if (!added) return { plain: false, rows: [{ lo: u.lo, hi: u.hi, notes, own: true }] };
    const plain = added.before.size === 0;
    const above = { lo: u.lo, hi: added.at, notes: notes.filter((p) => added.before.has(p.id)), own: true };
    const after = { lo: added.at, hi: u.hi, notes: notes.filter((p) => !added.before.has(p.id)), own: false };
    return { plain, rows: plain ? [after] : [above, after] };
  };
  const competes = (id: string) =>
    competing(
      base,
      editsMap.get(id)!,
      [...editsMap].filter(([other]) => other !== id && !offIds.has(other)),
    );
  // Kept from the stored list, not from `hiddenIds`: one hidden here and since decided against is still hidden when it is reopened.
  const storedHidden = () => hiddenChanges.get()[set.id] ?? [];
  const hide = (ids: string[]) => hiddenChanges.set({ ...hiddenChanges.get(), [set.id]: [...new Set([...storedHidden(), ...ids])] });
  const unhide = (ids: string[]) =>
    hiddenChanges.set({ ...hiddenChanges.get(), [set.id]: storedHidden().filter((id) => !ids.includes(id)) });
  const showOnly = (id: string) => {
    hide(drawn.map((d) => d.id).filter((other) => other !== id));
    toaster?.show(`Only #${id} is shown in the text.`);
  };
  const showAll = () => {
    unhide([...hiddenIds]);
    toaster?.show("Every change is shown in the text.");
  };
  const authorOf = (id: string) => set.proposals.find((p) => p.id === id)?.author ?? "";

  // One note is drawn per passage its proposal changes, so what is open is a passage and a proposal together.
  let openNotes = $state<Set<string>>(new Set());
  const noteKey = (unit: number, id: string) => `${cur.id}:${unit}:${id}`;
  const toggleNote = (key: string) => {
    const next = new Set(openNotes);
    if (!next.delete(key)) next.add(key);
    openNotes = next;
  };
  const showNotes = async (unit: number, ids: string[], block: ScrollLogicalPosition) => {
    openNotes = new Set([...openNotes, ...ids.map((id) => noteKey(unit, id))]);
    await tick();
    document.querySelector(`[data-unit="${unit}"] .notes [data-proposal-id="${ids[0]}"]`)?.scrollIntoView({ block });
  };
  /** Where a link to a note lands: its head at the top, since a tall note centred holds the head out of the window. */
  const toNoteHead = (unit: number, id: string) => {
    const head = document.querySelector<HTMLElement>(`[data-unit="${unit}"] .notes [data-proposal-id="${id}"] .note-head`);
    head?.scrollIntoView({ block: "start" });
    head?.focus({ preventScroll: true });
  };
  /** The note whose comment field is open (a `noteKey`): one at a time. */
  let writingIn = $state<string | null>(null);
  async function writeIn(unit: number, p: SnapProposal) {
    const key = noteKey(unit, p.id);
    openNotes = new Set([...openNotes, key]);
    writingIn = key;
    await tick();
    const field = document.querySelector<HTMLTextAreaElement>("#comment-field");
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }
  /** "Comment" on words a proposal changes: written in its note, quoting them. */
  function commentInNote(p: SnapProposal, quote: string) {
    const holding = units.filter((u) => notesOf(u).some((n) => n.id === p.id));
    const picked = Number(getSelection()?.anchorNode?.parentElement?.closest<HTMLElement>("[data-unit]")?.dataset["unit"] ?? -1);
    const unit = holding.find((u) => u.first === picked) ?? holding[0];
    // An amendment is not drawn here, so it has no note.
    if (!unit) return commentOn(set, p, quote);
    const [owner, about] = [$session?.activityOwner, cutText(quote.trim(), 5_000)];
    restoreCommentDraft(owner, set.id, p.number);
    const form = getCommentForm(set.id, p.number);
    // Words already written, or sent with no answer yet, stay about what they were about: with other words they would post as a new comment.
    if (form.mode !== "idle" || (form.body.trim() && form.quote && form.quote !== about))
      toaster?.show(`Your comment on #${p.id} is not posted yet. Finish it first.`);
    else setCommentQuote(owner, set.id, p.number, about);
    void writeIn(unit.first, p);
  }

  let openIdeas = $state<Set<string>>(new Set());
  const toggleIdea = (id: string) => {
    const next = new Set(openIdeas);
    if (!next.delete(id)) next.add(id);
    openIdeas = next;
  };
  const showIdea = async (id: string, block: ScrollLogicalPosition) => {
    openIdeas = new Set([...openIdeas, id]);
    await tick();
    const card = document.querySelector<HTMLElement>(`.margin-card[data-proposal-id="${id}"]`);
    card?.scrollIntoView({ block });
    card?.querySelector<HTMLElement>(".note-head")?.focus({ preventScroll: true });
  };

  let account = $state.raw<{ who: typeof $session; owner: string | undefined }>();
  const seenBy = $derived(account?.who === $session ? account?.owner : undefined);
  $effect(() => {
    const who = $session;
    let live = true;
    void activityOwner(who).then((owner) => {
      if (live) account = { who, owner };
    });
    return () => (live = false);
  });

  // The words comments are about, painted over the text; a click on them opens the comment.
  let article = $state<HTMLElement>();
  let marks: Mark[] = [];
  $effect(() => {
    void [visibleSegments, blocks, typing, $textComment, view, edit];
    const root = article;
    const words = shownInView(visibleIdeas).filter((i) => i.quote && i.anchor.docId === cur.id && i.anchor.sha === currentSha);
    const noted = showChanges
      ? units.map((u) => [u.first, notesOf(u).filter((p) => !hiddenIds.has(p.id) && !offIds.has(p.id))] as const)
      : [];
    let live = true;
    void tick().then(() => {
      if (!live || !root) return;
      marks = [];
      const add = (key: string, quote: string, scopes: Element[]) => {
        const range = rangeOf(quote, scopes);
        if (range) marks.push({ key, range });
      };
      const places = [...root.querySelectorAll<HTMLElement>("p[data-para], [id^='h-']")];
      const lineOf = (el: HTMLElement) => Number(el.dataset["para"]?.split("-")[0] ?? el.id.slice(2));
      for (const i of words)
        add(
          `idea:${i.ideaId}`,
          i.quote!,
          places.filter((el) => i.anchor.start <= lineOf(el) && lineOf(el) < i.anchor.end),
        );
      for (const [first, ps] of noted) {
        const cells = [...root.querySelectorAll(`[data-unit="${first}"] .text-cell > .no-print`)];
        for (const p of ps)
          for (const c of p.comments) if (cells.length && c.quote && !c.withdrawnAt) add(`note:${first}:${p.id}:${c.id}`, c.quote, cells);
      }
      paint(marks);
    });
    return () => {
      live = false;
      paint([]);
    };
  });
  const openMark = async (key: string) => {
    const [kind, a, b, comment] = key.split(":");
    if (kind === "idea") return showIdea(a!, "nearest");
    await showNotes(Number(a), [b!], "nearest");
    const at = document.querySelector<HTMLElement>(`[data-unit="${a}"] [data-comment="${comment}"]`);
    at?.scrollIntoView({ block: "nearest" });
    at?.focus({ preventScroll: true });
  };

  const role = $derived($session?.roles[set.id]);
  /** Drawn proposals that changed since this browser last saw them: the "Updated" chip and the count in Contents. */
  const updated = $derived.by(() => {
    void $activityChanged;
    if (!role || !seenBy) return [];
    const seen = (number: number) => readActivity(seenBy, set.id, number);
    // One's own new proposal is not news.
    return updatedProposals(set, cur.id, seen, readSetMarks(seenBy, set.id).newest).filter(
      (p) => seen(p.number).visit || !isOwn(p, typist),
    );
  });
  /** Nobody signed in, or not on the list: they read, and nothing that writes is offered them (SPEC §8). Not said before it is known. */
  let sessionRead = $state(false);
  void firstSession.then(() => (sessionRead = true));
  const visitor = $derived(!SAMPLE && sessionRead && !$session && !$sessionUnknown && isWorkerSnapshot($snapshot));
  /** Said once, when the role is not the one this browser last told the reader. */
  const roleLine = $derived.by(() => {
    void $activityChanged;
    return seenBy && role ? roleNotice(readSetMarks(seenBy, set.id), role) : null;
  });
  async function roleTold() {
    if (role) markRole(seenBy, set.id, role);
    await tick();
    document.getElementById("content")?.focus({ preventScroll: true });
  }
  /** Opens a proposal's note (at an amendment's row in it), or a comment's card, when it is on this page. */
  const reach = (at: { proposal: string; comment?: number; amendment?: string } | { ideaId: string }): boolean => {
    if ("ideaId" in at) {
      if (!document.querySelector(`.cards [data-proposal-id="${at.ideaId}"]`)) return false;
      void showIdea(at.ideaId, "center");
      return true;
    }
    const unit = showChanges ? units.find((u) => notesOf(u).some((p) => p.id === at.proposal)) : undefined;
    if (!unit) return false;
    if (at.comment !== undefined) void openMark(`note:${unit.first}:${at.proposal}:${at.comment}`);
    else
      void showNotes(unit.first, [at.proposal], "nearest").then(() => {
        const card = document.querySelector(`[data-unit="${unit.first}"] .notes [data-proposal-id="${at.proposal}"]`);
        const row = at.amendment === undefined ? null : card?.querySelector<HTMLElement>(`[data-amendment="${at.amendment}"]`);
        // The row can be far below the note's head, so focus brings it into view.
        if (row) row.focus();
        else toNoteHead(unit.first, at.proposal);
      });
    return true;
  };

  /** Where in the paragraph's wording a click landed, so the field opens with its caret there. */
  const caretAt = (event: MouseEvent, para: HTMLElement): number | undefined => {
    const at = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    const range = at ? undefined : document.caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = at?.offsetNode ?? range?.startContainer;
    if (!node || !para.contains(node)) return undefined;
    let count = 0;
    const walker = document.createTreeWalker(para, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (text.parentElement!.closest("ins, .versions-menu, .versions")) continue;
      if (text === node) return count + (at?.offset ?? range!.startOffset);
      count += text.textContent!.length;
    }
    return undefined;
  };
  /** The paragraph a finger touched: it offers Change and Comment rather than taking the keyboard over at once. */
  let tapped = $state<number | null>(null);
  /** A sentence that proposals already change was clicked on its plain words: the paragraph's first line, and which proposals. */
  let offered = $state<{ line: number; ids: string[] } | null>(null);
  /** Another change waits for the open one: say so, and bring that one into view. */
  const finishFirst = () => {
    toaster?.show("Propose or discard your change first.");
    document.querySelector(".draft-row")?.scrollIntoView({ block: "nearest" });
  };
  const openFromWords = (event: MouseEvent) => {
    const target = event.target as Element;
    if (target.closest("a, button, summary, input, textarea, label, .change-card") || !getSelection()?.isCollapsed) return;
    // Clicking elsewhere puts away a field nothing was typed in.
    if (typing && !target.closest(".draft-row") && !isDirty(typing)) textDraft.set(null);
    const marked = markAt(marks, event.clientX, event.clientY);
    if (marked) return void openMark(marked);
    const para = target.closest<HTMLElement>("p[data-para]");
    const line = Number(para?.dataset["para"]?.split("-")[0]);
    const block = para ? paraHolding(line) : undefined;
    // Whoever cannot type has nothing else a click could mean: anywhere on a changed sentence opens its note.
    offered = null;
    const words = target.closest<HTMLElement>(
      typist.mayComment ? "del[data-owners], ins[data-owners], .contested[data-owners], .versions [data-owners]" : "[data-owners]",
    );
    if (words) {
      const owners = words.dataset["owners"]!.split(" ");
      const only = owners.length === 1 ? set.proposals.find((p) => p.id === owners[0]) : undefined;
      const unit = words.closest<HTMLElement>("[data-unit]")?.dataset["unit"];
      const row = units.find((u) => u.first === Number(unit));
      // A paragraph the proposal adds carries no source line: go where the note's button would.
      const range = block ? spanOf(block) : only && row ? wordingRange(only, row) : null;
      // A finger gets the note first: it offers Change without taking the keyboard over.
      if (only && range && !matchMedia("(pointer: coarse)").matches && typeOn(set, only, cur.id, range, typist)?.inPlace)
        return changeWording(only, ...range);
      if (unit !== undefined) void showNotes(Number(unit), owners, "nearest");
      return;
    }
    if (!para || !block || block.kind !== "para" || !typist.mayComment) return;
    const changed = target.closest<HTMLElement>("[data-owners]")?.dataset["owners"]?.split(" ");
    if (changed) {
      if (typing && isDirty(typing)) return finishFirst();
      offered = { line: block.start, ids: changed };
      return;
    }
    if (matchMedia("(pointer: coarse)").matches) {
      tapped = block.start;
      return;
    }
    const at = caretAt(event, para);
    // A list item is drawn as its own paragraph: its caret counts the items above it too.
    const above = line === block.start ? 0 : wordingOf(base, block.start, line).length + 1;
    void openDraft(...spanOf(block), undefined, at === undefined ? undefined : above + at);
  };

  const captionOf = (d: TextDraft): string => {
    if (d.target) {
      const mine = !!typingOn && (isOwn(typingOn, typist) || standing?.proposer === "self");
      const whose = d.mode !== "edit" && typingOn && !mine ? (typist.redacted ? "the author's" : `${typingOn.author}'s`) : "your";
      const from = d.suggested === undefined ? "" : " It starts from your open suggestion on this paragraph.";
      return `You are typing on ${whose} wording in #${d.target.id}.${from}`;
    }
    const others = drawn.some((p) => p.edits[cur.id]!.some((e) => touchesHunk(e, d)));
    return `You are typing on the adopted wording.${others ? " Other people's changes to this paragraph are hidden while you type, and are not touched." : ""}`;
  };

  let caretStart = $state<[number, number]>([0, 0]);
  /** The proposal the full editor is open on; its passage is in that proposal's lines, so the Text is not cut around it. */
  let editProposal = $state<SnapProposal | undefined>();
  /** Opens a new proposal's editor on `seed`, from a heading's menu. */
  function openSeed(seed: Seed) {
    coverage = null;
    editProposal = undefined;
    edit = { passages: [seed] };
  }
  /** Start typing on the paragraph at adopted lines [start, end): on the adopted wording, or on `target`'s. */
  function openDraft(start: number, end: number, target?: SnapProposal, at?: number | Seed["highlight"]) {
    const owner = $session?.activityOwner;
    const sha = currentSha;
    if (!sha || (!target && !typist.mayComment)) return;
    if (!owner) {
      if (target) return navigate({ kind: "proposal", set: set.id, id: target.id });
      // The full editor proposes, which this person may not.
      if (!typist.mayPropose) return toaster?.show("Reload the page to suggest a change.");
      coverage = null;
      editProposal = undefined;
      edit = { passages: [{ docId: cur.id, start, end, baseSha: sha }] };
      return;
    }
    const edits = target?.edits[cur.id] ?? [];
    const span: [number, number] = target ? targetRange(edits, [start, end]) : [start, end];
    const [from, to] = target ? adoptedRange(edits, span) : span;
    const writtenOn = target ? effectiveText(set, target, cur.id) : cur.base.text;
    const initial = wordingOf(splitlines(writtenOn), ...span);
    const d: TextDraft = {
      owner,
      set: set.id,
      doc: cur.id,
      start: from,
      end: to,
      target: target ? { id: target.id, revision: wordedAt(target) } : null,
      // Until the record is read, wording still being drafted is taken as a suggestion.
      mode: !target
        ? typist.mayPropose
          ? "new"
          : "idea"
        : typeOn(set, target, cur.id, [start, end], typist)?.save
          ? "edit"
          : typeOn(set, target, cur.id, [start, end], typist)?.amend
            ? "amend"
            : "suggest",
      adopted: cur.base.text,
      baseSha: sha,
      writtenOn,
      span,
      initial,
      text: initial,
      title: null,
      reason: "",
    };
    if (typing) {
      if (typing.start === d.start && typing.end === d.end && typing.target?.id === d.target?.id)
        return document.querySelector<HTMLElement>(".draft-row textarea")?.focus();
      if (isDirty(typing)) return finishFirst();
    }
    let kept = restore(set, d, target);
    // Words typed before a vote opened or closed are stored as what they were then, also on one's own proposal.
    if (target && kept !== "full" && !isDirty(kept))
      for (const mode of [
        "suggest",
        "amend",
        ...(typist.mayPropose && (typist.redacted || !target.locked) ? (["edit"] as const) : []),
      ] as const) {
        if (mode === d.mode) continue;
        const other = restore(set, { ...d, mode }, target);
        if (other === "full" && mode === "edit") return openFull({ ...d, mode });
        if (other !== "full" && isDirty(other)) {
          kept = other;
          break;
        }
      }
    if (kept !== "full" && isDirty(kept)) settledKey = keyOf(kept);
    const block = paraHolding(from);
    // Wording that runs past the paragraph, or a draft holding more than the card shows, needs the full editor.
    if (kept === "full" || !block || to > spanOf(block)[1]) return openFull(kept === "full" ? d : kept);
    // Words highlighted stay selected and a clicked place keeps the caret; a draft carried on from starts at its end.
    const fresh = kept.text === initial;
    const spot = fresh && typeof at === "number" ? Math.min(at, initial.length) : kept.text.length;
    caretStart = (fresh && typeof at === "object" && highlightIn(initial, at)) || [spot, spot];
    tapped = null;
    offered = null;
    textDraft.set(kept);
  }
  /** The full editor on the same passage, which carries on from what this browser holds: nothing is written here, or an untouched field would erase it. */
  function openFull(d: TextDraft) {
    textDraft.set(null);
    // The full editor files or saves a proposal: never what was typed as a suggestion.
    if (d.mode === "idea") return void toaster?.show("This paragraph can’t be changed here.");
    if (d.mode === "suggest") return navigate({ kind: "proposal", set: set.id, id: d.target!.id });
    coverage = null;
    editProposal = d.target ? set.proposals.find((x) => x.id === d.target!.id) : undefined;
    edit = {
      passages: [{ docId: d.doc, start: d.span[0], end: d.span[1], baseSha: d.baseSha }],
      ...(d.mode === "agree" && { agree: {} }),
      ...(d.mode === "amend" && { amend: true as const }),
    };
  }
  /** Change the wording of `p` on the paragraph at [start, end): typed in place where it can be, else in the full editor. */
  function changeWording(p: SnapProposal, start: number, end: number) {
    const how = typeOn(set, p, cur.id, [start, end], typist);
    if (!how) return;
    // An empty range is wording the proposal only adds: there is no paragraph of the text to type on.
    if (how.inPlace && end > start) return openDraft(start, end, p);
    // A suggestion that cannot be typed in place is made on the proposal's own page.
    if (!how.save && !how.agree && !how.amend) return navigate({ kind: "proposal", set: set.id, id: p.id });
    // This document first: the editor opens on the screen that holds its first passage.
    const passages = [cur, ...set.documents.filter((d) => d.id !== cur.id)].flatMap((d) => changedSeeds(set, p, d.id));
    if (!passages.length) return navigate({ kind: "proposal", set: set.id, id: p.id });
    coverage = null;
    editProposal = p;
    edit = { passages, ...(!how.save && (how.agree ? { agree: {} } : { amend: true as const })) };
  }
  /** The paragraph in this unit that `p` changes: what "Change the wording" types on. */
  const wordingRange = (p: SnapProposal, u: (typeof units)[number]): [number, number] => {
    const block = blocks
      .slice(u.first, u.last + 1)
      .find((b) => b.kind === "para" && shownEdits.get(p.id)?.some((e) => touchesHunk(e, { start: spanOf(b)[0], end: spanOf(b)[1] })));
    // A paragraph or section it only adds is its wording, not the paragraph the words were added beside: an empty range,
    // which opens the full editor on the added words alone. A sentence added inside a paragraph is typed on in that paragraph.
    const mine = (shownEdits.get(p.id) ?? []).filter((e) => e[0] >= u.lo && e[1] <= u.hi);
    const ownBlock = (e: Edit) => e[0] === e[1] && e[2].some((l) => !l.trim() || HEADING.test(l));
    if (mine.length && mine.every(ownBlock)) return [mine[0]![0], mine[0]![0]];
    return block ? spanOf(block) : [u.lo, u.hi];
  };
  async function discardDraft() {
    const d = typing;
    if (!d) return;
    forget(d);
    textDraft.set(null);
    draftsRead++;
    await tick();
    document.querySelector<HTMLElement>(`[data-change="${d.start}"]`)?.focus();
  }
  async function sent(how: How, id: string, rivals: string[], key: string, to: string) {
    // The answer may come after another paragraph or document was opened: only the draft that was sent is put away.
    const now = textDraft.get();
    const start = now && keyOf(now) === key ? now.start : -1;
    // An amendment is not drawn in the text: its parent's note lists it.
    const noted = (how === "amend" && now?.target?.id) || id;
    if (how === "suggest" || how === "idea") refetch++;
    if (start >= 0) textDraft.set(null);
    draftsRead++;
    toaster?.show(
      how === "agree"
        ? `Recorded: #${id} now reads as the committee agreed.`
        : how === "save"
          ? `Saved #${id}.`
          : how === "suggest"
            ? `Sent${to ? ` to ${to}` : ""}.`
            : how === "amend"
              ? `Proposed as amendment #${id}.`
              : how === "idea"
                ? "Sent to the chair."
                : `Proposed as #${id}.${rivals.length ? ` It conflicts with ${listed(rivals)}.` : ""}`,
    );
    if (start < 0) return;
    // Its card takes the keyboard once the list is read again.
    if (how === "idea") landing = id;
    await tick();
    // The button that was pressed is gone: the keyboard carries on from the new note.
    const holding = units.filter((u) => notesOf(u).some((p) => p.id === noted));
    // A proposal can change several passages: the one just typed on is the one to come back to.
    const unit = holding.find((u) => u.lo <= start && start < u.hi) ?? holding[0];
    if (!unit) return document.querySelector<HTMLElement>(`[data-change="${start}"]`)?.focus();
    await showNotes(unit.first, [noted], "nearest");
    document
      .querySelector<HTMLElement>(`[data-unit="${unit.first}"] .notes [data-proposal-id="${noted}"] .note-head`)
      ?.focus({ preventScroll: true });
  }

  // Your own open and withdrawn proposals, so one is found again wherever it sits in the text.
  const yours = $derived(set.proposals.filter((p) => isOwn(p, typist) && (p.state === "open" || p.state === "withdrawn")));
  /** Past five, four show and the rest fold, as in the lists above the text (SPEC §9); a row with Restore stays. Which set's are opened. */
  let allYours = $state<string>();
  const foldedYours = (at: number, p?: SnapProposal) => at >= 4 && manyYours && allYours !== set.id && !(p && restorable(set, p));
  /** Hands the keyboard to a row of "Yours", opening the list where it is folded away. */
  async function focusYours(id: string) {
    const row = () => document.querySelector<HTMLElement>(`[data-yours="${id}"]`);
    if (row()?.closest("[hidden]")) {
      allYours = set.id;
      await tick();
    }
    row()?.focus({ preventScroll: true });
  }
  let problem = $state<{ id: string; action: "withdraw" | "restore" | "update"; text: string; unsettled: boolean } | null>(null);
  /** The proposal just withdrawn from its note, and the block the note stood at: Restore takes its place. */
  let taken = $state<{ id: string; text: string; block: number } | null>(null);
  const takenBack = $derived(taken?.text === textKey ? set.proposals.find((p) => p.id === taken!.id && restorable(set, p)) : undefined);
  // "Could not be confirmed" and "could not refresh" are over once the record has been checked.
  $effect(() => {
    if ($writeRecovery === null && untrack(() => problem?.unsettled)) problem = null;
  });
  // The note withdraws by itself only once it is known that nothing goes with the proposal; otherwise its page names what does.
  const withdrawsOnPage = (p: SnapProposal) =>
    withdrawnWith(set, p).length > 0 || unchecked || !suggested || suggested.get(p.number)?.some((s) => s.open) === true;
  async function setWithdrawn(p: SnapProposal, action: "withdraw" | "restore", block?: number) {
    if (action === "withdraw" && withdrawsOnPage(p)) return navigate({ kind: "proposal", set: set.id, id: p.id });
    problem = null;
    const out = await saveWrite((post) =>
      post(`/api/proposal/${p.number}/withdraw`, {
        set: set.id,
        action,
        expectedRev: p.revision,
        date: new Date().toLocaleDateString("en-CA"),
      }),
    );
    const done = action === "withdraw" ? `#${p.id} withdrawn. You can restore it from “Yours” in this cycle.` : `#${p.id} restored.`;
    if (!landed(out, p, action)) return;
    toaster?.show(done);
    const here = taken?.id === p.id;
    taken = action === "withdraw" && block !== undefined ? { id: p.id, text: textKey, block } : null;
    await tick();
    // The note took the focus with it: what stands in its place has it, in view.
    if (taken) return document.querySelector<HTMLElement>("[data-restore]")?.focus();
    if (here && reach({ proposal: p.id })) return;
    await focusYours(p.id);
  }
  /** "Update" beside one's own proposal in "Waiting for you": the press its page has. */
  async function bringUp(p: SnapProposal) {
    problem = null;
    const out = await saveWrite((post) => post(`/api/proposal/${p.number}/rebase`, { set: set.id, expectedRev: p.revision }));
    if (!landed(out, p, "update")) return;
    toaster?.show(`#${p.id} is on the current text.`);
    await tick();
    await focusYours(p.id);
  }
  /** Whether the write is on the record; if not, or not known, what to say about it. */
  function landed(out: Awaited<ReturnType<typeof saveWrite>>, p: SnapProposal, action: "withdraw" | "restore" | "update"): boolean {
    const failed = (text: string, unsettled = false) => (problem = { id: p.id, action, text, unsettled });
    if (out.kind === "saved") return true;
    if (out.kind === "saved-refresh-failed") failed("Saved, but the page could not refresh. Reload to see it.", true);
    else if (out.kind === "uncertain") failed("The result could not be confirmed. Check the record before trying again.", true);
    else if (out.kind === "preflight-failed") failed(out.message);
    else {
      if (out.refusal.error === "signed-out") session.set(null);
      failed(refusalText(out.refusal));
    }
    return false;
  }
  // `note=<id>` in the link; an id this document does not draw is ignored.
  const noteUnit = $derived(note === undefined ? undefined : units.find((u) => notesOf(u).some((p) => p.id === note))?.first);
  // Once per link: typing on that paragraph takes its unit away and back, which must not scroll the page again.
  // A link is its document and its note: a proposal that changes two has the same note in each.
  let followed: string | undefined;
  $effect(() => {
    const [unit, id] = [noteUnit, note];
    const link = `${cur.id}:${id}`;
    if (id === undefined) followed = undefined;
    else if (unit !== undefined && link !== followed) {
      followed = link;
      untrack(() => void showNotes(unit, [id], "nearest").then(() => toNoteHead(unit, id)));
    }
  });

  /** One's own suggestion on a passage since changed, made again: the box on today's paragraph with the words suggested then typed. */
  const againOf = (idea: IdeaSummary) => {
    const placed = placements.get(idea.ideaId);
    const at = idea.mine && !idea.filed && !idea.resolvedAt && placed && typist.mayComment ? suggestedAgain(placed, cur.base.text) : null;
    return at ? () => suggestAgain(at) : undefined;
  };
  function suggestAgain({ start, end, words }: { start: number; end: number; words: string }) {
    if (typing && isDirty(typing)) return finishFirst();
    openDraft(start, end);
    const d = textDraft.get();
    if (!d || d.start !== start || d.target) return;
    // Other words this browser holds for the paragraph are what the box opened on: they stay.
    if (isDirty(d))
      return void toaster?.show(
        "This browser holds another change for this paragraph. Copy these words, then discard them to go on with it.",
      );
    change(set, { text: words });
  }
  $effect(() => () => again.set(null));
  // Asked for on the suggestion's own page: done once the list that says where its paragraph is has been read.
  $effect(() => {
    const asked = $again;
    if (!asked || !ideasRead) return;
    if (asked.set !== set.id || asked.owner !== $session?.activityOwner) return again.set(null);
    const idea = ideas.find((i) => i.ideaId === asked.ideaId);
    if (idea && idea.anchor.docId !== cur.id) return;
    untrack(() => {
      again.set(null);
      if (idea) againOf(idea)?.();
    });
  });

  const setView = (value: string) =>
    navigate({ kind: "text", set: set.id, ...(doc !== undefined && { doc }), ...(value === "adopted" && { view: "adopted" }) }, "replace");
  let moreOpen = $state(false);
  // Back from the sign-in trip, the chooser NewProposal opens must not sit inside a closed menu.
  $effect(() => {
    if ($pendingResume) moreOpen = true;
  });
  // The full editor opens where the passage sat, between the surrounding blocks.
  const cut = $derived.by(() => {
    const seed = edit?.passages[0];
    if (editProposal || !seed || seed.docId !== cur.id || seed.start >= seed.end) return null;
    const [start, end] = coverage?.docId === seed.docId ? coverage.range : [seed.start, seed.end];
    return { start, end };
  });
  const before = $derived(cut ? blocks.filter((b) => spanOf(b)[1] <= cut.start) : blocks);
  const after = $derived(cut ? blocks.filter((b) => spanOf(b)[0] >= cut.end) : []);
  const covered = $derived(cut ? blocks.filter((b) => spanOf(b)[1] > cut.start && spanOf(b)[0] < cut.end) : []);
  /** Close the editor; from in place, focus goes back to the first block it covered. */
  const closeEditor = async () => {
    const seed = cut ? edit?.passages[0] : undefined;
    const first = seed ? blocks.find((b) => spanOf(b)[1] > seed.start) : undefined;
    coverage = null;
    edit = null;
    editProposal = undefined;
    await tick();
    // Read the drafts again once the editor is gone: a Discard deletes its draft as it closes, after `edit` already changed.
    draftsRead++;
    if (!first) {
      if (meeting) showCurrent();
      return;
    }
    const target =
      first.kind === "heading"
        ? document.getElementById(`h-${first.line}`)
        : document.querySelector<HTMLElement>(`p[data-para^="${first.start}-"]`);
    if (!target) return;
    target.tabIndex = -1;
    target.focus();
  };
  // A document switch from outside (the back button) closes the editor; the typed wording stays as the draft.
  $effect(() => {
    if (edit && edit.passages[0] && edit.passages[0].docId !== cur.id) {
      coverage = null;
      edit = null;
      editProposal = undefined;
    }
  });
  const showDoc = (id: string) => {
    cameFrom = null;
    window.location.hash = hashFor({ kind: "text", set: set.id, doc: id, ...(view && { view }) });
  };

  // The chair's meeting: where they are is kept in this browser, everything else is the record.
  const meetKey = $derived(role === "chair" && $session?.activityOwner ? meetingKey($session.activityOwner, set.id) : null);
  $effect(() => (meetKey === null ? undefined : followMeeting(meetKey)));
  const kept = $derived(meetKey === null ? null : readMeeting($keptMeetings[meetKey] ?? null, set, role));
  const meeting = $derived(kept?.until === undefined ? kept : null);
  /** The meeting this page ended, by its two ends: another tab may keep a later one. */
  const ends = (m: Meeting | null) => (m?.until === undefined ? null : `${m.since}-${m.until}`);
  let endedHere = $state<string | null>(null);
  const keep = (m: Meeting | null) => {
    if (meetKey === null) return;
    endedHere = ends(m);
    keepMeeting(meetKey, m);
  };
  const resume = (m: Meeting) => {
    if (unsaved()) return;
    askStart = null;
    const { until: _, ...rest } = m;
    // Where it stopped, unless that item has closed since (an amendment folded in on ending).
    keep({ ...rest, cur: set.proposals.some((p) => p.id === m.cur && p.state === "open") ? m.cur : null });
    void toBar();
  };
  let startButton = $state<HTMLButtonElement>();
  let moreSummary = $state<HTMLElement>();
  const focusStart = async () => {
    await tick();
    // Under "More" where the column is narrow, so the menu's own summary takes focus there.
    if (startButton?.offsetParent) startButton.focus();
    else moreSummary?.focus();
  };
  // A meeting ended today says so again when its list comes up or goes, in case End's own send was lost (SPEC §5).
  // An older list says nothing: the set's one line may by now be another chair's.
  const endedToday = $derived(kept?.until !== undefined && kept.day === new Date().toLocaleDateString("en-CA"));
  // Whether it came up ended, not ended here: End sends for itself.
  const cameUpEnded = $derived(endedToday && kept !== null && endedHere !== ends(kept));
  $effect(() => {
    if (cameUpEnded && meetKey !== null) echoMeeting(meetKey, null);
  });
  const dismiss = async () => {
    if (endedToday && meetKey !== null) echoMeeting(meetKey, null);
    keep(null);
    await focusStart();
  };
  const toBar = async () => {
    await tick();
    document.querySelector<HTMLElement>(".meeting-bar .what")?.focus({ preventScroll: true });
  };
  // One that began after this page's last event: read the record again, and forget it when it is ahead of that too.
  let reread: string | null = null;
  $effect(() => {
    const [key, raw] = [meetKey, meetKey === null ? null : ($keptMeetings[meetKey] ?? null)];
    if (key === null || raw === reread || !isAhead(raw, set)) return;
    reread = raw;
    void refreshSnapshot().then(
      (fresh) => {
        const now = fresh.sets.find((s) => s.id === set.id);
        if (now && isAhead(raw, now) && keptMeetings.get()[key] === raw) keepMeeting(key, null);
      },
      () => {},
    );
  });
  const unsaved = () => {
    const d = textDraft.get();
    if (!edit && !(d && isDirty(d))) return false;
    finishFirst();
    return true;
  };
  /** The ended meeting whose uncopied list a start is asking about. */
  let askStart = $state<string | null>(null);
  let askNote = $state<HTMLElement>();
  const keepList = () => {
    askStart = null;
    void focusStart();
  };
  let starting = false;
  /** `cleared`: the ended meeting whose uncopied list the person said may go. */
  async function startMeeting(cleared: string | null = null) {
    if (starting || unsaved()) return;
    // Another tab may have begun one after this page was read.
    starting = true;
    await refreshSnapshot().catch(() => {});
    await tick();
    starting = false;
    if (meetKey === null || unsaved()) return;
    // A finished meeting's list is still up: the new one takes its place, as Dismiss would.
    if (!meeting) {
      if (
        kept &&
        cleared !== ends(kept) &&
        (minutesOf(set, kept).length || presentIn($keptMeetings[meetKey]).trim()) &&
        !isCopied(minutesText(set, kept))
      ) {
        askStart = ends(kept);
        await tick();
        askNote?.focus();
        return;
      }
      askStart = null;
      textDraft.set(null);
      unhide([...storedHidden()]);
      keep(newMeeting(set, new Date().toLocaleDateString("en-CA")));
    }
    await toBar();
  }
  // The meeting is about the changes, so a link to the adopted text alone does not hide them.
  $effect(() => {
    if (meeting && view === "adopted") untrack(() => setView("changes"));
  });
  /** The proposal drawn in the text for an item: itself, or what it amends. */
  const rootOf = (id: string): SnapProposal | undefined => {
    const p = set.proposals.find((x) => x.id === id);
    return p?.parentId === undefined ? p : rootOf(p.parentId);
  };
  const itemRoot = $derived(meeting?.cur ? rootOf(meeting.cur) : undefined);
  const itemUnit = $derived(itemRoot && showChanges ? units.find((u) => notesOf(u).some((p) => p.id === itemRoot.id))?.first : undefined);
  // Once per item. A link to a line or a note is followed first, and the item waits for the chair to move.
  // So is a link to another document than the item's.
  const placesOf = (root: SnapProposal) => set.config.documents.filter((d) => root.edits[d.id]?.length).map((d) => d.id);
  const elsewhere = () => doc !== undefined && !!itemRoot && placesOf(itemRoot).length > 0 && !placesOf(itemRoot).includes(doc);
  let shownItem: string | null = untrack(() => (note !== undefined || line !== undefined || elsewhere() ? (meeting?.cur ?? null) : null));
  let itemNote: string | null = null;
  let showAsked = $state(0);
  /** Goes to the bar's item again: the chair picked it in the list, or an editor closed and left the page elsewhere. */
  const showCurrent = () => {
    shownItem = null;
    showAsked++;
  };
  $effect(() => {
    void showAsked;
    const [id, root, here] = [meeting?.cur ?? null, itemRoot, cur.id];
    if (!meeting) shownItem = null;
    // Not before the changes are drawn: there is nothing to go to yet.
    if (id === null || !root || shownItem === id || !showChanges) return;
    const places = placesOf(root);
    // Another document opens first, and this runs again on it.
    if (places.length && !places.includes(here)) return untrack(() => showDoc(places[0]!));
    shownItem = id;
    untrack(() => void showItem(id, root.id));
  });
  async function showItem(id: string, root: string) {
    unhide([root]);
    const unit = itemUnit;
    if (unit === undefined) {
      if (itemNote !== null) openNotes = new Set([...openNotes].filter((k) => k !== itemNote));
      itemNote = null;
      return;
    }
    const key = noteKey(unit, root);
    // The note of the item before closes, unless the chair had it open already (one on this item's own paragraph closes all the same: below).
    const open = new Set(openNotes);
    if (itemNote !== null && itemNote !== key) open.delete(itemNote);
    itemNote = open.has(key) && itemNote !== key ? null : key;
    // Another note open on the same paragraph would stand above this one and push it off the screen: the bar's item is the one shown.
    for (const k of open) if (k !== key && k.startsWith(`${cur.id}:${unit}:`)) open.delete(k);
    openNotes = open.add(key);
    await tick();
    // Its own row: a section it adds is drawn after the paragraph's.
    const row = document.querySelector(`[data-unit="${unit}"]:has(.notes [data-proposal-id="${CSS.escape(root)}"])`);
    row?.scrollIntoView({ block: "start", behavior: "instant" });
    if (id !== root) row?.querySelector(`[data-amendment="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  let listOf = "";
  let ideasRead = $state(false);
  /** The document they are of: for a moment after a switch it is still the one before. */
  let ideasOf = $state("");
  /** The last read of them failed: an empty "Waiting for you" must not say nothing is waiting. */
  let ideasFailed = $state(false);

  $effect(() => {
    const who = $session;
    const setId = set.id;
    const docId = cur.id;
    void refetch;
    // Kept while the same list is read again, so open cards do not blink.
    const list = `${setId}:${docId}:${who?.activityOwner ?? ""}`;
    if (list !== listOf) {
      ideas = [];
      ideasRead = false;
      ideasFailed = false;
    }
    listOf = list;
    if (!mayComment(who, setId)) return;
    let mounted = true;
    let version = -1;
    let issued = 0;
    const read = async (alive = () => mounted) => {
      const request = ++issued;
      const current = () => mounted && alive() && request === issued && session.get() === who;
      const fresh = await loadPassages(setId, { docId }, current).catch((error: unknown) => {
        if (current()) ideasFailed = true;
        throw error;
      });
      if (!current()) return;
      ideasFailed = false;
      if (!fresh) {
        ideas = [];
        ideasRead = false;
        return;
      }
      if (fresh.dataVersion < version) return;
      version = fresh.dataVersion;
      ideas = fresh.ideas;
      earlierTexts = fresh.earlierTexts ?? {};
      ideasRead = true;
      ideasOf = docId;
      // The instance moved past the record held (a new audience, a filing): read it, as the proposal page does.
      if (isWorkerSnapshot(snapshot.get()) && fresh.dataVersion > (snapshot.get()?.revision ?? 0))
        await readPassively(undefined, current).catch(() => {});
    };
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => {
      mounted = false;
      stop();
    };
  });

  // Where the reader starts from: what is new is told against it (SPEC §9). Writes nothing once it is there.
  $effect(() => {
    if (!seenBy || !$session) return;
    const read = ideasRead && ideasOf === cur.id ? { docId: cur.id, list: ideas } : undefined;
    recordStart(seenBy, set, { name: $session.name, role }, read);
  });

  // Suggested wording on every open proposal of the set: "Waiting for you" is not only about the document on screen.
  let privately = $state.raw<{ who: typeof $session; setId: string; read: PrivateActivity }>();
  let unchecked = $state(false);
  // Withdrawn ones too: a suggestion that went with its proposal is still the writer's to be told about.
  // Closed ones only for someone whose "Yours" lists their suggestions.
  const openNumbers = $derived(
    set.proposals
      .filter((p) => p.state !== "closed" || !typist.mayPropose)
      .map((p) => p.number)
      .join(","),
  );
  const activity = $derived(privately?.who === $session && privately?.setId === set.id ? privately.read : undefined);
  const suggested = $derived(activity?.byNumber);
  // Who can propose sees those still open below their proposals. shortcut: adopted-text wording of the open document only, as that read is;
  // read every document's when a set has more than a couple.
  const mySuggestions = $derived(
    ownSuggestions(
      set,
      [...(suggested ?? [])].flatMap(([number, list]) => list.map(({ id, ...s }) => ({ number, suggestionId: id, ...s }))),
      ideas,
      typist.mayPropose,
      new Set(onToday.flatMap(({ idea, placed }) => (placed?.state === "changed" ? [idea.ideaId] : []))),
    ),
  );
  const aboveOwn = $derived(yours.length + mySuggestions.length > 0);
  const manyYours = $derived(yours.length + mySuggestions.length > 5);
  $effect(() => {
    const who = $session;
    const setId = set.id;
    const numbers = openNumbers ? openNumbers.split(",").map(Number) : [];
    void refetch;
    unchecked = false;
    if (!mayComment(who, setId)) return;
    const controller = new AbortController();
    let issued = 0;
    const read = async () => {
      const sequence = ++issued;
      const current = () => sequence === issued && !controller.signal.aborted && session.get() === who;
      try {
        const answer = await loadPrivateActivity(setId, numbers, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (!answer || !current()) return;
        privately = { who, setId, read: answer };
        unchecked = false;
      } catch (error) {
        if (!current()) return;
        const denied = error instanceof SuggestionActivityDenied;
        if (who && denied) void forgetPrivateActivity(who, setId, current, undefined, error.refused);
        if (denied) privately = undefined;
        unchecked = !denied;
      }
    };
    void read();
    const stop = watchPassage(read);
    return () => {
      controller.abort();
      stop();
    };
  });

  let refetch = $state(0);
  let toaster: { show: (text: string) => void } | undefined = $state();
  /** The heading whose "Cited in" list is open under it: one at a time, kept while its links are followed. */
  let citedOpen = $state<{ doc: string; sha: string | undefined; line: number } | null>(null);
  const cites = $derived(citesOf(set));
  async function showCited(line: number, menu: string) {
    // Closed here first: closing hands focus back to "…", which must not undo the move to the list.
    document.getElementById(menu)?.hidePopover();
    citedOpen = { doc: cur.id, sha: currentSha, line };
    await tick();
    const list = document.getElementById(`cited-${line}`) as HTMLDetailsElement | null;
    if (!list) return;
    list.open = true;
    list.querySelector("summary")?.focus();
  }
  function closeCited(line: number) {
    citedOpen = null;
    document.querySelector<HTMLElement>(`#h-${line} ~ button`)?.focus();
  }
  /** The section whose link the clipboard refused, and the link, to copy by hand. */
  let manualLink = $state<{ line: number; url: string } | null>(null);
  async function copySectionLink(line: number) {
    const at = linkPlace(blocks, structure, line);
    const url = new URL(
      hashFor({ kind: "text", set: set.id, doc: cur.id, line, ...(at && { at }), ...(view && { view }) }),
      window.location.href,
    ).href;
    if (await copyLink(url)) {
      manualLink = null;
      toaster?.show("Link copied.");
    } else manualLink = { line, url };
  }
  // The comment being written on this text: this person's, and not while the full editor is open.
  const commenting = $derived(
    !edit &&
      $textComment &&
      $textComment.set === set.id &&
      $textComment.doc === cur.id &&
      (!$session || $session.activityOwner === $textComment.owner)
      ? $textComment
      : null,
  );
  $effect(() => {
    const [owner, setId, open] = [$session?.activityOwner, set.id, $textComment];
    if (!owner) return;
    if (!open || open.owner !== owner || open.set !== setId) textComment.set(restoreComment(owner, setId));
  });
  function askAt(seed: Seed) {
    const owner = $session?.activityOwner;
    if (!owner || !seed.baseSha || seed.start >= seed.end) return;
    const open = textComment.get();
    if (open?.body.trim()) {
      const elsewhere = open.doc === cur.id ? undefined : titleOf(open.doc);
      toaster?.show(`Post or discard your comment${elsewhere ? ` on ${elsewhere}` : ""} first.`);
      const box = document.querySelector<HTMLElement>(".comment-box textarea");
      box?.scrollIntoView({ block: "center" });
      return box?.focus({ preventScroll: true });
    }
    if (open) forgetComment(open);
    // The words selected are what the thread quotes (SPEC §9); a selection the Worker would not match, or too long, falls back to the passage.
    const words = seed.highlight?.text.trim();
    const quote = words && words.length <= 5_000 && quoteWithin(words, base.slice(seed.start, seed.end).join("\n")) ? words : undefined;
    openComment(set, { doc: seed.docId, start: seed.start, end: seed.end, quote }, owner);
    void tick().then(() => {
      const field = document.querySelector<HTMLElement>(".comment-box textarea");
      field?.focus();
      field?.scrollIntoView({ block: "nearest" });
    });
  }
  $effect(() => {
    const done = $commentPosted;
    if (!done) return;
    const c = done.comment;
    const onScreen = () => c.set === set.id && c.doc === cur.id;
    // Let go only once it is said: leaving before that leaves it for the next visit.
    let live = true;
    void done.toast.then((text) => {
      if (!live || commentPosted.get() !== done) return;
      commentPosted.set(null);
      toaster?.show(onScreen() ? text : `Your comment${c.set === set.id ? ` on ${titleOf(c.doc)}` : ""} is posted.`);
    });
    untrack(() => {
      if (!onScreen()) return;
      openIdeas = new Set([...openIdeas, c.ideaId]);
      // Someone who left and came back is not pulled to the card.
      if (done.here) landing = c.ideaId;
      refetch++;
    });
    return () => (live = false);
  });
  /** The comment just posted, until the list brings its card. */
  let landing = $state<string | null>(null);
  $effect(() => {
    if (landing === null || !ideas.some((i) => i.ideaId === landing)) return;
    const id = landing;
    landing = null;
    void showIdea(id, "nearest");
  });
  const commentLost = $derived(
    !!commenting &&
      (commenting.baseSha !== currentSha || !blocks.some((b) => spanOf(b)[0] < commenting.end && spanOf(b)[1] >= commenting.end)),
  );
  /** "Adopted text only" leaves the comments, each without the wording others suggest on it: that is not the text's. */
  const shownInView = (items: IdeaSummary[]) =>
    view === "adopted" ? items.filter((i) => !i.filed && !i.changes?.length && !i.worded) : items;
  /** Comments whose passage no longer reads anywhere in the text: listed above it, having no section to hang on. */
  const offText = $derived(shownInView(visibleIdeas.filter((idea) => idea.anchor.sha !== currentSha)));
  /** The comments on today's text by the first line of the block they are drawn under. */
  const placed = $derived.by(() => {
    const at = new Map<number | undefined, IdeaSummary[]>();
    for (const idea of visibleIdeas) {
      if (idea.anchor.sha !== currentSha) continue;
      const start = cardPlace(blocks, idea.anchor.start);
      at.set(start, [...(at.get(start) ?? []), idea]);
    }
    return at;
  });
  const atPassage = (start: number) => placed.get(start) ?? [];
  const writingAt = $derived(commenting ? cardPlace(blocks, commenting.end - 1) : undefined);

  let sheetOpen = $state(false);
  let current = $state(-1);

  // A heading on the landing line (html's scroll padding plus its own scroll margin, where scrollIntoView
  // puts it) is current. Otherwise it is the last one in the upper third of the window, which is what is being read. At the bottom of the page the marker stays: a short last
  // section can never reach the line, and this keeps the entry the reader chose.
  // shortcut: reads layout on every scroll event; fine for a hundred headings, throttle if a document has many more.
  const track = () => {
    // While a change is being typed, the draft's own section is the current one.
    const own = typing && document.activeElement?.closest(".draft-row") ? headingOf(typing.start) : undefined;
    if (own !== undefined) return void (current = own);
    if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) return;
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    let at = -1;
    for (const line of headLines) {
      const el = document.getElementById(`h-${line}`);
      if (!el) continue;
      const past = el.getBoundingClientRect().top - pad - parseFloat(getComputedStyle(el).scrollMarginTop);
      if (past <= 1 || el.getBoundingClientRect().top <= window.innerHeight / 3) at = line;
      if (Math.abs(past) <= 1) break;
    }
    current = at;
  };
  $effect(() => {
    void headLines; // re-run when the document changes
    let alive = true;
    void tick().then(() => alive && track());
    const on = () => track();
    window.addEventListener("scroll", on, { passive: true });
    window.addEventListener("resize", on);
    window.addEventListener("focusin", on);
    return () => {
      alive = false;
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
      window.removeEventListener("focusin", on);
    };
  });

  $effect(() => keepPlace(() => document.querySelector<HTMLElement>("main textarea:focus")));

  // localStorage is not reactive: closing the editor (`edit`) is when a draft is kept or sent.
  let draftsRead = $state(0);
  // Drafts whose text or proposal has changed since: nothing reopens them, so they are shown to copy, never applied.
  const stranded = $derived.by(() => {
    void draftsRead;
    if (edit) return [];
    const open = typing ? keyOf(typing) : undefined;
    return staleDrafts(set, Object.keys(localStorage), $session?.activityOwner)
      .filter((s) => s.key !== open)
      .flatMap((s) => {
        const saved = readDraft(s.key, Number.MAX_SAFE_INTEGER, localStorage);
        // A group of separate proposals has its own list, "Review saved separate proposals".
        if (!saved || saved.motions) return [];
        // Only what was typed: not a title made from the change, nor what the proposal already says.
        const on = set.proposals.find((p) => p.id === s.target);
        const words = [
          saved.autoTitle || saved.title === on?.title ? "" : saved.title,
          saved.condition === on?.condition ? "" : saved.condition,
          saved.heading,
          // A title or reason typed alone is kept beside the paragraph as it stood.
          saved.text === saved.ground ? "" : saved.text,
          ...(saved.body ?? []).filter((b) => on?.body.find((o) => o.heading === b.heading)?.text !== b.text).map((b) => b.text),
        ]
          .filter((w) => w?.trim())
          .join("\n\n");
        if (!words && !saved.removed && saved.text && saved.text === saved.ground) return []; // says what the record says
        // Nothing but a strike has no words of its own, and is still unsent: it is listed so it can be discarded.
        return [{ ...s, words: words || (saved.removed ? "(You had removed this change.)" : "(You had struck this paragraph out.)") }];
      });
  });
  const dropDraft = (key: string) => {
    localStorage.removeItem(key);
    draftsRead++;
  };
  const unsentKeys = $derived.by(() => {
    void draftsRead;
    if (edit) return [];
    const gone = new Set(stranded.map((s) => s.key));
    return Object.keys(localStorage).filter((k) => !gone.has(k));
  });
  const unsent = $derived(unsentDrafts(unsentKeys, $session?.activityOwner, set.id));
  // The line leaves out the draft whose box is open: it is in front of the reader.
  const unsentClosed = $derived(typing ? unsentKeys.filter((k) => k !== keyOf(typing)) : unsentKeys);
  const unsentNote = $derived(unsentDrafts(unsentClosed, $session?.activityOwner, set.id));
  const unsentAt = $derived(unsentDraftAt(set, unsentClosed, $session?.activityOwner));
  // The draft the line's link asked for, opened once its document is the one shown.
  let reopening = $state<ReturnType<typeof unsentDraftAt>>(null);
  // Where the page was before a Contents jump, so one button can return there (the address bar holds no scroll position).
  let cameFrom = $state<number | null>(null);
  // Where the contents panel stands beside the text, the way back is in it; a strip over the text cut a line in half.
  const railShown = new MediaQuery("min-width: 48rem");
  // A meeting that starts or ends moves the reader by itself: the way back from before it means nothing.
  const inMeeting = $derived(!!meeting);
  $effect(() => {
    void inMeeting;
    untrack(() => (cameFrom = null));
  });
  // The way back is put away once the reader has gone back by themselves: it stayed over the text long after it meant anything.
  $effect(() => {
    const from = cameFrom;
    if (from === null) return;
    let away = false;
    const seen = () => {
      const near = Math.abs(window.scrollY - from) < window.innerHeight / 2;
      if (!near) away = true;
      else if (away) cameFrom = null;
    };
    window.addEventListener("scroll", seen, { passive: true });
    return () => window.removeEventListener("scroll", seen);
  });
  const goBack = () => {
    if (cameFrom !== null) {
      const top = cameFrom;
      window.scrollTo({ top });
      // The button goes away, so focus moves to the first heading at or below where the reader was.
      const near = [...document.querySelectorAll<HTMLElement>("[id^='h-']")].find(
        (h) => h.getBoundingClientRect().top + window.scrollY >= top,
      );
      near?.focus({ preventScroll: true });
    }
    cameFrom = null;
  };

  const go = async (line: number) => {
    if (sheetOpen) {
      sheetOpen = false;
      await tick();
    }
    cameFrom = window.scrollY;
    await tick(); // the bar with the way back is in place, so the heading lands below it
    const heading = document.getElementById(`h-${line}`);
    // A heading inside the passage being edited in place is hidden: go to the editor that stands in for it.
    if (!heading) return document.querySelector<HTMLElement>(".editor-in-place")?.scrollIntoView({ block: "start" });
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
    current = line;
  };

  /** The words of the heading a copied link was made to. Older links name a line alone. */
  const linkAt = $derived($route.kind === "text" && $route.set === set.id ? $route.at : undefined);
  /** Where the link leads in today's text; null when the section it names is not there. */
  const linkLine = $derived(linkAt === undefined ? line : lineOfLink(blocks, structure, { line, at: linkAt }));
  let linkLost = $state<HTMLElement>();
  // A place under another heading was the document's smaller unit (core/passageLink).
  const linkWord = $derived(unitWords(structure)[linkAt?.includes(".") ? "sub" : "top"]);
  /** The link already followed: a reload of the data (a comment posted further down) must not go there again. */
  let followedLink = "";
  $effect(() => {
    const at = linkLine;
    const docId = cur.id;
    const link = `${docId}:${line ?? ""}:${linkAt ?? ""}`;
    if (at === undefined) {
      followedLink = ""; // the link was left: following it again goes there again
      return;
    }
    let alive = true;
    void tick().then(() => {
      if (!alive || followedLink === link) return;
      if (at === null) {
        followedLink = link;
        return linkLost?.focus();
      }
      const target = document.getElementById(`h-${at}`) ?? document.querySelector<HTMLElement>(`[data-line="${at}"]`);
      if (!target || target.closest("[data-doc-id]")?.getAttribute("data-doc-id") !== docId) return;
      followedLink = link;
      target.tabIndex = -1;
      // A heading opens what the link is to, so it goes to the top; a line is read with what is round it.
      target.scrollIntoView({ block: target.id ? "start" : "center" });
      target.focus({ preventScroll: true });
    });
    return () => {
      alive = false;
    };
  });

  // After the line effect above, so the box takes the focus from the paragraph it opens on.
  $effect(() => {
    const r = reopening;
    if (!r || cur.id !== r.doc) return;
    untrack(() => {
      reopening = null;
      openDraft(
        r.start,
        r.end,
        set.proposals.find((p) => p.id === r.target),
      );
    });
  });

  $effect(() => {
    const line = current;
    if (line < 0) return;
    let alive = true;
    void tick().then(() => {
      if (!alive) return;
      const entry = document.querySelector<HTMLElement>('.rail .toc [aria-current="location"]');
      const list = entry?.closest<HTMLElement>(".rail-list");
      if (!entry || !list) return;
      const entryRect = entry.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      // A neighbour's height to spare on each side, below the pinned "Contents" label, so the entry is not on the edge.
      const above = listRect.top + (list.querySelector<HTMLElement>(":scope > .label")?.offsetHeight ?? 0) + entry.offsetHeight;
      const below = listRect.bottom - entry.offsetHeight;
      // Round outward: browsers can quantize scrollTop and leave a fractional edge clipped.
      if (entryRect.top < above) list.scrollTop -= Math.ceil(above - entryRect.top);
      else if (entryRect.bottom > below) list.scrollTop += Math.ceil(entryRect.bottom - below);
    });
    return () => {
      alive = false;
    };
  });
</script>

{#snippet moreYours()}
  {@const more = yours.length + mySuggestions.length - 4 - yours.slice(4).filter((p) => restorable(set, p)).length}
  {#if manyYours && more > 0}
    {@const open = allYours === set.id}
    <li class="above-action">
      <button type="button" class="btn is-plain" aria-expanded={open} onclick={() => (allYours = open ? undefined : set.id)}>
        {open ? "Show fewer" : `${more} more`}
      </button>
    </li>
  {/if}
{/snippet}

{#snippet contents(inRail: boolean)}
  <div class="rail-body">
    <!-- The document's name where the eye is once the page has scrolled, and the way to another (DESIGN §8). -->
    <div class="rail-doc">
      {#if edit || set.documents.length < 2}<p>{titleOf(cur.id)}</p>
      {:else if set.documents.length <= 4}
        <div class="seg" role="group" aria-label={inRail ? "Document" : "Text shown"}>
          {#each set.documents as d (d.id)}
            <button type="button" aria-pressed={d.id === cur.id} title={titleOf(d.id)} onclick={() => showDoc(d.id)}>
              {shortTitles.get(d.id)}
            </button>
          {/each}
        </div>
      {:else if inRail}
        <ChoicePicker
          label="Document"
          searchLabel="Find a document"
          value={cur.id}
          options={set.documents.map((d) => ({ value: d.id, label: titleOf(d.id) }))}
          nativeForShortList
          onChoose={showDoc}
        />
      {:else}
        <select class="input" aria-label="Text shown" value={cur.id} onchange={(e) => showDoc(e.currentTarget.value)}>
          {#each set.documents as d (d.id)}<option value={d.id}>{titleOf(d.id)}</option>{/each}
        </select>
      {/if}
    </div>
    <div class="rail-list">
      {#if inRail}<div class="label"><span>Contents</span></div>{/if}
      {#if toc.length === 0}
        <p class="meta">This document has no headings.</p>
      {:else}
        <Contents
          {toc}
          {current}
          {go}
          word={unitWords(set.config.documents.find((d) => d.id === cur.id)?.structure).sub}
          counts={view === "adopted" ? undefined : countWords(set, cur.id)}
          updated={view === "adopted"
            ? undefined
            : new Map([...articleCounts(set, cur.id, updated)].map(([at, n]) => [at, updatedWords(n)] as const))}
        />
      {/if}
    </div>
    {#if inRail && railShown.current && cameFrom !== null && !edit}
      <div class="way-back">
        <button type="button" class="btn is-plain" onclick={goBack}>Back to where you were</button>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet block(b: (typeof blocks)[number], printing = false)}
  {#if b.kind === "heading"}
    {@const headingId = printing ? undefined : `h-${b.line}`}
    <div class="sec-head">
      {#if b.level === 2}<h2 id={headingId} tabindex="-1">{b.text}</h2>
      {:else}<h3 id={headingId} tabindex="-1">{b.text}</h3>{/if}
      {#if !printing}{@render headExtras(b)}{/if}
    </div>
  {:else if printing}
    <p>{b.lines.join(" ")}</p>
  {:else}
    <p data-para={`${b.start}-${b.start + b.lines.length}`}>
      {#each b.lines as l, k (k)}{#if k > 0}{" "}{/if}<span class="line" data-line={b.start + k}>{l}</span>{/each}
    </p>
    {@render paraTools(b.start)}
    {@render thread(b.start)}
  {/if}
{/snippet}

{#snippet headExtras(b: Extract<(typeof blocks)[number], { kind: "heading" }>)}
  {@const menu = `heading-menu-${b.line}`}
  {@const cited = cites.get(`${cur.id}:${b.line}`)}
  {@const comment = () => askAt({ docId: cur.id, baseSha: currentSha, start: b.line, end: b.line + 1 })}
  {@const words = unitWords(set.config.documents.find((d) => d.id === cur.id)?.structure)}
  {@const word = b.level === 3 ? words.sub : words.top}
  <!-- One "…" menu at every width: a pair of buttons under every heading buries the text (DESIGN §8). -->
  <button
    type="button"
    class="btn is-plain is-icon no-print"
    popovertarget={menu}
    aria-label={`More about ${b.text}`}
    title={`More about ${b.text}`}
  >
    <Icon name="more" />
  </button>
  <Popover id={menu} beside>
    <!-- A phone's menu can stand well below its "…", over the next heading: it says whose it is. -->
    <span class="meta only-narrow">{b.text}</span>
    <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={() => void copySectionLink(b.line)}>Copy link</button>
    {#if cited}
      <button type="button" onclick={() => void showCited(b.line, menu)}>
        Cited in {cited.length} other {cited.length === 1 ? "place" : "places"}
      </button>
    {/if}
    {#if mayComment($session, set.id)}
      <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={comment}>Comment on this {word}</button>
    {/if}
    {#if mayPropose($session, set.id) && currentSha}
      <button
        type="button"
        popovertarget={menu}
        popovertargetaction="hide"
        onclick={() => openSeed({ docId: cur.id, start: b.line, end: b.line + 1, baseSha: currentSha, rename: true })}
      >
        Rename this heading
      </button>
      <!-- A `###` heading is the document's smaller unit (structure.level2): a whole one is added or struck from here. -->
      {#if b.level === 2}
        {@const add = () => {
          const at = afterLine(base, { line: b.line, level: 2, text: b.text });
          openSeed({ docId: cur.id, start: at, end: at, baseSha: currentSha, section: true });
        }}
        <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={add}>New {words.sub} in this {word}</button>
      {:else if b.level === 3}
        {@const after = () => {
          const at = afterLine(base, { line: b.line, level: 3, text: b.text });
          openSeed({ docId: cur.id, start: at, end: at, baseSha: currentSha, section: true });
        }}
        {@const strike = () => {
          const [start, end] = strikeRange(base, b.line);
          openSeed({ docId: cur.id, start, end, baseSha: currentSha, strike: true });
        }}
        <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={after}>Add another {word} after this</button>
        <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={strike}>Strike this {word}</button>
      {/if}
    {/if}
  </Popover>
  {#if manualLink?.line === b.line}<LinkField url={manualLink.url} onDone={() => (manualLink = null)} />{/if}
  {#if cited && citedOpen?.doc === cur.id && citedOpen.sha === currentSha && citedOpen.line === b.line}
    <CitedElsewhere
      {set}
      rows={cited}
      docs={[cur.id]}
      id={`cited-${b.line}`}
      href={({ doc, line }) => hashFor({ kind: "text", set: set.id, doc, line, ...(view && { view }) })}
      onClose={() => closeCited(b.line)}
    />
  {/if}
  {@render thread(b.line)}
{/snippet}

<!-- The keyboard's and a finger's way to type on a paragraph; a mouse just clicks the words. -->
{#snippet paraTools(line: number)}
  {#if offered?.line === line && !edit && paraAt.has(line)}
    {@const span = spanOf(paraAt.get(line)!)}
    {@const on = set.proposals.filter((p) => offered!.ids.includes(p.id))}
    <div class="toolbar no-print" role="group" aria-label="This sentence is already changed">
      <p class="meta">{listed(on.map((p) => p.id))} already {on.length === 1 ? "changes" : "change"} this sentence.</p>
      <!-- Where a behind proposal offers no amendment, say what has to be updated first. -->
      {#each new Set(on
          .filter((p) => !typeOn(set, p, cur.id, span, typist)?.save)
          .map((p) => waitsFor(set, p, typist))
          .filter(Boolean)) as why (why)}<p class="meta">{why}</p>{/each}
      {#each on.filter((p) => typeOn(set, p, cur.id, span, typist)) as p (p.id)}
        <button type="button" class="btn" onclick={() => changeWording(p, ...span)}>
          {typist.redacted || typeOn(set, p, cur.id, span, typist)?.save
            ? "Change"
            : typeOn(set, p, cur.id, span, typist)?.amend
              ? "Propose an amendment to"
              : "Suggest a change to"}
          #{p.id}
        </button>
      {/each}
      <button type="button" class="btn is-plain" onclick={() => void openDraft(...span)}>
        {typist.mayPropose ? "Propose" : "Suggest"} a different wording
      </button>
    </div>
  {/if}
  {#if typist.mayComment && !edit && paraAt.has(line)}
    {@const span = spanOf(paraAt.get(line)!)}
    <div class="para-tools no-print" class:is-open={tapped === line}>
      <button type="button" class="btn is-plain" data-change={line} onclick={() => void openDraft(...span)}>
        {tapped === line ? "Change" : "Change this paragraph"}
      </button>
      {#if tapped === line && currentSha}
        <button
          type="button"
          class="btn is-plain"
          onclick={() => askAt({ docId: cur.id, baseSha: currentSha, start: span[0], end: span[1] })}
        >
          Comment
        </button>
      {/if}
    </div>
  {/if}
{/snippet}

<!-- The paragraph being typed on, with what it changes under it; `b` is absent when the adopted text has moved under the draft. -->
{#snippet draftRow(b: (typeof blocks)[number] | undefined)}
  {#if typing}
    {@const d = typing}
    {#key `${d.start}:${d.target?.id ?? ""}`}
      <div class="text-row draft-row">
        <div class="text-cell">
          <div class="no-print">
            <!-- Read-only while a send is in flight: words typed then would be lost when it lands. And until it is known whether
              anything typed can be sent; a chair can always record the wording. -->
            <ChangeField
              text={d.text}
              caption={captionOf(d)}
              caret={caretStart}
              readonly={$writeRecovery === "pending" || held || (reading !== null && !typingHow?.agree)}
              onInput={(text) => change(set, { text }, typingOn)}
            />
          </div>
          <div class="notes no-print">
            <ChangeCard
              {set}
              {d}
              p={typingOn}
              can={typingHow}
              to={suggestee}
              redacted={typist.redacted}
              {reading}
              bind:held
              inMeeting={!!meeting && d.target?.id === meeting.cur}
              onRead={() => askAgain++}
              {stale}
              onType={(patch) => change(set, patch, typingOn)}
              onSent={sent}
              onDiscard={() => void discardDraft()}
              onSwitch={(mode) => void switchTo(d, mode)}
              onFull={() => {
                // From a suggestion the chair goes on to record agreed wording; the full editor makes no suggestions.
                const on = d.mode === "suggest" ? carryOn({ ...d, title: null, reason: "" }, "agree") : d;
                if (on) openFull(on);
              }}
            />
          </div>
          {#if b}<div class="print-only">{@render block(b, true)}</div>
            {@render thread(spanOf(b)[0])}{/if}
        </div>
      </div>
    {/key}
  {/if}
{/snippet}

{#snippet card(idea: IdeaSummary)}
  {@const placed = placements.get(idea.ideaId)}
  <IdeaCard
    setId={set.id}
    {idea}
    open={openIdeas.has(idea.ideaId)}
    onToggle={() => toggleIdea(idea.ideaId)}
    onChanged={() => refetch++}
    unfit={!!placed && placed.state !== "fits"}
    onAgain={againOf(idea)}
  >
    {#if placed}<IdeaWording id={idea.ideaId} {placed} now={cur.base.text} />{/if}
  </IdeaCard>
{/snippet}

<!-- What is said about the block that starts at line `start` (core/outline `cardPlace`): the comment being written, then the comments
  and suggested wording there, in one `.cards`. -->
{#snippet thread(start: number)}
  {@const here = shownInView(atPassage(start))}
  {@const said = here.filter((i) => !i.filed)}
  {@const writing = commenting && !commentLost && writingAt === start ? commenting : null}
  {#if writing || said.length}
    <div class="cards no-print">
      {#if writing}{#key writing.ideaId}<CommentBox c={writing} stale={false} quiet={!!typing} />{/key}{/if}
      {#each said as idea (idea.ideaId)}{@render card(idea)}{/each}
    </div>
  {/if}
  <!-- A filed one whose proposal has its note right here would be the same title twice. -->
  {@const noted = new Set(
    showChanges
      ? units
          .filter((u) => u.lo <= start && start < u.hi)
          .flatMap(notesOf)
          .map((p) => p.id)
      : [],
  )}
  {@render ideaLinks(here.filter((i) => i.filed && !noted.has(i.filed.id)))}
{/snippet}

{#snippet headingExtras(at: number)}
  {@const b = headingAt.get(at)}
  {#if b}{@render headExtras(b)}{/if}
{/snippet}

{#snippet ideaLinks(items: IdeaSummary[])}
  {#if items.length > 0}
    <ul class="no-print">
      {#each items as idea (idea.ideaId)}
        <li>
          <a href={hashFor({ kind: "idea", set: set.id, ideaId: idea.ideaId })}>{foldedTitle(idea.title)}</a><span class="meta">
            {DOT}{idea.author}{idea.resolvedAt ? `${DOT}Resolved` : ""}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<svelte:window
  onpointerdown={(e) => {
    // "More" is a menu: a press outside it, or Escape, puts it away. Its dialogs stand inside it, so they do not count as outside.
    if (moreOpen && !(e.target as Element).closest(".more")) moreOpen = false;
  }}
  onkeydown={(e) => {
    if (e.key !== "Escape" || !moreOpen || e.defaultPrevented || (e.target as Element).closest("dialog")) return;
    moreOpen = false;
    document.querySelector<HTMLElement>(".more > summary")?.focus();
  }}
  onbeforeprint={() =>
    flushSync(() => {
      printedAt = new Date();
    })}
/>

<main>
  <div class="no-print"><RecoveryBar /></div>
  {#if !edit}
    <EditPopover
      resolve={(pick) =>
        selectionActions({
          set,
          who: $session,
          pick,
          docId: cur.id,
          propose: (seed) => {
            // Wording inside one paragraph is typed where it stands.
            const block = paraHolding(seed.start);
            if (block && seed.end <= spanOf(block)[1]) return void openDraft(...spanOf(block), undefined, seed.highlight);
            // Several paragraphs need the full editor, which only proposes.
            if (!typist.mayPropose) return toaster?.show("Select words in one paragraph to change them.");
            coverage = null;
            editProposal = undefined;
            edit = { passages: [seed] };
          },
          ask: askAt,
          comment: commentInNote,
          typed: true,
        })}
    />
  {:else if !cut && edit.passages[0]?.docId === cur.id}
    <Editor
      {set}
      proposal={edit.amend ? undefined : editProposal}
      parent={edit.amend ? editProposal : undefined}
      open={edit}
      onClose={closeEditor}
    />
  {/if}
  <div class="workspace">
    <!-- One switch on a screen: where the contents panel stands beside the text, the switch is the one in it. -->
    {#if !edit && !railShown.current && set.documents.length >= 2 && set.documents.length <= 4}
      <div class="scroll-x doc-switch no-print">
        <div class="seg" role="group" aria-label="Document">
          {#each set.documents as d (d.id)}
            <button type="button" aria-pressed={d.id === cur.id} title={titleOf(d.id)} onclick={() => showDoc(d.id)}>
              {shortTitles.get(d.id)}
            </button>
          {/each}
        </div>
      </div>
    {:else if !edit && !railShown.current && set.documents.length > 4}
      <div class="doc-switch no-print">
        <ChoicePicker
          label="Document"
          searchLabel="Find a document"
          value={cur.id}
          options={set.documents.map((d) => ({ value: d.id, label: titleOf(d.id) }))}
          nativeForShortList
          onChoose={showDoc}
        />
      </div>
    {/if}
    <nav class="rail no-print" aria-label="Contents">{@render contents(true)}</nav>
    <div>
      {#if cameFrom !== null && !edit && !railShown.current}
        <div class="sticky-tools is-back no-print">
          <button type="button" class="btn is-plain" onclick={goBack}>Back to where you were</button>
        </div>
      {/if}
      <div class="head">
        <p class="label">Adopted text</p>
        <h1>{titleOf(cur.id)}</h1>
        <p class="meta print-only">Edition {cur.base.sha.slice(0, 12)} · Printed {fmtLocalDate(printedAt.toISOString())}</p>
        {#if adopted || cur.changed}
          <p class="meta">
            {#if adopted}Adopted {adopted}{/if}{#if cur.changed}<span class="no-print">
                {adopted ? DOT : ""}<a href={hashFor({ kind: "changes", set: set.id, doc: cur.id })}>What changed</a>
              </span>{/if}
          </p>
        {/if}
        {#if visitor}
          <p class="meta no-print">
            You are reading the committee’s record. Only committee members can comment or propose.{#if typist.redacted}{" "}Names are
              hidden.{/if}
          </p>
        {/if}
        {#if linkLine === null}
          <p class="notice is-info no-print" role="status" tabindex="-1" bind:this={linkLost}>
            This link was made to a {linkWord} that is not in this text under that name. It may have been renamed or taken out.
          </p>
        {/if}
        {#if !edit}
          <div class="toolbar no-print">
            {#if meeting}<p class="meta">Meeting in progress.</p>
            {:else}
              <Seg
                label="What to show"
                name="view"
                options={[
                  { value: "changes", label: "With proposed changes" },
                  { value: "adopted", label: "Adopted text only" },
                ]}
                bind:value={() => view ?? "changes", setView}
              />
            {/if}
            <!-- After the switch: on a phone it shares a row with "More". -->
            <button type="button" class="btn is-plain contents-inline" onclick={() => (sheetOpen = true)}>Contents</button>
            <a class="btn is-plain report-inline" href={hashFor({ kind: "reports", set: set.id })}>Report</a>
            {#if meetKey !== null && !meeting}
              <button
                type="button"
                class="btn start-meeting"
                bind:this={startButton}
                disabled={!!$writeRecovery}
                onclick={() => void startMeeting()}
              >
                Start meeting
              </button>
            {/if}
            <details class="more no-print" bind:open={moreOpen}>
              <summary class="btn is-plain" bind:this={moreSummary}>More</summary>
              <div class="menu">
                {#if meetKey !== null && !meeting}
                  <button
                    type="button"
                    class="btn is-plain meeting-more"
                    disabled={!!$writeRecovery}
                    onclick={() => {
                      moreOpen = false;
                      void startMeeting();
                    }}
                  >
                    Start meeting
                  </button>
                {/if}
                <a class="btn is-plain report-more" href={hashFor({ kind: "reports", set: set.id })}>Report</a>
                {#if !visitor}<NewProposal {set} docId={cur.id} />{/if}
                <button
                  type="button"
                  class="btn is-plain"
                  onclick={() => download(`${cur.id}.md`, new Blob([cur.base.text], { type: "text/markdown;charset=utf-8" }))}
                >
                  Download (Markdown)
                </button>
                <button
                  type="button"
                  class="btn is-plain"
                  onclick={() =>
                    download(
                      `${cur.id}.docx`,
                      new Blob([adoptedDocx(titleOf(cur.id), cur.base.text, adopted)], {
                        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                      }),
                    )}
                >
                  Download adopted text (Word)
                </button>
                <button type="button" class="btn is-plain" onclick={() => window.print()}>Print the adopted text</button>
                {#if unsent > 0 && $session?.activityOwner}
                  {#key set.id + "/" + $session.activityOwner}
                    <SavedMotions setId={set.id} owner={$session.activityOwner} />
                  {/key}
                {/if}
              </div>
            </details>
          </div>
          {#if kept && !meeting}
            {#if askStart === ends(kept)}
              <p role="alert" class="toolbar no-print" tabindex="-1" bind:this={askNote}>
                The list for the minutes has not been copied. Starting a meeting clears it.
                <button type="button" class="btn" disabled={!!$writeRecovery} onclick={() => void startMeeting(askStart)}>
                  Start the meeting
                </button>
                <button type="button" class="btn is-plain" onclick={keepList}>Go back</button>
              </p>
            {/if}
            <MeetingMinutes
              {set}
              m={kept}
              fresh={endedHere === ends(kept)}
              toast={(text) => toaster?.show(text)}
              oncopied={() => (askStart = null)}
              onResume={() => resume(kept)}
              onDismiss={() => void dismiss()}
            />
          {/if}
        {/if}
        {#if showChanges || (!edit && mayComment($session, set.id))}
          {@const count = drawn.length - hiddenIds.size}
          <p class="meta no-print">
            {#if showChanges}
              {count} proposed {count === 1 ? "change is" : "changes are"} shown in the text.
              {#if unfitted.length}
                {unfitted.length} more {unfitted.length === 1
                  ? "is not shown because it no longer fits"
                  : "are not shown because they no longer fit"}
                the adopted text:
                {#each unfitted as p, i (p.id)}{i > 0 ? ", " : ""}<a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>
                    #{p.id}
                  </a>{/each}.
              {/if}
              {#if hiddenIds.size}
                <button type="button" class="btn is-plain show-all" onclick={showAll}>{hiddenIds.size} hidden. Show all</button>
              {/if}
            {/if}
            {#if !edit && mayComment($session, set.id)}
              <span class="help">
                Click or tap a paragraph to {typist.mayPropose ? "change it" : "suggest a change"}, or select text to comment.
              </span>
            {/if}
          </p>
        {/if}
        <div class="doc-notes no-print">
          {#if roleLine && !edit}
            <p class="notice is-info" role="status">
              <span>{roleLine}</span>
              <button type="button" class="btn is-plain" onclick={() => void roleTold()}>Done</button>
            </p>
          {/if}
          {#if !edit && role && $session}
            <AboveText
              {set}
              who={{ name: $session.name, role }}
              ideas={onToday.map((at) => at.idea)}
              {activity}
              unchecked={unchecked || ideasFailed}
              owner={seenBy}
              ideasRead={ideasRead && ideasOf === cur.id}
              {reach}
              onUpdate={(p) => void bringUp(p)}
              busy={!!$writeRecovery}
              docId={cur.id}
            >
              {#if aboveOwn}
                <div role="group" aria-label="Yours">
                  <span class="meta">Yours</span>
                  <ul class="above-rows">
                    {#each yours as p, i (p.id)}
                      {@const elsewhere = otherDocument(set.config.documents, changesIn(p), cur.id)}
                      {#if i === 4}{@render moreYours()}{/if}
                      <li class="waiting-line" hidden={foldedYours(i, p)}>
                        <span>
                          <a data-yours={p.id} href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id} {p.title}</a><span
                            class="meta"
                          >
                            <!-- The first tag's dot holds the title; a later one holds the tag before it, and the line may break after it. -->
                            {#each [elsewhere, missingReason(set, p) ? "no reason yet" : "", ownTag(set, p)].filter((t) => !!t) as tag, i (i)}{i
                                ? "\u00a0· "
                                : DOT}<span class="yours-tag">{unbroken(tag!)}</span>{/each}
                          </span>
                        </span>
                        {#if restorable(set, p)}
                          <button
                            type="button"
                            class="btn is-plain"
                            disabled={!!$writeRecovery}
                            onclick={() => void setWithdrawn(p, "restore")}
                          >
                            Restore
                          </button>
                        {/if}
                      </li>
                    {/each}
                    {#each mySuggestions as s, j (s.key)}
                      {@const on = "ideaId" in s.to ? undefined : set.proposals.find((p) => "proposal" in s.to && p.id === s.to.proposal)}
                      {@const elsewhere = on && otherDocument(set.config.documents, changesIn(on), cur.id)}
                      {#if yours.length + j === 4}{@render moreYours()}{/if}
                      <li class="waiting-line" hidden={foldedYours(yours.length + j)}>
                        <span>
                          <a
                            href={hashFor(
                              "ideaId" in s.to
                                ? { kind: "idea", set: set.id, ideaId: s.to.ideaId }
                                : { kind: "proposal", set: set.id, id: s.to.proposal, activity: "suggestions" },
                            )}
                          >
                            {foldedTitle(s.title)}
                          </a><span class="meta">
                            {DOT}<span class="yours-tag">{s.outcome}</span>{#if elsewhere}{"\u00a0· "}<span class="yours-tag">
                                {elsewhere}
                              </span>{/if}
                          </span>
                        </span>
                      </li>
                    {/each}
                  </ul>
                </div>
              {/if}
            </AboveText>
          {/if}
        </div>
        {#if problem && (problem.action === "update" || (problem.action === "restore" && takenBack?.id !== problem.id))}
          <p class="notice no-print" role="alert">{problem.text}</p>
        {/if}
        {#each stranded as s (s.key)}
          <div class="field no-print">
            <label for={s.key}>
              You typed this {s.target ? `on #${s.target}` : `on ${titleOf(s.doc)}`} before it changed. Copy what you still want.
            </label>
            <textarea id={s.key} class="is-rule" rows="3" readonly value={s.words}></textarea>
            <div class="toolbar">
              <button type="button" class="btn is-plain" onclick={() => dropDraft(s.key)}>Discard these words</button>
            </div>
          </div>
        {/each}
        {#if unsentNote > 0 && !edit}{@const count = unsentNote === 1 ? "1 unsent draft" : `${unsentNote} unsent drafts`}
          <p class="meta no-print">
            You have {#if unsentAt}<a
                href={hashFor({ kind: "text", set: set.id, doc: unsentAt.doc, line: unsentAt.line })}
                onclick={(e) => {
                  // Opened in another tab or window, this page does not move, so it opens nothing.
                  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                  // Gone there first: arriving after the full editor had opened, it asked whether to discard the draft.
                  e.preventDefault();
                  const at = unsentAt!;
                  navigate({ kind: "text", set: set.id, doc: at.doc, line: at.line });
                  reopening = at;
                }}
              >
                {count}
              </a>{:else}{count}{/if} of wording in this browser. Open the same paragraph again, on the adopted wording or the same proposal,
            to carry on.
          </p>{/if}
        {#if ideas.some((idea) => idea.resolvedAt)}
          <button type="button" class="btn is-plain no-print" aria-pressed={showResolved} onclick={() => (showResolved = !showResolved)}>
            {showResolved ? "Hide resolved" : "Show resolved"}
          </button>
        {/if}
        <div class="doc-notes no-print">
          {#if offText.length}
            <div class="above no-print">
              <div role="group" aria-label="Comments on passages no longer in the text" class="off-text">
                <span class="meta">Comments on passages no longer in the text</span>
                <ul class="above-rows">
                  {#each offText as idea (idea.ideaId)}
                    <li>
                      <a href={hashFor({ kind: "idea", set: set.id, ideaId: idea.ideaId })}>{foldedTitle(idea.title)}</a><span class="meta">
                        {DOT}{idea.author}{idea.resolvedAt ? `${DOT}Resolved` : ""}
                      </span>
                      {#if idea.earlierExcerpt}
                        <blockquote>{threadQuote({ excerpt: idea.earlierExcerpt, quote: idea.quote })}</blockquote>
                      {/if}
                    </li>
                  {/each}
                </ul>
              </div>
            </div>
          {/if}
        </div>
      </div>
      {#if before.length > 0 || !cut}
        <!-- The keyboard path to a note is its own button; this is the pointer's shortcut from the changed words. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <article class="doc" data-doc-id={cur.id} bind:this={article} onclick={openFromWords}>
          {#if commenting && commentLost}<CommentBox c={commenting} stale quiet={!!typing} />{/if}
          {#if typing && typingBlock < 0}{@render draftRow(undefined)}{/if}
          {#each before as b, i (i)}
            {#if typing && i === typingBlock}
              {@render draftRow(b)}
            {:else if unitAt.has(i)}
              {@const u = unitAt.get(i)!}
              {@const drawnIn = rowsOf(u)}
              {#if drawnIn.plain}{#each blocks.slice(u.first, u.last + 1) as ub, k (k)}{@render block(ub)}{/each}{/if}
              {#each drawnIn.rows as row (row.own)}
                <div
                  class="text-row"
                  class:no-print={!row.own}
                  class:is-now={u.first === itemUnit && row.notes.some((p) => p.id === itemRoot?.id)}
                  data-unit={u.first}
                >
                  <div class="text-cell" {@attach cellHeight}>
                    <div class="no-print">
                      <DrawnText
                        blocks={drawnBlocks(base, [row.lo, row.hi], visibleSegments, editsMap)}
                        {base}
                        edits={editsMap}
                        {authorOf}
                        {blankDefs}
                        onShowOnly={hide}
                        extras={headingExtras}
                        after={paraTools}
                        current={itemRoot?.id}
                        keptAs={`${textKey}/${row.lo}`}
                        numbered
                      />
                      {#each row.own ? blocks.slice(u.first, u.last + 1) : [] as ub, k (k)}
                        {#if ub.kind === "para"}{@render thread(ub.start)}{/if}
                      {/each}
                    </div>
                    <!-- Printed as "Adopted text": the adopted wording, never the proposed change. -->
                    {#if row.own}<div class="print-only">
                        {#each blocks.slice(u.first, u.last + 1) as hb, k (k)}{@render block(hb, true)}{/each}
                      </div>{/if}
                  </div>
                  <div class="notes no-print">
                    {#each row.notes as p (p.id)}
                      {@const how = offIds.has(p.id) ? null : typeOn(set, p, cur.id, wordingRange(p, u), typist)}
                      <ProposalNote
                        {set}
                        {p}
                        {role}
                        inBar={meeting?.cur ?? undefined}
                        docId={cur.id}
                        open={openNotes.has(noteKey(u.first, p.id))}
                        hidden={hiddenIds.has(p.id)}
                        off={offIds.has(p.id)}
                        competes={offIds.has(p.id) ? [] : competes(p.id)}
                        onToggle={() => toggleNote(noteKey(u.first, p.id))}
                        owner={seenBy}
                        writing={writingIn === noteKey(u.first, p.id)}
                        quiet={!!typing || !!commenting}
                        updated={updated.includes(p)}
                        suggested={suggested?.get(p.number) ?? []}
                        ownComments={activity?.ownComments}
                        onSuggestions={() => refetch++}
                        onWrite={() => void writeIn(u.first, p)}
                        toast={(text) => toaster?.show(text)}
                        onHide={() => (hiddenIds.has(p.id) ? unhide([p.id]) : hide([p.id]))}
                        onShowOnly={drawn.length > 1 ? () => showOnly(p.id) : undefined}
                        onShowAll={hiddenIds.size && drawn.length - hiddenIds.size === 1 ? showAll : undefined}
                        busy={!!$writeRecovery}
                        problem={problem?.id === p.id && problem.action === "withdraw" ? problem.text : undefined}
                        waits={(q) => waitsFor(set, q, typist)}
                        onWithdraw={isOwn(p, typist) && withdrawable(set, p) ? () => void setWithdrawn(p, "withdraw", u.last) : undefined}
                        byPage={withdrawsOnPage(p)}
                        onChange={how ? () => void changeWording(p, ...wordingRange(p, u)) : undefined}
                        suggestOnly={!!how && !how.save && !how.agree && !how.amend}
                        barred={typist.mayComment &&
                          !typist.mayPropose &&
                          !p.passedFirst &&
                          !p.minorityReport &&
                          (p.locked || isDecided(set, p))}
                      />
                    {/each}
                  </div>
                </div>
              {/each}
            {:else if !inUnit.has(i)}{@render block(b)}{/if}
            {#if takenBack && taken?.block === i}
              {@const p = takenBack}
              <div class="toolbar no-print">
                <p class="meta">#{p.id} is withdrawn.</p>
                <button
                  type="button"
                  class="btn"
                  data-restore
                  aria-label={`Restore #${p.id}`}
                  disabled={!!$writeRecovery}
                  onclick={() => void setWithdrawn(p, "restore")}
                >
                  Restore
                </button>
                {#if problem?.id === p.id && problem.action === "restore"}<p class="notice" role="alert">{problem.text}</p>{/if}
              </div>
            {/if}
          {/each}
        </article>
      {/if}
      {#if cut && edit}
        <Editor {set} inPlace open={edit} onClose={closeEditor} onCoverage={(docId, range) => (coverage = { docId, range })} />
        <!-- The editor stands where these paragraphs were; what was said about them stays in reach. -->
        {#each covered as b (spanOf(b)[0])}{@render thread(spanOf(b)[0])}{/each}
        <div class="doc print-only">
          {#each covered as b, i (i)}{@render block(b, true)}{/each}
        </div>
        <article class="doc" data-doc-id={cur.id}>
          {#each after as b, i (i)}{@render block(b)}{/each}
        </article>
      {/if}
      {#if porcupineVisit && $snapshot?.easterEggs !== false}<Porcupine />{/if}
    </div>
  </div>
  {#if meeting}
    <MeetingBar
      {set}
      m={meeting}
      {role}
      unanswered={(number) => (suggested?.get(number) ?? []).filter((s) => s.open).length}
      blocked={unsaved}
      toast={(text) => toaster?.show(text)}
      onKeep={keep}
      onShow={showCurrent}
      onHere={(item) => meetKey && echoMeeting(meetKey, item)}
    />
  {/if}
  {#if !edit}<button type="button" class="btn sel-btn no-print" use:tuck onclick={() => (sheetOpen = true)}> Contents </button>{/if}
  <Sheet bind:open={sheetOpen} title="Contents">{@render contents(false)}</Sheet>
  <Toast bind:this={toaster} />
</main>

<style>
  /* On a phone the button's own height would space its sentence unevenly: it takes a line of its own. */
  @media (width < 48rem) {
    .show-all {
      display: flex;
    }
  }
  /* A tag in "Yours" stays whole: the line breaks between tags. */
  .yours-tag {
    white-space: nowrap;
  }
  .doc-switch {
    margin-bottom: var(--s-5);
  }
  /* Under the list, which gives it the room: the entries above do not move when it comes. */
  .way-back {
    flex: none;
    margin-top: var(--s-2);
  }
  /* A ground of its own: on the page's colour, a line scrolling under the bare button looked cut in half. */
  .sticky-tools.is-back {
    background: var(--surface);
    border-bottom: 0;
    border-radius: var(--r-1);
  }
  /* Pinned over the list, which scrolls under it. */
  .rail-doc {
    flex: none;
    margin-bottom: var(--s-3);
  }
  .rail-doc p {
    margin: 0;
    font-weight: 600;
  }
  .rail-doc .seg,
  .rail-doc select {
    width: 100%;
  }
  .rail-doc .seg button {
    flex: 1 1 auto;
    min-width: 0;
    line-height: 1.3;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .off-text > * {
    grid-column: 1 / -1;
  }
  .off-text li {
    display: block;
    padding-block: var(--s-1);
  }
  .off-text blockquote {
    margin: 0;
    padding-left: var(--s-3);
    border-left: 2px solid var(--line-strong);
    color: var(--ink-2);
  }
  /* On a phone two long titles side by side would cut one off (DESIGN §8): they share the row and wrap. */
  @media (width < 48rem) {
    .doc-switch .seg,
    .doc-switch .seg button {
      flex: 1 1 auto;
      min-width: 0;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
  /* The floating Contents button's stand-in while the lists above the text have something to say, on the widths that have one. */
  main:not(:has(:global(.above > :not([hidden])))) .contents-inline {
    display: none;
  }
  @media (width >= 48rem) {
    .contents-inline {
      display: none;
    }
  }
  /* "More" floats its actions over the page, like the other menus (DESIGN §7). */
  .more {
    position: relative;
  }
  /* One row under the title for a chair (DESIGN §7): where the rail leaves the column narrow, "Report" is under "More". */
  .report-more,
  .meeting-more {
    display: none;
  }
  @media (48rem <= width < 64rem) {
    .head > .toolbar:has(> .start-meeting) {
      gap: var(--s-2);
    }
    .head > .toolbar:has(> .start-meeting) :global(.seg label) {
      padding-inline: var(--s-2);
    }
    .head > .toolbar:has(> .start-meeting) .report-inline {
      display: none;
    }
    .head > .toolbar:has(> .start-meeting) .report-more {
      display: flex;
    }
  }
  /* Below 56rem "Report" is under "More" for everyone: between 48 and 56rem "More" stood alone on a second line, and a phone has
     Reports in its tabs and no room for a third button. */
  @media (width < 56rem) {
    .head > .toolbar > .report-inline {
      display: none;
    }
    .head > .toolbar .report-more {
      display: flex;
    }
  }
  /* From 48 to 56rem the column cannot hold the switch, "Start meeting" and "More" either. */
  @media (48rem <= width < 56rem) {
    .head > .toolbar > .start-meeting {
      display: none;
    }
    .meeting-more {
      display: flex;
    }
  }
  @media screen {
    .print-only {
      display: none;
    }
  }
  @media print {
    main :global(dialog) {
      display: none;
    }
  }
</style>
