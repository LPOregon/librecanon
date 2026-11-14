<script module lang="ts">
  export type EditOpen = {
    /** Quoted selection; matched to a paragraph of the doc, else appended. */
    quote: string;
    /** Comment-only mode. */
    commentOnly?: boolean;
  };
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { discardOn401, getAccess } from "../core/access";
  import { editsOf } from "../core/merge/difflib";
  import { mergeEdits, splitlines } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import Sheet from "../Sheet.svelte";
  import type { Proposal, SetSnap } from "../core/snapshot";
  import { editedDocLines } from "../core/edit/split";
  import {
    buildFileText,
    defaultStatusId,
    editOnBranch,
    EditConflict,
    patchPr,
    postComment,
    prBodyFor,
    rebaseThenUpdate,
    rejectNoOp,
    saveNew,
    slugify,
    thirdDegreeWarning,
    type PrSection,
  } from "../core/edit/save";

  const draftKey = (set: string, doc: string, sha: string) => `librecanon/draft/${set}/${doc}/${sha}`;

  let {
    set,
    docId,
    baseText,
    baseSha,
    parent,
    proposal,
    prNumber,
    open,
    onClose,
    onSaved,
  }: {
    set: SetSnap;
    docId: string;
    baseText: string;
    baseSha: string;
    parent?: Proposal;
    proposal?: Proposal;
    prNumber?: number;
    open: EditOpen;
    onClose: () => void;
    onSaved?: (branch: string) => void;
  } = $props();

  const doc = $derived(set.config.documents.find((d) => d.id === docId)!);
  const joined = $derived(getAccess(set.id) !== null);
  let para = $state((() => {
    try {
      return localStorage.getItem(draftKey(set.id, docId, baseSha)) ?? open.quote;
    } catch {
      return open.quote;
    }
  })());
  let title = $state(untrack(() => proposal?.title ?? ""));
  let id = $state("");
  let sections = $state<PrSection[]>(untrack(() => set.config.template.map((t) => ({ heading: t.heading, text: "" }))));
  let blanks = $state<Array<{ name: string; label: string; candidates: string }>>([]);
  let comment = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let fresh = $state<string | null>(null);
  let sheetOpen = $state(true);
  let paragraph: HTMLTextAreaElement = $state()!;
  const uid = $props.id();
  $effect(() => { if (!sheetOpen) onClose(); });

  $effect(() => {
    try {
      localStorage.setItem(draftKey(set.id, docId, baseSha), para);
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

  const missingRequired = $derived(
    set.config.template.filter((t) => t.required && !sections.find((s) => s.heading === t.heading)?.text.trim()),
  );

  const save = async (mode: "new" | "edit" | "comment" | "patch") => {
    error = null;
    busy = true;
    try {
      const access = getAccess(set.id);
      if (!access) throw new Error("Join first.");
      if (mode === "comment") {
        if (prNumber === undefined) throw new Error("Nothing to comment on here — open a proposal to comment.");
        if (!comment.trim()) throw new Error("Write the comment first.");
        await postComment({ set: set.id, number: prNumber, quote: open.quote || undefined, body: comment.trim() });
      } else if (mode === "patch") {
        await patchPr({
          set: set.id,
          number: prNumber!,
          ...(title.trim() ? { title: `#${proposal!.id} ${title.trim()}` } : {}),
          body: prBodyFor(
            {
              id: proposal!.id, set: set.id, cycle: proposal!.cycle, proposer: proposal!.proposer,
              ...(proposal!.reportNumber ? { report_number: proposal!.reportNumber } : {}),
              ...(proposal!.origin ? { origin: proposal!.origin } : {}),
              ...(proposal!.minorityReport ? { minority_report: proposal!.minorityReport } : {}),
            },
            sections,
          ),
        });
      } else {
        const text = buildFileText(baseText, built.lines);
        rejectNoOp(splitlines(baseText), built.lines);
        const behindTarget = mode === "edit" ? proposal?.behind : parent?.behind;
        const behindId = mode === "edit" ? proposal?.id : parent?.id;
        if (behindTarget?.result === "conflict") {
          throw new Error(`#${behindId} conflicts with ${behindTarget.onto === "main" ? "current main" : `#${behindTarget.onto}`}: update it first, then ${mode === "edit" ? "edit" : "amend"}.`);
        }
        if (mode === "edit") {
          const branch = proposal!.headRef;
          const doEdit = (sha: string | undefined, t: string) =>
            editOnBranch({ set: set.id, branch, path: doc.file, text: t, sha, message: `#${proposal!.id} ${proposal!.title} — edited by ${access.name()} via LibreCanon` });
          try {
            await doEdit(baseSha || undefined, text);
          } catch (e) {
            const err = e instanceof Error ? e : new Error("Save failed.");
            if (err instanceof EditConflict) fresh = err.fresh;
            throw err;
          }
        } else {
          const newId = id.trim() || (parent ? `${parent.id}.a1` : slugify(title.trim()) || "1");
          const isAmend = !!parent;
          const metaBlanks: Record<string, { label: string; candidates: string[] }> = {};
          for (const b of blanks) {
            if (b.name.trim()) metaBlanks[b.name.trim()] = { label: b.label.trim() || b.name.trim(), candidates: b.candidates.split(",").map((c) => c.trim()).filter(Boolean) };
          }
          const behind = parent?.behind;
          let baseRef = parent ? parent.headRef : "main";
          if (behind && behind.result === "rebased") {
            const snap = set.documents.find((d) => d.id === docId)!;
            await rebaseThenUpdate({
              branch: parent!.headRef,
              oldText: snap.base.text,
              newBaseText: snap.base.text,
              proposalText: baseText,
              baseRef: behind.onto,
              branchHead: parent!.headSha,
              message: `Update ${parent!.headRef} onto ${behind.onto}`,
              path: doc.file,
              set: set.id,
            });
            baseRef = parent!.headRef;
          }
          const n = await saveNew({
            set: set.id,
            prefix: `${set.id}/`,
            id: newId,
            title: title.trim() || open.quote.split("\n")[0]!.slice(0, 80),
            baseRef,
            files: [{ path: doc.file, text }],
            meta: {
              id: newId,
              set: set.id,
              cycle: set.config.cycle,
              ...(parent ? { parentId: parent.id } : {}),
              ...(Object.keys(metaBlanks).length ? { blanks: metaBlanks } : {}),
            },
            sections: sections.filter((s) => s.text.trim()),
            statusId: defaultStatusId(set.config.statuses, isAmend),
          });
          try {
            localStorage.removeItem(draftKey(set.id, docId, baseSha));
          } catch {
            /* ignore */
          }
          onSaved?.(`${set.id}/p/${newId}-${slugify(title.trim())}`);
          void n;
        }
      }
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed.";
      if (/401/.test(msg)) discardOn401(set.id, 401);
      error = msg;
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
      {#if !open.commentOnly && prNumber !== undefined}<button class="btn is-plain" type="button" disabled={busy || !joined} onclick={() => save("comment")}>Comment</button>{/if}
      {#if proposal}<button class="btn is-plain" type="button" disabled={busy || !joined} onclick={() => save("patch")}>Save title/body</button>{/if}
      {#if proposal || (!proposal && !open.commentOnly)}<button class="btn is-primary" type="button" disabled={busy || !joined} onclick={() => save(proposal ? "edit" : "new")}>{saveLabel}</button>{/if}
      {#if open.commentOnly && prNumber !== undefined}<button class="btn is-primary" type="button" disabled={busy || !joined} onclick={() => save("comment")}>Comment</button>{/if}
    </div>
  </div>
{/snippet}
<Sheet bind:open={sheetOpen} wide title={open.commentOnly ? "Comment" : proposal ? `Edit #${proposal.id}` : parent ? `Amend #${parent.id}` : "Propose a change"} {footer}>
<section aria-label="Proposal editor" class="editor">
  <p class="editor-context">{doc.title}</p>
  {#if warnThird}<p role="alert">This would be a third-degree amendment; fold the amendment it builds on first, or amend the proposal directly.</p>{/if}
  {#if !joined}<p><a href={`#/${set.id}/join`}>Join</a> the committee to save.</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if !open.commentOnly && !proposal && missingRequired.length}
    <p>Missing required: {#each missingRequired as item, i}<a href={`#${uid}-section-${set.config.template.indexOf(item)}`} onclick={(e) => { e.preventDefault(); document.getElementById(`${uid}-section-${set.config.template.indexOf(item)}`)?.focus(); }}>{item.heading}</a>{i < missingRequired.length - 1 ? ", " : ""}{/each}</p>
  {/if}
  {#if fresh !== null}<section aria-label="Upstream change"><p>Changed upstream. Latest text reloaded below; your draft is kept above.</p><pre>{fresh}</pre></section>{/if}
  {#if open.quote}<blockquote class="editor-quote">{open.quote}</blockquote>{/if}
  {#if !open.commentOnly}
    <div class="editor-grid">
      <label class="field">Paragraph<textarea class="is-rule" bind:this={paragraph} value={para} oninput={(e) => (para = e.currentTarget.value)} rows={8}></textarea></label>
      <div class="editor-preview"><span class="label">Preview</span>{#if preview}<Redline base={splitlines(baseText)} segments={preview.segments} mode="redline" blanks={{}} picks={{}} onPick={() => {}} titles={{}} />{:else}<p>No changes yet.</p>{/if}</div>
    </div>
    <div class="editor-actions">
      <button class="btn" type="button" onclick={() => (para = `${para.replace(/\s+$/, "")}\n\n### Sec. . \n\nNew text.`)}>Add a new section after this one</button>
      <button class="btn" type="button" onclick={() => {
        const sel = paragraph.value.slice(paragraph.selectionStart, paragraph.selectionEnd);
        const name = (sel || "X").replace(/[\W]+/g, "").slice(0, 12) || "X";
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
    {#if !proposal}
      <label class="field">Title<input value={title} oninput={(e) => (title = e.currentTarget.value)} /></label>
      <label class="field">Id<input value={id} oninput={(e) => (id = e.currentTarget.value)} placeholder={parent ? `${parent.id}.a1` : "4.2"} /></label>
      {#each sections as s, i (s.heading)}
        <label class="field" for={`${uid}-section-${i}`}>{s.heading}<textarea id={`${uid}-section-${i}`} value={s.text} oninput={(e) => (sections = sections.map((x, j) => (j === i ? { ...x, text: e.currentTarget.value } : x)))} rows={3}></textarea>{#if missingRequired.some((t) => t.heading === s.heading)}<span class="help">Required for a complete proposal.</span>{/if}</label>
      {/each}
    {/if}
  {/if}
  {#if prNumber !== undefined}
    <label class="field">Comment<textarea value={comment} oninput={(e) => (comment = e.currentTarget.value)} rows={3} aria-invalid={error === "Write the comment first." ? "true" : undefined} aria-describedby={error === "Write the comment first." ? `${uid}-comment-error` : undefined}></textarea>{#if error === "Write the comment first."}<span class="error" id={`${uid}-comment-error`}>{error}</span>{/if}</label>
  {:else if open.commentOnly}<p>Nothing to comment on here — open a proposal to comment.</p>{/if}
</section>
</Sheet>
