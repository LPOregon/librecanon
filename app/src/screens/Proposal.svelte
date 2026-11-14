<script lang="ts">
  import Markdown from "../Markdown.svelte";
  import { discardOn401, getAccess } from "../core/access";
  import { canFold, foldIn, postComment, setStatus, withdrawPr } from "../core/api";
  import { statusChipOf } from "../core/compute";
  import { ensureFresh } from "../core/edit/save";
  import { mergedLines, mergeEdits, splitlines } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import { isWithdrawn } from "../core/select";
  import { hashFor } from "../core/route";
  import { displayName, type Person, type SetSnap } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import IdChip from "../IdChip.svelte";
  import StatusChip from "../StatusChip.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";

  let { set, id }: { set: SetSnap; id: string } = $props();

  const p = $derived(set.proposals.find((q) => q.id === id));
  let picks = $state<Record<string, string>>({});
  let edit = $state<{ docId: string; mode: "amend" | "comment" | "edit" } | null>(null);
  let commentBody = $state("");
  let stId = $state<string | null>(null);
  let stNote = $state("");
  let stDate = $state("");
  let stBallot = $state("");
  let stYes = $state("");
  let stNo = $state("");
  let stAbs = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);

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
        return { def: d, base, result };
      });
  });
  const children = $derived(p ? set.proposals.filter((q) => q.parentId === p.id) : []);
  const unpicked = $derived(p ? Object.entries(p.blanks).filter(([name]) => !(name in picks)) : []);
  const kind = $derived(p ? (p.parentId ? "amendment" : "proposal") : "proposal");
  const eligible = $derived(set.config.statuses.filter((s) => s.applies_to.includes(kind)));
  const withdrawn = $derived(p ? isWithdrawn(p) : false);
  const chip = $derived(p ? statusChipOf(set, p) : null);
  const joined = $derived(getAccess(set.id) !== null);
  const statusId = $derived(stId ?? p?.status);

  /** Every write: Join gate + stale-tab guard; 401 discards credentials. */
  const write = async (label: string, fn: (ctx: { headers: Record<string, string>; name: string }) => Promise<void>) => {
    error = null;
    notice = null;
    busy = true;
    try {
      await ensureFresh();
      const access = getAccess(set.id);
      if (!access) throw new Error("Join first.");
      await fn({ headers: { authorization: `Bearer ${access.token()}` }, name: access.name() });
      notice = label;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed.";
      if (/401/.test(msg)) discardOn401(set.id, 401);
      error = msg;
    } finally {
      busy = false;
    }
  };
</script>

{#if !p}
  <main>
    <h1>{set.config.name}</h1>
    <p>Unknown proposal.</p>
    <a href={hashFor({ kind: "set", set: set.id })}>Back to proposals</a>
  </main>
{:else}
  {@const proposal = p}
  <main>
    <a href={hashFor({ kind: "set", set: set.id })}>Back to proposals</a>
    <h1>
      #{proposal.id} {proposal.title}
    </h1>
    <p>
      <IdChip id={proposal.id} /> <StatusChip def={chip?.def ?? null} id={proposal.status} entry={chip?.entry} withdrawn={withdrawn} /> {proposal.state} · by {displayName(proposal.author)}
      {#if proposal.behind}
        <BehindBadge onto={proposal.behind.onto} result={proposal.behind.result} />
      {/if}
    </p>
    {#if proposal.proposer}<p>Proposer: {proposal.proposer}</p>{/if}
    <div>
      <button type="button" onclick={() => (edit = { docId: docs[0]?.def.id ?? set.documents[0]!.id, mode: "comment" })}>
        Comment
      </button>
      <button type="button" onclick={() => (edit = { docId: docs[0]?.def.id ?? set.documents[0]!.id, mode: "edit" })}>
        Edit proposal
      </button>
    </div>
    {#if edit}
      {@const d =
        docs.find((x) => x.def.id === edit!.docId) ?? {
          def: set.documents.find((x) => x.id === edit!.docId)!,
          base: splitlines(set.documents.find((x) => x.id === edit!.docId)!.base.text),
          result: mergeEdits(splitlines(set.documents.find((x) => x.id === edit!.docId)!.base.text), []),
        }}
      {@const merged = mergedLines(d.base, d.result) ?? d.base}
      {@const open: EditOpen = edit!.mode === "comment" ? { quote: "", commentOnly: true } : { quote: "" }}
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
    {#each proposal.body as s (s.heading)}
      <section>
        <h2>{s.heading}</h2>
        <Markdown text={s.text} />
      </section>
    {/each}
    {#each docs as d (d.def.id)}
      <section>
        <h2>Redline: {titleOf(d.def.id)}</h2>
        <button type="button" onclick={() => (edit = { docId: d.def.id, mode: "amend" })}>
          Amend #{proposal.id}
        </button>
        <Redline
          base={d.base}
          segments={d.result.segments}
          mode="redline"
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
            <li>
              [[{def.label}]]: {def.candidates.join(", ")}
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if proposal.alternatives.length > 0}
      <section>
        <h2>Alternatives</h2>
        <ul>
          {#each proposal.alternatives as a (a)}
            <li>
              <a href={hashFor({ kind: "proposal", set: set.id, id: a })}>
                <IdChip id={a} />
              </a>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if withdrawn}<p>Withdrawn (closed without merge).</p>{/if}
    <section>
      <h2>Comments</h2>
      {#if proposal.comments.length === 0}
        <p>No comments</p>
      {:else}
        <ul>
          {#each proposal.comments as c, i (i)}
            <li>
              <p>
                {displayName(c.by)} · {c.createdAt}
              </p>
              {#if c.quote}
                <blockquote>
                  <Markdown text={c.quote} />
                </blockquote>
              {/if}
              <Markdown text={c.body} />
            </li>
          {/each}
        </ul>
      {/if}
      {#if !joined}
        <p>
          <a href={`#/${set.id}/join`}>Join</a> the committee to comment.
        </p>
      {:else}
        <div>
          <label>
            Comment
            <textarea value={commentBody} oninput={(e) => (commentBody = e.currentTarget.value)} rows={3}></textarea>
          </label>
          <button
            type="button"
            disabled={busy || !commentBody.trim()}
            onclick={() =>
              write("Comment posted.", ({ headers }) =>
                postComment({ number: proposal.number, body: commentBody.trim(), headers }).then(() => (commentBody = "")),
              )}
          >
            Comment
          </button>
        </div>
      {/if}
    </section>
    <section>
      <h2>Status</h2>
      {#if proposal.statusHistory.length === 0}
        <p>No recorded decisions</p>
      {:else}
        <ol>
          {#each proposal.statusHistory as s, i (i)}
            <li>
              {labelById(s.status)}
              {s.date ? ` (${s.date})` : ""}
              {s.note ? ` — ${s.note}` : ""}
              {s.by ? ` — recorded by ${displayName(s.by)}` : ""}
              {s.tally ? ` — ${s.tally.yes}/${s.tally.no}/${s.tally.abstain}` : ""}
              {s.ballot ? ` — ballot ${s.ballot}` : ""}
              {i === proposal.statusHistory.length - 1 ? " (current)" : ""}
            </li>
          {/each}
        </ol>
      {/if}
      {#if !joined}
        <p>
          <a href={`#/${set.id}/join`}>Join</a> the committee to set status.
        </p>
      {:else}
        <div>
          <label>
            Status
            <select value={statusId} oninput={(e) => (stId = e.currentTarget.value)}>
              {#each eligible as s (s.id)}
                <option value={s.id}>
                  {s.label}
                </option>
              {/each}
            </select>
          </label>
          <label>
            Date <input value={stDate} oninput={(e) => (stDate = e.currentTarget.value)} placeholder="2026-11-08" />
          </label>
          <label>
            Note <input value={stNote} oninput={(e) => (stNote = e.currentTarget.value)} />
          </label>
          <label>
            Ballot <input value={stBallot} oninput={(e) => (stBallot = e.currentTarget.value)} />
          </label>
          <label>
            Yes <input value={stYes} oninput={(e) => (stYes = e.currentTarget.value)} inputmode="numeric" size={3} />
          </label>
          <label>
            No <input value={stNo} oninput={(e) => (stNo = e.currentTarget.value)} inputmode="numeric" size={3} />
          </label>
          <label>
            Abstain <input value={stAbs} oninput={(e) => (stAbs = e.currentTarget.value)} inputmode="numeric" size={3} />
          </label>
          <button
            type="button"
            disabled={busy}
            onclick={() =>
              write("Status recorded.", ({ headers, name }) => {
                const tally = stYes.trim() !== "" || stNo.trim() !== "" || stAbs.trim() !== "" ? { yes: Number(stYes) || 0, no: Number(stNo) || 0, abstain: Number(stAbs) || 0 } : undefined;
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
              })}
          >
            Set status
          </button>
        </div>
      {/if}
    </section>
    {#if proposal.parentId && canFold(set.config.statuses, proposal.status) && proposal.state === "open"}
      <section>
        <h2>Fold into #{proposal.parentId}</h2>
        {#if !joined}
          <p>
            <a href={`#/${set.id}/join`}>Join</a> the committee to fold.
          </p>
        {:else}
          <button type="button" disabled={busy} onclick={() => write(`Folded into #${proposal.parentId}.`, ({ headers }) => foldIn({ number: proposal.number, headers }))}>
            Fold into #{proposal.parentId}
          </button>
        {/if}
      </section>
    {/if}
    {#if proposal.state === "open" && joined}
      <div>
        <button type="button" disabled={busy} onclick={() => write("Withdrawn.", ({ headers }) => withdrawPr({ number: proposal.number, headers }))}>
          Withdraw
        </button>
      </div>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if notice}<p>{notice}</p>{/if}
    <section>
      <h2>Amendments</h2>
      {#if children.length === 0}
        <p>No amendments</p>
      {:else}
        <ul>
          {#each children as c (c.id)}
            <li>
              <a href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>
                #{c.id} {c.title}
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </main>
{/if}

<style>
  section {
    margin-top: var(--space-3);
  }
  li {
    margin-bottom: var(--space-1);
  }
</style>
