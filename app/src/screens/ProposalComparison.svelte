<script lang="ts">
  // "Wording changes · revisions A to B": what a proposal's wording gained since the reader last looked (SPEC §9 Proposal activity). It owns the read
  // of both revisions; the screen only asks it to `show` a range and learns nothing back.
  import { tick } from "svelte";
  import { markActivity } from "../../core/proposalActivity";
  import { editsOf } from "../../core/merge/difflib";
  import { splitlines } from "../../core/merge/merge";
  import { publicRead } from "../../core/sample";
  import { session } from "../../core/session";
  import type { SetSnapshot, SnapProposal } from "../../core/snapshot";
  import Redline from "../Redline.svelte";
  import Sheet from "../Sheet.svelte";

  let {
    set,
    proposal,
    owner,
    wordingRev,
  }: {
    set: SetSnapshot;
    proposal: SnapProposal;
    /** The hashed account whose reads are kept; undefined while it is not known (nothing is marked then). */
    owner: string | undefined;
    wordingRev: number;
  } = $props();

  let open = $state(false);
  let reading = $state(false);
  let from = $state(0);
  let to = $state(0);
  let docs = $state<{ id: string; before: string[]; after: string[] }[]>([]);
  let blanksChanged = $state(false);
  let failure = $state<"denied" | "read">();
  let returnTo: HTMLElement | null = null;
  let requests = 0;
  let openedFor: typeof $session;
  const current = () => open && openedFor === session.get();

  // Signing out or in closes it: what it loaded was read under the other account.
  $effect(() => {
    if (open && $session !== openedFor) {
      open = false;
      docs = [];
    }
  });

  const titleOf = (docId: string): string => set.config.documents.find((d) => d.id === docId)?.title ?? docId;

  /** Opens the sheet for revisions `fromRev` to `toRev` and reads them. */
  export async function show(fromRev: number, toRev: number) {
    returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    from = fromRev;
    to = toRev;
    openedFor = session.get();
    open = true;
    await load();
  }

  async function load() {
    const request = ++requests;
    const live = () => request === requests && current();
    reading = true;
    failure = undefined;
    blanksChanged = false;
    docs = [];
    const params = new URLSearchParams({ set: set.id, number: String(proposal.number), from: String(from), to: String(to) });
    try {
      const response = await fetch(publicRead(`/api/proposal-wording?${params}`), {
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      });
      if (!live()) return;
      if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
        failure = "denied";
        return;
      }
      if (!response.ok) throw new Error();
      type Change = { docId: string; baseSha: string; text: string };
      const [before, after] = (await response.json()) as { changes: Change[]; blanks: unknown }[];
      if (!before || !after) throw new Error();
      if (!live()) return;
      const was = new Map(before.changes.map((change) => [change.docId, change]));
      const now = new Map(after.changes.map((change) => [change.docId, change]));
      blanksChanged = JSON.stringify(before.blanks) !== JSON.stringify(after.blanks);
      for (const id of new Set([...was.keys(), ...now.keys()])) {
        const old = was.get(id),
          next = now.get(id);
        const sha = old?.baseSha ?? next?.baseSha;
        const document = set.documents.find((doc) => doc.id === id);
        const base = document?.base.sha === sha ? document?.base.text : sha ? set.baseTexts?.[sha] : undefined;
        const prior = old?.text ?? base;
        const updated = next?.text ?? base;
        if (prior === undefined || updated === undefined) throw new Error();
        if (prior !== updated) docs.push({ id, before: splitlines(prior), after: splitlines(updated) });
      }
    } catch {
      if (live()) failure = "read";
    } finally {
      if (live()) reading = false;
    }
  }

  function markRead() {
    if (current()) markActivity(owner, set.id, proposal.number, "wording", to);
    open = false;
    void tick().then(() => (returnTo?.isConnected ? returnTo : document.getElementById("proposal-wording"))?.focus());
  }

  // Failing to compare must not trap the reader: they can still take today's wording as read.
  function viewCurrent() {
    if (current()) markActivity(owner, set.id, proposal.number, "wording", wordingRev);
    open = false;
    void tick().then(() => document.getElementById("proposal-wording")?.focus());
  }
</script>

<Sheet bind:open title={`Wording changes · revisions ${from} to ${to}`} wide>
  {#if reading}
    <p role="status">Loading both revisions…</p>
  {:else if failure === "denied"}
    <p role="status">You need access to both revisions to compare their wording.</p>
  {:else if failure === "read"}
    <p role="status">
      Couldn’t compare the two revisions. <button type="button" class="btn is-plain" onclick={() => void load()}> Retry </button>
    </p>
    <button type="button" class="btn" onclick={viewCurrent}> View current wording </button>
  {:else}
    {#each docs as doc (doc.id)}
      <h3>{titleOf(doc.id)}</h3>
      <Redline
        base={doc.before}
        structure={set.config.documents.find((c) => c.id === doc.id)?.structure}
        segments={editsOf(doc.before, doc.after).map(([start, end, lines]) => ({ kind: "edit", base: [start, end], lines, from: [] }))}
        mode="changes-only"
        blanks={proposal.blanks}
        titles={{}}
        literalBlanks
      />
    {/each}
    {#if blanksChanged}<p>The options for the blanks changed.</p>{/if}
    {#if !docs.length && !blanksChanged}<p>The wording is the same in both revisions.</p>{/if}
    <button type="button" class="btn" onclick={markRead}>Mark wording read</button>
  {/if}
</Sheet>
