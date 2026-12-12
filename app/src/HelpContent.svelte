<script lang="ts">
  import { loadCommittee } from "../core/client";
  import Markdown from "./Markdown.svelte";

  let { pages, set }: { pages: string[]; set: string | null } = $props();
  const chairs = $derived(set ? loadCommittee(set).then((list) => (list ?? []).filter((p) => p.role === "chair").map((p) => p.name)) : []);
</script>

<!-- Under the sheet's own h2, each page's title is an h3. -->
{#each pages as text, i (i)}<Markdown {text} minHeading={3} />{/each}
{#await chairs then names}
  {#if names.length > 0}
    <p>
      To change your role or ask about this committee, ask the chair: {names.join(" and ")}. Everyone with a role here is listed under
      <strong>People</strong> in the account menu.
    </p>
  {/if}
{/await}
