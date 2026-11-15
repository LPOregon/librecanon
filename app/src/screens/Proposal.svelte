<script lang="ts">
  import Markdown from "../Markdown.svelte";
  import { applyProposalReadback, getCommentForm, hasUndisplayedConfirmedComment, isCommentAwaitingShared, recordConfirmedComment, refreshSharedSnapshot, snapshot, type CommentFormState } from "../core/state";
  import { accessChanged, discardOn401, getAccess } from "../core/access";
  import { canFold, foldIn, postComment, setStatus, withdrawPr } from "../core/api";
  import { articlesTouched, procedureFor, statusChipOf } from "../core/compute";
  import { ensureFresh } from "../core/edit/save";
  import { ensureWorkerSession, session } from "../core/session";
  import { fetchWorkerProposal, postWorkerComment, WorkerWriteUncertain } from "../core/worker";
  import { fmtDate } from "../core/format";
  import { mergedLines, mergeEdits, splitlines } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import { isWithdrawn } from "../core/select";
  import { hashFor } from "../core/route";
  import { displayName, type Person, type SetSnap, type StatusEntry } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import Icon from "../Icon.svelte";
  import Popover from "../Popover.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Sheet from "../Sheet.svelte";
  import StatusChip from "../StatusChip.svelte";
  import Toast from "../Toast.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";

  let { set, id }: { set: SetSnap; id: string } = $props();

  const p = $derived(set.proposals.find((q) => q.id === id));
  let picks = $state<Record<string, string>>({});
  let edit = $state<{ docId: string; mode: "amend" | "edit" } | null>(null);
  // Worker comment draft and receipt outcome for the viewed proposal. The
  // store lives in core/state.ts (memory-only, keyed by proposal number) so
  // it survives this screen's remount on every proposal navigation and never
  // leaks one proposal's state onto another. This effect only restores on
  // navigation; typing writes the store from oninput, never from rendering.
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
  let busy = $state(false);
  let error = $state<string | null>(null);
  let statusOpen = $state(false);
  let withdrawOpen = $state(false);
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
  const eligible = $derived(set.config.statuses.filter((s) => s.applies_to.includes(kind)));
  const withdrawn = $derived(p ? isWithdrawn(p) : false);
  const chip = $derived(p ? statusChipOf(set, p) : null);
  const joined = $derived(($accessChanged, $snapshot?.access === "personal-token" && getAccess(set.id) !== null));
  const workerJoined = $derived($snapshot?.access === "worker" && Object.hasOwn($session?.roles ?? {}, set.id));
  const statusId = $derived(stId ?? p?.status);

  /** Location line: same expressions as the Proposals row, for this one proposal. */
  const touchedText = $derived(
    docs.flatMap((d) => d.touched.map((t) => (t.section ? `${t.article} ${t.section}` : t.article))).join("; "),
  );
  const proc = $derived(docs[0] ? procedureFor(set, docs[0].def.id, docs[0].touched) : { label: "" });

  type Action = { label: string; run: () => void; primary?: boolean; danger?: boolean };
  const actions = $derived.by((): Action[] => {
    if (workerJoined && p) return [{ label: "Comment", primary: true, run: () => { commentField?.scrollIntoView({ block: "center" }); commentField?.focus({ preventScroll: true }); } }];
    if (!joined || !p) return [];
    const proposal = p;
    const list: Action[] = [
      {
        label: "Comment",
        primary: true,
        run: () => {
          commentField?.scrollIntoView({ block: "center" });
          commentField?.focus({ preventScroll: true });
        },
      },
      { label: "Amend", run: () => (edit = { docId: docs[0]?.def.id ?? set.documents[0]!.id, mode: "amend" }) },
      { label: "Edit", run: () => (edit = { docId: docs[0]?.def.id ?? set.documents[0]!.id, mode: "edit" }) },
      { label: "Set status", run: () => (statusOpen = true) },
    ];
    if (proposal.parentId && canFold(set.config.statuses, proposal.status) && proposal.state === "open") {
      list.push({
        label: `Fold into #${proposal.parentId}`,
        run: () => void write(`Folded into #${proposal.parentId}.`, ({ headers }) => foldIn({ number: proposal.number, headers })),
      });
    }
    if (proposal.state === "open") {
      list.push({ label: "Withdraw", danger: true, run: () => (withdrawOpen = true) });
    }
    return list;
  });
  const primary = $derived(actions.find((a) => a.primary) ?? actions[0]);
  const rest = $derived(primary ? actions.filter((a) => a !== primary) : actions);

  const histMeta = (s: StatusEntry): string[] => {
    const out: string[] = [];
    if (s.by) out.push(displayName(s.by));
    if (s.date) out.push(fmtDate(s.date));
    if (s.ballot) out.push(`ballot ${s.ballot}`);
    return out;
  };

  /** Every write: Join gate + stale-tab guard; 401 discards credentials. True on success. */
  const write = async (label: string, fn: (ctx: { headers: Record<string, string>; name: string }) => Promise<void>) => {
    error = null;
    busy = true;
    try {
      await ensureFresh();
      const access = getAccess(set.id);
      if (!access) throw new Error("Join first.");
      await fn({ headers: { authorization: `Bearer ${access.token()}` }, name: access.name() });
      toaster?.show(label);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed.";
      if (/401/.test(msg)) discardOn401(set.id, 401);
      error = msg;
      return false;
    } finally {
      busy = false;
    }
  };

  const submitStatus = (proposal: { number: number; labels: string[] }) => {
    statusOpen = false;
    void write("Status recorded.", ({ headers, name }) => {
      const tally =
        stYes.trim() !== "" || stNo.trim() !== "" || stAbs.trim() !== ""
          ? { yes: Number(stYes) || 0, no: Number(stNo) || 0, abstain: Number(stAbs) || 0 }
          : undefined;
      return setStatus({
        number: proposal.number,
        status: statusId!,
        record: {
          ...(stDate.trim() ? { date: stDate.trim() } : {}),
          by: name,
          ...(stNote.trim() ? { note: stNote.trim() } : {}),
          ...(tally ? { tally } : {}),
          ...(stBallot.trim() ? { ballot: stBallot.trim() } : {}),
        },
        existingLabels: proposal.labels,
        headers,
      });
    });
  };

  async function submitWorkerComment(number: number) {
    busy = true;
    try {
      await ensureFresh();
    } catch (e) {
      error = e instanceof Error ? e.message : "Couldn't check the current version.";
      busy = false;
      return;
    }
    let url: string;
    const form = getCommentForm(set.id, number);
    try {
      url = await postWorkerComment(set.id, number, commentBody.trim());
    } catch (e) {
      if (e instanceof TypeError || e instanceof WorkerWriteUncertain) {
        form.mode = "uncertain";
        commentMode = "uncertain";
      } else error = e instanceof Error ? e.message : "Comment failed.";
      busy = false;
      return;
    }
    recordConfirmedComment(set.id, number, url);
    try {
      const proj = await fetchWorkerProposal(number);
      form.mode = applyProposalReadback(proj) && proj.proposal.comments.some((c) => c.url === url) ? "awaiting" : "unrefreshed";
    } catch {
      form.mode = "unrefreshed";
    } finally {
      busy = false;
    }
    commentMode = form.mode;
    if (form.mode === "awaiting") {
      form.body = "";
      commentBody = "";
    }
  }

  async function refreshComments(number: number) {
    const form = getCommentForm(set.id, number);
    busy = true;
    try {
      try {
        applyProposalReadback(await fetchWorkerProposal(number));
      } catch {
        // Fall through to the shared snapshot below.
      }
      await refreshSharedSnapshot();
    } catch {
      error = "Couldn't refresh the shared record.";
      busy = false;
      return;
    }
    busy = false;
    if (form.mode === "uncertain") {
      // A missing receipt cannot be resolved by matching comment text.
    } else if (!isCommentAwaitingShared(set.id, number)) {
      form.body = "";
      commentBody = "";
      form.mode = "idle";
    } else {
      const current = snapshot.get()?.sets.find((s) => s.id === set.id)?.proposals.find((q) => q.number === number);
      if (current && !hasUndisplayedConfirmedComment(set.id, current)) {
        form.body = "";
        commentBody = "";
        form.mode = "awaiting";
      }
    }
    commentMode = form.mode;
  }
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
        <span>·&nbsp;{proposal.proposer ?? displayName(proposal.author)}</span>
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
                  <span class="name">{displayName(c.by)}</span>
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
          {#if !joined && !workerJoined}
            {#if $snapshot?.access === "worker"}
              {#if $session?.name}
                <p class="meta">You are not on this committee's list; ask the chair</p>
              {:else}
                <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
              {/if}
            {:else}
              <p class="meta">
                <a href={`#/${set.id}/join`}>Join</a> the committee to comment.
              </p>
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
              <button
                type="button"
                class="btn"
                disabled={busy || commentMode !== "idle" || !commentBody.trim()}
                onclick={() =>
                  workerJoined ? submitWorkerComment(proposal.number) : write("Comment posted.", ({ headers }) =>
                    postComment({ number: proposal.number, body: commentBody.trim(), headers }),
                  ).then((ok) => {
                    if (ok) {
                      commentBody = "";
                      getCommentForm(set.id, proposal.number).body = "";
                    }
                  })}
              >
                Post comment
              </button>
              {#if workerJoined}
                <p class="help">Your name, proposals and comments are permanent and visible to everyone who can read this committee's proposals. Comments can be removed on request by an admin; names in the change history cannot.</p>
                {#if commentMode === "awaiting"}
                  <p class="meta">Saved; awaiting shared update</p>
                  <button class="btn" type="button" disabled={busy} onclick={() => void refreshComments(proposal.number)}>Refresh shared record</button>
                {/if}
                {#if commentMode === "unrefreshed"}
                  <p class="notice" role="alert">Saved, but the display could not be refreshed</p>
                  <button class="btn" type="button" disabled={busy} onclick={() => void refreshComments(proposal.number)}>Refresh</button>
                {/if}
                {#if commentMode === "uncertain"}
                  <p class="notice" role="alert">The result could not be confirmed. Refresh and check the record; contact an admin before trying again.</p>
                  <button class="btn" type="button" disabled={busy} onclick={() => void refreshComments(proposal.number)}>Refresh</button>
                {/if}
              {/if}
            </div>
          {/if}
        </section>
      </div>
      <aside aria-label="Actions and history">
        <div class="actions">
          {#if joined || workerJoined}
            {#each actions as a (a.label)}
              <button type="button" class="btn" class:is-primary={a.primary} class:is-danger={a.danger} disabled={busy} onclick={a.run}>
                {a.label}
              </button>
            {/each}
          {:else if $snapshot?.access === "worker"}
            {#if !$session?.name}
              <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
            {/if}
          {:else}
            <a class="btn" href={`#/${set.id}/join`}>Join to take part</a>
          {/if}
        </div>
        {#if withdrawn}<p class="meta">Withdrawn (closed without merge).</p>{/if}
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
      </aside>
    </div>
    <div class="tray action-bar">
      {#if joined || workerJoined}
        {#if primary}
          <button type="button" class="btn is-primary" disabled={busy} onclick={primary.run}>{primary.label}</button>
        {/if}
        {#if rest.length > 0}
          <button type="button" class="btn is-plain is-icon" popovertarget="proposal-actions" aria-label="More actions">
            <Icon name="more" />
          </button>
          <Popover id="proposal-actions">
            {#each rest as a (a.label)}
              <button type="button" popovertarget="proposal-actions" popovertargetaction="hide" disabled={busy} onclick={a.run}>
                {a.label}
              </button>
            {/each}
          </Popover>
        {/if}
      {:else if $snapshot?.access === "worker"}
        {#if !$session?.name}
          <button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in to take part</button>
        {/if}
      {:else}
        <a class="btn" href={`#/${set.id}/join`}>Join to take part</a>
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
          void write("Withdrawn.", ({ headers }) => withdrawPr({ number: proposal.number, headers }));
        }}
      >
        Withdraw #{proposal.id}
      </button>
    {/snippet}
    {#if edit}
      {@const d =
        docs.find((x) => x.def.id === edit!.docId) ?? {
          def: set.documents.find((x) => x.id === edit!.docId)!,
          base: splitlines(set.documents.find((x) => x.id === edit!.docId)!.base.text),
          result: mergeEdits(splitlines(set.documents.find((x) => x.id === edit!.docId)!.base.text), []),
        }}
      {@const merged = mergedLines(d.base, d.result) ?? d.base}
      {@const open: EditOpen = { quote: "" }}
      <Editor
        {set}
        docId={d.def.id}
        baseText={merged.join("\n") + "\n"}
        baseSha=""
        parent={edit!.mode === "amend" ? proposal : undefined}
        proposal={edit!.mode === "edit" ? proposal : undefined}
        prNumber={proposal.number}
        {open}
        onClose={() => (edit = null)}
      />
    {/if}
    <Toast bind:this={toaster} />
  </main>
{/if}
