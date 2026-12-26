<script lang="ts">
  import Icon from "../Icon.svelte";
  import type { ActivitySection } from "../../core/proposalActivity";
  import { hashFor } from "../../core/route";

  let {
    set,
    id,
    wording,
    comments,
    suggestions,
    amendments,
    onOpen,
  }: {
    set: string;
    id: string;
    wording?: number;
    comments: string;
    suggestions?: string;
    amendments: string;
    onOpen?: (section: ActivitySection) => void;
  } = $props();
  const items = $derived([
    { section: "wording", icon: "text", label: wording === undefined ? "" : `Wording changed · rev ${wording}` },
    { section: "comments", icon: "comment", label: comments },
    { section: "suggestions", icon: "pencil", label: suggestions },
    { section: "amendments", icon: "branch", label: amendments },
  ] as const);
</script>

{#if items.some((item) => item.label)}
  <div class="proposal-activity no-print">
    {#each items as item (item.section)}
      {#if item.label}
        <a
          class:wording={item.section === "wording"}
          title={item.section === "wording" || item.label.includes(" new ") ? "Since you last viewed this on this device" : undefined}
          href={hashFor({ kind: "proposal", set, id, activity: item.section })}
          onclick={(event) => {
            if (onOpen && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              onOpen(item.section);
            }
          }}
        >
          <Icon name={item.icon} />
          {item.label}
        </a>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .proposal-activity {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-1) var(--s-3);
    align-items: baseline;
    /* Clear of the view switch below: the links sat on its top edge. */
    margin-bottom: var(--s-3);
  }
  /* In a list row the line under the links is the article and the name: no gap of its own. */
  :global(.row) .proposal-activity {
    margin-bottom: 0;
  }
  .wording {
    flex: 0 0 100%;
  }
  a {
    font-size: var(--t-small);
    display: inline-flex;
    align-items: center;
    gap: var(--s-1);
  }
</style>
