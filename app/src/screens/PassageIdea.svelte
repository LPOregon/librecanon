<script lang="ts">
  import { editsOf } from "../../core/merge/difflib";
  import { splitlines } from "../../core/merge/merge";
  import { targetRange } from "../../core/edit/workbench";
  import type { Seed } from "../../core/edit/selection";
  import { loadPassages, savePassage } from "../../core/passageClient";
  import { watchPassage } from "../../core/passageUpdates";
  import { threadQuote, type IdeaDetail, type PassageRecord } from "../../core/passageIdeas";
  import { activityOwner, markThread } from "../../core/proposalActivity";
  import { missingRequiredHeadings } from "../../core/report";
  import { hashFor } from "../../core/route";
  import { ensureWorkerSession, mayComment, session } from "../../core/session";
  import type { SetSnapshot, SnapProposal, Visibility } from "../../core/snapshot";
  import { checkWriteRecord, writeRecovery } from "../../core/state";
  import Markdown from "../Markdown.svelte";
  import ReasonChips, { withReason } from "../ReasonChips.svelte";
  import RecoveryBar from "../RecoveryBar.svelte";
  import Redline from "../Redline.svelte";
  import Sheet from "../Sheet.svelte";
  import Chooser from "./Chooser.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import PassageSuggestions from "./PassageSuggestions.svelte";

  let { set, ideaId, visibility }: { set: SetSnapshot; ideaId: string; visibility: Visibility } = $props();
  let record = $state.raw<PassageRecord | null>(null);
  let loaded = $state(false);
  let readError = $state(false);
  let message = $state("");
  let reply = $state("");
  let replyId = $state("");
  let fileOpen = $state(false);
  let filing = $state.raw<{ idea: IdeaDetail; visibility: Visibility } | null>(null);
  // The sheet's own fields: what filing will write (the title, and the explanation the template requires).
  let fileTitle = $state("");
  let fileSections = $state<{ heading: string; text: string }[]>([]);
  const owed = $derived(missingRequiredHeadings(set.config.template, fileSections));
  const startFiling = (found: IdeaDetail) => {
    filing = { idea: found, visibility };
    fileTitle = ""; // the idea is titled from its heading; a proposal is named by the person filing it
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
  const currentAnchor = $derived(idea && documents.get(idea.anchor.docId)?.base.sha === idea.anchor.sha ? idea.anchor : undefined);
  const outdatedDraft = $derived(idea?.draft.changes.some((change) => documents.get(change.docId)?.base.sha !== change.baseSha) ?? false);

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
        readError = false;
        if (!next) {
          clear();
          return null;
        }
        if (next.dataVersion < version) return record;
        version = next.dataVersion;
        record = next;
        if (replyId && next.replies.some((item) => item.replyId === replyId)) {
          reply = "";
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
  // The thread is on the screen, so a comment in it that names the reader is read (SPEC §9).
  $effect(() => {
    const [shown, who] = [record, $session];
    if (shown && who) void activityOwner(who).then((owner) => markThread(owner, set.id, shown));
  });

  const textOf = (docId: string) =>
    (record?.pendingDraft ?? idea?.draft)?.changes.find((change) => change.docId === docId)?.text ?? documents.get(docId)?.base.text ?? "";
  const rangeFor = (docId: string, start: number, end: number): [number, number] =>
    targetRange(editsOf(splitlines(documents.get(docId)?.base.text ?? ""), splitlines(textOf(docId))), [start, end]);
  const defaultSpan = $derived.by(() => {
    if (!currentAnchor || outdatedDraft) return undefined;
    const { docId, start, end } = currentAnchor;
    const [a, b] = rangeFor(docId, start, end);
    return a < b ? { docId, start: a, end: b } : undefined;
  });

  function develop(seed: Seed) {
    if (!idea || !record?.canEdit) return;
    if (
      outdatedDraft &&
      !window.confirm(
        "Some saved wording uses earlier adopted text. Start those documents from the current text? The earlier wording stays in revision history.",
      )
    )
      return;
    choosing = false;
    const edits = Object.fromEntries(
      idea.draft.changes.flatMap((change) => {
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
      open: { passages: [{ ...seed, start, end }], idea: { ideaId, read: getRecord, currentRevision: () => record?.currentRevision } },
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
        expectedRev: filing.idea.revision,
        expectedVisibility: filing.visibility,
        title: fileTitle.trim(),
        sections: fileSections.map(({ heading, text }) => ({ heading, text: text.trim() })).filter((x) => x.text),
      },
      getRecord,
      () => {
        fileOpen = false;
      },
    );
    if (!message && record?.idea?.filed) message = `Filed as #${record.idea.filed.id}. The committee can see it.`;
  }
</script>

{#snippet draftText(draft: IdeaDetail["draft"])}
  {#each draft.changes as change (change.docId)}
    {@const doc = documents.get(change.docId)}
    {@const base = splitlines(doc?.base.text ?? "")}
    {#if draft.changes.length > 1}<h3>{set.config.documents.find((def) => def.id === change.docId)?.title ?? change.docId}</h3>{/if}
    {#if doc?.base.sha === change.baseSha}
      {@const changes = editsOf(base, splitlines(change.text))}
      <Redline
        {base}
        segments={changes.map(([a, b, lines]) => ({ kind: "edit", base: [a, b], lines, from: [] }))}
        mode="changes-only"
        blanks={{}}
        picks={{}}
        onPick={() => {}}
        titles={{}}
      />
    {:else}
      <p class="help">Saved against earlier adopted text.</p>
      <div class="doc"><Markdown text={change.text} /></div>
    {/if}
  {/each}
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
      <h1>{idea.title}</h1>
      <p class="meta">{idea.author} · Visible only to people with a role in {set.config.name}</p>
    </div>
    <section aria-label="Passage comment">
      <h2>Comment</h2>
      <blockquote><Markdown text={threadQuote(idea)} /></blockquote>
      {#if !currentAnchor}<p class="help">This passage is from an earlier adopted text.</p>{/if}
      <Markdown text={idea.question} />
      {#if idea.resolvedBy}<p class="meta">Resolved by {idea.resolvedBy}.</p>{/if}
      {#if record.canResolve}
        <button type="button" class="btn is-plain" disabled={!!$writeRecovery} onclick={resolveThread}>
          {idea.resolvedAt ? "Reopen" : "Mark resolved"}
        </button>
      {/if}
      {#each record.replies as item (item.replyId)}
        <article class="comment">
          <p class="meta">{item.author}</p>
          <Markdown text={item.body} />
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
    <section>
      <h2>Suggested wording</h2>
      {#if idea.draft.changes.length > 0}{@render draftText(idea.draft)}{/if}
      {#if idea.filed}
        <a class="btn" href={hashFor({ kind: "proposal", set: set.id, id: idea.filed.id })}>Open proposal #{idea.filed.id}</a>
      {:else}
        {#if record.canEdit}<button type="button" class="btn" disabled={!!$writeRecovery} onclick={startWriting}>
            {currentAnchor && !outdatedDraft ? "Write the wording" : "Select a current passage"}
          </button>{/if}
        {#if record.canFile && idea.draft.changes.length && !outdatedDraft}
          <button type="button" class="btn is-primary" disabled={!!$writeRecovery} onclick={() => startFiling(idea!)}>File proposal</button>
        {/if}
        {#if !record.canFile && !record.canEdit}<p class="help">Not filed. A member or the chair can file this as a proposal.</p>{/if}
      {/if}
    </section>
    <PassageSuggestions {set} target={{ ideaId }} {record} read={getRecord} {textOf} {defaultSpan} />
    <details>
      <summary>Revision history</summary>
      <ul>
        {#each idea.revisions as item (item.revision)}
          <li>
            <details>
              <summary>Revision {item.revision} · {item.editor}{item.reason === "file" ? " · Filed" : ""}</summary>
              <p>{item.draft.title}</p>
              {@render draftText(item.draft)}
              {#each item.draft.sections as part}<p class="label">{part.heading}</p>
                <Markdown text={part.text} />{/each}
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
          {filing.visibility === "private"
            ? "Only signed-in members of this site can read the filed wording and its author."
            : filing.visibility === "redacted"
              ? "Anyone can read the filed wording. The author’s name is hidden."
              : "Anyone can read the filed wording and its author."}
          The title, explanation, alternatives, conditions and blank choices are filed with the wording. The passage comment, its replies and
          other suggested wording stay within {set.config.name}.
        </p>
        <p class="meta">Revision {filing.idea.revision}</p>
        <label class="field">Title<input bind:value={fileTitle} maxlength={120} required /></label>
        {@render draftText(filing.idea.draft)}
        {#each fileSections as part, i (i)}
          <label class="field">
            {part.heading}<textarea
              rows="3"
              required={set.config.template.some((t) => t.required && t.heading === part.heading)}
              bind:value={fileSections[i]!.text}></textarea>
          </label>
        {/each}
        {#if set.config.template.some((t) => t.required)}<ReasonChips
            pick={(reason) => {
              const i = fileSections.findIndex((x) => set.config.template.some((t) => t.required && t.heading === x.heading));
              if (i >= 0) fileSections[i]!.text = withReason(fileSections[i]!.text, reason);
            }}
          />{/if}
        {#if owed.length || !fileTitle.trim()}<p class="help">Add {[...(fileTitle.trim() ? [] : ["a title"]), ...owed].join(", ")}.</p>{/if}
        {#if filing.idea.draft.condition}<p class="meta">Condition · {filing.idea.draft.condition}</p>{/if}
        {#if filing.idea.draft.alternatives.length}<p class="meta">
            Alternatives · {filing.idea.draft.alternatives.map((id) => `#${id}`).join(", ")}
          </p>{/if}
        {#each Object.values(filing.idea.draft.blanks) as blank}
          <p class="label">{blank.label}</p>
          <ul>
            {#each blank.candidates as candidate}<li>{candidate}</li>{/each}
          </ul>
        {/each}
        {#if message}<p class="notice" role="status">{message}</p>{/if}
        <button type="button" class="btn is-primary" disabled={!!$writeRecovery || owed.length > 0 || !fileTitle.trim()} onclick={file}>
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
      {:else if !$session}
        <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in</button>
      {/if}
      <p><a href={hashFor({ kind: "text", set: set.id })}>Back to adopted text</a></p>
    </div>
  {/if}
  {#if message && !fileOpen}<p role="status" class="notice">{message}</p>{/if}
</main>
