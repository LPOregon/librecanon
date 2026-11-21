<script module lang="ts">
  import type { Seed } from "../core/edit/selection";
  /** What the editor opens on: the passages (source-line ranges of a document's text) it starts with. */
  export type EditOpen = { passages: Seed[] };
</script>

<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import type { Action } from "svelte/action";
  import { recoveryFocus } from "../recoveryFocus";
  import { refusalText, saveWrite, send, type Outcome } from "../core/client";
  import { hashFor } from "../core/route";
  import { ensureWorkerSession, mayPropose, session } from "../core/session";
  import { refreshSnapshot, writeRecovery } from "../core/state";
  import { editsOf } from "../core/merge/difflib";
  import { mergeEdits, splitlines } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import Sheet from "../Sheet.svelte";
  import Chooser from "./Chooser.svelte";
  import type { SnapProposal, SetSnapshot } from "../core/snapshot";
  import { blockingParent, buildFileText, draftKey, editChanges, newChanges, ownParent, thirdDegreeWarning, workingText } from "../core/edit/draft";
  import { editorPreviewContext, type PreviewScope } from "../core/edit/context";
  import { mergeRanges } from "../core/edit/selection";
  import { spliceRange, wordingOf } from "../core/edit/split";

  type Section = { heading: string; text: string };
  /** `name` is the stored `[[name]]`; it is assigned here and never shown or typed. */
  type Blank = { name: string; label: string; options: string[] };
  /** One passage being changed: wording for `[start, end)` of a document, or a new section inserted at `start`. */
  type Passage = { key: number; seed: Seed; kind: "wording" | "section"; text: string; heading: string; initial: string; draft: string };

  let {
    set,
    parent,
    proposal,
    open,
    onClose,
  }: {
    set: SetSnapshot;
    /** The proposal being amended. */
    parent?: SnapProposal;
    /** The proposal being edited. */
    proposal?: SnapProposal;
    open: EditOpen;
    onClose: () => void;
  } = $props();

  const titleOf = (id: string): string => set.config.documents.find((d) => d.id === id)?.title ?? id;
  const mayWrite = $derived(proposal ? $session !== null : mayPropose($session, set.id));
  const mode = $derived(proposal ? "edit" : parent ? "amend" : "new");
  const uid = $props.id();

  // The text a passage is written on: the adopted text, the amended proposal's, or the edited proposal's own. Taken when the passage
  // is opened and kept: line numbers and the revision belong to what the person saw, not to whatever a later refresh brings.
  const captured = new Map<string, string>();
  const working = (doc: string): string => {
    if (!captured.has(doc)) captured.set(doc, untrack(() => workingText(set, parent, proposal, doc)));
    return captured.get(doc)!;
  };
  const openedRevision = untrack(() => proposal?.revision);

  // A draft survives a refused save, a stale tab and a signed-out session. It is kept per passage (set, document, thing edited, mode, lines
  // and the text they were written on), written only from the person's own typing, and cleared on Cancel and on a save the Worker accepted
  // (SPEC §20: the draft is the only thing in browser storage, and it is the person's own words).
  const draftKeyOf = (seed: Seed): string =>
    draftKey({
      set: set.id,
      doc: seed.docId,
      target: proposal ? `${proposal.id}-r${proposal.revision}` : parent ? `${parent.id}-r${parent.revision}` : "adopted",
      mode,
      start: seed.start,
      end: seed.end,
      baseSha: set.documents.find((d) => d.id === seed.docId)?.base.sha ?? "",
    });
  const readDraft = (key: string): { heading?: string; text: string } | null => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return null;
      const v: unknown = JSON.parse(raw);
      return v && typeof v === "object" ? { heading: String((v as { heading?: unknown }).heading ?? ""), text: String((v as { text?: unknown }).text ?? "") } : null;
    } catch {
      return null;
    }
  };
  let nextKey = 0;
  const makePassage = (seed: Seed): Passage => {
    const initial = seed.section ? "" : wordingOf(splitlines(working(seed.docId)), seed.start, seed.end);
    const draft = draftKeyOf(seed);
    const saved = readDraft(draft);
    return { key: nextKey++, seed, kind: seed.section ? "section" : "wording", initial, draft, heading: saved?.heading ?? "", text: saved?.text ?? initial };
  };
  const forget = (p: Passage) => {
    try {
      localStorage.removeItem(p.draft);
    } catch {
      /* ignore */
    }
  };
  // Only called from the person's typing: the passage the editor opened on is already in the record, so nothing is written on mount.
  let accepted = false;
  const persist = (p: Passage) => {
    if (accepted) return;
    try {
      if (!dirty(p)) localStorage.removeItem(p.draft);
      else localStorage.setItem(p.draft, JSON.stringify({ heading: p.heading, text: p.text }));
    } catch {
      /* ignore */
    }
  };

  let passages = $state<Passage[]>(untrack(() => open.passages.map(makePassage)));
  const change = (key: number, patch: Partial<Pick<Passage, "text" | "heading">>) => {
    passages = passages.map((p) => (p.key === key ? { ...p, ...patch } : p));
    persist(passages.find((p) => p.key === key)!);
  };
  const removePassage = (key: number) => {
    const gone = passages.find((p) => p.key === key);
    if (gone) forget(gone);
    passages = passages.filter((p) => p.key !== key);
  };
  const order = (a: Passage, b: Passage) => set.documents.findIndex((d) => d.id === a.seed.docId) - set.documents.findIndex((d) => d.id === b.seed.docId) || a.seed.start - b.seed.start || a.seed.end - b.seed.end;
  const ordered = $derived([...passages].sort(order));

  // The text changed after the selection (a newer adopted text, or a newer revision of the proposal under it): the line numbers no
  // longer name the same wording, so nothing is saved until the person selects again.
  const stale = $derived(
    passages.some((p) => p.seed.baseSha !== undefined && set.documents.find((d) => d.id === p.seed.docId)?.base.sha !== p.seed.baseSha) ||
      (proposal !== undefined && proposal.revision !== openedRevision) ||
      [...captured].some(([doc, text]) => workingText(set, parent, proposal, doc) !== text),
  );

  let title = $state(untrack(() => proposal?.title ?? ""));
  let sections = $state<Section[]>(
    untrack(() => [
      ...set.config.template.map((t) => ({ heading: t.heading, text: proposal?.body.find((s) => s.heading === t.heading)?.text ?? "" })),
      // A heading the template does not list (the set's template changed since) is kept as it is, never dropped on an edit.
      ...(proposal?.body.filter((s) => !set.config.template.some((t) => t.heading === s.heading)) ?? []),
    ]),
  );
  const isRequired = (heading: string) => set.config.template.some((t) => t.heading === heading && t.required);
  let openSection = $state<Record<string, boolean>>(untrack(() => Object.fromEntries(sections.map((s) => [s.heading, s.text.trim() !== ""]))));
  let blanks = $state<Blank[]>(untrack(() => Object.entries(proposal?.blanks ?? {}).map(([name, b]) => ({ name, label: b.label, options: [...b.candidates] }))));
  let blanksOpen = $state(untrack(() => blanks.length > 0));
  let busy = $state(false);
  // After a result that could not be known the Save stays off until the record has been read again: a second click could write twice.
  const blocked = $derived($writeRecovery !== null);
  const uncertain = $derived($writeRecovery === "uncertain");
  // The write was confirmed but the snapshot read failed: `after` is what closing does once a read succeeds. Save stays off.
  const refreshFailed = $derived($writeRecovery === "refresh");
  let after = $state<{ goTo?: string } | null>(null);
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
  let sheetOpen = $state(true);
  let confirmDiscard = $state(false);
  // Drafts are deleted only on a decision to discard (or when there is nothing typed): a close that was not asked about keeps them.
  let discarded = false;
  let keepBtn: HTMLButtonElement | undefined = $state();
  // Cancel, Close and Escape on typed wording ask first: the draft is deleted with the editor (unless a save's result is unknown).
  const beforeClose = (): boolean => {
    if (accepted || $writeRecovery !== null || !passages.some(dirty)) return true;
    confirmDiscard = true;
    void tick().then(() => keepBtn?.focus());
    return false;
  };
  const dirty = (p: Passage): boolean => (p.kind === "section" ? p.heading !== "" || p.text !== "" : p.text !== p.initial);
  // Cancel after a confirmed save still goes where the save leads.
  $effect(() => {
    if (sheetOpen) return;
    // Read before closing: closing unmounts this editor. Only a read: the new proposal is not in the snapshot yet, so go there once
    // it can be shown; if it cannot, the recovery stays and the screen underneath says so.
    const goTo = after?.goTo;
    // Cancel forgets the unsent wording, unless a save's result is still unknown: then it is the only copy.
    if (!accepted && $writeRecovery === null && (discarded || !passages.some(dirty))) passages.forEach(forget);
    onClose();
    if (goTo) void refreshSnapshot().then(() => { if ($writeRecovery === null) window.location.hash = goTo; }, () => {});
  });

  // One section of preview per document, grouped; the selected change's own section first, widening on request.
  const sectionWording = (p: Passage): string => {
    const h = p.heading.replace(/\s+/g, " ").replace(/^#+\s*/, "").trim();
    const t = p.text.trim();
    return h ? `### ${h}${t ? `\n\n${t}` : ""}` : "";
  };
  const wordingFor = (p: Passage): string => (p.kind === "section" ? sectionWording(p) : p.text);
  const docIds = $derived([...new Set(ordered.map((p) => p.seed.docId))]);
  const docs = $derived(
    docIds.map((id) => {
      const base = splitlines(working(id));
      // Bottom-up, so an earlier passage's line numbers stay true while a later one is spliced.
      let built = base;
      for (const p of ordered.filter((x) => x.seed.docId === id && dirty(x)).reverse()) built = spliceRange(built, p.seed.start, p.seed.end, wordingFor(p));
      const changed = built.length !== base.length || built.some((l, i) => l !== base[i]);
      return { id, base, built, changed, preview: changed ? mergeEdits(base, [["draft", editsOf(base, built)]]) : null };
    }),
  );
  const contexts = $derived(docs.map((d) => ({ id: d.id, list: ordered.filter((p) => p.seed.docId === d.id).map((p) => editorPreviewContext(d.base, [p.seed.start, p.seed.end])) })));
  const initialScope = (): PreviewScope => (contexts.every((c) => c.list.every((x) => x.initial === "section")) ? "section" : "document");
  let scope: PreviewScope = $state(untrack(initialScope));
  const scoped = $derived(contexts.some((c) => c.list.some((x) => x.initial === "section")));
  const widerArticle = $derived(contexts.some((c) => c.list.some((x) => JSON.stringify(x.article) !== JSON.stringify(x.document))));
  const rangesFor = (id: string): Array<[number, number]> => {
    const d = docs.find((x) => x.id === id);
    const c = contexts.find((x) => x.id === id);
    return mergeRanges([...(c?.list.flatMap((x) => x[scope]) ?? []), ...(d?.preview?.segments ?? []).filter((s) => s.kind !== "base").map((s): [number, number] => [...s.base])]);
  };
  const focusDoc = $derived(ordered[0]?.seed.docId);
  // The preview opens on the change itself when there is one (its first changed line), else on where the first passage starts.
  const focusLine = $derived(docs.find((d) => d.id === focusDoc)?.preview?.segments.find((s) => s.kind !== "base")?.base[0] ?? contexts.find((c) => c.id === focusDoc)?.list[0]?.focusLine);
  const anyChange = $derived(docs.some((d) => d.changed));
  let previewPane: HTMLDivElement = $state()!;
  let away = $state(false);
  const checkFocus = () => {
    const focus = previewPane?.querySelector<HTMLElement>("[data-editor-preview-focus]");
    if (!focus) { away = false; return; }
    const pane = previewPane.getBoundingClientRect(), rect = focus.getBoundingClientRect();
    away = rect.bottom <= pane.top || rect.top >= pane.bottom;
  };
  const backToChange = () => {
    const focus = previewPane?.querySelector<HTMLElement>("[data-editor-preview-focus]");
    if (focus) previewPane.scrollTop += focus.getBoundingClientRect().top - previewPane.getBoundingClientRect().top;
    checkFocus();
  };
  const changeScope = async (next: PreviewScope) => {
    scope = next;
    await tick();
    backToChange();
  };
  $effect(() => { docs; void tick().then(checkFocus); });
  onMount(() => backToChange());

  // Errors appear on Save, not on first open; required fields are only marked until then.
  let submitted = $state(false);
  type Problem = { id: string; text: string };
  const problems = $derived.by((): Problem[] => {
    if (!submitted) return [];
    const out: Problem[] = [];
    set.config.template.forEach((t, i) => {
      if (t.required && !sections.find((s) => s.heading === t.heading)?.text.trim()) out.push({ id: `${uid}-section-${i}`, text: `${t.heading} is required.` });
    });
    for (const p of ordered.filter((x) => x.kind === "section")) {
      if (!p.heading.trim()) out.push({ id: `${uid}-p${p.key}-heading`, text: "The new section needs a heading." });
      if (!p.text.trim()) out.push({ id: `${uid}-p${p.key}-text`, text: "The new section needs wording." });
    }
    blanks.forEach((b, i) => {
      const options = b.options.map(tidy).filter(Boolean);
      if (!tidy(b.label)) out.push({ id: `${uid}-blank-${i}-label`, text: "Say what is being chosen." });
      else if (tidy(b.label).length > MAX_LABEL) out.push({ id: `${uid}-blank-${i}-label`, text: `Keep what is being chosen under ${MAX_LABEL} characters.` });
      if (options.length === 0) out.push({ id: `${uid}-blank-${i}-0`, text: `The blank "${tidy(b.label) || "unnamed"}" needs at least one option.` });
      else if (options.length > MAX_OPTIONS || options.some((o) => o.length > MAX_OPTION)) out.push({ id: `${uid}-blank-${i}-0`, text: `The blank "${tidy(b.label)}" can have at most ${MAX_OPTIONS} options of ${MAX_OPTION} characters each.` });
    });
    return out;
  });
  const problemFor = (id: string) => problems.find((p) => p.id === id);
  const focusId = (id: string) => document.getElementById(id)?.focus();

  // Make a blank: at the cursor or on a selection of whichever wording field was last used; the name is assigned, never typed.
  let cursor: { passage: number; start: number; end: number } | null = null;
  const track: Action<HTMLTextAreaElement, number> = (node, key) => {
    const on = () => { cursor = { passage: key, start: node.selectionStart, end: node.selectionEnd }; };
    const events = ["select", "keyup", "mouseup", "focus", "input"];
    for (const e of events) node.addEventListener(e, on);
    return { destroy: () => { for (const e of events) node.removeEventListener(e, on); } };
  };
  let card = $state<{ passage: number; start: number; end: number; label: string; options: string[]; error: string } | null>(null);
  const openCard = async () => {
    const target = (cursor && passages.find((p) => p.key === cursor!.passage)) ?? passages.find((p) => p.kind === "wording") ?? passages[0];
    if (!target) return;
    const at = cursor && cursor.passage === target.key ? cursor : { passage: target.key, start: target.text.length, end: target.text.length };
    const selected = target.text.slice(at.start, at.end).trim();
    card = { passage: target.key, start: at.start, end: at.end, label: "", options: selected ? [selected, ""] : [""], error: "" };
    await tick();
    focusId(`${uid}-card-label`);
  };
  const blankName = (): string => {
    const names = (text: string) => [...text.matchAll(/\[\[([^\[\]]+)\]\]/g)].map((m) => m[1]!);
    const used = new Set([
      ...blanks.map((b) => b.name),
      ...Object.keys(parent?.blanks ?? {}),
      ...passages.flatMap((p) => names(p.text)),
      ...set.documents.flatMap((d) => names(working(d.id))),
    ]);
    let n = 1;
    while (used.has(`B${n}`)) n++;
    return `B${n}`;
  };
  /** A blank's option or label is one line; the Worker refuses anything longer than its limits (`propose.ts`). */
  const tidy = (v: string): string => v.replace(/\s+/g, " ").trim();
  const MAX_LABEL = 200, MAX_OPTION = 100, MAX_OPTIONS = 20;
  const confirmCard = () => {
    if (!card) return;
    const label = tidy(card.label);
    const options = card.options.map(tidy).filter(Boolean);
    if (!label) { card.error = "Say what is being chosen."; return; }
    if (label.length > MAX_LABEL) { card.error = `Keep what is being chosen under ${MAX_LABEL} characters.`; return; }
    if (options.length === 0) { card.error = "Give at least one option."; return; }
    if (options.length > MAX_OPTIONS || options.some((o) => o.length > MAX_OPTION)) { card.error = `Give at most ${MAX_OPTIONS} options of ${MAX_OPTION} characters each.`; return; }
    const target = passages.find((p) => p.key === card!.passage);
    if (!target) { card = null; return; }
    const name = blankName();
    change(target.key, { text: `${target.text.slice(0, card.start)}[[${name}]]${target.text.slice(card.end)}` });
    blanks = [...blanks, { name, label, options }];
    blanksOpen = true;
    card = null;
    void tick().then(() => focusId(`${uid}-p${target.key}${target.kind === "section" ? "-text" : ""}`));
  };

  // Add another change: another passage of this document or another document, one title and one explanation for all of them.
  let adding = $state(false);
  let addBtn: HTMLButtonElement | undefined = $state();
  let addedNote = $state("");
  const touches = (a: Seed, b: Seed) => a.docId === b.docId && (a.start === a.end && b.start === b.end ? a.start === b.start : a.start < b.end && b.start < a.end);
  const addPassage = async (seed: Seed) => {
    adding = false;
    const same = passages.find((p) => touches(p.seed, seed));
    addedNote = same ? "That passage is already part of this change." : "";
    const target = same ?? makePassage(seed);
    if (!same) passages = [...passages, target];
    await tick();
    focusId(`${uid}-p${target.key}${target.kind === "section" ? "-heading" : ""}`);
  };

  /** Close the sheet, then go to the proposal just made. Read before closing: closing unmounts this editor and its props. */
  const finish = (goTo?: string) => {
    onClose();
    if (goTo) window.location.hash = goTo;
  };

  const save = async () => {
    error = null;
    submitted = true;
    await tick();
    if (problems.length > 0) {
      if (problems.some((p) => p.id.includes("-blank-"))) blanksOpen = true;
      await tick();
      focusId(problems[0]!.id);
      return;
    }
    busy = true;
    const drafts = passages; // the drafts this save submits, whatever the snapshot does to the keys later
    // Preparation runs lazily, after the version check and before the one POST; its errors keep the draft and show as feedback.
    const request = async (): Promise<Outcome> => {
      const edited = docs.filter((d) => d.changed).map((d) => ({ doc: d.id, text: buildFileText(working(d.id), d.built) }));
      const written = sections.filter((s) => s.text.trim()).map((s) => ({ heading: s.heading, text: s.text.trim() }));
      // Only a blank whose `[[name]]` is still in a text is kept: one the person typed away is not sent.
      const texts = set.documents.map((d) => docs.find((x) => x.id === d.id)?.built.join("\n") ?? working(d.id));
      const metaBlanks: Record<string, { label: string; candidates: string[] }> = {};
      for (const b of blanks) if (texts.some((t) => t.includes(`[[${b.name}]]`))) metaBlanks[b.name] = { label: tidy(b.label) || b.name, candidates: b.options.map(tidy).filter(Boolean) };
      // An edit of only the title, the explanation or the blanks is a real change; a new proposal or an amendment must change text.
      const metaChanged = !!proposal && (title.trim() !== proposal.title || JSON.stringify(written) !== JSON.stringify(proposal.body.map((s) => ({ heading: s.heading, text: s.text }))) || JSON.stringify(metaBlanks) !== JSON.stringify(Object.fromEntries(Object.entries(proposal.blanks).map(([n, b]) => [n, { label: b.label, candidates: b.candidates }]))));
      if (edited.length === 0 && !metaChanged) throw new Error("No-op: the text is unchanged.");
      const behindTarget = proposal ? proposal.behind : parent?.behind;
      const behindId = proposal ? proposal.id : parent?.id;
      if (behindTarget?.result === "conflict") {
        throw new Error(`#${behindId} conflicts with ${behindTarget.onto === "adopted" ? "the adopted text" : `#${behindTarget.onto}`}: update it first, then ${proposal ? "edit" : "amend"}.`);
      }
      // The Worker hashes a parent's stored text, not the rebased text on screen, so a change under a parent that is behind is always refused.
      const stale = blockingParent(set, proposal ? ownParent(set, proposal) : parent);
      if (stale) throw new Error(`#${stale.id} is behind: update it first (its author, the chair or an instance admin can), then ${proposal ? "edit" : "amend"}.`);
      if (written.length === 0) throw new Error("Write at least one section, such as the rationale.");
      const first = ordered[0];
      const fallback = first ? (first.kind === "section" ? first.heading.trim() : first.initial.split("\n")[0]!.slice(0, 80)) : "";
      const name = title.trim() || (proposal ? proposal.title : parent ? `Amendment to #${parent.id}` : fallback || "Proposed change");
      // The base and revision are the ones this person edited against, from the snapshot on screen: never read afresh at save time.
      return proposal
        ? send(`/api/proposal/${proposal.number}/edit`, {
            set: set.id,
            expectedRev: openedRevision,
            title: name,
            sections: written,
            ...(Object.keys(metaBlanks).length > 0 && { blanks: metaBlanks }),
            alternatives: proposal.alternatives,
            ...(proposal.condition !== undefined && { condition: proposal.condition }),
            changes: await editChanges(set, proposal, edited),
          })
        : send("/api/propose", {
            set: set.id,
            ...(parent && { parent: parent.number }),
            title: name,
            sections: written,
            ...(Object.keys(metaBlanks).length > 0 && { blanks: metaBlanks }),
            changes: await newChanges(set, parent, edited),
          });
    };
    let goTo: string | undefined;
    try {
      const out = await saveWrite(request, (data) => {
        // Before the refresh can change the snapshot: stop persisting and drop only these drafts.
        accepted = true;
        drafts.forEach(forget);
        const saved = typeof data["id"] === "string" ? data["id"] : undefined;
        goTo = !proposal && saved ? hashFor({ kind: "proposal", set: set.id, id: saved }) : undefined;
      });
      switch (out.kind) {
        case "preflight-failed":
          error = out.message;
          break;
        case "refused":
          if (out.refusal.error === "signed-out") session.set(null);
          error = `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
          break;
        case "uncertain":
          recoveryNote = true;
          error = "The result could not be confirmed. Check the record before trying again.";
          break;
        case "saved-refresh-failed":
          after = { goTo };
          recoveryNote = true;
          error = "Saved, but the page could not refresh.";
          break;
        case "saved":
          finish(goTo);
          break;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "Save failed.";
    } finally {
      busy = false;
    }
  };

  /** Read the record again, never write: after an unknown result the person looks for their change; after a saved one the sheet closes. */
  const checkRecord = async () => {
    busy = true;
    try {
      await refreshSnapshot();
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

  const warnThird = $derived(parent && thirdDegreeWarning(parent.depth));
  const saveLabel = $derived(proposal ? `Save edit` : parent ? `Amend #${parent.id}` : "Propose");
</script>

{#snippet footer()}
  <div class="editor-footer">
    <p>Comments and proposals are part of the permanent record.</p>
    <div class="editor-actions">
      <button class="btn is-plain" type="button" onclick={() => { if (beforeClose()) sheetOpen = false; }}>Cancel</button>
      <button class="btn is-primary" type="button" bind:this={saveBtn} disabled={busy || blocked || after !== null || !mayWrite || stale || !!warnThird} onclick={save}>{saveLabel}</button>
    </div>
  </div>
{/snippet}

{#snippet sectionField(s: Section)}
  {@const id = `${uid}-section-${sections.findIndex((x) => x.heading === s.heading)}`}
  {@const problem = problemFor(id)}
  <label class="field" for={id}>{s.heading}{#if isRequired(s.heading)} <span class="help" aria-hidden="true">required</span>{/if}
    <textarea {id} value={s.text} aria-required={isRequired(s.heading) ? true : undefined} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-error` : undefined} oninput={(e) => (sections = sections.map((x) => (x.heading === s.heading ? { ...x, text: e.currentTarget.value } : x)))} rows={3}></textarea>
    {#if problem}<span class="help" id={`${id}-error`}>{problem.text}</span>{/if}
  </label>
{/snippet}

<Sheet bind:open={sheetOpen} wide {beforeClose} title={proposal ? `Edit #${proposal.id}` : parent ? `Amend #${parent.id}` : "Propose a change"} {footer}>
<section aria-label="Proposal editor" class="editor">
  <p class="editor-context">{docIds.map(titleOf).join(", ")}{#if proposal?.parentId} · amends #{proposal.parentId}{/if}{#if proposal && proposal.alternatives.length > 0} · alternative to {proposal.alternatives.map((a) => `#${a}`).join(", ")}{/if}</p>
  {#if warnThird}<p role="alert">A third-degree amendment is not permitted (RONR 12:12). Amend the proposal or the primary amendment instead; if the secondary amendment is voted down, offer another in its place.</p>{/if}
  {#if stale}<p role="alert">The text changed after you selected this passage. Cancel and select it again.</p>{/if}
  {#if !$session}<p><button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button> to save. Your wording is kept.</p>
  {:else if !mayWrite}<p>Your role on this committee can comment but not propose.</p>{/if}
  {#if confirmDiscard}
    <p role="alert">Discard what you typed? It will not be kept.
      <button type="button" class="btn" onclick={() => { discarded = true; confirmDiscard = false; sheetOpen = false; }}>Discard wording</button>
      <button type="button" class="btn is-plain" bind:this={keepBtn} onclick={() => (confirmDiscard = false)}>Keep editing</button></p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if uncertain}<p><button type="button" class="btn is-plain" bind:this={recoverBtn} disabled={busy} onclick={checkRecord}>Check the record</button> to see whether it was saved. Your wording is kept.</p>{/if}
  {#if refreshFailed}<p><button type="button" class="btn is-plain" bind:this={recoverBtn} disabled={busy} onclick={checkRecord}>Retry refresh</button> to show what was saved.</p>{/if}
  {#if problems.length}
    <p role="alert">Before saving: {#each problems as item, i (item.id)}<a href={`#${item.id}`} onclick={(e) => { e.preventDefault(); focusId(item.id); }}>{item.text}</a>{i < problems.length - 1 ? " " : ""}{/each}</p>
  {/if}
  {#each docIds as id (id)}
    {#if docIds.length > 1}<h3 class="label editor-doc">{titleOf(id)}</h3>{/if}
    {#each ordered.filter((p) => p.seed.docId === id) as p, n (p.key)}
      {@const many = passages.length > 1}
      <div class="editor-passage" role="group" aria-label={many ? `Change ${n + 1}` : "Change"}>
        {#if p.kind === "wording" && p.initial}<blockquote class="editor-quote">{p.initial}</blockquote>{/if}
        {#if p.kind === "section"}
          {@const hp = problemFor(`${uid}-p${p.key}-heading`)}
          {@const tp = problemFor(`${uid}-p${p.key}-text`)}
          <label class="field" for={`${uid}-p${p.key}-heading`}>Section heading <span class="help" aria-hidden="true">required</span>
            <input id={`${uid}-p${p.key}-heading`} aria-required="true" value={p.heading} aria-invalid={hp ? true : undefined} aria-describedby={hp ? `${uid}-p${p.key}-heading-error` : undefined} oninput={(e) => change(p.key, { heading: e.currentTarget.value })} />
            {#if hp}<span class="help" id={`${uid}-p${p.key}-heading-error`}>{hp.text}</span>{/if}
          </label>
          <label class="field" for={`${uid}-p${p.key}-text`}>Section wording <span class="help" aria-hidden="true">required</span>
            <textarea id={`${uid}-p${p.key}-text`} class="is-rule" use:track={p.key} value={p.text} readonly={card?.passage === p.key} aria-required="true" aria-invalid={tp ? true : undefined} aria-describedby={tp ? `${uid}-p${p.key}-text-error` : undefined} oninput={(e) => change(p.key, { text: e.currentTarget.value })} rows={4}></textarea>
            {#if tp}<span class="help" id={`${uid}-p${p.key}-text-error`}>{tp.text}</span>{/if}
          </label>
        {:else}
          <label class="field" for={`${uid}-p${p.key}`}>{many ? `Your wording, change ${n + 1}` : "Your wording"}
            <textarea id={`${uid}-p${p.key}`} class="is-rule" use:track={p.key} value={p.text} readonly={card?.passage === p.key} oninput={(e) => change(p.key, { text: e.currentTarget.value })} rows={4}></textarea>
          </label>
        {/if}
        {#if many}<button class="btn is-plain" type="button" onclick={() => { removePassage(p.key); void tick().then(() => addBtn?.focus()); }}>Remove this change</button>{/if}
      </div>
    {/each}
  {/each}
  {#if addedNote}<p class="help" role="status">{addedNote}</p>{/if}
  <div class="editor-actions">
    <button class="btn" type="button" bind:this={addBtn} aria-expanded={adding} aria-controls={`${uid}-add`} onclick={() => (adding = !adding)}>Add another change</button>
    <button class="btn" type="button" disabled={passages.length === 0} onclick={openCard}>Make a blank</button>
  </div>
  {#if adding}
    <div class="editor-card" id={`${uid}-add`} role="group" aria-label="Add another change">
      <Chooser {set} textOf={working} docId={ordered.at(-1)?.seed.docId} onChoose={addPassage} onCancel={() => { adding = false; void tick().then(() => addBtn?.focus()); }} />
    </div>
  {/if}
  {#if card}
    <div class="editor-card" role="group" aria-label="Make a blank">
      <label class="field" for={`${uid}-card-label`}>What is being chosen?
        <input id={`${uid}-card-label`} value={card.label} oninput={(e) => (card!.label = e.currentTarget.value)} placeholder="For example, the fee" />
      </label>
      <fieldset class="field">
        <legend>Options for the convention</legend>
        {#each card.options as o, i (i)}
          <span class="editor-actions">
            <input aria-label={`Option ${i + 1}`} value={o} oninput={(e) => (card!.options[i] = e.currentTarget.value)} />
            {#if card.options.length > 1}<button class="btn is-plain" type="button" onclick={() => (card!.options = card!.options.filter((_, j) => j !== i))}>Remove option {i + 1}</button>{/if}
          </span>
        {/each}
        <button class="btn is-plain" type="button" onclick={() => card!.options.push("")}>Add an option</button>
      </fieldset>
      {#if card.error}<p class="help" role="alert">{card.error}</p>{/if}
      <div class="editor-actions">
        <button class="btn" type="button" onclick={confirmCard}>Insert blank</button>
        <button class="btn is-plain" type="button" onclick={() => { const at = card?.passage; card = null; const t = passages.find((p) => p.key === at); void tick().then(() => t && focusId(`${uid}-p${t.key}${t.kind === "section" ? "-text" : ""}`)); }}>Cancel</button>
      </div>
    </div>
  {/if}
  <div class="editor-preview">
    <span class="label">Preview of change</span>
    <div class="editor-scope">
      {#if scoped}<button class="btn is-plain" type="button" aria-pressed={scope === "section"} onclick={() => changeScope("section")}>Show affected section</button>{/if}
      {#if scoped && widerArticle}<button class="btn is-plain" type="button" aria-pressed={scope === "article"} onclick={() => changeScope("article")}>Show full article</button>{/if}
      {#if scoped}<button class="btn is-plain" type="button" aria-pressed={scope === "document"} onclick={() => changeScope("document")}>Show full document</button>{/if}
      {#if away}<button class="btn is-plain" type="button" onclick={backToChange}>Back to change</button>{/if}
    </div>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex: keyboard users need access to the scrollable region -->
    <div class="editor-preview-pane" role="region" aria-label="Preview of change" tabindex="0" bind:this={previewPane} onscroll={checkFocus}>
      {#if !anyChange}<p class="editor-preview-notice">No changes yet.</p>{/if}
      {#each docs as d (d.id)}
        {#if docs.length > 1}<h3 class="label editor-doc">{titleOf(d.id)}</h3>{/if}
        <Redline base={d.base} segments={d.preview?.segments ?? [{ kind: "base", base: [0, d.base.length] }]} mode="redline" blanks={{}} picks={{}} onPick={() => {}} titles={{}} visibleRanges={rangesFor(d.id)} focusBaseLine={d.id === focusDoc ? focusLine : undefined} />
      {/each}
    </div>
  </div>
  <label class="field">Title<input value={title} oninput={(e) => (title = e.currentTarget.value)} /></label>
  {#each sections as s (s.heading)}
    {#if isRequired(s.heading)}
      {@render sectionField(s)}
    {:else}
      <details open={openSection[s.heading]} ontoggle={(e) => (openSection[s.heading] = e.currentTarget.open)}>
        <summary>{s.heading}</summary>
        {@render sectionField(s)}
      </details>
    {/if}
  {/each}
  <details bind:open={blanksOpen}>
    <summary>Blanks{blanks.length ? ` (${blanks.length})` : ""}</summary>
    {#if blanks.length === 0}<p class="help">A blank lets the convention choose a value. Use Make a blank in the wording.</p>{/if}
    {#each blanks as b, i (b.name)}
      {@const lp = problemFor(`${uid}-blank-${i}-label`)}
      <fieldset class="field">
        <legend>{b.label || "Blank"}</legend>
        <label class="field">What is being chosen?<input id={`${uid}-blank-${i}-label`} aria-invalid={lp ? true : undefined} aria-describedby={lp ? `${uid}-blank-${i}-label-error` : undefined} value={b.label} oninput={(e) => (blanks = blanks.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)))} /></label>
        {#if lp}<span class="help" id={`${uid}-blank-${i}-label-error`}>{lp.text}</span>{/if}
        {#each b.options as o, k (k)}
          {@const bp = k === 0 ? problemFor(`${uid}-blank-${i}-0`) : undefined}
          <span class="editor-actions">
            <input id={`${uid}-blank-${i}-${k}`} aria-label={`Option ${k + 1}`} aria-invalid={bp ? true : undefined} aria-describedby={bp ? `${uid}-blank-${i}-0-error` : undefined} value={o} oninput={(e) => (blanks = blanks.map((x, j) => (j === i ? { ...x, options: x.options.map((y, m) => (m === k ? e.currentTarget.value : y)) } : x)))} />
            {#if b.options.length > 1}<button class="btn is-plain" type="button" onclick={() => (blanks = blanks.map((x, j) => (j === i ? { ...x, options: x.options.filter((_, m) => m !== k) } : x)))}>Remove option {k + 1}</button>{/if}
          </span>
          {#if bp}<span class="help" id={`${uid}-blank-${i}-0-error`}>{bp.text}</span>{/if}
        {/each}
        <button class="btn is-plain" type="button" onclick={() => (blanks = blanks.map((x, j) => (j === i ? { ...x, options: [...x.options, ""] } : x)))}>Add an option</button>
      </fieldset>
    {/each}
  </details>
</section>
</Sheet>
