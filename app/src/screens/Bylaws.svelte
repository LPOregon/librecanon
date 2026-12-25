<script lang="ts">
  import { tuck } from "../tuck";
  import RecoveryBar from "../RecoveryBar.svelte";
  import { flushSync, onDestroy, tick, untrack } from "svelte";
  import { editsOf as diffEdits } from "../../core/merge/difflib";
  import { mergeEdits, splitlines, type Edit } from "../../core/merge/merge";
  import { drawnBlocks } from "../../core/drawn";
  import { articleCounts, competing, drawnProposals, isOwn, listed, missingReason, openCounts, typeOn } from "../../core/edit/inline";
  import { fmtLocalDate } from "../../core/format";
  import { shownUnits, textBlocks, tocOf } from "../../core/outline";
  import { groupHunks } from "../../core/redline";
  import { hashFor } from "../../core/route";
  import DrawnText from "../DrawnText.svelte";
  import ProposalNote from "../ProposalNote.svelte";
  import type { SetSnapshot, SnapProposal } from "../../core/snapshot";
  import { mayComment, mayPropose, pendingResume, session } from "../../core/session";
  import { effectiveText, staleDrafts, unsentDrafts } from "../../core/edit/draft";
  import { readDraft } from "../../core/edit/passage";
  import { selectionActions } from "../popoverActions";
  import { changedSeeds, highlightIn, touchesHunk, type Seed } from "../../core/edit/selection";
  import { wordingOf } from "../../core/edit/split";
  import { adoptedRange, targetRange } from "../../core/edit/workbench";
  import { applySuggestion } from "../../core/edit/suggestionTarget";
  import { quoteWithin, type IdeaSummary } from "../../core/passageIdeas";
  import { loadPassages } from "../../core/passageClient";
  import { watchPassage } from "../../core/passageUpdates";
  import { refusalText, saveWrite } from "../../core/client";
  import {
    getCommentForm,
    hiddenChanges,
    navigate,
    restoreCommentDraft,
    setCommentQuote,
    snapshot,
    commentPosted,
    textComment,
    textDraft,
    writeRecovery,
    type TextComment,
    type TextDraft,
  } from "../../core/state";
  import ChangeCard from "../ChangeCard.svelte";
  import ChangeField from "../ChangeField.svelte";
  import AboveText from "../AboveText.svelte";
  import CommentBox from "../CommentBox.svelte";
  import IdeaCard from "../IdeaCard.svelte";
  import { commentOn } from "../commentOn";
  import { markAt, paint, rangeOf, type Mark } from "../commentMarks";
  import { cutText, forgetComment, openComment, restoreComment } from "../textComment";
  import { activityChanged, activityOwner, markNewest, readActivity, readNewest } from "../../core/proposalActivity";
  import { updatedProposals } from "../../core/waiting";
  import { change, forget, isDirty, keyOf, restore } from "../textDraft";
  import Porcupine from "../Porcupine.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import NewProposal from "./NewProposal.svelte";
  import SavedMotions from "./SavedMotions.svelte";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";
  import Contents from "../Contents.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import LinkField from "../LinkField.svelte";
  import { copyLink } from "../copyLink";
  import { keepPlace } from "../keepPlace";

  let { set, doc, line, view, note }: { set: SetSnapshot; doc?: string; line?: number; view?: "adopted"; note?: string } = $props();
  const porcupineVisit = Math.random() < 0.25;

  let edit = $state<EditOpen | null>(null);
  let coverage = $state<{ docId: string; range: [number, number] } | null>(null);
  let printedAt = $state(new Date());
  // The document's own `adopted:` line (its front matter, written by the import: SPEC §4, §19).
  // The front matter's `adopted:` value, as composeDocument (core/admin.ts) writes it: a JSON string, or YAML's plain or single-quoted one.
  const adoptedNote = (text: string) => {
    const lines = text.split("\n");
    if (lines[0]?.trim() !== "---") return undefined;
    const end = lines.indexOf("---", 1);
    const raw = lines
      .slice(1, Math.max(end, 1))
      .map((l) => /^["']?adopted["']?\s*:\s*(.+)$/.exec(l)?.[1]?.trim())
      .find(Boolean);
    if (!raw?.startsWith('"')) return raw?.replace(/^'(.*)'$/, "$1").replaceAll("''", "'");
    try {
      return String(JSON.parse(raw));
    } catch {
      return raw;
    }
  };
  const download = (id: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${id}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const titleOf = (id: string): string => {
    const docDef = set.config.documents.find((d) => d.id === id);
    return docDef ? docDef.title : id;
  };
  const cur = $derived(set.documents.find((d) => d.id === doc) ?? set.documents[0]!);
  const adopted = $derived(adoptedNote(cur.base.text));
  const base = $derived(splitlines(cur.base.text));
  const blocks = $derived(textBlocks(base));
  const toc = $derived(tocOf(blocks));
  const headLines = $derived(blocks.flatMap((b) => (b.kind === "heading" ? [b.line] : [])));
  let ideas = $state.raw<IdeaSummary[]>([]);
  let showResolved = $state(false);
  const currentSha = $derived(set.documents.find((d) => d.id === cur.id)?.base.sha);
  /** An idea with only a wording suggestion on the current text draws that change, as an idea with wording does. */
  const withSuggestion = (i: IdeaSummary): IdeaSummary => {
    if (i.changes?.length || !i.suggestion || !currentSha || i.suggestion.range.sha !== currentSha || i.suggestion.range.docId !== cur.id)
      return i;
    const text = applySuggestion(cur.base.text, i.suggestion.range, i.suggestion.replacement)?.nextText;
    return text === undefined ? i : { ...i, changes: [{ docId: cur.id, baseSha: currentSha, text }] };
  };
  const visibleIdeas = $derived(ideas.filter((idea) => showResolved || !idea.resolvedAt).map(withSuggestion));
  /** An unfiled idea whose wording is on the current text. A filed idea is a proposal and stays a link. */
  const drawable = (i: IdeaSummary) => !i.filed && !!i.changes?.some((c) => c.docId === cur.id && c.baseSha === currentSha);
  const ideaCards = $derived(
    visibleIdeas.filter((i) => drawable(i) && i.anchor.sha === currentSha && headingOf(i.anchor.start) !== undefined),
  );
  const spanOf = (b: (typeof blocks)[number]): [number, number] =>
    b.kind === "heading" ? [b.line, b.line + 1] : [b.start, b.start + b.lines.length];
  const paraAt = $derived(new Map(blocks.flatMap((b) => (b.kind === "para" ? [[b.start, b] as const] : []))));
  const paraHolding = (line: number) => blocks.find((b) => b.kind === "para" && b.start <= line && line < b.start + b.lines.length);

  // The change being typed here (SPEC §9): this person's, on this document, and not while the full editor is open.
  const typist = $derived({
    name: $session?.name,
    mayPropose: mayPropose($session, set.id),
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
        (typing.target !== null && (typingOn?.state !== "open" || typingOn.revision !== typing.target.revision))),
  );
  /** The block the field takes the place of; -1 when the adopted text has changed under it, and then it sits above the text. */
  const typingBlock = $derived(
    typing && typing.adopted === cur.base.text
      ? blocks.findIndex((b) => b.kind === "para" && b.start <= typing.start && typing.end <= b.start + b.lines.length)
      : -1,
  );

  /** Which sends the card offers on a proposal; null when it can no longer be changed here. */
  const typingHow = $derived.by(() => {
    const d = typing;
    if (!d?.target || !typingOn) return null;
    // Signed out, nobody's rights are known: the card keeps the send it was opened with, switched off.
    if (!$session) return { save: d.mode === "edit", agree: d.mode === "agree" };
    return typeOn(set, typingOn, cur.id, [d.start, d.end], typist);
  });

  // The text with every open proposal drawn in place. Units and notes come from all of them, so hiding one moves nothing.
  const drawn = $derived(drawnProposals(set, cur.id));
  const editsMap = $derived(new Map(drawn.map((p) => [p.id, p.edits[cur.id]!] as [string, Edit[]])));
  const hiddenIds = $derived(new Set(($hiddenChanges[set.id] ?? []).filter((id) => editsMap.has(id))));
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
  const visibleSegments = $derived(
    showChanges && hiddenIds.size ? mergeOf([...shownEdits].filter(([id]) => !hiddenIds.has(id))) : everySegment,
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
    return drawn.filter((p) => ids.has(p.id));
  };
  const competes = (id: string) =>
    competing(
      base,
      editsMap.get(id)!,
      [...editsMap].filter(([other]) => other !== id),
    );
  const hide = (ids: string[]) => hiddenChanges.set({ ...hiddenChanges.get(), [set.id]: [...new Set([...hiddenIds, ...ids])] });
  const unhide = (ids: string[]) =>
    hiddenChanges.set({ ...hiddenChanges.get(), [set.id]: [...hiddenIds].filter((id) => !ids.includes(id)) });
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
    const words = visibleIdeas.filter((i) => i.quote && i.anchor.docId === cur.id && i.anchor.sha === currentSha);
    const noted = showChanges ? units.map((u) => [u.first, notesOf(u).filter((p) => !hiddenIds.has(p.id))] as const) : [];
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
        const cell = root.querySelector(`[data-unit="${first}"] .text-cell > .no-print`);
        for (const p of ps)
          for (const c of p.comments) if (cell && c.quote && !c.withdrawnAt) add(`note:${first}:${p.id}:${c.id}`, c.quote, [cell]);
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
  // A first visit has seen everything there is; from then on a higher number is new.
  $effect(() => {
    if (role && seenBy && readNewest(seenBy, set.id) === undefined)
      markNewest(seenBy, set.id, Math.max(0, ...set.proposals.map((p) => p.number)));
  });
  const updated = $derived.by(() => {
    void $activityChanged;
    if (!role || !seenBy) return [];
    const seen = (number: number) => readActivity(seenBy, set.id, number);
    // One's own new proposal is not news.
    return updatedProposals(set, cur.id, seen, readNewest(seenBy, set.id)).filter((p) => seen(p.number).visit || !isOwn(p, typist));
  });
  /** Opens a proposal's note, or a comment's card, when it is on this page. */
  const reach = (at: { proposal: string; comment?: number } | { ideaId: string }): boolean => {
    if ("ideaId" in at) {
      if (!document.querySelector(`.cards [data-proposal-id="${at.ideaId}"]`)) return false;
      void showIdea(at.ideaId, "center");
      return true;
    }
    const unit = showChanges ? units.find((u) => notesOf(u).some((p) => p.id === at.proposal)) : undefined;
    if (!unit) return false;
    if (at.comment !== undefined) void openMark(`note:${unit.first}:${at.proposal}:${at.comment}`);
    else
      void showNotes(unit.first, [at.proposal], "center").then(() =>
        document
          .querySelector<HTMLElement>(`[data-unit="${unit.first}"] .notes [data-proposal-id="${at.proposal}"] .note-head`)
          ?.focus({ preventScroll: true }),
      );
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
    const words = target.closest<HTMLElement>(
      typist.mayPropose ? "del[data-owners], ins[data-owners], .contested[data-owners], .versions [data-owners]" : "[data-owners]",
    );
    if (words) {
      const owners = words.dataset["owners"]!.split(" ");
      const own = owners.length === 1 ? set.proposals.find((p) => p.id === owners[0] && isOwn(p, typist)) : undefined;
      // A finger gets the note first: it offers Change without taking the keyboard over.
      if (own && block && !matchMedia("(pointer: coarse)").matches && typeOn(set, own, cur.id, spanOf(block), typist))
        return changeWording(own, ...spanOf(block));
      const unit = words.closest<HTMLElement>("[data-unit]")?.dataset["unit"];
      if (unit !== undefined) void showNotes(Number(unit), owners, "nearest");
      return;
    }
    if (!para || !block || block.kind !== "para" || !typist.mayPropose) return;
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
      const whose = d.mode === "agree" && typingOn ? `${typingOn.author}'s` : "your";
      return `You are typing on ${whose} wording in #${d.target.id}.`;
    }
    const others = drawn.some((p) => p.edits[cur.id]!.some((e) => touchesHunk(e, d)));
    return `You are typing on the adopted wording.${others ? " Other people's changes to this paragraph are hidden while you type, and are not touched." : ""}`;
  };

  let caretStart = $state<[number, number]>([0, 0]);
  /** The proposal the full editor is open on; its passage is in that proposal's lines, so the Text is not cut around it. */
  let editProposal = $state<SnapProposal | undefined>();
  /** Start typing on the paragraph at adopted lines [start, end): on the adopted wording, or on `target`'s. */
  function openDraft(start: number, end: number, target?: SnapProposal, at?: number | Seed["highlight"]) {
    const owner = $session?.activityOwner;
    const sha = currentSha;
    if (!sha || (!target && !typist.mayPropose)) return;
    if (!owner) {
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
      target: target ? { id: target.id, revision: target.revision } : null,
      mode: !target ? "new" : typist.chair && !isOwn(target, typist) ? "agree" : "edit",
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
      if (isDirty(typing)) return toaster?.show("Propose or discard your change first.");
    }
    const held = restore(set, d, target);
    const block = paraHolding(from);
    // Wording that runs past the paragraph, or a draft holding more than the card shows, needs the full editor.
    if (held === "full" || !block || to > spanOf(block)[1]) return openFull(held === "full" ? d : held);
    // Words highlighted stay selected and a clicked place keeps the caret; a draft carried on from starts at its end.
    const fresh = held.text === initial;
    const spot = fresh && typeof at === "number" ? Math.min(at, initial.length) : held.text.length;
    caretStart = (fresh && typeof at === "object" && highlightIn(initial, at)) || [spot, spot];
    tapped = null;
    textDraft.set(held);
  }
  /** The full editor on the same passage, which carries on from what this browser holds: nothing is written here, or an untouched field would erase it. */
  function openFull(d: TextDraft) {
    textDraft.set(null);
    coverage = null;
    editProposal = d.target ? set.proposals.find((x) => x.id === d.target!.id) : undefined;
    edit = {
      passages: [{ docId: d.doc, start: d.span[0], end: d.span[1], baseSha: d.baseSha }],
      ...(d.mode === "agree" && { agree: {} }),
    };
  }
  /** Change the wording of `p` on the paragraph at [start, end): typed in place where it can be, else in the full editor. */
  function changeWording(p: SnapProposal, start: number, end: number) {
    const how = typeOn(set, p, cur.id, [start, end], typist);
    if (!how) return;
    if (how.inPlace) return openDraft(start, end, p);
    // This document first: the editor opens on the screen that holds its first passage.
    const passages = [cur, ...set.documents.filter((d) => d.id !== cur.id)].flatMap((d) => changedSeeds(set, p, d.id));
    if (!passages.length) return navigate({ kind: "proposal", set: set.id, id: p.id });
    coverage = null;
    editProposal = p;
    edit = { passages, ...(how.agree && !how.save && { agree: {} }) };
  }
  /** The paragraph in this unit that `p` changes: what "Change the wording" types on. */
  const wordingRange = (p: SnapProposal, u: (typeof units)[number]): [number, number] => {
    const block = blocks
      .slice(u.first, u.last + 1)
      .find((b) => b.kind === "para" && shownEdits.get(p.id)?.some((e) => touchesHunk(e, { start: spanOf(b)[0], end: spanOf(b)[1] })));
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
  async function sent(how: "new" | "save" | "agree", id: string, rivals: string[], key: string) {
    // The answer may come after another paragraph or document was opened: only the draft that was sent is put away.
    const now = textDraft.get();
    const start = now && keyOf(now) === key ? now.start : -1;
    if (start >= 0) textDraft.set(null);
    draftsRead++;
    toaster?.show(
      how === "agree"
        ? `Recorded: #${id} now reads as the committee agreed.`
        : how === "save"
          ? `Saved #${id}.`
          : `Proposed as #${id}.${rivals.length ? ` It competes with ${listed(rivals)}.` : ""}`,
    );
    if (start < 0) return;
    await tick();
    // The button that was pressed is gone: the keyboard carries on from the new note.
    const holding = units.filter((u) => notesOf(u).some((p) => p.id === id));
    // A proposal can change several passages: the one just typed on is the one to come back to.
    const unit = holding.find((u) => u.lo <= start && start < u.hi) ?? holding[0];
    if (!unit) return document.querySelector<HTMLElement>(`[data-change="${start}"]`)?.focus();
    await showNotes(unit.first, [id], "nearest");
    document
      .querySelector<HTMLElement>(`[data-unit="${unit.first}"] .notes [data-proposal-id="${id}"] .note-head`)
      ?.focus({ preventScroll: true });
  }

  // Your own open and withdrawn proposals, so one is found again wherever it sits in the text.
  const yours = $derived(set.proposals.filter((p) => isOwn(p, typist) && (p.state === "open" || p.state === "withdrawn")));
  let problem = $state<{ id: string; action: "withdraw" | "restore"; text: string; unsettled: boolean } | null>(null);
  // "Could not be confirmed" and "could not refresh" are over once the record has been checked.
  $effect(() => {
    if ($writeRecovery === null && untrack(() => problem?.unsettled)) problem = null;
  });
  async function setWithdrawn(p: SnapProposal, action: "withdraw" | "restore") {
    // Amendments waiting on it are decided on its own page, where they are listed.
    if (action === "withdraw" && set.proposals.some((c) => c.parentId === p.id && c.state === "open"))
      return navigate({ kind: "proposal", set: set.id, id: p.id });
    problem = null;
    const out = await saveWrite((post) =>
      post(`/api/proposal/${p.number}/withdraw`, {
        set: set.id,
        action,
        expectedRev: p.revision,
        date: new Date().toLocaleDateString("en-CA"),
      }),
    );
    const done = action === "withdraw" ? `#${p.id} withdrawn. You can restore it from “Yours”.` : `#${p.id} restored.`;
    const failed = (text: string, unsettled = false) => (problem = { id: p.id, action, text, unsettled });
    if (out.kind === "saved") {
      toaster?.show(done);
      await tick();
      document.querySelector<HTMLElement>(`[data-yours="${p.id}"]`)?.focus({ preventScroll: true });
    } else if (out.kind === "saved-refresh-failed") failed("Saved, but the page could not refresh. Reload to see it.", true);
    else if (out.kind === "uncertain") failed("The result could not be confirmed. Check the record before trying again.", true);
    else if (out.kind === "preflight-failed") failed(out.message);
    else {
      if (out.refusal.error === "signed-out") session.set(null);
      failed(refusalText(out.refusal));
    }
  }
  // `note=<id>` in the link; an id this document does not draw is ignored.
  const noteUnit = $derived(note === undefined ? undefined : units.find((u) => notesOf(u).some((p) => p.id === note))?.first);
  // Once per link: typing on that paragraph takes its unit away and back, which must not scroll the page again.
  let followed: string | undefined;
  $effect(() => {
    const [unit, id] = [noteUnit, note];
    if (id === undefined) followed = undefined;
    else if (unit !== undefined && id !== followed) {
      followed = id;
      untrack(() => void showNotes(unit, [id], "center"));
    }
  });

  /** A suggestion's wording, drawn inside its own card: only people with a role see it, and it never joins the text. */
  const sketchOf = (idea: IdeaSummary) => {
    const text = idea.changes?.find((c) => c.docId === cur.id)?.text;
    if (text === undefined) return [];
    const edits = new Map([[idea.ideaId, diffEdits(base, splitlines(text))]]);
    const segments = mergeOf([...edits]);
    return shownUnits(blocks, groupHunks(segments)).map((u) => ({ edits, blocks: drawnBlocks(base, [u.lo, u.hi], segments, edits) }));
  };

  const setView = (value: string) =>
    navigate({ kind: "text", set: set.id, ...(doc !== undefined && { doc }), ...(value === "adopted" && { view: "adopted" }) }, "replace");
  let moreOpen = $state(false);
  // Back from the sign-in trip, the chooser NewProposal opens must not sit inside a closed menu.
  $effect(() => {
    if ($pendingResume && !$pendingResume.passage) moreOpen = true;
  });
  // Suggest wording opens where the passage sat, between the surrounding blocks.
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
    if (!first) return;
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

  let listOf = "";

  $effect(() => {
    const who = $session;
    const setId = set.id;
    const docId = cur.id;
    void refetch;
    // Kept while the same list is read again, so open cards do not blink.
    const list = `${setId}:${docId}:${who?.activityOwner ?? ""}`;
    if (list !== listOf) ideas = [];
    listOf = list;
    if (!mayComment(who, setId)) return;
    let mounted = true;
    let version = -1;
    let issued = 0;
    const read = async (alive = () => mounted) => {
      const request = ++issued;
      const current = () => mounted && alive() && request === issued && session.get() === who;
      const fresh = await loadPassages(setId, { docId }, current);
      if (!current()) return;
      if (!fresh) {
        ideas = [];
        return;
      }
      if (fresh.dataVersion < version) return;
      version = fresh.dataVersion;
      ideas = fresh.ideas;
    };
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => {
      mounted = false;
      stop();
    };
  });

  let refetch = $state(0);
  let toaster: { show: (text: string) => void } | undefined = $state();
  /** The section whose link the clipboard refused, and the link, to copy by hand. */
  let manualLink = $state<{ line: number; url: string } | null>(null);
  async function copySectionLink(line: number) {
    const url = new URL(hashFor({ kind: "text", set: set.id, doc: cur.id, line }), window.location.href).href;
    if (await copyLink(url)) {
      manualLink = null;
      toaster?.show("Link copied");
    } else manualLink = { line, url };
  }
  /** "Suggest wording": the editor opens to save an idea, titled from the heading above. */
  function ideaAt(seed: Seed) {
    if (!seed.baseSha) return;
    const title =
      ([...blocks].reverse().find((h) => h.kind === "heading" && h.line <= seed.start) as { text: string } | undefined)?.text.slice(
        0,
        120,
      ) ?? "";
    coverage = null;
    edit = {
      passages: [seed],
      capture: {
        ideaId: crypto.randomUUID(),
        title,
        saved: () => {
          refetch++;
          toaster?.show(`Saved. Only people with a role in ${set.config.name} can see it.`);
        },
      },
    };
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
  const atPassage = (start: number, end: number) =>
    visibleIdeas.filter(
      (idea) => !ideaCards.includes(idea) && idea.anchor.sha === currentSha && start <= idea.anchor.start && idea.anchor.start < end,
    );

  let sheetOpen = $state(false);
  let current = $state(-1);

  // A heading is current once it reaches the landing line: html's scroll padding plus its own scroll
  // margin (where scrollIntoView puts it). At the bottom of the page the marker stays: a short last
  // section can never reach the line, and this keeps the entry the reader chose.
  // shortcut: reads layout on every scroll event; fine for a hundred headings, throttle if a document has many more.
  const track = () => {
    if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) return;
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    let at = -1;
    for (const line of headLines) {
      const el = document.getElementById(`h-${line}`);
      if (el && el.getBoundingClientRect().top <= pad + parseFloat(getComputedStyle(el).scrollMarginTop) + 1) at = line;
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
    return () => {
      alive = false;
      window.removeEventListener("scroll", on);
      window.removeEventListener("resize", on);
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
        // A group of separate motions has its own list, "Review saved motions".
        if (!saved || saved.motions) return [];
        // Only what was typed: not a title made from the change, nor what the proposal already says.
        const on = set.proposals.find((p) => p.id === s.target);
        const words = [
          saved.autoTitle || saved.title === on?.title ? "" : saved.title,
          saved.heading,
          saved.text,
          ...(saved.body ?? []).filter((b) => on?.body.find((o) => o.heading === b.heading)?.text !== b.text).map((b) => b.text),
        ]
          .filter((w) => w?.trim())
          .join("\n\n");
        // Nothing but a strike has no words of its own, and is still unsent: it is listed so it can be discarded.
        return [{ ...s, words: words || "(You had struck this paragraph out.)" }];
      });
  });
  const dropDraft = (key: string) => {
    localStorage.removeItem(key);
    draftsRead++;
  };
  const unsent = $derived.by(() => {
    void draftsRead;
    if (edit) return 0;
    const gone = new Set(stranded.map((s) => s.key));
    return unsentDrafts(
      Object.keys(localStorage).filter((k) => !gone.has(k)),
      $session?.activityOwner,
      set.id,
    );
  });
  // Where the page was before a Contents jump, so one button can return there (the address bar holds no scroll position).
  let cameFrom = $state<number | null>(null);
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
    const heading = document.getElementById(`h-${line}`);
    cameFrom = window.scrollY;
    // A heading inside the passage being edited in place is hidden: go to the editor that stands in for it.
    if (!heading) return document.querySelector<HTMLElement>(".editor-in-place")?.scrollIntoView({ block: "start" });
    heading.scrollIntoView({ block: "start" });
    heading.focus({ preventScroll: true });
    current = line;
  };

  $effect(() => {
    const at = line;
    const docId = cur.id;
    if (at === undefined) return;
    let alive = true;
    void tick().then(() => {
      if (!alive) return;
      const target = document.getElementById(`h-${at}`) ?? document.querySelector<HTMLElement>(`[data-line="${at}"]`);
      if (!target || target.closest("[data-doc-id]")?.getAttribute("data-doc-id") !== docId) return;
      target.tabIndex = -1;
      target.scrollIntoView({ block: "center" });
      target.focus({ preventScroll: true });
    });
    return () => {
      alive = false;
    };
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
      // Round outward: browsers can quantize scrollTop and leave a fractional edge clipped.
      if (entryRect.top < listRect.top) list.scrollTop -= Math.ceil(listRect.top - entryRect.top);
      else if (entryRect.bottom > listRect.bottom) list.scrollTop += Math.ceil(entryRect.bottom - listRect.bottom);
    });
    return () => {
      alive = false;
    };
  });
</script>

{#snippet contents(inRail: boolean)}
  <div class="rail-body">
    <div class="rail-list">
      {#if inRail}<div class="label"><span>Contents</span></div>{/if}
      {#if toc.length === 0}
        <p class="meta">This document has no headings.</p>
      {:else}
        <Contents {toc} {current} {go} counts={openCounts(set, cur.id)} updated={articleCounts(set, cur.id, updated)} />
      {/if}
    </div>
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
    {@render thread(b.start, b.start + b.lines.length)}
  {/if}
{/snippet}

{#snippet headExtras(b: Extract<(typeof blocks)[number], { kind: "heading" }>)}
  {@const menu = `heading-menu-${b.line}`}
  {@const comment = () => askAt({ docId: cur.id, baseSha: currentSha, start: b.line, end: b.line + 1 })}
  <!-- Drawn twice, one per layout (DESIGN §8): buttons on a wide screen, one "…" menu on a phone, where a pair under every heading buries the text. -->
  <button
    type="button"
    class="btn is-plain no-print only-wide"
    aria-label={`Copy link to ${b.text}`}
    onclick={() => void copySectionLink(b.line)}
  >
    Copy link
  </button>
  {#if mayComment($session, set.id)}
    <button type="button" class="btn is-plain no-print only-wide" aria-label={`Comment on ${b.text}`} onclick={comment}>
      Comment on this section
    </button>
  {/if}
  <button type="button" class="btn is-plain is-icon no-print only-narrow" popovertarget={menu} aria-label={`More about ${b.text}`}>
    <Icon name="more" />
  </button>
  <Popover id={menu}>
    <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={() => void copySectionLink(b.line)}>Copy link</button>
    {#if mayComment($session, set.id)}
      <button type="button" popovertarget={menu} popovertargetaction="hide" onclick={comment}>Comment on this section</button>
    {/if}
  </Popover>
  {#if manualLink?.line === b.line}<LinkField url={manualLink.url} onDone={() => (manualLink = null)} />{/if}
  {@render thread(b.line, b.line + 1)}
  {@render cards(b.line)}
{/snippet}

<!-- The keyboard's and a finger's way to type on a paragraph; a mouse just clicks the words. -->
{#snippet paraTools(line: number)}
  {#if typist.mayPropose && !edit && paraAt.has(line)}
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

<!-- The paragraph being typed on, with what it changes beside it; `b` is absent when the adopted text has moved under the draft. -->
{#snippet draftRow(b: (typeof blocks)[number] | undefined)}
  {#if typing}
    {@const d = typing}
    {#key `${d.start}:${d.target?.id ?? ""}`}
      <div class="text-row draft-row">
        <div class="text-cell">
          <div class="no-print">
            <!-- Read-only while a send is in flight: words typed then would be lost when it lands. -->
            <ChangeField
              text={d.text}
              caption={captionOf(d)}
              caret={caretStart}
              readonly={$writeRecovery === "pending"}
              onInput={(text) => change(set, { text }, typingOn)}
            />
          </div>
          {#if b}<div class="print-only">{@render block(b, true)}</div>
            {@render thread(spanOf(b)[0], spanOf(b)[1])}{/if}
        </div>
        <div class="notes no-print">
          <ChangeCard
            {set}
            {d}
            p={typingOn}
            save={typingHow?.save ?? false}
            agree={typingHow?.agree ?? false}
            {stale}
            onType={(patch) => change(set, patch, typingOn)}
            onSent={sent}
            onDiscard={() => void discardDraft()}
            onFull={() => openFull(d)}
          />
        </div>
      </div>
    {/key}
  {/if}
{/snippet}

{#snippet cards(line: number)}
  {@const sketches = ideaCards.filter((i) => headingOf(i.anchor.start) === line)}
  {#if sketches.length > 0}
    <div class="cards no-print">
      {#each sketches as idea (idea.ideaId)}
        {@render card(idea)}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet card(idea: IdeaSummary)}
  <IdeaCard
    setId={set.id}
    {idea}
    owner={seenBy}
    open={openIdeas.has(idea.ideaId)}
    onToggle={() => toggleIdea(idea.ideaId)}
    onChanged={() => refetch++}
  >
    {#each sketchOf(idea) as part, k (k)}
      <DrawnText blocks={part.blocks} {base} edits={part.edits} {authorOf} idPrefix={idea.ideaId} />
    {/each}
  </IdeaCard>
{/snippet}

<!-- What is said about the lines [start, end): the comment being written, then the comments there. -->
{#snippet thread(start: number, end: number)}
  {@const here = atPassage(start, end)}
  {@const said = here.filter((i) => !i.filed)}
  {@const writing = commenting && !commentLost && start < commenting.end && commenting.end <= end ? commenting : null}
  {#if writing || said.length}
    <div class="cards no-print">
      {#if writing}{#key writing.ideaId}<CommentBox c={writing} stale={false} quiet={!!typing} />{/key}{/if}
      {#each said as idea (idea.ideaId)}{@render card(idea)}{/each}
    </div>
  {/if}
  {@render ideaLinks(here.filter((i) => i.filed))}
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
          <a href={hashFor({ kind: "idea", set: set.id, ideaId: idea.ideaId })}>{idea.title}</a>
          <span class="meta">· {idea.author}{idea.resolvedAt ? " · Resolved" : ""}</span>
          {#if idea.earlierExcerpt}<blockquote>{idea.earlierExcerpt}</blockquote>{/if}
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

<svelte:window
  onbeforeprint={() =>
    flushSync(() => {
      printedAt = new Date();
    })}
/>

<main>
  <div class="no-print"><RecoveryBar /></div>
  {#if !edit}
    <EditPopover
      {set}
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
            coverage = null;
            editProposal = undefined;
            edit = { passages: [seed] };
          },
          ask: askAt,
          comment: commentInNote,
          idea: ideaAt,
        })}
    />
  {:else if !cut && edit.passages[0]?.docId === cur.id}
    <Editor {set} proposal={editProposal} open={edit} onClose={closeEditor} />
  {/if}
  <div class="workspace">
    <nav class="rail no-print" aria-label="Contents">{@render contents(true)}</nav>
    <div>
      {#if cameFrom !== null && !edit}
        <div class="sticky-tools no-print">
          <button type="button" class="btn is-plain" onclick={goBack}>Back to where you were</button>
        </div>
      {/if}
      {#if !edit && set.documents.length >= 2 && set.documents.length <= 4}
        <div class="scroll-x doc-switch no-print">
          <Seg
            label="Document"
            name="doc"
            options={set.documents.map((d) => ({ value: d.id, label: titleOf(d.id) }))}
            bind:value={() => cur.id, showDoc}
          />
        </div>
      {:else if !edit && set.documents.length > 4}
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
      <div class="head">
        <p class="label">Adopted text</p>
        <h1>{titleOf(cur.id)}</h1>
        <p class="meta print-only">Edition {cur.base.sha.slice(0, 12)} · Printed {fmtLocalDate(printedAt.toISOString())}</p>
        {#if adopted}<p class="meta">Adopted {adopted}</p>{/if}
        {#if !edit}
          <div class="toolbar no-print">
            <Seg
              label="What to show"
              name="view"
              options={[
                { value: "changes", label: "With proposed changes" },
                { value: "adopted", label: "Adopted text only" },
              ]}
              bind:value={() => view ?? "changes", setView}
            />
            <a class="btn is-plain" href={hashFor({ kind: "reports", set: set.id })}>Report</a>
          </div>
        {/if}
        {#if showChanges}
          {@const count = drawn.length - hiddenIds.size}
          <p class="meta no-print">
            {count} proposed {count === 1 ? "change is" : "changes are"} shown in the text.
            {#if hiddenIds.size}
              <button type="button" class="btn is-plain" onclick={() => unhide([...hiddenIds])}>{hiddenIds.size} hidden. Show all</button>
            {/if}
          </p>
        {/if}
        {#if !edit && mayComment($session, set.id)}<p class="meta no-print">
            {typist.mayPropose
              ? "Click or tap a paragraph to change it, or select text to comment."
              : "Select text to comment or suggest wording."}
          </p>{/if}
        {#if !edit && role && $session}
          <AboveText {set} who={{ name: $session.name, role }} {ideas} owner={seenBy} {updated} {reach} />
        {/if}
        {#if !edit && yours.length}
          <div class="toolbar no-print" role="group" aria-label="Yours">
            <span class="meta">Yours</span>
            {#each yours as p (p.id)}
              <span class="meta">
                <a class="id" data-yours={p.id} href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id}</a>
                {p.title}{#if missingReason(set, p)}
                  · no reason yet{/if}
                {#if p.state === "withdrawn"}
                  · withdrawn
                  <button type="button" class="btn is-plain" disabled={!!$writeRecovery} onclick={() => void setWithdrawn(p, "restore")}>
                    Restore
                  </button>
                {/if}
              </span>
            {/each}
          </div>
        {/if}
        {#if problem?.action === "restore"}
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
        {#if unsent > 0 && !edit}<p class="meta no-print">
            You have {unsent === 1 ? "1 unsent draft" : `${unsent} unsent drafts`} of wording in this browser. Open the same paragraph again,
            on the adopted wording or the same proposal, to carry on.
          </p>{/if}
        {#if !edit}
          <details class="more no-print" bind:open={moreOpen}>
            <summary class="btn is-plain">More</summary>
            <div class="toolbar">
              <NewProposal {set} docId={cur.id} />
              <button type="button" class="btn is-plain" onclick={() => download(cur.id, cur.base.text)}>Download (Markdown)</button>
            </div>
            {#if unsent > 0 && $session?.activityOwner}
              {#key set.id + "/" + $session.activityOwner}
                <SavedMotions setId={set.id} owner={$session.activityOwner} />
              {/key}
            {/if}
          </details>
        {/if}
        {#if ideas.some((idea) => idea.resolvedAt)}
          <button type="button" class="btn is-plain no-print" aria-pressed={showResolved} onclick={() => (showResolved = !showResolved)}>
            {showResolved ? "Hide resolved" : "Show resolved"}
          </button>
        {/if}
        {@render ideaLinks(visibleIdeas.filter((idea) => idea.anchor.sha !== currentSha))}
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
              <div class="text-row" data-unit={u.first}>
                <div class="text-cell">
                  <div class="no-print">
                    <DrawnText
                      blocks={drawnBlocks(base, [u.lo, u.hi], visibleSegments, editsMap)}
                      {base}
                      edits={editsMap}
                      {authorOf}
                      onShowOnly={hide}
                      extras={headingExtras}
                      after={paraTools}
                    />
                    {#each blocks.slice(u.first, u.last + 1) as ub, k (k)}
                      {#if ub.kind === "para"}{@render thread(ub.start, ub.start + ub.lines.length)}{/if}
                    {/each}
                  </div>
                  <!-- Printed as "Adopted text": the adopted wording, never the proposed change. -->
                  <div class="print-only">
                    {#each blocks.slice(u.first, u.last + 1) as hb, k (k)}{@render block(hb, true)}{/each}
                  </div>
                </div>
                <div class="notes no-print">
                  {#each notesOf(u) as p (p.id)}
                    <ProposalNote
                      {set}
                      {p}
                      docId={cur.id}
                      open={openNotes.has(noteKey(u.first, p.id))}
                      hidden={hiddenIds.has(p.id)}
                      competes={competes(p.id)}
                      onToggle={() => toggleNote(noteKey(u.first, p.id))}
                      owner={seenBy}
                      writing={writingIn === noteKey(u.first, p.id)}
                      quiet={!!typing || !!commenting}
                      updated={updated.includes(p)}
                      onWrite={() => void writeIn(u.first, p)}
                      toast={(text) => toaster?.show(text)}
                      onHide={() => (hiddenIds.has(p.id) ? unhide([p.id]) : hide([p.id]))}
                      onShowOnly={() => hide(drawn.map((d) => d.id).filter((id) => id !== p.id))}
                      busy={!!$writeRecovery}
                      problem={problem?.id === p.id && problem.action === "withdraw" ? problem.text : undefined}
                      onWithdraw={isOwn(p, typist) && p.state === "open" && !p.locked ? () => void setWithdrawn(p, "withdraw") : undefined}
                      onChange={typeOn(set, p, cur.id, wordingRange(p, u), typist)
                        ? () => void changeWording(p, ...wordingRange(p, u))
                        : undefined}
                    />
                  {/each}
                </div>
              </div>
            {:else if !inUnit.has(i)}{@render block(b)}{/if}
          {/each}
        </article>
      {/if}
      {#if cut && edit}
        <Editor {set} inPlace open={edit} onClose={closeEditor} onCoverage={(docId, range) => (coverage = { docId, range })} />
        <!-- The editor stands where these paragraphs were; what was said about them stays in reach. -->
        {#each covered as b (spanOf(b)[0])}{@render thread(spanOf(b)[0], spanOf(b)[1])}{/each}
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
  {#if !edit}<button type="button" class="btn sel-btn no-print" use:tuck onclick={() => (sheetOpen = true)}>Contents</button>{/if}
  <Sheet bind:open={sheetOpen} title="Contents">{@render contents(false)}</Sheet>
  <Toast bind:this={toaster} />
</main>

<style>
  .doc-switch {
    margin-bottom: var(--s-5);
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
