<script lang="ts">
  import { loadCommittee } from "../core/client";
  import { ruleFor } from "../core/minority";
  import { route, snapshot } from "../core/state";
  import Markdown from "./Markdown.svelte";

  let { pages, set }: { pages: string[]; set: string | null } = $props();
  const chairs = $derived(set ? loadCommittee(set).then((list) => (list ?? []).filter((p) => p.role === "chair").map((p) => p.name)) : []);
  // A page's {minority-signers} is the rule of the set being read, never a number written into the page.
  const signers = $derived.by(() => {
    const r = $route;
    const read = "set" in r ? $snapshot?.sets.find((s) => s.id === r.set) : undefined;
    if (!$snapshot || !read) return "as many signers as the committee’s rules set";
    const n = ruleFor($snapshot, read).minSigners;
    return `${n} ${n === 1 ? "signer" : "signers"}`;
  });
</script>

<!-- Under the sheet's own h2, each page's title is an h3. -->
{#each pages as text, i (i)}<Markdown text={text.replaceAll("{minority-signers}", signers)} minHeading={3} />{/each}
{#await chairs then names}
  {#if names.length > 0}
    <p>
      To change your role or ask about this committee, ask the chair: {names.join(" and ")}. Everyone with a role here is listed under
      <strong>People</strong> in the account menu.
    </p>
  {/if}
{/await}
