<script lang="ts">
  // The quiet "New proposal" action: start drafting without selecting text (SPEC §9 Start a proposal). Signed-out viewers are asked to
  // sign in and come back to the chooser; a committee role that cannot propose is shown nothing.
  import { ensureWorkerSession, mayPropose, notOnList, pendingResume, session } from "../../core/session";
  import type { SetSnapshot } from "../../core/snapshot";
  import Chooser from "./Chooser.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";

  let { set, docId, onClosed = () => {} }: { set: SetSnapshot; docId?: string; onClosed?: () => void } = $props();
  let choosing = $state(false);
  let edit = $state<EditOpen | null>(null);

  // Back from the sign-in trip: the chooser, if this person may propose here.
  $effect(() => {
    const r = $pendingResume;
    if (!r || r.set !== set.id || r.passage || !$session) return;
    pendingResume.set(null);
    if (mayPropose($session, set.id)) choosing = true;
  });
</script>

{#if !$session && !$notOnList}
  <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession(undefined, undefined, { set: set.id })}>
    Sign in to propose
  </button>
{:else if mayPropose($session, set.id)}
  <button type="button" class="btn is-plain" onclick={() => (choosing = true)}>New proposal</button>
{/if}
{#if choosing}
  <Chooser
    sheet
    {set}
    {docId}
    textOf={(d) => set.documents.find((x) => x.id === d)?.base.text ?? ""}
    onChoose={(seed) => {
      choosing = false;
      edit = { passages: [seed] };
    }}
    onCancel={() => (choosing = false)}
  />
{/if}
{#if edit}
  <Editor
    {set}
    open={edit}
    onClose={() => {
      edit = null;
      onClosed();
    }}
  />
{/if}
