<script module lang="ts">
  export type EditOpen = {
    /** Quoted selection; matched to a paragraph of the doc, else appended. */
    quote: string;
  };
</script>

<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { recoveryFocus } from "../recoveryFocus";
  import { refusalText, saveWrite, send, type Outcome } from "../core/client";
  import { hashFor } from "../core/route";
  import { ensureWorkerSession, mayPropose, session } from "../core/session";
  import { refreshSnapshot, writeRecovery } from "../core/state";
  import { editsOf } from "../core/merge/difflib";
  import { mergeEdits, splitlines } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import Sheet from "../Sheet.svelte";
  import type { SnapProposal, SetSnapshot } from "../core/snapshot";
  import { blockingParent, buildFileText, editChanges, newChanges, ownParent, quoteTag, rejectNoOp, thirdDegreeWarning } from "../core/edit/draft";
  import { editorPreviewContext, type PreviewScope } from "../core/edit/context";
  import { editedDocLines } from "../core/edit/split";

  type Section = { heading: string; text: string };
  type Blank = { name: string; label: string; candidates: string };

  let {
    set,
    docId,
    baseText,
    parent,
    proposal,
    open,
    onClose,
  }: {
    set: SetSnapshot;
    docId: string;
    /** The text being edited: the adopted text, the parent's text, or (editing) the proposal's own. */
    baseText: string;
    parent?: SnapProposal;
    proposal?: SnapProposal;
    open: EditOpen;
    onClose: () => void;
  } = $props();

  // The draft survives a refused save, a stale tab and a signed-out session: it is kept per document and per thing edited, and only a
  // save the Worker accepted clears it (SPEC §20: the draft is the only thing in browser storage, and it is the person's own words).
  const draftKey = $derived(`librecanon/draft/${set.id}/${docId}/${proposal ? `edit-${proposal.id}-r${proposal.revision}` : parent ? `amend-${parent.id}-r${parent.revision}` : `new-${set.documents.find((d) => d.id === docId)?.base.sha ?? ""}`}/${quoteTag(open.quote)}`);

  const doc = $derived(set.config.documents.find((d) => d.id === docId)!);
  const mayWrite = $derived(proposal ? $session !== null : mayPropose($session, set.id));
  let para = $state(
    untrack(() => {
      try {
        return localStorage.getItem(draftKey) ?? open.quote;
      } catch {
        return open.quote;
      }
    }),
  );
  let title = $state(untrack(() => proposal?.title ?? ""));
  let sections = $state<Section[]>(
    untrack(() => [
      ...set.config.template.map((t) => ({ heading: t.heading, text: proposal?.body.find((s) => s.heading === t.heading)?.text ?? "" })),
      // A heading the template does not list (the set's template changed since) is kept as it is, never dropped on an edit.
      ...(proposal?.body.filter((s) => !set.config.template.some((t) => t.heading === s.heading)) ?? []),
    ]),
  );
  let blanks = $state<Blank[]>(untrack(() => Object.entries(proposal?.blanks ?? {}).map(([name, b]) => ({ name, label: b.label, candidates: b.candidates.join(", ") }))));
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
  let paragraph: HTMLTextAreaElement = $state()!;
  const uid = $props.id();
  // Cancel after a confirmed save still goes where the save leads.
  $effect(() => {
    if (sheetOpen) return;
    // Read before closing: closing unmounts this editor. Only a read: the new proposal is not in the snapshot yet, so go there once
    // it can be shown; if it cannot, the recovery stays and the screen underneath says so.
    const goTo = after?.goTo;
    onClose();
    if (goTo) void refreshSnapshot().then(() => { if ($writeRecovery === null) window.location.hash = goTo; }, () => {});
  });

  // Only the person's own typing is kept: the passage the editor opened on is already in the record (SPEC §20: nothing confirmed goes to
  // browser storage), and once a save is accepted nothing more is written, whatever the new snapshot does to the key.
  let accepted = false;
  $effect(() => {
    if (accepted) return;
    try {
      if (para === open.quote) localStorage.removeItem(draftKey);
      else localStorage.setItem(draftKey, para);
    } catch {
      /* ignore */
    }
  });

  const built = $derived(editedDocLines(baseText, open.quote, para));
  const preview = $derived.by(() => {
    try {
      rejectNoOp(splitlines(baseText), built.lines);
    } catch {
      return null;
    }
    return mergeEdits(splitlines(baseText), [["draft", editsOf(splitlines(baseText), built.lines)]]);
  });

  const context = $derived(editorPreviewContext(splitlines(baseText), open.quote, built.range));
  const ambiguous = $derived(open.quote.trim() !== "" && splitlines(baseText).filter((line) => line.includes(open.quote.trim().split("\n")[0]!)).length !== 1);
  let scope: PreviewScope = $state(untrack(() => editorPreviewContext(splitlines(baseText), open.quote, editedDocLines(baseText, open.quote, para).range).initial));
  const previewRanges = $derived.by(() => {
    const ranges: Array<[number, number]> = [...context[scope], ...(preview?.segments ?? []).filter((s) => s.kind !== "base").map((s): [number, number] => [...s.base])];
    const merged: Array<[number, number]> = [];
    for (const [a, b] of ranges.sort((x, y) => x[0] - y[0])) {
      const last = merged.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else merged.push([a, b]);
    }
    return merged;
  });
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
  $effect(() => { preview; void tick().then(checkFocus); });
  onMount(() => backToChange());
  const missingRequired = $derived(
    set.config.template.filter((t) => t.required && !sections.find((s) => s.heading === t.heading)?.text.trim()),
  );

  /** Close the sheet, then go to the proposal just made. Read before closing: closing unmounts this editor and its props. */
  const finish = (goTo?: string) => {
    onClose();
    if (goTo) window.location.hash = goTo;
  };

  const save = async () => {
    error = null;
    busy = true;
    const key = draftKey; // the draft this save submits, whatever the snapshot does to the key later
    // Preparation runs lazily, after the version check and before the one POST; its errors keep the draft and show as feedback.
    const request = async (): Promise<Outcome> => {
      const text = buildFileText(baseText, built.lines);
      rejectNoOp(splitlines(baseText), built.lines);
      const behindTarget = proposal ? proposal.behind : parent?.behind;
      const behindId = proposal ? proposal.id : parent?.id;
      if (behindTarget?.result === "conflict") {
        throw new Error(`#${behindId} conflicts with ${behindTarget.onto === "adopted" ? "the adopted text" : `#${behindTarget.onto}`}: update it first, then ${proposal ? "edit" : "amend"}.`);
      }
      // The Worker hashes a parent's stored text, not the rebased text on screen, so a change under a parent that is behind is always refused.
      const stale = blockingParent(set, proposal ? ownParent(set, proposal) : parent);
      if (stale) throw new Error(`#${stale.id} is behind: update it first (its author or the chair can), then ${proposal ? "edit" : "amend"}.`);
      const written = sections.filter((s) => s.text.trim()).map((s) => ({ heading: s.heading, text: s.text.trim() }));
      if (written.length === 0) throw new Error("Write at least one section, such as the rationale.");
      const metaBlanks: Record<string, { label: string; candidates: string[] }> = {};
      for (const b of blanks) {
        if (!b.name.trim()) continue;
        const candidates = b.candidates.split(",").map((c) => c.trim()).filter(Boolean);
        if (candidates.length === 0) throw new Error(`Give the blank [[${b.name}]] at least one candidate, such as "10, 25".`);
        metaBlanks[b.name.trim()] = { label: b.label.trim() || b.name.trim(), candidates };
      }
      const name = title.trim() || (proposal ? proposal.title : parent ? `Amendment to #${parent.id}` : open.quote.split("\n")[0]!.slice(0, 80) || "Proposed change");
      // The base and revision are the ones this person edited against, from the snapshot on screen: never read afresh at save time.
      return proposal
        ? send(`/api/proposal/${proposal.number}/edit`, {
            set: set.id,
            expectedRev: proposal.revision,
            title: name,
            sections: written,
            ...(Object.keys(metaBlanks).length > 0 && { blanks: metaBlanks }),
            alternatives: proposal.alternatives,
            ...(proposal.condition !== undefined && { condition: proposal.condition }),
            changes: await editChanges(set, proposal, { doc: docId, text }),
          })
        : send("/api/propose", {
            set: set.id,
            ...(parent && { parent: parent.number }),
            title: name,
            sections: written,
            ...(Object.keys(metaBlanks).length > 0 && { blanks: metaBlanks }),
            changes: await newChanges(set, parent, { doc: docId, text }),
          });
    };
    let goTo: string | undefined;
    try {
      const out = await saveWrite(request, (data) => {
        // Before the refresh can change the snapshot (and so the draft key): stop persisting and drop only this draft.
        accepted = true;
        try {
          localStorage.removeItem(key);
        } catch {
          /* ignore */
        }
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
      <button class="btn is-plain" type="button" onclick={() => (sheetOpen = false)}>Cancel</button>
      <button class="btn is-primary" type="button" bind:this={saveBtn} disabled={busy || blocked || after !== null || !mayWrite} onclick={save}>{saveLabel}</button>
    </div>
  </div>
{/snippet}
<Sheet bind:open={sheetOpen} wide title={proposal ? `Edit #${proposal.id}` : parent ? `Amend #${parent.id}` : "Propose a change"} {footer}>
<section aria-label="Proposal editor" class="editor">
  <p class="editor-context">{doc.title}</p>
  {#if warnThird}<p role="alert">This would be a third-degree amendment; fold the amendment it builds on first, or amend the proposal directly.</p>{/if}
  {#if !$session}<p><button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button> to save. Your wording is kept.</p>
  {:else if !mayWrite}<p>Your role on this committee can comment but not propose.</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if uncertain}<p><button type="button" class="btn is-plain" bind:this={recoverBtn} disabled={busy} onclick={checkRecord}>Check the record</button> to see whether it was saved. Your wording is kept.</p>{/if}
  {#if refreshFailed}<p><button type="button" class="btn is-plain" bind:this={recoverBtn} disabled={busy} onclick={checkRecord}>Retry refresh</button> to show what was saved.</p>{/if}
  {#if missingRequired.length}
    <p>Missing required: {#each missingRequired as item, i}<a href={`#${uid}-section-${set.config.template.indexOf(item)}`} onclick={(e) => { e.preventDefault(); document.getElementById(`${uid}-section-${set.config.template.indexOf(item)}`)?.focus(); }}>{item.heading}</a>{i < missingRequired.length - 1 ? ", " : ""}{/each}</p>
  {/if}
  {#if open.quote}<blockquote class="editor-quote">{open.quote}</blockquote>{/if}
    <div class="editor-grid">
      <label class="field">Your wording<textarea class="is-rule" bind:this={paragraph} value={para} oninput={(e) => (para = e.currentTarget.value)} rows={4}></textarea></label>
      <div class="editor-preview">
        <span class="label">Preview of change</span>
        {#if ambiguous}<p class="editor-preview-notice">The selection could not be located uniquely. Review the full document.</p>{/if}
        <div class="editor-scope">
          {#if context.initial === "section"}<button class="btn is-plain" type="button" aria-pressed={scope === "section"} onclick={() => changeScope("section")}>Show affected section</button>{/if}
          {#if context.initial === "section" && JSON.stringify(context.article) !== JSON.stringify(context.document)}<button class="btn is-plain" type="button" aria-pressed={scope === "article"} onclick={() => changeScope("article")}>Show full article</button>{/if}
          {#if context.initial === "section"}<button class="btn is-plain" type="button" aria-pressed={scope === "document"} onclick={() => changeScope("document")}>Show full document</button>{/if}
          {#if away}<button class="btn is-plain" type="button" onclick={backToChange}>Back to change</button>{/if}
        </div>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex: keyboard users need access to the scrollable region -->
        <div class="editor-preview-pane" role="region" aria-label="Preview of change" tabindex="0" bind:this={previewPane} onscroll={checkFocus}>
          {#if !preview}<p class="editor-preview-notice">No changes yet.</p>{/if}
          <Redline base={splitlines(baseText)} segments={preview?.segments ?? [{ kind: "base", base: [0, splitlines(baseText).length] }]} mode="redline" blanks={{}} picks={{}} onPick={() => {}} titles={{}} visibleRanges={previewRanges} focusBaseLine={context.focusLine} />
        </div>
      </div>
    </div>
    <div class="editor-actions">
      <button class="btn" type="button" onclick={() => (para = `${para.replace(/\s+$/, "")}\n\n### Sec. . \n\nNew text.`)}>Add a new section after this one</button>
      <button class="btn" type="button" onclick={() => {
        const sel = paragraph.value.slice(paragraph.selectionStart, paragraph.selectionEnd);
        // The Worker takes a letter first, then letters and digits, 16 at most.
        const raw = (sel || "X").replace(/[^A-Za-z0-9]+/g, "").slice(0, 15);
        const name = /^[A-Za-z]/.test(raw) ? raw : `B${raw}`.slice(0, 16);
        if (sel) para = `${paragraph.value.slice(0, paragraph.selectionStart)}[[${name}]]${paragraph.value.slice(paragraph.selectionEnd)}`;
        blanks = blanks.some((x) => x.name === name) ? blanks : [...blanks, { name, label: "", candidates: "" }];
      }}>Insert blank</button>
    </div>
    {#each blanks as b, i (b.name || i)}
      <label class="field">Blank [[{b.name}]] label/candidates (comma-separated)
        <input value={b.label} oninput={(e) => (blanks = blanks.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)))} placeholder="Label" />
        <input value={b.candidates} oninput={(e) => (blanks = blanks.map((x, j) => (j === i ? { ...x, candidates: e.currentTarget.value } : x)))} placeholder="10, 25" />
      </label>
    {/each}
      <label class="field">Title<input value={title} oninput={(e) => (title = e.currentTarget.value)} /></label>
      {#each sections as s, i (s.heading)}
        <label class="field" for={`${uid}-section-${i}`}>{s.heading}<textarea id={`${uid}-section-${i}`} value={s.text} oninput={(e) => (sections = sections.map((x, j) => (j === i ? { ...x, text: e.currentTarget.value } : x)))} rows={3}></textarea>{#if missingRequired.some((t) => t.heading === s.heading)}<span class="help">Required for a complete proposal.</span>{/if}</label>
      {/each}
</section>
</Sheet>
