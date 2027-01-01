<!-- The draggable order list that Set report order and My ranking share: ids in `order`, "" is a divider, ids in `toRatify` stay in their own part. -->
<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { moveTo, moveId } from "../../core/report";
  import Icon from "../Icon.svelte";
  import IdChip from "../IdChip.svelte";
  let {
    order = $bindable(),
    titles,
    toRatify = new Set<string>(),
    about,
  }: {
    order: string[];
    titles: Map<string, string>;
    toRatify?: Set<string>;
    /** What else a row says or offers, between its title and its arrows. */
    about?: Snippet<[string]>;
  } = $props();
  // Focus follows the moved item: the same arrow, or the other one where that arrow is now disabled.
  const move = async (e: MouseEvent, id: string, by: -1 | 1) => {
    const row = (e.currentTarget as HTMLElement).closest("li")!;
    order = moveId(order, id, by);
    await tick();
    const [up, down] = row.querySelectorAll(".moves button") as NodeListOf<HTMLButtonElement>;
    const [same, other] = by < 0 ? [up!, down!] : [down!, up!];
    (same.disabled ? other : same).focus();
  };
  // Drag and drop is the pointer path; the move buttons stay the keyboard and touch path. A drop never crosses between two parts.
  const crosses = (i: number, j: number) => toRatify.has(order[i]!) !== toRatify.has(order[j]!);
  let dragging = $state<string | null>(null);
  const drop = (to: number) => {
    if (dragging !== null && !crosses(order.indexOf(dragging), to)) order = moveTo(order, dragging, to);
    dragging = null;
  };
</script>

<ul class="order">
  {#each order as id, i (id)}
    <li
      draggable={id !== ""}
      class:dragging={dragging === id}
      ondragstart={(e) => {
        dragging = id;
        e.dataTransfer?.setData("text/plain", id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      }}
      ondragover={(e) => dragging !== null && !crosses(order.indexOf(dragging), i) && e.preventDefault()}
      ondrop={(e) => {
        e.preventDefault();
        drop(i);
      }}
      ondragend={() => (dragging = null)}
    >
      {#if id === ""}<strong>Would leave out</strong>{:else}<span class="grip" aria-hidden="true"><Icon name="grip" /></span>
        <IdChip {id} />
        <span class="title">{titles.get(id) ?? "(no longer open)"}</span>
        {#if about}<span class="about">{@render about(id)}</span>{/if}
        <span class="moves">
          <button
            type="button"
            class="btn is-plain is-icon"
            aria-label={`Move #${id} up`}
            title="Move up"
            disabled={i === 0 || crosses(i, i - 1)}
            onclick={(e) => move(e, id, -1)}
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            class="btn is-plain is-icon"
            aria-label={`Move #${id} down`}
            title="Move down"
            disabled={i === order.length - 1 || order[i + 1] === "" || crosses(i, i + 1)}
            onclick={(e) => move(e, id, 1)}
          >
            <Icon name="down" />
          </button>
        </span>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .order {
    list-style: none;
    /* Clear of "Sort by committee ranking" above it. */
    margin: var(--s-2) 0 0;
    padding: 0;
    display: grid;
    gap: var(--s-2);
  }
  .order li {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .order li.dragging {
    opacity: 0.45;
  }
  .grip {
    display: inline-flex;
    cursor: grab;
    color: var(--ink-3);
  }
  /* Ids of one and two letters: the titles still start on one edge. */
  .order li > :global(.id) {
    min-width: var(--s-7);
  }
  .title {
    flex: 1 1 auto;
    min-width: 0;
  }
  .about {
    flex: none;
  }
  /* Beside a phone's title and arrows it would leave the title a word a line. */
  @media (width < 48rem) {
    .order li:has(> .about) {
      flex-wrap: wrap;
    }
    .about {
      order: 1;
      flex-basis: 100%;
    }
    /* Words start under the title; a button has its own padding. */
    .about:has(> :global(.meta)) {
      padding-inline-start: calc(var(--s-7) + var(--s-6));
    }
    .order li:has(> .about) > .title {
      flex-basis: 0;
    }
  }
  .moves {
    display: inline-flex;
    gap: var(--s-1);
  }
</style>
