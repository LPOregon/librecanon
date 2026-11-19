<script lang="ts">
  import Markdown from "../Markdown.svelte";
  import { ensureFresh, refusalText, send, WriteUncertain, type Outcome } from "../core/client";
  import { getCommentForm, refreshSnapshot, snapshot, type CommentFormState } from "../core/state";
  import { articlesTouched, procedureFor, statusChipOf } from "../core/compute";
  import { effectiveText, ownParent } from "../core/edit/draft";
  import { ensureWorkerSession, mayPropose, session } from "../core/session";
  import { fmtDate } from "../core/format";
  import { mergeEdits, splitlines } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import { isWithdrawn } from "../core/select";
  import { hashFor } from "../core/route";
  import type { SetSnapshot, StateEvent, StatusEntry } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Sheet from "../Sheet.svelte";
  import StatusChip from "../StatusChip.svelte";
  import Toast from "../Toast.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";

  let { set, id }: { set: SetSnapshot; id: string } = $props();

  const p = $derived(set.proposals.find((q) => q.id === id));
  let picks = $state<Record<string, string>>({});
  let edit = $state<{ docId: string; mode: "amend" | "edit" } | null>(null);
  // The comment draft and an unconfirmed send live in core/state.ts (memory-only, keyed by proposal number) so they survive this
  // screen's remount on every proposal navigation and never leak onto another proposal. This effect only restores on navigation;
  // typing writes the store from oninput, never from rendering.
  let commentBody = $state("");
  let commentMode: CommentFormState["mode"] = $state("idle");
  $effect(() => {
    const n = p?.number;
    if (n === undefined) return;
    const form = getCommentForm(set.id, n);
    commentBody = form.body;
    commentMode = form.mode;
  });
  let commentField: HTMLTextAreaElement | undefined = $state();
  let stId = $state<string | null>(null);
  let stNote = $state("");
  let stDate = $state("");
  let stBallot = $state("");
  let stYes = $state("");
  let stNo = $state("");
  let stAbs = $state("");
  let relNote = $state("");
  let busy = $state(false);
  // A result that could not be known keeps every action off until the record has been read again: a second click could write twice.
  let uncertain = $state(false);
  let error = $state<string | null>(null);
  let statusOpen = $state(false);
  let withdrawOpen = $state(false);
  let releaseOpen = $state(false);
  let toaster: { show: (text: string) => void } | undefined = $state();

  const labelById = $derived.by(() => {
    const m = new Map(set.config.statuses.map((s) => [s.id, s.label]));
    return (sid: string) => m.get(sid) ?? sid;
  });
  const titleOf = (docId: string): string =>
    set.config.documents.find((d) => d.id === docId)?.title ?? docId;
  const docs = $derived.by(() => {
    if (!p) return [];
    return set.documents
      .filter((d) => (p.edits[d.id] ?? []).length > 0)
      .map((d) => {
        const base = splitlines(d.base.text);
        const result = mergeEdits(base, [[p.id, [...(p.edits[d.id] ?? [])]]]);
        return { def: d, base, result, touched: articlesTouched(base, [...(p.edits[d.id] ?? [])]) };
      });
  });
  const children = $derived(p ? set.proposals.filter((q) => q.parentId === p.id) : []);
  const unpicked = $derived(p ? Object.entries(p.blanks).filter(([name]) => !(name in picks)) : []);
  const kind = $derived(p ? (p.parentId ? "amendment" : "proposal") : "proposal");
  const eligible = $derived(set.config.statuses.filter((s) => s.applies_to.includes(kind) && (!s.roles || (role !== undefined && s.roles.includes(role)))));
  const withdrawn = $derived(p ? isWithdrawn(p) : false);
  const chip = $derived(p ? statusChipOf(set, p) : null);
  // What this person may do here comes from the Worker's `/api/session`; the Worker refuses the rest regardless (SPEC §10).
  const role = $derived($session?.roles[set.id]);
  const inCommittee = $derived(role !== undefined);
  const isChair = $derived(role === "chair");
  // Names are not unique, and a redacted instance shows every author as "Committee member": this only decides what to offer. The Worker
  // checks authorship by fingerprint and refuses the rest, so on a redacted instance anyone who may propose is offered it.
  const redacted = $derived($snapshot?.visibility === "redacted");
  const isAuthor = $derived(!!p && proposing && (redacted || $session?.name === p.author));
  const parentBehind = $derived(p ? ownParent(set, p)?.behind !== undefined : false);
  const proposing = $derived(mayPropose($session, set.id));
  const statusDef = (sid: string) => set.config.statuses.find((x) => x.id === sid);
  const statusId = $derived(stId ?? p?.status);

  /** Location line: same expressions as the Proposals row, for this one proposal. */
  const touchedText = $derived(
    docs.flatMap((d) => d.touched.map((t) => (t.section ? `${t.article} ${t.section}` : t.article))).join("; "),
  );
  const proc = $derived(docs[0] ? procedureFor(set, docs[0].def.id, docs[0].touched) : { label: "" });

  type Action = { label: string; run: () => void; primary?: boolean; danger?: boolean };
  const focusComment = () => {
    commentField?.scrollIntoView({ block: "center" });
    commentField?.focus({ preventScroll: true });
  };
  const decided = $derived(p ? statusDef(p.status)?.decided === true : false);
  const actions = $derived.by((): Action[] => {
    if (!inCommittee || !p) return [];
    const proposal = p;
    const open = proposal.state === "open";
    const first = docs[0]?.def.id ?? set.documents[0]!.id;
    const list: Action[] = [{ label: "Comment", primary: true, run: focusComment }];
    if (proposing && open) list.push({ label: "Amend", run: () => (edit = { docId: first, mode: "amend" }) });
    if (isAuthor && open && !proposal.locked) list.push({ label: "Edit", run: () => (edit = { docId: first, mode: "edit" }) });
    if (proposing && open) list.push({ label: "Set status", run: () => (statusOpen = true) });
    if (isChair && open && !proposal.locked) list.push({ label: "Mark under consideration", run: () => void act("Marked under consideration.", () => send("/api/status", { set: set.id, number: proposal.number, event: "consider", expectedRev: proposal.revision })) });
    if (isChair && open && proposal.locked && !decided) list.push({ label: "Return to drafting", run: () => (releaseOpen = true) });
    // A child cannot be updated while its parent is behind: the parent comes first (SPEC §5).
    if ((isAuthor || isChair) && open && !proposal.locked && proposal.behind?.result === "rebased" && !parentBehind) {
      list.push({ label: "Update to the current text", run: () => void act("Updated.", () => send(`/api/proposal/${proposal.number}/rebase`, { set: set.id, expectedRev: proposal.revision })) });
    }
    if (isChair && proposal.parentId && statusDef(proposal.status)?.enables_fold && open) {
      list.push({ label: `Fold into #${proposal.parentId}`, run: () => void act(`Folded into #${proposal.parentId}.`, () => send(`/api/proposal/${proposal.number}/fold`, { set: set.id, expectedRev: proposal.revision })) });
    }
    if ((isAuthor || isChair) && open && !proposal.locked) list.push({ label: "Withdraw", danger: true, run: () => (withdrawOpen = true) });
    if ((isAuthor || isChair) && proposal.state === "withdrawn") {
      list.push({ label: "Restore", run: () => void act("Restored.", () => send(`/api/proposal/${proposal.number}/withdraw`, { set: set.id, action: "restore", expectedRev: proposal.revision })) });
    }
    return list;
  });
  const primary = $derived(actions.find((a) => a.primary) ?? actions[0]);
  const rest = $derived(primary ? actions.filter((a) => a !== primary) : actions);

  const histMeta = (s: StatusEntry): string[] => {
    const out: string[] = [];
    if (s.by) out.push(s.by);
    if (s.date) out.push(fmtDate(s.date));
    if (s.ballot) out.push(`ballot ${s.ballot}`);
    return out;
  };
  const STATE_WORDS: Record<StateEvent["event"], string> = { withdraw: "Withdrawn", restore: "Restored", fold: "Folded into its parent", "cycle-closed": "Closed with the cycle" };

  /**
   * Every write: the stale-tab guard, the request, then the snapshot read again (it is read-after-write consistent). A refusal keeps
   * whatever the person typed and says why; a result that cannot be known is never repeated for them. True when the Worker accepted it.
   */
  const act = async (label: string, request: () => Promise<Outcome>): Promise<boolean> => {
    error = null;
    busy = true;
    try {
      await ensureFresh();
      const out = await request();
      if (!out.ok) {
        error = `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
        if (out.refusal.error === "signed-out") session.set(null);
        return false;
      }
      try {
        await refreshSnapshot();
      } catch {
        error = "Saved, but the page could not refresh. Reload to see it.";
      }
      toaster?.show(label);
      return true;
    } catch (e) {
      if (e instanceof WriteUncertain) uncertain = true;
      error = e instanceof Error ? e.message : "Save failed.";
      return false;
    } finally {
      busy = false;
    }
  };

  const checkRecord = async () => {
    busy = true;
    try {
      await refreshSnapshot();
      uncertain = false;
      error = null;
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };

  const submitStatus = (proposal: { number: number; revision: number }) => {
    statusOpen = false;
    const tally =
      stYes.trim() !== "" || stNo.trim() !== "" || stAbs.trim() !== ""
        ? { yes: Number(stYes) || 0, no: Number(stNo) || 0, abstain: Number(stAbs) || 0 }
        : undefined;
    // A decision binds the revision on screen; an ordinary status carries none (SPEC §5).
    void act("Status recorded.", () =>
      send("/api/status", {
        set: set.id,
        number: proposal.number,
        event: "status",
        status: statusId!,
        ...(statusDef(statusId!)?.decided === true && { expectedRev: proposal.revision }),
        ...(stDate.trim() && { date: stDate.trim() }),
        ...(stNote.trim() && { note: stNote.trim() }),
        ...(stBallot.trim() && { ballot: stBallot.trim() }),
        ...(tally && { tally }),
      }),
    );
  };

  const submitRelease = (proposal: { number: number }) => {
    releaseOpen = false;
    void act("Returned to drafting.", () => send("/api/status", { set: set.id, number: proposal.number, event: "return_to_drafting", note: relNote.trim() }));
  };

  async function submitComment(number: number) {
    const form = getCommentForm(set.id, number);
    error = null;
    busy = true;
    form.mode = commentMode = "sending";
    try {
      await ensureFresh();
      const out = await send("/api/comment", { set: set.id, number, body: commentBody.trim() });
      if (!out.ok) {
        error = refusalText(out.refusal);
        if (out.refusal.error === "signed-out") session.set(null);
        form.mode = commentMode = "idle"; // refused, so nothing was saved: the draft stays
        return;
      }
      form.body = commentBody = "";
      form.mode = commentMode = "idle";
      try {
        await refreshSnapshot();
      } catch {
        error = "Saved, but the page could not refresh. Reload to see it.";
      }
    } catch (e) {
      if (e instanceof WriteUncertain) form.mode = commentMode = "uncertain";
      else {
        form.mode = commentMode = "idle";
        error = e instanceof Error ? e.message : "Comment failed.";
      }
    } finally {
      busy = false;
    }
  }

  async function refreshAfterUncertain(number: number) {
    busy = true;
    try {
      await refreshSnapshot();
      // A send whose result was unknown is never resolved by matching text: the person reads the record and decides.
      const form = getCommentForm(set.id, number);
      form.mode = commentMode = "idle";
    } catch {
      error = "Couldn't refresh the record.";
    } finally {
      busy = false;
    }
  }

  /** The paragraph an edit of this proposal starts from: its first changed wording in the document, else the end of the text. */
  const quoteOf = (docId: string): string => {
    const first = p?.edits[docId]?.[0];
    return first ? first[2].join("\n") : "";
  };
</script>

{#if !p}
  <main>
    <div class="empty">
      <p class="lead">No such proposal.</p>
      <p>It may have been renumbered or removed.</p>
      <p><a class="btn" href={hashFor({ kind: "set", set: set.id })}>Go to proposals</a></p>
    </div>
  </main>
{:else}
  {@const proposal = p}
  <main>
    <p><a class="meta" href={hashFor({ kind: "set", set: set.id })}>← Proposals</a></p>
    <div class="head">
      <div class="proposal-title"><span class="id">#{proposal.id}</span><h1>{proposal.title}</h1></div>
      <p class="meta">
        <StatusChip def={chip?.def ?? null} id={proposal.status} entry={chip?.entry} withdrawn={withdrawn} />
        <span>·&nbsp;{proposal.author}</span>
        {#if touchedText}<span>·&nbsp;{touchedText}</span>{/if}
        {#if proc.label}<span class="pair">·&nbsp;<ProcBadge label={proc.label} detail={proc.detail} warn={proc.exceptional ?? false} /></span>{/if}
        {#if proposal.parentId}
          <span>·&nbsp;amends <a href={hashFor({ kind: "proposal", set: set.id, id: proposal.parentId })}>#{proposal.parentId}</a></span>
        {/if}
        {#if proposal.alternatives.length > 0}
          <span>·&nbsp;alternative:{#each proposal.alternatives as a, i (a)}{#if i > 0},{/if} <a href={hashFor({ kind: "proposal", set: set.id, id: a })}>#{a}</a>{/each}</span>
        {/if}
        {#if proposal.behind}
          <span class="pair">·&nbsp;<BehindBadge onto={proposal.behind.onto} result={proposal.behind.result} /></span>
        {/if}
      </p>
    </div>
    {#if error}<p class="notice" role="alert">{error}</p>{/if}
    {#if uncertain}<p><button type="button" class="btn" disabled={busy} onclick={() => void checkRecord()}>Check the record</button> to see whether it was saved before trying again.</p>{/if}
    <div class="proposal">
      <div>
        {#each proposal.body as s (s.heading)}
          <section class="argument">
            <h2>{s.heading}</h2>
            <Markdown text={s.text} />
          </section>
        {/each}
        {#each docs as d (d.def.id)}
          <section>
            <h2>{docs.length > 1 ? `Changes: ${titleOf(d.def.id)}` : "Changes"}</h2>
            <Redline
              base={d.base}
              segments={d.result.segments}
              mode="changes-only"
              blanks={proposal.blanks}
              picks={picks}
              onPick={(name, cand) => (picks = { ...picks, [name]: cand })}
              titles={{ [proposal.id]: proposal.title }}
              linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
            />
          </section>
        {/each}
        {#if unpicked.length > 0}
          <section>
            <h2>Blanks</h2>
            <ul>
              {#each unpicked as [name, def] (name)}
                <li>{def.label}: {def.candidates.join(", ")}</li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if children.length > 0}
          <section>
            <h2>Amendments</h2>
            <ul class="rows">
              {#each children as c (c.id)}
                {@const cc = statusChipOf(set, c)}
                <li class="row no-check">
                  <span class="id">#{c.id}</span>
                  <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>{c.title}</a>
                  <span class="status"><StatusChip def={cc.def} id={c.status} entry={cc.entry} withdrawn={isWithdrawn(c)} /></span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        {#if proposal.alternatives.length > 0}
          <section>
            <h2>Alternatives</h2>
            <ul class="rows">
              {#each proposal.alternatives as a (a)}
                {@const ap = set.proposals.find((q) => q.id === a)}
                {@const ac = ap ? statusChipOf(set, ap) : null}
                <li class="row no-check">
                  <span class="id">#{a}</span>
                  {#if ap}
                    <a class="title" href={hashFor({ kind: "proposal", set: set.id, id: a })}>{ap.title}</a>
                    <span class="status"><StatusChip def={ac?.def ?? null} id={ap.status} entry={ac?.entry} withdrawn={isWithdrawn(ap)} /></span>
                  {:else}
                    <span class="title">#{a}</span>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
        <section>
          <h2>Discussion</h2>
          {#if proposal.comments.length === 0}
            <p class="meta">No comments yet.</p>
          {:else}
            {#each proposal.comments as c, i (i)}
              <article class="comment">
                <header>
                  <span class="name">{c.by}</span>
                  <time datetime={c.createdAt}>{fmtDate(c.createdAt)}</time>
                </header>
                {#if c.quote}
                  <blockquote>
                    <Markdown text={c.quote} />
                  </blockquote>
                {/if}
                <Markdown text={c.body} />
              </article>
            {/each}
          {/if}
          {#if !inCommittee}
            {#if $session}
              <p class="meta">You are not on this committee's list for this set; ask the chair.</p>
            {:else}
              <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
            {/if}
          {:else}
            <div>
              <label class="field">
                Add a comment
                <textarea
                  id="comment-field"
                  bind:this={commentField}
                  bind:value={commentBody}
                  oninput={(e) => {
                    getCommentForm(set.id, proposal.number).body = e.currentTarget.value;
                  }}
                  rows={3}
                ></textarea>
                <span class="help">Comments are part of the permanent record.</span>
              </label>
              <button type="button" class="btn" disabled={busy || commentMode !== "idle" || !commentBody.trim()} onclick={() => submitComment(proposal.number)}>
                Post comment
              </button>
              <p class="help">Your name, proposals and comments are permanent and visible to everyone who can read this committee's proposals. Comments can be removed on request by an admin; names in the change history cannot.</p>
              {#if commentMode === "uncertain"}
                <p class="notice" role="alert">The result could not be confirmed. Refresh and check the record before trying again.</p>
                <button class="btn" type="button" disabled={busy} onclick={() => void refreshAfterUncertain(proposal.number)}>Refresh</button>
              {/if}
            </div>
          {/if}
        </section>
      </div>
      <aside aria-label="Actions and history">
        <div class="actions">
          {#if inCommittee}
            {#each actions as a (a.label)}
              <button type="button" class="btn" class:is-primary={a.primary} class:is-danger={a.danger} disabled={busy || uncertain} onclick={a.run}>
                {a.label}
              </button>
            {/each}
          {:else if !$session}
            <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
          {/if}
        </div>
        {#if withdrawn}<p class="meta">Withdrawn.</p>{/if}
        {#if proposal.statusHistory.length > 0}
          <span class="label">History</span>
          <ol class="timeline">
            {#each proposal.statusHistory as s, i (i)}
              {@const meta = histMeta(s)}
              <li>
                <strong>{labelById(s.status)}</strong>{#if s.tally}{" · "}{s.tally.yes} yes, {s.tally.no} no, {s.tally.abstain} abstaining{/if}<br />
                {#if meta.length > 0}<span class="meta">{meta.join(" · ")}</span>{/if}
                {#if s.note}<br /><span class="meta">{s.note}</span>{/if}
              </li>
            {/each}
          </ol>
        {/if}
        {#if proposal.stateHistory.length > 0}
          <span class="label">Changes of state</span>
          <ol class="timeline">
            {#each proposal.stateHistory as e, i (i)}
              <li>
                <strong>{STATE_WORDS[e.event]}</strong><br />
                <span class="meta">{e.by} · {fmtDate(e.date)}</span>
                {#if e.note}<br /><span class="meta">{e.note}</span>{/if}
              </li>
            {/each}
          </ol>
        {/if}
      </aside>
    </div>
    <div class="tray action-bar">
      {#if inCommittee}
        {#if primary}
          <button type="button" class="btn is-primary" disabled={busy || uncertain} onclick={primary.run}>{primary.label}</button>
        {/if}
        {#if rest.length > 0}
          <button type="button" class="btn is-plain is-icon" popovertarget="proposal-actions" aria-label="More actions">
            <Icon name="more" />
          </button>
          <Popover id="proposal-actions">
            {#each rest as a (a.label)}
              <button type="button" popovertarget="proposal-actions" popovertargetaction="hide" disabled={busy || uncertain} onclick={a.run}>{a.label}</button>
            {/each}
          </Popover>
        {/if}
      {:else if !$session}
        <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
      {/if}
    </div>
    <Sheet bind:open={statusOpen} title="Set status" footer={statusFooter}>
      <div class="fields">
      <label class="field">
        Status
        <select class="input" value={statusId} oninput={(e) => (stId = e.currentTarget.value)}>
          {#each eligible as s (s.id)}
            <option value={s.id}>{s.label}</option>
          {/each}
        </select>
      </label>
      <label class="field">
        Date <input class="input" value={stDate} oninput={(e) => (stDate = e.currentTarget.value)} placeholder="2026-11-08" />
      </label>
      <label class="field">
        Note <input class="input" value={stNote} oninput={(e) => (stNote = e.currentTarget.value)} />
      </label>
      <label class="field">
        Ballot <input class="input" value={stBallot} oninput={(e) => (stBallot = e.currentTarget.value)} />
      </label>
      <div class="trio">
      <label class="field">
        Yes <input class="input" value={stYes} oninput={(e) => (stYes = e.currentTarget.value)} inputmode="numeric" size={3} />
      </label>
      <label class="field">
        No <input class="input" value={stNo} oninput={(e) => (stNo = e.currentTarget.value)} inputmode="numeric" size={3} />
      </label>
      <label class="field">
        Abstain <input class="input" value={stAbs} oninput={(e) => (stAbs = e.currentTarget.value)} inputmode="numeric" size={3} />
      </label>
      </div>
      </div>
    </Sheet>
    {#snippet statusFooter()}
      <button type="button" class="btn is-plain" onclick={() => (statusOpen = false)}>Cancel</button>
      <button type="button" class="btn" disabled={busy} onclick={() => submitStatus(proposal)}>Set status</button>
    {/snippet}
    <Sheet bind:open={withdrawOpen} title="Withdraw #{proposal.id}?" footer={withdrawFooter}>
      <p>It stays in the record, marked withdrawn, and its amendments go with it.</p>
    </Sheet>
    {#snippet withdrawFooter()}
      <button type="button" class="btn is-plain" onclick={() => (withdrawOpen = false)}>Keep it</button>
      <button
        type="button"
        class="btn is-danger"
        disabled={busy}
        onclick={() => {
          withdrawOpen = false;
          void act("Withdrawn.", () => send(`/api/proposal/${proposal.number}/withdraw`, { set: set.id, action: "withdraw", expectedRev: proposal.revision }));
        }}
      >
        Withdraw #{proposal.id}
      </button>
    {/snippet}
    <Sheet bind:open={releaseOpen} title="Return #{proposal.id} to drafting?" footer={releaseFooter}>
      <p>Its wording can change again. Record the committee's permission.</p>
      <label class="field">
        Committee's permission <input class="input" value={relNote} oninput={(e) => (relNote = e.currentTarget.value)} placeholder="Consent of the committee" />
      </label>
    </Sheet>
    {#snippet releaseFooter()}
      <button type="button" class="btn is-plain" onclick={() => (releaseOpen = false)}>Cancel</button>
      <button type="button" class="btn" disabled={busy || !relNote.trim()} onclick={() => submitRelease(proposal)}>Return to drafting</button>
    {/snippet}
    {#if edit}
      {@const docId = edit!.docId}
      {@const open: EditOpen = { quote: edit!.mode === "edit" ? quoteOf(docId) : "" }}
      <Editor
        {set}
        {docId}
        baseText={effectiveText(set, proposal, docId)}
        parent={edit!.mode === "amend" ? proposal : undefined}
        proposal={edit!.mode === "edit" ? proposal : undefined}
        {open}
        onClose={() => (edit = null)}
      />
    {/if}
    <Toast bind:this={toaster} />
  </main>
{/if}
