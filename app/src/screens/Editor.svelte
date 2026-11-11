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
        await postComment({ set: set.id, number: prNumber, ...(access.mode === "passphrase" ? { by: access.name() } : {}), quote: open.quote || undefined, body: comment.trim() });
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
              ...(access.mode === "passphrase" ? { proposer: access.name() } : {}),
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
  const saveLabel = $derived(proposal ? `Save edit` : parent ? `Amend #${parent.id}` : "Propose a change");
</script>

<section aria-label="Proposal editor">
  <h2>{proposal ? `Edit #${proposal.id}` : parent ? `Amend #${parent.id}` : "Propose a change"}</h2>
  {#if warnThird}
    <p role="alert">
      This would be a third-degree amendment; fold the amendment it builds on first, or amend the proposal directly.
    </p>
  {/if}
  {#if !joined}
    <p>
      <a href={`#/${set.id}/join`}>Join</a> the committee to save.
    </p>
  {/if}
  {#if fresh !== null}
    <section aria-label="Upstream change">
      <p>Changed upstream. Latest text reloaded below; your draft is kept above.</p>
      <pre>{fresh}</pre>
    </section>
  {/if}
  {#if !open.commentOnly}
    {#if !proposal}
      <label>
        Title <input value={title} oninput={(e) => (title = e.currentTarget.value)} />
      </label>
    {/if}
    {#if !proposal}
      <label>
        Id <input value={id} oninput={(e) => (id = e.currentTarget.value)} placeholder={parent ? `${parent.id}.a1` : "4.2"} />
      </label>
    {/if}
    <label>
      Paragraph
      <textarea value={para} oninput={(e) => (para = e.currentTarget.value)} rows={8}></textarea>
    </label>
    <div>
      <button type="button" onclick={() => (para = `${para.replace(/\s+$/, "")}\n\n### Sec. . \n\nNew text.`)}>
        Add a new section after this one
      </button>
      <button
        type="button"
        onclick={() => {
          const ta = document.querySelector("section[aria-label='Proposal editor'] textarea");
          const sel = ta instanceof HTMLTextAreaElement ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : "";
          const name = (sel || "X").replace(/[\W]+/g, "").slice(0, 12) || "X";
          if (ta instanceof HTMLTextAreaElement && sel) {
            const v = ta.value;
            para = `${v.slice(0, ta.selectionStart)}[[${name}]]${v.slice(ta.selectionEnd)}`;
          }
          blanks = blanks.some((x) => x.name === name) ? blanks : [...blanks, { name, label: "", candidates: "" }];
        }}
      >
        Insert blank
      </button>
    </div>
    {#each blanks as b, i (b.name || i)}
      <label>
        Blank [[{b.name}]] label/candidates (comma-separated)
        <input value={b.label} oninput={(e) => (blanks = blanks.map((x, j) => (j === i ? { ...x, label: e.currentTarget.value } : x)))} placeholder="Label" />
        <input value={b.candidates} oninput={(e) => (blanks = blanks.map((x, j) => (j === i ? { ...x, candidates: e.currentTarget.value } : x)))} placeholder="10, 25" />
      </label>
    {/each}
    {#if preview}<Redline base={splitlines(baseText)} segments={preview.segments} mode="redline" blanks={{}} picks={{}} onPick={() => {}} titles={{}} />{/if}
    {#if !proposal}
      {#each sections as s, i (s.heading)}
        <label>
          {s.heading}
          <textarea value={s.text} oninput={(e) => (sections = sections.map((x, j) => (j === i ? { ...x, text: e.currentTarget.value } : x)))} rows={3}></textarea>
        </label>
      {/each}
    {/if}
    {#if missingRequired.length > 0}<p>Missing required: {missingRequired.map((t) => t.heading).join(", ")}</p>{/if}
  {/if}
  {#if prNumber !== undefined}
    <label>
      Comment
      <textarea value={comment} oninput={(e) => (comment = e.currentTarget.value)} rows={3}></textarea>
    </label>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <div>
    {#if !open.commentOnly && prNumber !== undefined}
      <button type="button" disabled={busy || !joined} onclick={() => save("comment")}>Comment</button>
    {/if}
    {#if proposal}
      <button type="button" disabled={busy || !joined} onclick={() => save("edit")}>{saveLabel}</button>
      <button type="button" disabled={busy || !joined} onclick={() => save("patch")}>Save title/body</button>
    {/if}
    {#if !proposal && !open.commentOnly}
      <button type="button" disabled={busy || !joined} onclick={() => save("new")}>{saveLabel}</button>
    {/if}
    {#if open.commentOnly && prNumber !== undefined}
      <button type="button" disabled={busy || !joined} onclick={() => save("comment")}>Comment</button>
    {/if}
    {#if open.commentOnly && prNumber === undefined}
      <p>Nothing to comment on here — open a proposal to comment.</p>
    {/if}
    <button type="button" onclick={onClose}>Cancel</button>
  </div>
</section>

<style>
  label {
    display: block;
    margin: var(--space-1) 0;
  }
  input,
  textarea {
    display: block;
    margin-top: 0.25rem;
    width: 100%;
    max-width: 100%;
  }
</style>
