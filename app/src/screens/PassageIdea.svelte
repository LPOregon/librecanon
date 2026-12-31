<script lang="ts">
  import { placeOf } from "../../core/compute";
  import { editsOf } from "../../core/merge/difflib";
  import { splitlines } from "../../core/merge/merge";
  import { fmtDateTime, fmtRelative } from "../../core/format";
  import { placeChange, placedDraft, placeIdea, suggestedAgain } from "../../core/ideaPlace";
  import { reasonLabel } from "../../core/edit/inline";
  import { noBreak, typedTitle } from "../titleBox";
  import { targetRange } from "../../core/edit/workbench";
  import type { Seed } from "../../core/edit/selection";
  import { loadPassages, savePassage } from "../../core/passageClient";
  import { watchPassage } from "../../core/passageUpdates";
  import {
    fileable,
    ideaText,
    outdatedIdea,
    passageStands,
    threadQuote,
    type IdeaDetail,
    type PassageRecord,
  } from "../../core/passageIdeas";
  import { markIdeasRead } from "../../core/proposalActivity";
  import { missingRequiredHeadings } from "../../core/report";
  import { titleOf } from "../textComment";
  import { hashFor } from "../../core/route";
  import { ensureWorkerSession, mayComment, notOnList, session } from "../../core/session";
  import type { SetSnapshot, SnapProposal, Visibility } from "../../core/snapshot";
  import { checkWriteRecord, lastDoc, navigate, textRoute, writeRecovery } from "../../core/state";
  import Markdown from "../Markdown.svelte";
  import RecoveryBar from "../RecoveryBar.svelte";
  import IdeaWording from "../IdeaWording.svelte";
  import { again } from "../suggestAgain";
  import Sheet from "../Sheet.svelte";
  import DependsLine from "../DependsLine.svelte";
  import Toast from "../Toast.svelte";
  import Chooser from "./Chooser.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import PassageSuggestions from "./PassageSuggestions.svelte";

  let { set, ideaId, visibility }: { set: SetSnapshot; ideaId: string; visibility: Visibility } = $props();
  let record = $state.raw<PassageRecord | null>(null);
  let loaded = $state(false);
  let readError = $state(false);
  let message = $state("");
  let toaster: Toast | undefined = $state();
  let reply = $state("");
  let replyId = $state("");
  let fileOpen = $state(false);
  let filing = $state.raw<IdeaDetail | null>(null);
  // The sheet's own fields: what filing will write (the title, and the explanation the template requires).
  let fileTitle = $state("");
  let fileSections = $state<{ heading: string; text: string }[]>([]);
  const owed = $derived(missingRequiredHeadings(set.config.template, fileSections));
  const startFiling = (found: IdeaDetail) => {
    filing = found;
    // Suggested wording comes with its title; a comment's first line, which titles a comment's own wording, is not one.
    fileTitle = found.title === titleOf(found.question) ? "" : found.draft.title;
    const saved = found.draft.sections;
    fileSections = [
      ...set.config.template
        .filter((t) => t.required)
        .map(({ heading }) => ({ heading, text: saved.find((x) => x.heading === heading)?.text ?? "" })),
      ...saved.filter((x) => !set.config.template.some((t) => t.required && t.heading === x.heading)),
    ];
    fileOpen = true;
  };
  let editor = $state.raw<{ open: EditOpen; proposal: SnapProposal } | null>(null);
  let choosing = $state(false);
  let getRecord = $state<() => Promise<PassageRecord | null>>(async () => null);
  const discussionSet = $derived(set.id);
  const idea = $derived(record?.idea);
  const documents = $derived(new Map(set.documents.map((doc) => [doc.id, doc])));
  const nowOf = (docId: string) => documents.get(docId)?.base;
  /** The idea with its wording placed on today's text, where it fits (SPEC §9): what filing it now would file. */
  const placed = $derived(idea && !idea.filed ? { ...idea, draft: placedDraft(idea.draft, nowOf, record?.earlierTexts) } : idea);
  const currentAnchor = $derived.by(() => {
    const now = idea && nowOf(idea.anchor.docId);
    if (!idea || !now) return undefined;
    if (idea.anchor.sha === now.sha) return idea.anchor;
    const whole = { ...idea, changes: idea.draft.changes, earlierExcerpt: idea.excerpt };
    const at = placeIdea(whole, idea.anchor.docId, now, record?.earlierTexts);
    return at.idea.anchor.sha === now.sha ? at.idea.anchor : undefined;
  });
  const passageChanged = $derived(
    !!idea &&
      nowOf(idea.anchor.docId)?.sha !== idea.anchor.sha &&
      !passageStands(nowOf(idea.anchor.docId)?.text ?? "", idea.anchor.start, idea.excerpt),
  );
  // A comment with no wording is named by its own first line (textComment.ts), which as a page title is the comment again, huge.
  const ownWords = $derived(!!idea && idea.title === titleOf(idea.question));
  const shaOf = (docId: string) => documents.get(docId)?.base.sha;
  const outdatedDraft = $derived(!!placed && outdatedIdea(placed, shaOf));
  /** Any of its wording is as it was written, on an earlier text: a suggestion on it is on lines that text had. */
  const moved = $derived(!!idea && outdatedIdea(idea, shaOf));
  /** The reader's own wording on a passage since changed: today's paragraph, with the words suggested for it. */
  const retry = $derived.by(() => {
    if (!idea || !record?.mine || idea.filed || idea.resolvedAt) return null;
    for (const change of idea.draft.changes) {
      const now = nowOf(change.docId);
      const at = now && suggestedAgain(placeChange(change, now, record.earlierTexts), now.text);
      if (at) return { docId: change.docId, start: at.start };
    }
    return null;
  });
  function suggestAgain() {
    if (!retry || !$session?.activityOwner) return;
    again.set({ owner: $session.activityOwner, set: set.id, ideaId });
    navigate({ kind: "text", set: set.id, doc: retry.docId, line: retry.start });
  }

  function clear() {
    record = null;
    fileOpen = false;
    filing = null;
    choosing = false;
    editor = null;
    reply = "";
    replyId = "";
    message = "";
  }
  $effect(() => {
    const who = $session;
    const setId = discussionSet,
      id = ideaId;
    clear();
    loaded = false;
    readError = false;
    if (!mayComment(who, setId)) return;
    let mounted = true;
    let issued = 0;
    let version = -1;
    const read = async (alive = () => mounted) => {
      const seq = ++issued;
      const current = () => mounted && alive() && seq === issued && session.get() === who;
      try {
        const next = await loadPassages(setId, { ideaId: id }, current);
        if (!current()) return next;
        loaded = true;
        if (next?.idea) markIdeasRead(who?.activityOwner, setId, next.idea.anchor.docId, next.idea.at, id);
        readError = false;
        if (!next) {
          clear();
          return null;
        }
        if (next.dataVersion < version) return record;
        version = next.dataVersion;
        record = next;
        const sent = next.replies.find((item) => item.replyId === replyId);
        if (sent) {
          // Words typed since the lost send are not the stored ones: keep them, to go as a new reply.
          if (sent.body === reply.trim()) reply = "";
          replyId = "";
        }
        if (next.idea?.filed) fileOpen = false;
        return next;
      } catch (error) {
        if (current()) {
          loaded = true;
          readError = true;
        }
        throw error;
      }
    };
    getRecord = read;
    void read().catch(() => {});
    const stop = watchPassage(read);
    return () => {
      mounted = false;
      stop();
    };
  });
  const wording = $derived(!!idea?.draft.changes.length && !idea.filed);
  /** Whose name filing puts on the proposal (SPEC §9), said before it is filed. */
  const filedUnder = $derived(
    record?.mine ? "your name" : record?.filedUnderFiler ? `your name, with “Suggested by ${idea?.author}”` : `${idea?.author}’s name`,
  );
  /** Its wording is on today's text, or placed there, and the reader may file it. */
  const canFileNow = $derived(!!record && !!placed && fileable(record, placed, shaOf));

  const textOf = (docId: string) => {
    const adopted = documents.get(docId)?.base.text ?? "";
    return record ? ideaText(record, docId, adopted) : adopted;
  };
  const rangeFor = (docId: string, start: number, end: number): [number, number] =>
    targetRange(editsOf(splitlines(documents.get(docId)?.base.text ?? ""), splitlines(textOf(docId))), [start, end]);
  const defaultSpan = $derived.by(() => {
    if (!currentAnchor || moved) return undefined;
    const { docId, start, end } = currentAnchor;
    const [a, b] = rangeFor(docId, start, end);
    return a < b ? { docId, start: a, end: b } : undefined;
  });

  function develop(seed: Seed) {
    if (!idea || !placed || !record?.canEdit) return;
    if (
      outdatedDraft &&
      !window.confirm(
        "Some saved wording uses earlier adopted text. Start those documents from the current text? The earlier wording stays in revision history.",
      )
    )
      return;
    choosing = false;
    const edits = Object.fromEntries(
      placed.draft.changes.flatMap((change) => {
        const base = documents.get(change.docId)?.base;
        if (!base || base.sha !== change.baseSha) return [];
        return [[change.docId, editsOf(splitlines(base.text), splitlines(change.text))]];
      }),
    );
    const proposal: SnapProposal = {
      id: `~${ideaId}`,
      number: 0,
      title: idea.draft.title,
      state: "open",
      author: idea.author,
      cycle: set.config.cycle,
      status: "",
      statusHistory: [],
      considerationHistory: [],
      stateHistory: [],
      revision: idea.revision,
      depth: 0,
      locked: false,
      alternatives: idea.draft.alternatives,
      condition: idea.draft.condition,
      blanks: idea.draft.blanks,
      body: idea.draft.sections,
      edits,
      comments: [],
      updatedAt: "",
    };
    const [start, end] = seed.section ? [seed.start, seed.end] : targetRange(edits[seed.docId] ?? [], [seed.start, seed.end]);
    editor = {
      proposal,
      open: { passages: [{ ...seed, start, end }], idea: { ideaId, read: getRecord, currentRevision: () => record?.revision } },
    };
  }

  function startWriting() {
    if (!currentAnchor || outdatedDraft) {
      choosing = true;
      return;
    }
    const { docId, sha, start, end } = currentAnchor;
    develop({ docId, start, end, baseSha: sha });
  }

  async function postReply() {
    if (!reply.trim()) return;
    replyId ||= crypto.randomUUID();
    message = await savePassage(`/api/passage-ideas/${ideaId}/reply`, { set: set.id, replyId, body: reply }, getRecord);
  }
  async function resolveThread() {
    message = await savePassage(`/api/passage-ideas/${ideaId}/resolve`, { set: set.id, resolved: !idea?.resolvedAt }, getRecord);
  }
  async function file() {
    if (!filing) return;
    message = await savePassage(
      `/api/passage-ideas/${ideaId}/file`,
      {
        set: set.id,
        expectedRev: filing.revision,
        expectedVisibility: visibility,
        // The texts the sheet draws the wording on: had one moved again, the Worker refuses.
        placedOn: Object.fromEntries(filing.draft.changes.map((c) => [c.docId, shaOf(c.docId)])),
        title: fileTitle.trim(),
        sections: fileSections.map(({ heading, text }) => ({ heading, text: text.trim() })).filter((x) => x.text),
      },
      getRecord,
      () => {
        fileOpen = false;
      },
    );
    if (!message && record?.idea?.filed) toaster?.show(`Filed as #${record.idea.filed.id}. The committee can see it.`);
  }
</script>

{#snippet draftText(draft: IdeaDetail["draft"])}
  {#each draft.changes as change (change.docId)}
    {#if draft.changes.length > 1}<h3>{set.config.documents.find((def) => def.id === change.docId)?.title ?? change.docId}</h3>{/if}
    <div class="doc">
      <IdeaWording
        id={ideaId}
        placed={placeChange(change, nowOf(change.docId), record?.earlierTexts)}
        now={nowOf(change.docId)?.text ?? ""}
      />
    </div>
  {/each}
{/snippet}

{#snippet resolved(found: IdeaDetail, held: PassageRecord)}
  {#if found.resolvedBy}
    <p class="meta">{wording && found.resolvedBy === found.author ? "Taken back" : "Resolved"} by {found.resolvedBy}.</p>
  {/if}
  {#if held.canResolve}
    <button type="button" class="btn is-plain" disabled={!!$writeRecovery} onclick={resolveThread}>
      {found.resolvedAt ? "Reopen" : held.mine && wording ? "Take back" : "Mark resolved"}
    </button>
  {/if}
{/snippet}

{#snippet filingActions(found: IdeaDetail, held: PassageRecord)}
  {#if found.filed}
    <a class="btn" href={hashFor({ kind: "proposal", set: set.id, id: found.filed.id })}>Open proposal #{found.filed.id}</a>
  {:else}
    {#if retry}
      <button type="button" class="btn" disabled={!!$writeRecovery} onclick={suggestAgain}>Suggest again on the current text</button>
    {:else if held.canEdit}<button type="button" class="btn" disabled={!!$writeRecovery} onclick={startWriting}>
        {currentAnchor && !outdatedDraft ? "Write the wording" : "Select a current passage"}
      </button>{/if}
    {#if canFileNow}
      <button type="button" class="btn is-primary" disabled={!!$writeRecovery} onclick={() => startFiling(found)}>File proposal</button>
    {:else if !held.canFile && !found.resolvedAt && placed?.draft.changes.length && !outdatedDraft}
      <p class="help is-state">Not filed. The chair can file this as a proposal.</p>
    {/if}
  {/if}
{/snippet}

<main class="no-print">
  <RecoveryBar />
  {#if idea && record}
    <div class="head">
      <p class="meta">
        {#if idea.filed}
          <a href={hashFor({ kind: "proposal", set: set.id, id: idea.filed.id, activity: "suggestions" })}>
            Back to proposal #{idea.filed.id}
          </a>
          <span aria-hidden="true"> · </span>
        {/if}
        <a href={hashFor({ kind: "text", set: set.id, doc: idea.anchor.docId, ...(currentAnchor && { line: currentAnchor.start }) })}>
          Back to {set.config.documents.find((doc) => doc.id === idea?.anchor.docId)?.title ?? "adopted text"}
        </a>
      </p>
      <h1>{ownWords ? "Comment" : idea.title}</h1>
      {#if currentAnchor}<p class="meta">{placeOf(set, currentAnchor.docId, currentAnchor.start)}</p>{/if}
      {#if idea.draft.condition}<p class="meta"><DependsLine {set} line={idea.draft.condition} /></p>{/if}
      <p class="meta">
        {idea.author} · <time datetime={idea.at} title={fmtDateTime(idea.at)}>{fmtRelative(idea.at)}</time> · Only people on the committee can
        see this
      </p>
    </div>
    {#if idea.draft.changes.length > 0}
      <section>
        <h2>Suggested wording</h2>
        {@render draftText(idea.draft)}
        {#each idea.draft.sections.filter((s) => s.text.trim()) as part (part.heading)}
          <p class="label">{part.heading}</p>
          <Markdown text={part.text} minHeading={3} />
        {/each}
        {@render filingActions(idea, record)}
        <!-- A note's own button stands in the note, above its replies; wording with no comment is the note itself. -->
        {#if !idea.question}{@render resolved(idea, record)}{/if}
      </section>
    {/if}
    <section aria-label="Passage comment">
      {#if idea.question}
        {#if !ownWords}<h2>Comment</h2>{/if}
        <article class="comment">
          <blockquote><Markdown text={threadQuote(idea)} minHeading={ownWords ? 2 : 3} /></blockquote>
          {#if passageChanged}<p class="help is-state">This passage is from an earlier adopted text.</p>{/if}
          <Markdown text={idea.question} minHeading={ownWords ? 2 : 3} comment={set} />
          {#if !idea.draft.changes.length}
            {#each idea.draft.sections.filter((s) => s.text.trim()) as part (part.heading)}
              <p class="label">{part.heading}</p>
              <Markdown text={part.text} minHeading={ownWords ? 2 : 3} />
            {/each}
          {/if}
          {@render resolved(idea, record)}
        </article>
      {:else}<h2>Replies</h2>{/if}
      {#each record.replies as item (item.replyId)}
        <article class="comment">
          <header>
            <span class="name">{item.author}</span> <time datetime={item.at} title={fmtDateTime(item.at)}>{fmtRelative(item.at)}</time>
          </header>
          <Markdown text={item.body} minHeading={ownWords ? 2 : 3} comment={set} />
        </article>
      {/each}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          void postReply();
        }}
      >
        <label class="field">Reply<textarea bind:value={reply} rows={3} maxlength={20000} required></textarea></label>
        <button type="submit" class="btn" disabled={!!$writeRecovery}>Post reply</button>
      </form>
    </section>
    {#if !idea.draft.changes.length && (idea.filed || record.canEdit)}
      <section>
        <!-- Not the heading the section below has: this is the comment's own wording, which can be filed; those are others' answers to it. -->
        <h2>Wording to file as a proposal</h2>
        {@render filingActions(idea, record)}
      </section>
    {/if}
    <!-- One's own suggestion is changed or made again above: nobody suggests to themselves. -->
    {#if !(record.mine && wording) || record.suggestions.length}
      <PassageSuggestions
        {set}
        target={{ ideaId }}
        record={record.mine && wording ? { ...record, canSuggest: false } : record}
        read={getRecord}
        {textOf}
        {defaultSpan}
      />
    {/if}
    <details>
      <summary>Revision history</summary>
      <ul>
        {#each idea.revisions as item (item.revision)}
          <li>
            <details>
              <summary>Revision {item.revision} · {item.editor}{item.reason === "file" ? " · Filed" : ""}</summary>
              <p>{item.draft.title}</p>
              {@render draftText(item.draft)}
              {#each item.draft.sections as part (part.heading)}<p class="label">{part.heading}</p>
                <Markdown text={part.text} minHeading={3} />{/each}
            </details>
          </li>
        {/each}
      </ul>
    </details>
    {#if choosing}
      <Chooser
        sheet
        title="Select a current passage"
        {set}
        docId={idea.anchor.docId}
        textOf={(id) => documents.get(id)?.base.text ?? ""}
        onChoose={develop}
        onCancel={() => (choosing = false)}
      />
    {/if}
    {#if editor}<Editor {set} proposal={editor.proposal} open={editor.open} onClose={() => (editor = null)} />{/if}
    <Sheet bind:open={fileOpen} title="File proposal">
      {#if filing}
        <p class="help">
          {visibility === "private"
            ? "Only signed-in members of this site can read the filed wording."
            : visibility === "redacted"
              ? "Anyone can read the filed wording. The author’s name is hidden."
              : "Anyone can read the filed wording."}
          {#if visibility !== "redacted"}It is filed under {filedUnder}.{/if}
          The title, explanation, competing versions, conditions and blank choices are filed with the wording. The passage comment, its replies
          and other suggested wording stay within {set.config.name}.
        </p>
        <p class="meta">Revision {filing.revision}</p>
        <label class="field">
          Title<textarea
            class="is-title"
            rows="2"
            maxlength={120}
            required
            value={fileTitle}
            onkeydown={noBreak}
            oninput={(e) => (fileTitle = typedTitle(e.currentTarget))}></textarea>
        </label>
        {@render draftText(filing.draft)}
        {#each fileSections as part, i (i)}
          <label class="field">
            {reasonLabel(set, part.heading)}<textarea
              rows="3"
              required={set.config.template.some((t) => t.required && t.heading === part.heading)}
              bind:value={fileSections[i]!.text}></textarea>
          </label>
        {/each}
        {#if owed.length || !fileTitle.trim()}<p class="help is-state">
            Add {[...(fileTitle.trim() ? [] : ["a title"]), ...owed.map((h) => reasonLabel(set, h))].join(", ")}.
          </p>{/if}
        {#if filing.draft.condition}<p class="meta"><DependsLine {set} line={filing.draft.condition} /></p>{/if}
        {#if filing.draft.alternatives.length}<p class="meta">
            Competing versions · {filing.draft.alternatives.map((id) => `#${id}`).join(", ")}
          </p>{/if}
        {#each Object.values(filing.draft.blanks) as blank}
          <p class="label">{blank.label}</p>
          <ul>
            {#each blank.candidates as candidate}<li>{candidate}</li>{/each}
          </ul>
        {/each}
        {#if message}<p class="notice" role="status">{message}</p>{/if}
        <button
          type="button"
          class="btn is-primary"
          disabled={!!$writeRecovery || owed.length > 0 || !fileTitle.trim() || !canFileNow}
          onclick={file}
        >
          File proposal
        </button>
        {#if $writeRecovery === "uncertain" || $writeRecovery === "refresh"}
          <button
            type="button"
            class="btn"
            onclick={() =>
              void checkWriteRecord().catch(() => {
                message = "Couldn’t read the record. Try again.";
              })}
          >
            Check the record
          </button>
        {/if}
      {/if}
    </Sheet>
  {:else if mayComment($session, set.id) && !loaded}
    <div role="status" aria-label="Loading passage comment">
      <span class="skeleton is-title"></span><span class="skeleton is-line"></span>
    </div>
  {:else}
    <div class="empty">
      <h1>Passage comment unavailable</h1>
      {#if readError}
        <button type="button" class="btn" onclick={() => void getRecord().catch(() => {})}>Retry</button>
      {:else if !$session && !$notOnList}
        <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in</button>
      {/if}
      <p><a href={hashFor(textRoute(set.id, $lastDoc))}>Back to adopted text</a></p>
    </div>
  {/if}
  {#if message && !fileOpen}<p role="status" class="notice">{message}</p>{/if}
  <Toast bind:this={toaster} />
</main>

<style>
  /* Buttons stand clear of the box above them and of the heading below. */
  main > :global(section + section) {
    margin-top: var(--s-7);
  }
  form > .btn {
    margin-top: var(--s-2);
  }
  form > .field {
    max-width: var(--measure);
  }
</style>
