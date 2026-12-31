<script lang="ts">
  import { blankDefs, plainText } from "../../core/plainText";
  import { tuck } from "../tuck";
  import { numberedSegments, proposalLocations } from "../../core/structuralNumbering";
  import CitationWarnings from "./CitationWarnings.svelte";
  import LinkField from "../LinkField.svelte";
  import { copyLink } from "../copyLink";
  import RecoveryBar from "../RecoveryBar.svelte";
  import { onMount, tick, untrack } from "svelte";
  import {
    articlesTouched,
    combineSet,
    composedText,
    procedureFor,
    ruleLines,
    ruleRank,
    ruleScope,
    softText,
    subUnitOf,
    wordDelta,
  } from "../../core/compute";
  import { arrivalWords, noLongerFits } from "../../core/listWords";
  import { inParent, inParentChip } from "../../core/proposalView";
  import { textBlocks, tocOf } from "../../core/outline";
  import { splitlines, type Edit } from "../../core/merge/merge";
  import Redline from "../Redline.svelte";
  import { withoutRawHtml } from "../../core/markdown";
  import { bodyStart, fillMergedBlanks, headingContext, joinedHunks, type RedlineMode } from "../../core/redline";
  import {
    closeSelection,
    cycleProposals,
    dropWithdrawn,
    isWithdrawn,
    NO_PACKAGE,
    packageIds,
    restrictTo,
    selectableIds,
    selectedDescendant,
    selectionForMerge,
    type Selection,
    withdrawnNoteFor,
  } from "../../core/select";
  import { session } from "../../core/session";
  import { selectionActions } from "../popoverActions";
  import { navigate, readInto, snapshot } from "../../core/state";
  import { hashFor, type PassageAnchor } from "../../core/route";
  import DependsLine from "../DependsLine.svelte";
  import { listed } from "../../core/edit/inline";
  import { setUnitWords, unitWords } from "../../core/edit/sections";
  import { unchangedSourceRange, type SelectionHit } from "../../core/edit/selection";
  import type { SnapProposal, SetSnapshot } from "../../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import Contents from "../Contents.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import Porcupine from "../Porcupine.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import { PRINT_CSS } from "../print";
  import { docTitle } from "../../core/report";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";

  const behindOf = (p: { behind?: { onto: string; result: "rebased" | "conflict" | "empty" } } | undefined) => p?.behind;
  const VIEWS: { value: RedlineMode; label: string }[] = [
    { value: "redline", label: "Redline" },
    { value: "clean", label: "Clean" },
    { value: "changes-only", label: "Changes only" },
  ];

  const illustrationNotice =
    "Selections and blank choices are an unofficial what-if illustration. They do not record committee decisions or alter adopted text. A clean combination is not a procedural ruling.";
  let {
    set,
    sel,
    passage,
    glance,
  }: { set: SetSnapshot; sel: Selection; passage?: PassageAnchor | undefined; glance?: boolean | undefined } = $props();
  // The accepted Combined route owns the selection (SPEC §8); every change goes through navigate().
  const cur = $derived(sel);
  // Decided once, by how the page opened (SPEC §8): one proposal is read in context, several are compared passage by passage.
  const single = untrack(() => !sel.present && dropWithdrawn(new Map(set.proposals.map((p) => [p.id, p])), sel.ids).ids.length === 1);
  let mode = $state<RedlineMode>(single ? "redline" : "changes-only");
  let withdrawnNote = $state<string[]>([]);
  let edit = $state<(EditOpen & { parent?: SnapProposal }) | null>(null);
  const inlineSeed = $derived(edit?.parent ? undefined : edit?.passages[0]);
  let coverage = $state<[number, number]>();
  let sheetOpen = $state(false);
  let railQuery = $state("");
  let current = $state(-1); // index of the change the reader is at; -1 before the first
  let toaster: { show: (text: string) => void } | undefined = $state();

  /** Easter eggs are on unless the instance says `easter_eggs: false` (absent means on). */
  const eggs = $derived(($snapshot?.easterEggs ?? true) !== false);

  /** What the editor starts from: a copy of this selection, its blank picks and its order (SPEC §9 Working passage). The editor never writes it back. */
  const localSources = () => ({
    ids: [...cur.ids],
    blanks: structuredClone($state.snapshot(cur.blanks)),
    ...(cur.order && { order: [...cur.order] as [string, string] }),
  });

  const write = (next: Selection) => {
    if (!inlineSeed) navigate({ kind: "combine", set: set.id, sel: next }, "replace");
  };

  // Withdrawn, decided-against and closed proposals cannot be selected (SPEC §5, §8): a link naming one drops it and cleans the URL in
  // place; a withdrawn one also keeps a "#x was withdrawn" notice until the reader moves to any other selection.
  let cleanedTo = "";
  $effect(() => {
    if (inlineSeed) return;
    const { dropped } = dropWithdrawn(new Map(set.proposals.map((p) => [p.id, p])), sel.ids);
    if (picked.length < sel.ids.length) {
      if (dropped.length > 0) withdrawnNote = withdrawnNoteFor(dropped);
      const cleaned = restrictTo(sel, picked);
      cleanedTo = JSON.stringify(cleaned);
      navigate({ kind: "combine", set: set.id, sel: cleaned, ...(passage && { passage }), ...(glance && { glance }) }, "replace");
    } else if (JSON.stringify(sel) !== cleanedTo) {
      withdrawnNote = [];
    }
  });

  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  const titles = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.title])));
  const statusLabel = $derived(new Map(set.config.statuses.map((s) => [s.id, s.label])));

  // A glance is a link's own comparison, not the reader's selection: it draws what cannot be selected (a cut proposal, B15), under its status.
  const picked = $derived(glance ? dropWithdrawn(byId, cur.ids).ids : selectableIds(set, cur.ids));
  const unselectable = $derived(byId.get(picked.find((id) => !selectableIds(set, [id]).length) ?? ""));
  // Conflict-behind proposals are excluded from Combine (SPEC.md §5); their stored edits are empty. What they amend still combines.
  const mergeCandidates = $derived(selectionForMerge(byId, picked));
  const conflictedIds = $derived(mergeCandidates.filter((id) => behindOf(byId.get(id))?.result === "conflict"));
  const mergeIds = $derived(
    selectionForMerge(
      byId,
      picked.filter((id) => !conflictedIds.includes(id)),
    ),
  );
  // Display includes eligible ancestors; only explicit candidates merge.
  const effIds = $derived(closeSelection(byId, picked));

  const displaySelection = $derived(
    closeSelection(byId, mergeIds)
      .map((id) => {
        const descendant = picked.includes(id) ? undefined : selectedDescendant(byId, mergeIds, id);
        return descendant ? `#${id} (included via #${descendant})` : `#${id}`;
      })
      .join(", "),
  );
  const combined = $derived(combineSet(set, mergeIds, cur.order));
  /** Section numbers cannot be projected through an unresolved conflict, so citations are not checked then: say so rather than show no warnings. */
  const citationsPaused = $derived(Object.values(combined.numbering).some((n) => n.cleanLines === null));
  const altWarnings = $derived(combined.warnings.filter((w) => w.startsWith("Competing versions selected")));

  const blanks = $derived(Object.fromEntries(mergeIds.map((id) => [id, byId.get(id)?.blanks ?? {}])));
  const pick = (owner: string, name: string, candidate: string) => {
    write({ ...cur, blanks: { ...cur.blanks, [owner]: { ...cur.blanks[owner], [name]: candidate } } });
  };
  const toggle = (id: string) => {
    if (!cur.ids.includes(id) && !selectableIds(set, [id]).length) return;
    const next = cur.ids.includes(id) ? cur.ids.filter((x) => x !== id) : [...cur.ids, id];
    const ordered = set.proposals.map((p) => p.id).filter((pid) => next.includes(pid));
    write({ ...cur, ids: ordered });
  };
  /** A toggled row moves between groups (a DOM move drops focus): put focus back on the same checkbox. */
  const toggleKeep = async (el: HTMLInputElement, id: string) => {
    const root = el.closest(".rail-body");
    toggle(id);
    await tick();
    root?.querySelector<HTMLInputElement>(`input[data-id="${CSS.escape(id)}"]`)?.focus();
  };
  /** Every row in "Not selected" now showing (the filter applies); those a single tick would refuse stay out. */
  const selectShown = () => {
    const ids = selectableIds(
      set,
      otherRows.map((p) => p.id),
    );
    write({ ...cur, ids: set.proposals.map((p) => p.id).filter((id) => cur.ids.includes(id) || ids.includes(id)) });
  };
  const drop = (ids: string[]) => write({ ...cur, ids: cur.ids.filter((x) => !ids.includes(x)) });

  // Rail: the explicit selection first, then the rest (filtered). The filter shows above 12 proposals.
  const showFilter = $derived(set.proposals.length > 12);
  const needle = $derived(railQuery.trim().replace(/^#/, "").toLowerCase());
  const selectedRows = $derived(set.proposals.filter((p) => picked.includes(p.id)));
  // This cycle's rows, withdrawn ones shown disabled; the count leaves those out, so it never passes the list's "All".
  const otherRows = $derived(
    cycleProposals(set, set.config.cycle).filter(
      (p) => !picked.includes(p.id) && (needle === "" || p.id.toLowerCase().includes(needle) || p.title.toLowerCase().includes(needle)),
    ),
  );
  const otherCount = $derived(otherRows.filter((p) => !dropWithdrawn(byId, [p.id]).dropped.length).length);

  // Per-doc derived data.
  const docs = $derived(
    set.documents.map((d) => {
      const base = splitlines(d.base.text);
      const r = combined.perDoc[d.id]!;
      const numbering = combined.numbering[d.id]!;
      const segments = numberedSegments(r.segments, numbering);
      const merged = numbering.cleanLines ? fillMergedBlanks(base, segments, cur.blanks, blanks) : null;
      const edits: Edit[] = mergeIds.flatMap((id) => (byId.get(id)?.edits[d.id] ?? []) as unknown as Edit[]);
      const touched = articlesTouched(base, edits, subUnitOf(set.config.documents.find((c) => c.id === d.id)?.structure));
      const locations = proposalLocations(
        base,
        numbering,
        mergeIds.map((id) => [id, [...(byId.get(id)?.edits[d.id] ?? [])]]),
      );
      return {
        def: d,
        base,
        edits,
        result: r,
        numbering,
        segments,
        locations,
        merged,
        touched,
        toc: tocOf(textBlocks(base)),
        proc: procedureFor(set, d.id, touched),
      };
    }),
  );
  // Keep the opening document and view while the editor still follows live proposals for revision notices.
  let editingView = $state.raw<{ doc: (typeof docs)[number]; mode: RedlineMode; selection: Selection }>();
  $effect(() => {
    if (editingView && editingView.selection !== sel) {
      edit = null;
      editingView = undefined;
      coverage = undefined;
    }
  });
  // Only the documents the selection changes have a say; with none, the box is as before.
  const changed = $derived(docs.filter((d) => d.edits.length > 0));
  const worst = $derived(
    (changed.length ? changed : docs)
      .map((d) => d.proc)
      .filter((proc) => proc.label)
      .sort((a, b) => ruleRank(set, a.label) - ruleRank(set, b.label))[0],
  );
  const rule = $derived(worst ? ruleLines(worst) : { primary: "" });
  // Which changes the pinned adoption rule answers for.
  const ruleFor = $derived(
    docs
      .filter((d) => d.proc.label === worst?.label && d.edits.length > 0)
      .map((d) => (docs.length > 1 ? `${docTitle(set, d.def.id)}: ` : "") + ruleScope(set, d.def.id, d.base, d.edits).join(", "))
      .join("; "),
  );
  const baseAll = $derived(docs.map((d) => d.def.base.text).join("\n"));
  const mergedAll = $derived(docs.every((d) => d.merged) ? docs.map((d) => d.merged!.join("\n")).join("\n") : null);
  const numberingBlocked = $derived(docs.some((d) => d.numbering.diagnostics.length > 0));
  const delta = $derived(mergedAll === null ? null : wordDelta(baseAll, mergedAll));

  // Summary line.
  const nConflicts = $derived(docs.reduce((n, d) => n + d.result.segments.filter((s) => s.kind === "conflict").length, 0));
  const leftOut = $derived(conflictedIds.filter((id) => picked.includes(id)).length);
  const stateText = $derived(
    unselectable
      ? (statusLabel.get(unselectable.status) ?? unselectable.status)
      : mergeIds.length === 0
        ? "Nothing combined"
        : leftOut > 0
          ? `Combined, ${leftOut} left out`
          : combined.status === "clean-ordered"
            ? "Combined in automatic order"
            : altWarnings.length
              ? "Combined"
              : "Combined cleanly",
  );
  const recommendedIds = $derived(packageIds(set));
  /** Selected ids outside the package, said only when others are in it (SPEC §8). "Recommended" is a proposal's word: of the amendments
   *  outside it only a rejected one is named, under its own status label; a pending or agreed one is what Combined is for. */
  const outsidePackage = $derived.by(() => {
    const outside = picked.some((id) => recommendedIds.includes(id)) ? picked.filter((id) => !recommendedIds.includes(id)) : [];
    const proposals: string[] = [];
    const rejected = new Map<string, string[]>();
    for (const id of outside) {
      const p = byId.get(id);
      if (!p?.parentId) proposals.push(id);
      else {
        const def = set.config.statuses.find((s) => s.id === p.status);
        if (def?.decided && !def.enables_fold) rejected.set(def.label, [...(rejected.get(def.label) ?? []), id]);
      }
    }
    return { proposals, rejected: [...rejected] };
  });
  const conflictName = $derived.by(() => {
    for (const d of docs) {
      const first = d.result.segments.find((s) => s.kind === "conflict");
      if (first)
        return (
          headingContext(d.base, first.base[0], first.base[1] > first.base[0])
            .at(-1)
            ?.replace(/^#{2,3} /, "") ?? docTitle(set, d.def.id)
        );
    }
    return "document";
  });
  const toFirstConflict = async () => {
    await tick();
    const target = document.querySelector<HTMLElement>("main .conflict");
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  };

  // Present-mode hunk anchors: hunk-{docId}-{i}. The jumper uses the real hunks only.
  const hunkIds = $derived.by(() => {
    const out: string[] = [];
    for (const d of docs) {
      const hunks = joinedHunks(d.base, d.segments);
      hunks.forEach((_, i) => out.push(`hunk-${d.def.id}-${i}`));
      if (hunks.length === 0) out.push(`doc-${d.def.id}`);
    }
    return out;
  });
  const changeIds = $derived(hunkIds.filter((id) => id.startsWith("hunk-")));

  const present = $derived(!!cur.present);
  const jumpable = $derived(!inlineSeed && !present && mode !== "clean" && changeIds.length > 0);

  /** Where to scroll for a change: the first of the headings printed above it, so they stay on screen. */
  const landing = (el: Element): Element => {
    while (el.previousElementSibling?.matches(".context-head")) el = el.previousElementSibling;
    return el;
  };

  // Change jumper. A hunk is "current" once it has reached the landing line, which is the page's scroll padding plus its own scroll margin.
  // shortcut: reads layout on every scroll event; fine for tens of hunks, throttle if a document gets hundreds.
  const track = () => {
    if (!jumpable) return;
    const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    // scrollIntoView lands a hunk at the page's scroll padding plus its own scroll margin.
    const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    let idx = -1;
    changeIds.forEach((id, i) => {
      const found = document.getElementById(id);
      const el = found && landing(found);
      if (el && el.getBoundingClientRect().top <= pad + parseFloat(getComputedStyle(el).scrollMarginTop) + 1) idx = i;
    });
    // One proposal opens with its first change centred, short of the landing line: it counts once it is that high.
    const first = single && idx < 0 ? document.getElementById(changeIds[0]!) : null;
    if (first && first.getBoundingClientRect().top <= (pad + parseFloat(getComputedStyle(first).scrollMarginTop) + window.innerHeight) / 2)
      idx = 0;
    current = atEnd ? changeIds.length - 1 : idx;
  };
  const jump = (dir: 1 | -1) => {
    if (!jumpable) return;
    const next = Math.min(Math.max(current + dir, 0), changeIds.length - 1);
    const el = document.getElementById(changeIds[next]!);
    if (el) landing(el).scrollIntoView({ block: "start" });
    current = next;
  };

  $effect(() => {
    if (!jumpable) {
      current = -1;
      return;
    }
    void changeIds.length; // re-run when the hunks change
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

  // "Read in context" made this the reader's selection: said once, and gone at the next change.
  let arrival = $state("");
  let arrivalSel = "";
  onMount(() => {
    const read = readInto.get();
    readInto.set(null);
    if (read?.set !== set.id) return;
    arrivalSel = JSON.stringify(sel);
    // One that no longer fits is not showing: that is said instead.
    void tick().then(() => (arrival = arrivalWords(read.ids, conflictedIds)));
  });
  $effect(() => {
    if (arrival && JSON.stringify(sel) !== arrivalSel) arrival = "";
  });

  onMount(() => {
    if (!single || passage) return;
    void tick().then(() => {
      const first = document.getElementById(changeIds[0] ?? "");
      // Centred, so the heading and wording before it show; a tall change starts at the top instead.
      first?.scrollIntoView({ block: first.offsetHeight < window.innerHeight / 3 ? "center" : "start" });
    });
  });

  let tocAt = $state<{ doc: string; line: number } | null>(null);
  const goTo = async (doc: string, line: number, exact = false) => {
    if (sheetOpen) {
      sheetOpen = false;
      await tick();
    }
    const section = document.getElementById(`doc-${doc}`);
    if (!section) {
      if (exact) document.getElementById("combined-heading")?.focus();
      return;
    }
    const findTarget = () => {
      const heading = document.getElementById(`hunk-${doc}-h-${line}`);
      if (heading) return heading;
      const change = [...section.querySelectorAll<HTMLElement>(".doc [data-base-start]")].find((el) => {
        const start = Number(el.dataset.baseStart),
          end = Number(el.dataset.baseEnd);
        return start <= line && (line < end || (exact && line === start && start === end));
      });
      if (!change && exact) return section.querySelector<HTMLElement>(`.doc [data-line="${line}"]`)?.closest<HTMLElement>("p, h2, h3");
      // Changes only shows an article or section by its changes: the first one under the heading stands for it.
      if (!change && mode === "changes-only") {
        const lines = docs.find((d) => d.def.id === doc)!.base;
        const level = (l: string) => /^#+(?= )/.exec(l)?.[0].length ?? 9;
        const end = lines.findIndex((l, i) => i > line && level(l) <= level(lines[line]!));
        return [...section.querySelectorAll<HTMLElement>(".doc .hunk")].find(
          (el) => Number(el.dataset.baseStart) >= line && (end < 0 || Number(el.dataset.baseStart) < end),
        );
      }
      // Clean replacements render their text through a display: contents wrapper.
      return change?.matches(".changed") ? change.querySelector<HTMLElement>(":scope > :first-child") : change;
    };
    let target = findTarget();
    if (!target && mode !== "redline" && !present) {
      mode = "redline";
      await tick();
      target = findTarget();
    }
    target ??= section.querySelector<HTMLElement>(".doc-title");
    if (!target) return;
    target.tabIndex = -1;
    landing(target).scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
    tocAt = { doc, line };
  };

  $effect(() => {
    if (!passage) return;
    const { doc, line } = passage;
    let active = true;
    void tick().then(() => {
      if (active) void goTo(doc, line, true);
    });
    return () => {
      active = false;
    };
  });

  const typing = (e: KeyboardEvent): boolean => {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    if (t.tagName === "INPUT") return !["checkbox", "radio", "button"].includes((t as HTMLInputElement).type);
    return t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
  };
  $effect(() => {
    if (!jumpable) return;
    const onKey = (e: KeyboardEvent) => {
      // A modal (Help, the editor) covers the page: its keys are not for the document behind it.
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e) || document.querySelector("dialog[open]")) return;
      if (e.key === "n") jump(1);
      else if (e.key === "p") jump(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  $effect(() => {
    if (!present || inlineSeed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" && e.key !== "p") return;
      const cur2 = hunkIds.findIndex((id) => {
        const el = document.getElementById(id);
        if (!el) return false;
        const r = landing(el).getBoundingClientRect();
        return r.top >= -2 && r.top < window.innerHeight / 2;
      });
      const next = e.key === "n" ? (cur2 < 0 ? 0 : cur2 + 1) : cur2 - 1;
      const el = document.getElementById(hunkIds[Math.min(Math.max(next, 0), hunkIds.length - 1)]!);
      if (el) landing(el).scrollIntoView({ block: "start" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const freeLunch = () =>
    toaster?.show("There ain't no such thing as a free lunch. (This software is, though: effectively public domain.)");

  // TANSTAAFL easter egg: disabled in Present and when the instance turns eggs off.
  $effect(() => {
    if (present || !eggs) return;
    let buf = "";
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!/^[a-zA-Z]$/.test(e.key)) return;
      buf = (buf + e.key.toLowerCase()).slice(-9);
      if (buf.endsWith("tanstaafl")) {
        buf = "";
        freeLunch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const cleanText = () =>
    docs
      .map((d) => {
        const head = `# ${docTitle(set, d.def.id)}`;
        const merged = d.merged ?? [];
        const lines = merged.slice(bodyStart(merged));
        const first = lines.findIndex((l) => l.trim());
        const body = d.merged
          ? lines
              .slice(lines[first]?.startsWith("# ") ? first + 1 : Math.max(first, 0))
              .join("\n")
              .trim()
          : "(conflict — resolve first)";
        return `${head}\n\n${body}`;
      })
      .join("\n\n");
  const markdown = () => {
    const citations = combined.citations.map((w) => {
      const source = `${docTitle(set, w.sourceDoc)}, line ${w.sourceLine + 1}`;
      const target = `${docTitle(set, w.targetDoc)}, adopted ${w.from}, line ${w.targetLine + 1}`;
      return `- Citation in ${source} refers to ${target}. ${w.to ? `Its target becomes ${w.to}.` : "Its target is deleted."}`;
    });
    const warnings = citations.length ? `\n\n## Citations to review\n\n${citations.join("\n")}` : "";
    return withoutRawHtml(
      `${illustrationNotice}\n\n# Combined text — ${set.config.name}\n\nSelection: ${effIds.map((id) => `#${id}`).join(", ")}\n\n${cleanText()}${warnings}\n`,
    );
  };
  const staleNote = "Update or drop proposals that no longer fit the adopted text before exporting merged wording.";
  const mergedReason = $derived(
    numberingBlocked
      ? "Review structural numbering before exporting clean wording."
      : nConflicts > 0
        ? `Merged text is unavailable while ${nConflicts === 1 ? "1 conflict is" : `${nConflicts} conflicts are`} unresolved. Drop conflicting proposals to continue.`
        : conflictedIds.length
          ? staleNote
          : "",
  );
  const downloadMd = () => {
    if (mergedReason) return;
    const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "combine.md";
    a.click();
    URL.revokeObjectURL(url);
  };
  const copy = async (text: string, done: string, failed: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toaster?.show(done);
    } catch {
      toaster?.show(failed);
    }
  };
  /** The link, shown in a field to copy by hand when the clipboard refused it. */
  let manualLink = $state("");
  const copyUrl = async (url: string) => {
    if (await copyLink(url)) {
      manualLink = "";
      toaster?.show("Link copied.");
    } else manualLink = url;
  };
  const share = () => copyUrl(window.location.href);
  const redlineMode = $derived(present ? "changes-only" : mode);
  async function closeEditor() {
    const seed = inlineSeed;
    edit = null;
    coverage = undefined;
    editingView = undefined;
    if (!seed) return;
    await tick();
    const target = document.getElementById(`doc-${seed.docId}`)?.querySelector<HTMLElement>(`p[data-para^="${seed.start}-"]`);
    if (!target) return;
    target.tabIndex = -1;
    target.focus();
  }
  const passageActions = (pick: SelectionHit) => {
    const actions = selectionActions({
      set,
      who: $session,
      pick,
      docId: set.documents[0]!.id,
      propose: (seed) => {
        const doc = docs.find((d) => d.def.id === seed.docId);
        if (!doc) return;
        editingView = { doc, mode: redlineMode, selection: sel };
        coverage = undefined;
        edit = { passages: [seed], sources: localSources() };
      },
      amend: (parent, passages) => {
        edit = { parent, passages, sources: localSources() };
      },
    });
    const doc = pick.docId;
    // Hunks carry adopted-text lines; paragraphs are comparison-text lines, so map them back before using either as an anchor.
    const edits = [...(docs.find((d) => d.def.id === doc)?.edits ?? [])].sort((x, y) => x[0] - y[0]);
    const at = Math.min(
      ...pick.hunks.map((h) => h.start),
      ...pick.paras.flatMap(([start, end]) => unchangedSourceRange([start, end], edits)?.[0] ?? []),
    );
    if (doc && Number.isFinite(at))
      actions.push({
        label: "Share this passage",
        run: () => {
          const hash = hashFor({ kind: "combine", set: set.id, sel: cur, passage: { doc, line: at } });
          void copyUrl(new URL(hash, window.location.href).href);
        },
        more: true,
      });
    return actions;
  };
  const copyText = () => {
    if (mergedReason) return;
    // The pasted text says what it is, as the Markdown file does (SPEC §8).
    const text = [
      illustrationNotice,
      ...docs.map((d) => plainText(docTitle(set, d.def.id), d.merged!, blankDefs(set.proposals, mergeIds, d.def.id))),
    ].join("\n\n");
    void copy(text, "Text copied.", "Couldn’t copy the text.");
  };
  const togglePresent = () => write({ ...cur, present: present ? undefined : true });
</script>

{#snippet railRow(p: SnapProposal, selected = false)}
  {@const w = dropWithdrawn(byId, [p.id]).dropped.length > 0}
  {@const off = !selectableIds(set, [p.id]).length}
  {@const b = isWithdrawn(p) ? undefined : behindOf(p)}
  {@const rowStatus = isWithdrawn(p) ? "Withdrawn" : w ? "Withdrawn ancestor" : (statusLabel.get(p.status) ?? p.status)}
  {@const takenBy = inParent(set, p)}
  <li class="row is-compact" class:is-withdrawn={w}>
    <label class="check-cell">
      <input
        class="check"
        type="checkbox"
        data-id={p.id}
        checked={picked.includes(p.id)}
        disabled={off && !picked.includes(p.id)}
        onchange={(e) => toggleKeep(e.currentTarget, p.id)}
      />
      <span class="visually-hidden">Select #{p.id}</span>
    </label>
    <a class="id" href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id}</a>
    <span class="title" title={p.title}>{p.title}</span>
    <span class="meta">
      {#if selected && p.condition}<DependsLine {set} line={p.condition} />{/if}
      {#if takenBy}<span class="chip">{inParentChip(takenBy)}</span>
      {:else}{rowStatus}{#if b}
          <BehindBadge short onto={b.onto} result={b.result} />{/if}{/if}
    </span>
  </li>
{/snippet}

{#snippet warnings()}
  {#if withdrawnNote.length > 0}
    <p class="meta">
      {withdrawnNote
        .map((id) => {
          const proposal = byId.get(id);
          return proposal && isWithdrawn(proposal) ? `#${id} was withdrawn` : `#${id} has a withdrawn ancestor`;
        })
        .join("; ")}.
    </p>
  {/if}
  {#if outsidePackage.proposals.length > 0}
    <p class="meta">
      {listed(outsidePackage.proposals)}
      {outsidePackage.proposals.length === 1 ? "is" : "are"} selected but not recommended.
    </p>
  {/if}
  {#each outsidePackage.rejected as [label, ids] (label)}
    <p class="meta">{listed(ids)} {ids.length === 1 ? "is selected though its" : "are selected though their"} status is {label}.</p>
  {/each}
  {#if conflictedIds.length > 0}
    <p class="notice">
      {noLongerFits(conflictedIds)}
    </p>
  {/if}
  {#each altWarnings as w, i (i)}
    <p class="notice">{w}</p>
  {/each}
  {#if Object.values(blanks).some((b) => Object.keys(b).length)}<p class="help">
      Choose a value from the list in the wording to see the text filled in.
    </p>{/if}
  {#if citationsPaused}
    <p class="notice">
      Citations to {setUnitWords(set.config.documents).sub}s that renumber are not checked while a document's numbering is unresolved (a
      conflict, or a heading to review).
    </p>
  {/if}
{/snippet}

{#snippet railBody()}
  {@const hasFoot = effIds.length > 0 || withdrawnNote.length > 0 || conflictedIds.length > 0 || altWarnings.length > 0 || citationsPaused}
  <div class="rail-body">
    <div class="rail-list">
      {#if effIds.length > 0}
        <details class="rail-contents">
          <summary class="label">Contents</summary>
          {#each docs as d (d.def.id)}
            {#if docs.length > 1}<p class="meta">{docTitle(set, d.def.id)}</p>{/if}
            {#if d.toc.length === 0}
              <p class="meta">No headings.</p>
            {:else}
              <Contents
                toc={d.toc}
                word={unitWords(set.config.documents.find((c) => c.id === d.def.id)?.structure).sub}
                current={tocAt?.doc === d.def.id ? tocAt.line : -1}
                go={(line) => goTo(d.def.id, line)}
              />
            {/if}
          {/each}
        </details>
      {/if}
      {#if showFilter}
        <input class="input" type="search" placeholder="Filter by title or number" aria-label="Filter proposals" bind:value={railQuery} />
      {/if}
      {#if selectedRows.length > 0}
        <div class="label"><span>Selected</span><span>{selectedRows.length}</span></div>
        <div class="actions">
          <button type="button" class="btn is-plain" onclick={() => drop(selectedRows.map((p) => p.id))}>Clear selection</button>
          {#if recommendedIds.length > 0}
            <button type="button" class="btn is-plain" onclick={() => write(restrictTo(cur, recommendedIds))}>
              Replace with the recommended proposals
            </button>
          {/if}
        </div>
        <ul class="rows">
          {#each selectedRows as p (p.id)}{@render railRow(p, true)}{/each}
        </ul>
      {/if}
      <div class="label"><span>Not selected</span><span>{otherCount}</span></div>
      {#if otherRows.some((p) => selectableIds(set, [p.id]).length > 0)}<div class="actions">
          <button type="button" class="btn is-plain" onclick={selectShown}>{needle === "" ? "Select all" : "Select all shown"}</button>
        </div>{/if}
      <ul class="rows">
        {#each otherRows as p (p.id)}{@render railRow(p)}{/each}
      </ul>
    </div>
    {#if hasFoot}
      <div class="rail-foot">
        {#if worst && rule.primary && effIds.length > 0}
          <div class="label"><span>Vote needed to adopt</span></div>
          {#if ruleFor}<p class="meta">For the changes to {ruleFor}</p>{/if}
          {#if rule.secondary}
            <p>{rule.primary}</p>
            <p class="meta"><ProcBadge label={rule.secondary} warn={!!worst.exceptional} /></p>
          {:else}
            <p><ProcBadge label={rule.primary} warn={!!worst.exceptional} /></p>
          {/if}
        {/if}
        {#if displaySelection}<p class="meta">
            Combining{leftOut > 0 ? ` ${picked.length - leftOut} of ${picked.length}` : ""}: {displaySelection}
          </p>{/if}
        {@render warnings()}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet summaryLine()}
  <div class="summary-line">
    {#if eggs && !present && delta !== null && delta < 0}<Porcupine onReceipt={freeLunch} />{/if}
    {#if nConflicts > 0}
      <button type="button" class="btn is-plain" onclick={toFirstConflict}>
        {nConflicts === 1 ? `Jump to conflict in ${conflictName}` : `${nConflicts} conflicts · Jump to first in ${conflictName}`}
      </button>
    {:else}<span class="chip">{stateText}</span>{/if}
  </div>
{/snippet}

{#snippet orderNotes()}
  {#each Object.values(combined.perDoc).flatMap((r) => r.segments) as s, i (i)}
    {#if s.kind === "edit" && s.composed}<p class="meta">{composedText(s.from)}</p>{/if}
  {/each}
  {#each combined.orderSwaps as s, i (i)}
    {@const swapped = !!cur.order && cur.order.includes(s.a) && cur.order.includes(s.b)}
    <p class="meta">
      {softText(docTitle(set, s.doc), s.a, s.b)}
      {#if s.swappable}
        <button
          type="button"
          class="btn is-plain no-print"
          disabled={!!inlineSeed}
          onclick={() => write({ ...cur, order: swapped ? undefined : [s.a, s.b] })}
        >
          {swapped ? "Restore order" : "Swap order"}
        </button>
      {/if}
    </p>
  {/each}
{/snippet}

{#snippet emptyState()}
  <div class="empty">
    <p class="lead">Nothing selected yet.</p>
    <p>Choose proposals to read the rules as they would be with those changes made.</p>
    <button type="button" class="btn" disabled={recommendedIds.length === 0} onclick={() => write(restrictTo(cur, recommendedIds))}>
      Load recommended proposals
    </button>
    {#if recommendedIds.length === 0}<p class="meta">{NO_PACKAGE}</p>{/if}
  </div>
{/snippet}

{#snippet exportItems(menu: string)}
  {#if mergedReason}<p class="meta">{mergedReason}</p>{/if}
  <button type="button" popovertarget={menu} popovertargetaction="hide" disabled={!!mergedReason} onclick={downloadMd}>Markdown</button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" disabled={!!mergedReason} onclick={copyText}>
    Copy as plain text
  </button>
  <button type="button" popovertarget={menu} popovertargetaction="hide" disabled={!!mergedReason} onclick={() => window.print()}>
    Print
  </button>
  <a href={hashFor({ kind: "reports", set: set.id, illustration: { ...cur, ids: mergeCandidates, present: false } })}>
    Open this selection in Reports
  </a>
{/snippet}

{#snippet documents()}
  {#if !present}<CitationWarnings {set} warnings={combined.citations} />{/if}
  {#each docs as live (live.def.id)}
    {@const view = editingView?.doc.def.id === live.def.id ? editingView : undefined}
    {@const d = view?.doc ?? live}
    {@const seed = inlineSeed?.docId === d.def.id ? inlineSeed : undefined}
    <section id={`doc-${d.def.id}`} data-doc-id={d.def.id}>
      <h2 class="doc-title">{docTitle(set, d.def.id)}</h2>
      {#if !present && d.proc.label && set.documents.length > 1}
        <p class="meta"><ProcBadge label={d.proc.label} detail={d.proc.detail} warn={!!d.proc.exceptional} /></p>
      {/if}
      <div class="doc-notes">
        {#each present ? [] : d.numbering.diagnostics as issue, i (i)}
          <p class="notice">{issue.message}{issue.owners.length ? ` (${issue.owners.map((id) => "#" + id).join(", ")})` : ""}</p>
        {/each}
      </div>
      {#if !present && mode !== "clean"}
        {#each d.locations.filter((loc) => loc.adopted !== loc.projected) as loc (`${loc.id}:${loc.line}`)}
          <p class="meta">
            <a href={hashFor({ kind: "proposal", set: set.id, id: loc.id })}>Proposal {loc.id}</a> ·
            <span>adopted {loc.adopted} → projected {loc.projected}</span>
          </p>
        {/each}
      {/if}
      {#if present && joinedHunks(d.base, d.segments).length === 0}
        <p>(no changes)</p>
      {:else}
        <Redline
          base={d.base}
          structure={set.config.documents.find((c) => c.id === d.def.id)?.structure}
          segments={d.segments}
          mode={view?.mode ?? redlineMode}
          scopedBlanks={blanks}
          scopedPicks={cur.blanks}
          onScopedPick={inlineSeed ? undefined : pick}
          onDrop={inlineSeed ? undefined : drop}
          {titles}
          linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
          idPrefix={`hunk-${d.def.id}`}
          focusBaseLine={passage?.doc === d.def.id ? passage.line : undefined}
          editorAnchor={seed ? [seed.start, seed.end] : undefined}
          coverage={seed ? (coverage ?? [seed.start, seed.end]) : undefined}
          editor={seed ? inlineEditor : undefined}
        />
      {/if}
    </section>
  {/each}
{/snippet}

{#snippet inlineEditor()}
  {#if edit}<Editor {set} open={edit} inPlace onClose={closeEditor} onCoverage={(_, range) => (coverage = range)} />{/if}
{/snippet}

<main class:is-present={present}>
  <!-- prettier-ignore -->
  <style>
{PRINT_CSS}
  </style>
  <RecoveryBar />
  {#if !edit}<EditPopover resolve={passageActions} />{/if}
  {#if edit?.parent}<Editor {set} parent={edit.parent} open={edit} onClose={closeEditor} />{/if}
  <h1 class="visually-hidden" id="combined-heading" tabindex="-1">Combined text</h1>
  {#if !present}<p class="meta what-if">{illustrationNotice}</p>{/if}
  <p class="meta" aria-live="polite">{arrival}</p>
  {#if manualLink}<LinkField url={manualLink} onDone={() => (manualLink = "")} />{/if}
  {#if !present && conflictedIds.length > 0}<p class="notice print-warning">{staleNote}</p>{/if}

  {#if present}
    <div class="toolbar no-print">
      <button type="button" class="btn" disabled={!!inlineSeed} onclick={togglePresent}>Stop presenting</button>
    </div>
    {#if effIds.length === 0}{@render emptyState()}{/if}
    {#if effIds.length > 0 || inlineSeed}{@render documents()}{/if}
  {:else}
    <div class="workspace">
      <aside class="rail no-print" aria-label="Selection" inert={!!inlineSeed}>
        {@render railBody()}
      </aside>
      <div>
        {#if effIds.length === 0 && !inlineSeed}
          {@render emptyState()}
          <div class="only-narrow">{@render warnings()}</div>
        {:else}
          <div class="sticky-tools no-print">
            <div class="toolbar">
              <Seg label="View" name="view" options={VIEWS} bind:value={mode} disabled={!!inlineSeed} />
              <span class="spacer"></span>
              <!-- One group, so they wrap together and Present is never left alone on a line. -->
              <div class="toolbar only-wide">
                <button type="button" class="btn is-plain" onclick={share}>Share</button>
                <button type="button" class="btn is-plain" popovertarget="export-menu">Export</button>
                <button type="button" class="btn is-plain" disabled={!!inlineSeed} onclick={togglePresent}>Present</button>
              </div>
              <button
                type="button"
                class="btn is-plain is-icon only-narrow"
                popovertarget="more-menu"
                aria-label="More actions"
                title="More actions"
              >
                <Icon name="more" />
              </button>
            </div>
            <Popover id="export-menu">{@render exportItems("export-menu")}</Popover>
            <Popover id="more-menu">
              <button type="button" popovertarget="more-menu" popovertargetaction="hide" onclick={share}>Share</button>
              {@render exportItems("more-menu")}
              <button type="button" popovertarget="more-menu" popovertargetaction="hide" disabled={!!inlineSeed} onclick={togglePresent}>
                Present
              </button>
            </Popover>
            {@render summaryLine()}
          </div>
          <div class="only-narrow">{@render warnings()}</div>
          {@render orderNotes()}
          {@render documents()}
        {/if}
      </div>
    </div>

    <button type="button" class="btn sel-btn no-print" disabled={!!inlineSeed} use:tuck onclick={() => (sheetOpen = true)}>
      Selection · {cur.ids.length}
    </button>
    <Sheet bind:open={sheetOpen} title="Selection">
      {@render railBody()}
    </Sheet>

    {#if jumpable}
      <div class="jumper no-print" role="group" aria-label="Changes">
        <button
          type="button"
          class="btn is-plain is-icon"
          aria-label="Previous change"
          title="Previous change (p)"
          onclick={() => jump(-1)}
        >
          <Icon name="up" />
        </button>
        <span>
          {current < 0 ? `${changeIds.length} ${changeIds.length === 1 ? "change" : "changes"}` : `${current + 1} / ${changeIds.length}`}
        </span>
        <button type="button" class="btn is-plain is-icon" aria-label="Next change" title="Next change (n)" onclick={() => jump(1)}>
          <Icon name="down" />
        </button>
      </div>
    {/if}
    <Toast bind:this={toaster} />
  {/if}
</main>

<style>
  /* "Select all" starts where the rows start, not centred over them. */
  .actions {
    justify-items: start;
  }
  /* The rail is narrow: a long button wraps rather than being cut off. */
  .actions > .btn {
    justify-content: flex-start;
    padding-block: var(--s-2);
    text-align: start;
    white-space: normal;
    line-height: 1.3;
  }
  /* A chip of two lines keeps them inside its border. */
  .row > .meta > :global(.chip) {
    height: auto;
    min-height: var(--chip-h);
    padding-block: var(--s-1);
    white-space: normal;
    line-height: 1.3;
  }
  /* Present (SPEC §8): the text large, no top bar, and the width used. */
  @media screen {
    main.is-present {
      --present: 1.4;
    }
    main.is-present section {
      max-width: calc(var(--measure) * 1.25);
      margin-inline: auto;
      font: 400 calc(var(--t-read) * var(--present)) / 1.6 var(--serif);
    }
    main.is-present section :global(.doc) {
      font-size: inherit;
      --text-width: calc(var(--measure) * 1.25);
    }
    main.is-present :global(.conflict) {
      max-width: var(--text-width);
    }
    main.is-present :global(.conflict .version > .text) {
      font-size: calc(var(--t-read) * var(--present));
    }
    main.is-present :global(:is(h2, .doc h2)) {
      font-size: calc(var(--t-title) * var(--present));
    }
    main.is-present :global(.doc h3) {
      font-size: calc(var(--t-read) * var(--present));
    }
  }
  :global(body:has(main.is-present) .app-bar) {
    display: none;
  }
  :global(body:has(main.is-present)) {
    padding-bottom: 0;
  }
  .print-warning {
    display: none;
  }
  @media print {
    .print-warning {
      display: block;
    }
  }
  .doc-title {
    margin: var(--s-6) 0 var(--s-2);
  }
  .doc-title,
  .workspace :global(.doc [tabindex="-1"]) {
    scroll-margin-top: var(--tools-h);
  }
  .toolbar > .only-narrow {
    margin-left: auto;
  }
  /* On a phone the what-if notice follows the text: above it, four lines of it pushed the first change under the floating controls. */
  @media screen and (width < 48rem) {
    main {
      display: flex;
      flex-direction: column;
    }
    .what-if {
      order: 1;
      margin-top: var(--s-5);
    }
  }
</style>
