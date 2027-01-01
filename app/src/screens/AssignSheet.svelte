<script lang="ts">
  // The chair gives an open proposal that no one on the committee is the author of to a member (SPEC §5).
  import { loadRoster, refusalText, type Person, type WriteRequest } from "../../core/client";
  import { today } from "../../core/format";
  import type { SetSnapshot, SnapProposal } from "../../core/snapshot";
  import ChoicePicker from "../ChoicePicker.svelte";
  import Sheet from "../Sheet.svelte";

  let {
    set,
    proposal,
    act,
    busy,
    blocked,
  }: {
    set: SetSnapshot;
    proposal: SnapProposal;
    act: (label: string, request: WriteRequest) => Promise<boolean>;
    busy: boolean;
    blocked: boolean;
  } = $props();

  let shown = $state(false);
  let people = $state.raw<Person[]>([]);
  let to = $state<number | null>(null);
  let problem = $state<string | null>(null);
  let reading = $state(false);
  let opened = 0; // a list read for an earlier opening is dropped
  // The proposal the sheet was opened on: it closes when the page moves to another.
  let number = $state(0);
  $effect(() => {
    if (shown && number !== proposal.number) shown = false;
  });

  export const isOpen = () => shown;
  export const open = async () => {
    number = proposal.number;
    to = null;
    people = [];
    problem = null;
    shown = reading = true;
    const mine = ++opened;
    const got = await loadRoster(set.id);
    if (mine !== opened) return;
    reading = false;
    if (got.ok) people = got.people.filter((x) => x.role === "member" || x.role === "chair");
    else problem = got.refusal ? refusalText(got.refusal) : "The committee's list could not be read.";
  };

  const assign = () => {
    const person = people.find((x) => x.id === to);
    if (!person || number !== proposal.number) return;
    shown = false;
    void act(`Assigned to ${person.name}.`, (post) =>
      post(`/api/proposal/${number}/assign`, { set: set.id, to: person.id, date: today() }),
    );
  };
</script>

<Sheet bind:open={shown} title={`Assign #${proposal.id}`} {footer}>
  {#if problem}<p class="notice" role="alert">{problem}</p>{/if}
  <p>
    The person you choose becomes its author and can edit or withdraw it. Its wording and discussion stay as they are, and the first
    author’s name stays in its history.
  </p>
  {#if reading}<p class="meta" role="status">Reading the committee’s list…</p>{/if}
  <div class="fields">
    <ChoicePicker
      label="New author"
      searchLabel="Find a member"
      placeholder="Choose a member"
      value={to}
      options={people.map((x) => ({ value: x.id, label: x.name }))}
      onChoose={(id) => (to = id)}
    />
  </div>
</Sheet>
{#snippet footer()}
  <button type="button" class="btn is-plain" onclick={() => (shown = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || blocked || to === null} onclick={assign}>Assign</button>
{/snippet}
