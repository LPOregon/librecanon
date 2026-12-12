<script lang="ts">
  import { tuck } from "../tuck";
  import RecoveryBar from "../RecoveryBar.svelte";
  import { flushSync, onDestroy, tick } from "svelte";
  import { editsOf as diffEdits } from "../../core/merge/difflib";
  import { mergeEdits, splitlines, statusOf, type Edit } from "../../core/merge/merge";
  import { isDecided } from "../../core/decision";
  import { fmtLocalDate } from "../../core/format";
  import { shownUnits, textBlocks, tocOf, touchedHeadings } from "../../core/outline";
  import { groupHunks } from "../../core/redline";
  import { mergeDocument, orderIds, statusChipOf } from "../../core/compute";
  import type { Selection } from "../../core/select";
  import { hashFor } from "../../core/route";
  import Redline from "../Redline.svelte";
  import MarginCard from "../MarginCard.svelte";
  import StatusChip from "../StatusChip.svelte";
  import type { SetSnapshot } from "../../core/snapshot";
  import { mayComment, mayPropose, session } from "../../core/session";
  import { unsentDrafts } from "../../core/edit/draft";
  import { selectionActions } from "../popoverActions";
  import type { Seed } from "../../core/edit/selection";
  import { unitWords } from "../../core/edit/sections";
  import { applySuggestion } from "../../core/edit/suggestionTarget";
  import { quoteWithin, type IdeaSummary } from "../../core/passageIdeas";
  import { loadPassages, savePassage } from "../../core/passageClient";
  import { watchPassage } from "../../core/passageUpdates";
  import { checkWriteRecord, navigate, snapshot, writeRecovery } from "../../core/state";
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

  let { set, doc, line, sel }: { set: SetSnapshot; doc?: string; line?: number; sel: Selection } = $props();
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
  const openHere = $derived(set.proposals.filter((p) => p.state === "open" && (p.edits[cur.id] ?? []).length > 0));
  const editsOf = (list: typeof openHere) => list.map((p) => [p.id, [...p.edits[cur.id]!]] as [string, (typeof p.edits)[string]]);
  const touched = $derived(touchedHeadings(base, editsOf(openHere))); // the margin links every open one
  // The status line counts the proposals still to be decided: not amendments, not decided items.
  const openEdits = $derived(editsOf(openHere.filter((p) => !p.parentId && !isDecided(set, p))));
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
  // Ideas shown in place stay local to this view: no URL, no Combined. A card is drawn for a question (no toggle) or for wording on the current text.
  let shownIdeas = $state<string[]>([]);
  /** An unfiled idea whose wording is on the current text, or an unfiled question (no wording) on this document. A filed idea is a proposal and stays a link. */
  const drawable = (i: IdeaSummary) =>
    !i.filed && (i.changes?.length ? i.changes.some((c) => c.docId === cur.id && c.baseSha === currentSha) : i.anchor.docId === cur.id);
  const ideaCards = $derived(
    visibleIdeas.filter((i) => drawable(i) && i.anchor.sha === currentSha && headingOf(i.anchor.start) !== undefined),
  );
  const titles = $derived(
    new Map([
      ...set.proposals.map((p) => [p.id, p.title] as const),
      ...ideaCards.map((i) => [i.ideaId, `${i.changes?.length ? "Suggested wording" : "Comment"}: ${i.title}`] as const),
    ]),
  );
  // Changes shown in place: the selection's open changes to this document, drawn as a redline where they sit.
  const shownIds = $derived(sel.ids.filter((id) => openIds.has(id)));
  const shownIdeaEdits = $derived(
    ideaCards
      .filter((i) => i.changes?.length && shownIdeas.includes(i.ideaId))
      .map((i) => [i.ideaId, diffEdits(base, splitlines(i.changes!.find((c) => c.docId === cur.id)!.text))] as [string, Edit[]]),
  );
  const merged = $derived(
    (shownIds.length > 0 || shownIdeaEdits.length > 0) && !edit
      ? mergeEdits(base, [
          ...orderIds(shownIds, sel.order).map((id) => [id, [...(byId.get(id)?.edits[cur.id] ?? [])]] as [string, Edit[]]),
          ...shownIdeaEdits,
        ])
      : null,
  );
  const hunks = $derived(merged ? groupHunks(merged.segments) : []);
  const units = $derived(shownUnits(blocks, hunks));
  const unitAt = $derived(new Map(units.map((u) => [u.first, u])));
  const hidden = $derived(new Set(units.flatMap((u) => Array.from({ length: u.last - u.first }, (_, k) => u.first + 1 + k))));
  // Toggling edits the shared selection itself: ids that change other documents, or are decided, stay in it for Proposals and Combined.
  const toggle = (id: string) => {
    const ids = sel.ids.includes(id) ? sel.ids.filter((x) => x !== id) : [...sel.ids, id];
    navigate(
      { kind: "text", set: set.id, ...(doc !== undefined && { doc }), ...(line !== undefined && { line }), sel: { ...sel, ids } },
      "replace",
    );
  };
  // "Show only #x" on a conflict hides the other versions, proposals and ideas alike.
  const hide = (ids: string[]) => {
    shownIdeas = shownIdeas.filter((x) => !ids.includes(x));
    if (sel.ids.some((x) => ids.includes(x)))
      navigate(
        {
          kind: "text",
          set: set.id,
          ...(doc !== undefined && { doc }),
          ...(line !== undefined && { line }),
          sel: { ...sel, ids: sel.ids.filter((x) => !ids.includes(x)) },
        },
        "replace",
      );
  };
  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  const openIds = $derived(new Set(openEdits.map(([x]) => x)));
  const MORE = 3;
  // The heading's own word for its level (Article, Rule, Plank, Section), never a hardcoded one.
  const unitWord = (level: number) => {
    const w = unitWords(set.config.documents.find((d) => d.id === cur.id)?.structure);
    return level === 2 ? w.top : w.sub;
  };
  let allCards = $state<Set<string>>(new Set()); // `${doc}:${line}`, so a document switch starts collapsed
  /** The cards of a heading: open proposals touching it, with their amendments named on them; an amendment whose proposal is not among them stands alone. */
  const headingOf = (start: number) => headLines.filter((h) => h <= start).at(-1);
  const cardsAt = (line: number) => {
    const ids = touched.get(line) ?? [];
    const tops = ids.filter((id) => openIds.has(id));
    const amends = ids.filter((id) => byId.get(id)?.parentId !== undefined && !tops.includes(id));
    const standing = amends.filter((id) => !tops.includes(byId.get(id)!.parentId!));
    return [...tops, ...standing].map((id) => ({ p: byId.get(id)!, amendedBy: amends.filter((a) => byId.get(a)!.parentId === id) }));
  };
  // The Proposals list's "Awaiting decision" chip counts these same proposals (open, not decided, amendments included), so the two agree;
  // when other documents have some too, the count says how many of the whole it is.
  const awaiting = $derived(set.proposals.filter((p) => p.state === "open" && !isDecided(set, p)));
  const here = $derived(awaiting.filter((p) => (p.edits[cur.id] ?? []).length > 0).length);
  const awaitingLead = $derived.by(() => {
    const all = awaiting.length;
    const noun = (n: number) =>
      all > 1 && awaiting.some((p) => p.parentId) ? "proposals and amendments" : n === 1 ? "proposal" : "proposals";
    const count = here === all ? `${here} ${noun(here)}` : `${here} of the ${all} ${noun(all)}`;
    return `${count} awaiting decision ${here === 1 ? "changes" : "change"} this document.`;
  });
  const statusLine = $derived.by(() => {
    const n = openEdits.length;
    // A quiet reminder that selecting text is how a comment or a wording suggestion starts, for everyone who may comment.
    const cards = edit
      ? ""
      : " Show change on a card redlines that proposal here and adds it to your Combined selection; Open in Combined reads the shown proposals together.";
    const hint = mayComment($session, set.id)
      ? `${mayPropose($session, set.id) ? "" : " You can read and comment."} Select text to comment or suggest wording.`
      : "";
    if (here === 0) return `No proposals awaiting decision change this document.${hint}`;
    const lead = awaitingLead;
    if (n < 2) return `${lead}${cards}${hint}`;
    const status = statusOf(mergeEdits(base, openEdits));
    if (status === "conflict") return `${lead} Some of them change the same text.${cards}${hint}`;
    if (status === "clean-ordered") return `${lead} They combine in automatic order.${cards}${hint}`;
    return `${lead} They combine cleanly.${cards}${hint}`;
  });
  // Suggest wording opens where the passage sat, between the surrounding blocks.
  const cut = $derived.by(() => {
    const seed = edit?.passages[0];
    if (!seed || seed.docId !== cur.id || seed.start >= seed.end) return null;
    const [start, end] = coverage?.docId === seed.docId ? coverage.range : [seed.start, seed.end];
    return { start, end };
  });
  const spanOf = (b: (typeof blocks)[number]): [number, number] =>
    b.kind === "heading" ? [b.line, b.line + 1] : [b.start, b.start + b.lines.length];
  const before = $derived(cut ? blocks.filter((b) => spanOf(b)[1] <= cut.start) : blocks);
  const after = $derived(cut ? blocks.filter((b) => spanOf(b)[0] >= cut.end) : []);
  const covered = $derived(cut ? blocks.filter((b) => spanOf(b)[1] > cut.start && spanOf(b)[0] < cut.end) : []);
  /** Close the editor; from in place, focus goes back to the first block it covered. */
  const closeEditor = async () => {
    const seed = cut ? edit?.passages[0] : undefined;
    const first = seed ? blocks.find((b) => spanOf(b)[1] > seed.start) : undefined;
    coverage = null;
    edit = null;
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
    }
  });
  const showDoc = (id: string) => {
    cameFrom = null;
    window.location.hash = hashFor({ kind: "text", set: set.id, doc: id, sel });
  };

  let mounted = true;
  onDestroy(() => {
    mounted = false;
  });

  $effect(() => {
    const who = $session;
    const setId = set.id;
    const docId = cur.id;
    void refetch;
    ideas = [];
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
        clearCapture();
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

  let ask = $state<Seed | null>(null);
  let askQuote = $state<string | undefined>();
  let captureOpen = $state(false);
  let captureId = $state("");
  let captureTitle = $state("");
  let question = $state("");
  let captureMessage = $state("");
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
  function askAt(seed: Seed) {
    if (!seed.baseSha || seed.start >= seed.end) return;
    ask = seed;
    // The words selected are what the thread quotes (SPEC §9); a longer selection than the Worker takes falls back to the passage.
    const words = seed.highlight?.text.trim();
    // A selection the source passage does not hold (rendered text the Worker cannot match) falls back to it too, as the Worker would refuse it.
    askQuote = words && words.length <= 5_000 && quoteWithin(words, base.slice(seed.start, seed.end).join("\n")) ? words : undefined;
    captureId = crypto.randomUUID();
    // The nearest heading above the passage names it; the person can retitle.
    captureTitle =
      ([...blocks].reverse().find((h) => h.kind === "heading" && h.line <= seed.start) as { text: string } | undefined)?.text.slice(
        0,
        120,
      ) ?? "";
    question = "";
    captureMessage = "";
    captureOpen = true;
  }
  async function saveQuestion() {
    if (!ask?.baseSha) return;
    const setId = set.id;
    const id = captureId;
    const docId = cur.id;
    const who = session.get();
    captureMessage = await savePassage(
      "/api/passage-ideas",
      {
        set: setId,
        ideaId: id,
        title: captureTitle,
        question,
        ...(askQuote && { quote: askQuote }),
        anchor: { docId: ask.docId, sha: ask.baseSha, start: ask.start, end: ask.end },
      },
      async () => {
        const current = () => mounted && cur.id === docId && who === session.get() && captureId === id;
        const found = !!(await loadPassages(setId, { ideaId: id }, current));
        if (found && current()) {
          captureOpen = false;
          navigate({ kind: "idea", set: setId, ideaId: id });
        }
      },
    );
  }
  function clearCapture() {
    captureOpen = false;
    ask = null;
    captureId = "";
    question = "";
    captureTitle = "";
  }
  $effect(() => {
    const who = $session,
      docId = cur.id;
    if (!mayComment(who, set.id) || (ask && ask.docId !== docId)) clearCapture();
  });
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

  // localStorage is not reactive: closing the editor (`edit`) is when a draft is kept or sent.
  let draftsRead = $state(0);
  const unsent = $derived(edit ? 0 : (void draftsRead, unsentDrafts(Object.keys(localStorage), $session?.activityOwner, set.id)));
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
        <Contents {toc} {current} {go} />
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
    {@render ideaLinks(atPassage(b.start, b.start + b.lines.length))}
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
  {@render ideaLinks(atPassage(b.line, b.line + 1))}
  {@render cards(b.line, b.level)}
{/snippet}

{#snippet cards(line: number, level: number)}
  {@const list = cardsAt(line)}
  {@const sketches = ideaCards.filter((i) => headingOf(i.anchor.start) === line)}
  {#if list.length > 0 || sketches.length > 0}
    {@const key = `${cur.id}:${line}`}
    {@const all = allCards.has(key)}
    <div class="cards no-print">
      {#each all ? list : list.slice(0, MORE) as { p, amendedBy } (p.id)}
        {@const { def, entry, placement } = statusChipOf(set, p)}
        <MarginCard
          id={p.id}
          href={hashFor({ kind: "proposal", set: set.id, id: p.id })}
          title={p.title}
          shown={shownIds.includes(p.id)}
          onToggle={edit || p.parentId ? undefined : () => toggle(p.id)}
          combineHref={hashFor({ kind: "combine", set: set.id, sel: { ...sel, ids: [...new Set([...sel.ids, p.id])] } })}
          comments={p.comments}
          commentHref={hashFor({ kind: "proposal", set: set.id, id: p.id, activity: "comments" })}
        >
          {#snippet chip()}<StatusChip {def} id={p.status} {entry} {placement} />{/snippet}
          {#if amendedBy.length > 0}<p class="meta">
              Amended by {#each amendedBy as a, i (a)}{#if i > 0},
                {/if}<a class="id" href={hashFor({ kind: "proposal", set: set.id, id: a })} title={titles.get(a)}>#{a}</a>{/each}
            </p>{/if}
          {#if merged && shownIds.includes(p.id)}
            {@const other = merged.segments.flatMap((x) =>
              x.kind === "conflict" && x.sides.some((side) => side.id === p.id)
                ? x.sides.map((side) => side.id).filter((id) => id !== p.id)
                : [],
            )}
            {#if other.length > 0}<p class="meta">
                Changes the same text as {[...new Set(other)]
                  .map((id) =>
                    titles.get(id)?.startsWith("Suggested wording: ")
                      ? "suggested wording"
                      : titles.get(id)?.startsWith("Comment: ")
                        ? "a passage comment"
                        : `#${id}`,
                  )
                  .join(", ")}.
              </p>{/if}
          {/if}
        </MarginCard>
      {/each}
      {#each sketches as idea (idea.ideaId)}
        <MarginCard
          id={idea.ideaId}
          label={idea.changes?.length ? "Suggested wording" : "Comment"}
          href={hashFor({ kind: "idea", set: set.id, ideaId: idea.ideaId })}
          title={idea.title}
          shown={!!idea.changes?.length && shownIdeas.includes(idea.ideaId)}
          onToggle={edit || !idea.changes?.length
            ? undefined
            : () => {
                shownIdeas = shownIdeas.includes(idea.ideaId) ? shownIdeas.filter((x) => x !== idea.ideaId) : [...shownIdeas, idea.ideaId];
              }}
        >
          {#snippet chip()}<span class="meta">
              {idea.author} · Visible only to people with a role in {set.config.name}{idea.replyCount
                ? ` · ${idea.replyCount} ${idea.replyCount === 1 ? "reply" : "replies"}`
                : ""}{idea.resolvedAt ? " · Resolved" : ""}
            </span>{/snippet}
        </MarginCard>
      {/each}
      {#if list.length > MORE}
        <button
          type="button"
          class="btn is-plain"
          aria-expanded={all}
          onclick={() => {
            const next = new Set(allCards);
            if (all) next.delete(key);
            else next.add(key);
            allCards = next;
          }}
        >
          {all ? "Show fewer" : `+${list.length - MORE} more in this ${unitWord(level)}`}
        </button>
      {/if}
    </div>
  {/if}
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
            coverage = null;
            edit = { passages: [seed] };
          },
          ask: askAt,
          idea: ideaAt,
        })}
    />
  {:else if !cut && edit.passages[0]?.docId === cur.id}
    <Editor {set} open={edit} onClose={closeEditor} />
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
        <p class="meta no-print">
          This is the adopted text. Open proposals appear with the part of the text they change.
          <button type="button" class="btn is-plain" onclick={() => download(cur.id, cur.base.text)}>Download (Markdown)</button>
        </p>
        <p class="meta no-print">{statusLine}</p>
        {#if unsent > 0 && !edit}<p class="meta no-print">
            You have {unsent === 1 ? "1 unsent draft" : `${unsent} unsent drafts`} of wording in this browser. Select the same passage again,
            or Edit or Amend the same proposal again, to carry on.
          </p>{/if}
        {#if unsent > 0 && !edit && $session?.activityOwner}
          {#key set.id + "/" + $session.activityOwner}
            <div class="no-print"><SavedMotions setId={set.id} owner={$session.activityOwner} /></div>
          {/key}
        {/if}
        {#if !edit}<div class="new-proposal no-print"><NewProposal {set} docId={cur.id} /></div>{/if}
        {#if ideas.some((idea) => idea.resolvedAt)}
          <button type="button" class="btn is-plain no-print" aria-pressed={showResolved} onclick={() => (showResolved = !showResolved)}>
            {showResolved ? "Hide resolved" : "Show resolved"}
          </button>
        {/if}
        {@render ideaLinks(visibleIdeas.filter((idea) => idea.anchor.sha !== currentSha))}
      </div>
      {#if before.length > 0 || !cut}
        <article class="doc" data-doc-id={cur.id}>
          {#each before as b, i (i)}
            {#if unitAt.has(i)}
              {@const u = unitAt.get(i)!}
              {#each blocks.slice(u.first, u.last + 1) as hb, k (k)}{#if hb.kind === "heading"}<div class="sec-head">
                    {@render headExtras(hb)}
                  </div>{/if}{/each}
              <div class="no-print">
                <Redline
                  {base}
                  segments={u.hunks.flatMap((x) => hunks[x]!.segments)}
                  mode="redline"
                  visibleRanges={[[u.lo, u.hi]]}
                  titles={Object.fromEntries([...set.proposals.map((p) => [p.id, p.title]), ...ideaCards.map((i) => [i.ideaId, i.title])])}
                  idLabel={(id) => {
                    const idea = ideaCards.find((i) => i.ideaId === id);
                    return idea ? `${idea.changes?.length ? "Suggested wording" : "Comment"}: ${idea.title}` : `#${id}`;
                  }}
                  linkFor={(id) =>
                    ideaCards.some((i) => i.ideaId === id)
                      ? hashFor({ kind: "idea", set: set.id, ideaId: id })
                      : hashFor({ kind: "proposal", set: set.id, id })}
                  idPrefix={`shown-${u.first}`}
                  plainHeadingIds
                  onDrop={hide}
                />
              </div>
              <!-- Printed as "Adopted text": the adopted wording, never the proposed change. -->
              <div class="print-only">
                {#each blocks.slice(u.first, u.last + 1) as hb, k (k)}{@render block(hb, true)}{/each}
              </div>
            {:else if !hidden.has(i)}{@render block(b)}{/if}
          {/each}
        </article>
      {/if}
      {#if cut && edit}
        <Editor {set} inPlace open={edit} onClose={closeEditor} onCoverage={(docId, range) => (coverage = { docId, range })} />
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
  <Sheet bind:open={captureOpen} title="Comment">
    <p class="help">
      Visible only to people with a role in {set.config.name}. Once saved, a comment stays on the record and cannot be edited or deleted.
    </p>
    <form
      onsubmit={(event) => {
        event.preventDefault();
        void saveQuestion();
      }}
    >
      <label class="field">Title<input bind:value={captureTitle} maxlength={120} required /></label>
      <label class="field">Comment<textarea bind:value={question} maxlength={20000} required rows={4}></textarea></label>
      {#if captureMessage}<p role="status" class="notice">{captureMessage}</p>{/if}
      <button type="submit" class="btn is-primary" disabled={!!$writeRecovery}>Save comment</button>
      {#if $writeRecovery === "uncertain" || $writeRecovery === "refresh"}
        <button
          class="btn"
          type="button"
          onclick={() =>
            void checkWriteRecord().catch(() => {
              captureMessage = "Couldn’t read the record. Try again.";
            })}
        >
          Check the record
        </button>
      {/if}
    </form>
  </Sheet>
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
