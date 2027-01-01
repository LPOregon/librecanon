<script lang="ts">
  // The adopted provisions that cite what a proposal changes, folded (SPEC §9 In this proposal): whether one is affected is for the reader.
  import { tick } from "svelte";
  import { citingWords, type CitedAt } from "../../core/citations";
  import { placeOf } from "../../core/compute";
  import type { SetSnapshot } from "../../core/snapshot";

  let {
    set,
    rows,
    docs,
    of = "",
    href,
    onAdd,
    opens = () => true,
    disabled = false,
    id,
    onClose,
  }: {
    set: SetSnapshot;
    rows: CitedAt[];
    /** The documents changed: a row in another one names it. */
    docs: string[];
    /** The changed place, where a screen shows a line for each of several. */
    of?: string;
    href?: (row: CitedAt) => string;
    onAdd?: (row: CitedAt) => void;
    /** Whether `onAdd` has a passage to open for this row. */
    opens?: (row: CitedAt) => boolean;
    disabled?: boolean;
    id?: string;
    /** Given where the list was asked for by name (a heading's menu on Text): it opens open and can be put away. */
    onClose?: () => void;
  } = $props();

  const FIRST = 20;
  const uid = $props.id();
  let all = $state(false);
  let list: HTMLUListElement | undefined = $state();
  /** The button goes with the click: the keyboard goes on from the first row it brought. */
  const showAll = async () => {
    all = true;
    await tick();
    const row = list?.children[FIRST] as HTMLElement | undefined;
    (row?.querySelector<HTMLElement>("a, button:enabled") ?? row)?.focus();
  };
  const place = (row: CitedAt) =>
    placeOf(
      set,
      row.doc,
      row.line,
      docs.some((d) => d !== row.doc),
    );
  const count = $derived(`ited in ${rows.length} other ${rows.length === 1 ? "place" : "places"}`);
</script>

{#if rows.length}
  <details {id} class="cited no-print" open={!!onClose}>
    <summary>{of ? `${of}: c` : "C"}{count}</summary>
    <ul bind:this={list}>
      {#each all ? rows : rows.slice(0, FIRST) as row (`${row.doc}:${row.line}`)}
        {@const at = place(row)}
        {@const words = `${uid}-${row.doc}-${row.line}`}
        <li tabindex="-1">
          {#if href}<a href={href(row)}>{at}</a>{:else}<span class="label">{at}</span>{/if}
          <span id={words}>{citingWords(set, row)}</span>
          {#if onAdd && opens(row)}
            <button
              type="button"
              class="btn is-plain"
              aria-label={`Add another change: ${at}`}
              aria-describedby={words}
              {disabled}
              onclick={() => onAdd(row)}
            >
              Add another change
            </button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if rows.length > FIRST && !all}
      <button type="button" class="btn is-plain" onclick={showAll}>Show all {rows.length}</button>
    {/if}
    {#if onClose}<button type="button" class="btn is-plain" onclick={onClose}>Close</button>{/if}
  </details>
{/if}
