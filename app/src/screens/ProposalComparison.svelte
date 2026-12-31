<script lang="ts">
  // "Wording changes · revisions A to B": what a proposal's wording gained since the reader last looked (SPEC §9 Proposal activity). It owns the read
  // of both revisions; the screen only asks it to `show` a range and learns nothing back.
  import { tick } from "svelte";
  import { markActivity } from "../../core/proposalActivity";
  import { editsOf } from "../../core/merge/difflib";
  import { splitlines } from "../../core/merge/merge";
  import { heldText, loadFiled } from "../../core/filedWording";
  import { session } from "../../core/session";
  import type { SetSnapshot, SnapProposal } from "../../core/snapshot";
  import { wordingChanges, type WordingChange } from "../../core/wordingChange";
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
  let docs = $state.raw<WordingChange[]>([]);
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
    try {
      const got = await loadFiled(set.id, proposal.number, from, to);
      if (!live()) return;
      if (got === "denied") {
        failure = "denied";
        return;
      }
      blanksChanged = JSON.stringify(got[0].blanks) !== JSON.stringify(got[1].blanks);
      docs = wordingChanges(...got, heldText(set));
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
    {#each docs as doc (doc.docId)}
      <h3>{titleOf(doc.docId)}</h3>
      {#if doc.kind === "unread"}
        <p>
          The text under this proposal changed between these two revisions, and the earlier one is not at hand, so they cannot be compared
          here.
        </p>
      {:else if doc.kind === "apart"}
        <p class="help is-state">
          The passage itself was changed between these two revisions, so each is shown on the text it was written on.
        </p>
        {#each doc.parts as part, i (i)}
          <p class="label">Revision {i === 0 ? from : to}</p>
          {@render redline(doc.docId, part.base, part.text)}
        {/each}
      {:else}
        {@render redline(doc.docId, doc.before, doc.after)}
      {/if}
    {/each}
    {#if blanksChanged}<p>The options for the blanks changed.</p>{/if}
    {#if !docs.length && !blanksChanged}<p>The wording is the same in both revisions.</p>{/if}
    <button type="button" class="btn" onclick={markRead}>Mark wording read</button>
  {/if}
</Sheet>
{#snippet redline(docId: string, before: string, after: string)}
  {@const base = splitlines(before)}
  <Redline
    {base}
    structure={set.config.documents.find((c) => c.id === docId)?.structure}
    segments={editsOf(base, splitlines(after)).map(([start, end, lines]) => ({ kind: "edit", base: [start, end], lines, from: [] }))}
    mode="changes-only"
    blanks={proposal.blanks}
    titles={{}}
    literalBlanks
  />
{/snippet}
