<script lang="ts">
  import { loadCommittee, type CommitteePerson } from "../../core/client";
  import { roleWords } from "../../core/members";
  import { session } from "../../core/session";
  import type { SetSnapshot } from "../../core/snapshot";

  // Who holds a role in the set (SPEC §8 People, §10): names and roles only, read for anyone with a role there; the chair first.
  let { set }: { set: SetSnapshot } = $props();
  const ORDER = ["chair", "member", "alternate", "nonvoting"];
  const rank = (role: string) => (ORDER.includes(role) ? ORDER.indexOf(role) : ORDER.length);
  const mine = $derived(!!$session?.roles[set.id] || $session?.admin === true);
  let people = $state<CommitteePerson[] | null | "loading">("loading");
  $effect(() => {
    if (!mine) return;
    let live = true;
    people = "loading";
    void loadCommittee(set.id).then((list) => {
      if (live) people = list && [...list].sort((a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name));
    });
    return () => (live = false);
  });
</script>

<main>
  <h1>People</h1>
  {#if !$session}
    <p>Sign in to see who holds a role in {set.config.name}.</p>
  {:else if !mine}
    <p>Only people with a role in {set.config.name} can see who else has one.</p>
  {:else if people === "loading"}
    <span class="skeleton is-row" role="status" aria-label="Loading"></span>
  {:else if people === null}
    <p class="notice" role="alert">Couldn’t load the people in {set.config.name}. Check your connection and try again.</p>
  {:else}
    <p>Everyone who holds a role in {set.config.name}. To change a role, ask the chair.</p>
    <table class="people">
      <thead><tr><th scope="col">Name</th><th scope="col">Role</th></tr></thead>
      <tbody>
        <!-- Names are not unique, even with the role: the index keeps two same-named members of one role apart. -->
        {#each people as p, i (`${p.name}\n${p.role}\n${i}`)}
          <tr>
            <th scope="row">{p.name}</th>
            <td>{roleWords(p.role)?.label ?? p.role}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</main>

<style>
  .people {
    width: 100%;
    max-width: var(--measure);
    border-collapse: collapse;
    font-size: var(--t-small);
  }
  .people th,
  .people td {
    text-align: left;
    padding: var(--s-3) var(--s-4) var(--s-3) 0;
    border-bottom: 1px solid var(--line);
  }
  .people thead th {
    color: var(--ink-2);
    font-weight: normal;
  }
</style>
