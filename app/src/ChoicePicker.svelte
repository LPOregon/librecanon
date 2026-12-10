<script module lang="ts">
  export const SEARCHABLE_LIST_SIZE = 10;

  type Choice<T> = { value: T; label: string; detail?: string; pinned?: boolean };
  type Group<T> = { key: number; label: string; options: Choice<T>[] };
</script>

<script lang="ts" generics="T extends string | number">
  import Icon from "./Icon.svelte";
  import Sheet from "./Sheet.svelte";

  let {
    label,
    searchLabel,
    value,
    options,
    groups = [],
    placeholder = "Choose an option",
    onChoose,
    nativeForShortList = false,
    compact = false,
  }: {
    label: string;
    searchLabel: string;
    value: T | null | undefined;
    options: Choice<T>[];
    groups?: Group<T>[];
    placeholder?: string;
    onChoose: (value: T) => void;
    nativeForShortList?: boolean;
    compact?: boolean;
  } = $props();

  let open = $state(false);
  let query = $state("");
  let pinnedList = $state<HTMLUListElement>();
  let results = $state<HTMLDivElement>();

  const terms = $derived(query.toLowerCase().trim().split(/\s+/).filter(Boolean));
  const activeGroup = $derived(groups.find((group) => group.options.some((choice) => choice.value === value)));
  const active = $derived((activeGroup?.options ?? options).find((choice) => choice.value === value));
  const context = (choice: Choice<T>, group?: string) => (group === choice.label ? undefined : group);
  const current = $derived(active ? [active.label, context(active, activeGroup?.label)].filter(Boolean).join(" · ") : placeholder);

  const isPinned = (choice: Choice<T>) => choice.pinned || choice.value === value;
  const matches = (choice: Choice<T>, group = "") => {
    const text = `${choice.label} ${group} ${choice.detail ?? ""}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  };
  const pinned = $derived([...options.filter(isPinned), ...(activeGroup && active ? [active] : [])]);
  const matchingOptions = $derived(options.filter((choice) => !isPinned(choice) && matches(choice)));
  const matchingGroups = $derived(
    groups
      .map((group) => ({ ...group, options: group.options.filter((choice) => !isPinned(choice) && matches(choice, group.label)) }))
      .filter((group) => group.options.length > 0),
  );

  function searchKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    // Some browsers clear a search field on Escape before the dialog sees it.
    if (event.key === "Escape") {
      event.preventDefault();
      open = false;
      return;
    }
    if (event.key !== "ArrowDown") return;
    const result =
      results?.querySelector<HTMLElement>(terms.length ? "button" : "button, summary") ??
      pinnedList?.querySelector<HTMLElement>("button[data-match]");
    if (!result) return;
    event.preventDefault();
    if (terms.length) {
      const group = result.closest("details");
      if (group) group.open = true;
    }
    result.focus();
  }

  function choose(choice: Choice<T>) {
    open = false;
    if (choice.value !== value) onChoose(choice.value);
  }
</script>

{#snippet result(choice: Choice<T>, group?: string)}
  <li>
    <button
      class="btn is-plain choice"
      type="button"
      aria-current={choice.value === value || undefined}
      data-match={isPinned(choice) && matches(choice, group) ? "" : undefined}
      onclick={() => choose(choice)}
    >
      <span>{choice.label}</span>
      {#if choice.detail || context(choice, group)}<small>{choice.detail ?? context(choice, group)}</small>{/if}
    </button>
  </li>
{/snippet}

{#if nativeForShortList && options.length <= SEARCHABLE_LIST_SIZE}
  <label class="field">
    {label}
    <select
      aria-label={label}
      value={value ?? ""}
      onchange={(event) => {
        const choice = options[event.currentTarget.selectedIndex - (active ? 0 : 1)];
        if (choice) choose(choice);
      }}
    >
      {#if !active}<option value="" disabled selected>{placeholder}</option>{/if}
      {#each options as choice (choice.value)}<option value={choice.value}>{choice.label}</option>{/each}
    </select>
  </label>
{:else}
  <div class:field={!compact} class:compact class="picker">
    {#if !compact}<span>{label}</span>{/if}
    <button
      class="btn trigger"
      type="button"
      aria-label={`${label} ${current}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onclick={(event) => {
        event.currentTarget.focus();
        open = true;
      }}
    >
      <span>{current}</span><Icon name="down" />
    </button>
  </div>
  <Sheet bind:open title={label}>
    <label class="field">
      {searchLabel}
      <!-- svelte-ignore a11y_autofocus: opening this dialog is a request to find a choice. -->
      <input type="search" maxlength="200" autofocus bind:value={query} onkeydown={searchKey} />
    </label>
    {#if pinned.length}
      <ul class="pinned" bind:this={pinnedList}>
        {#each pinned as choice (choice.value)}
          {@render result(choice, choice.value === value ? activeGroup?.label : undefined)}
        {/each}
      </ul>
    {/if}
    {#if !matchingOptions.length && !matchingGroups.length && !pinned.some( (choice) => matches(choice, choice.value === value ? activeGroup?.label : undefined) )}
      <p role="status">No matches.</p>
    {/if}
    <div class="results" bind:this={results}>
      {#if matchingOptions.length}
        <ul>
          {#each matchingOptions as choice (choice.value)}{@render result(choice)}{/each}
        </ul>
      {/if}
      {#each matchingGroups as group (group.key)}
        <details open={terms.length > 0}>
          <summary>{group.label}</summary>
          <ul>
            {#each group.options as choice (choice.value)}{@render result(choice)}{/each}
          </ul>
        </details>
      {/each}
    </div>
  </Sheet>
{/if}

<style>
  .picker {
    min-width: 0;
    max-width: 100%;
  }
  .trigger {
    max-width: min(100%, 22rem);
    justify-content: space-between;
  }
  .compact .trigger {
    width: 100%;
  }
  .trigger span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .pinned {
    margin-top: var(--s-2);
  }
  .results {
    max-height: 45dvh;
    overflow-y: auto;
    padding: var(--s-1);
  }
  .results:empty {
    display: none;
  }
  .choice {
    display: grid;
    gap: var(--s-1);
    justify-content: stretch;
    width: 100%;
    padding-block: var(--s-2);
    text-align: start;
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: 1.4;
  }
  .choice[aria-current="true"] {
    background: var(--surface);
  }
  .choice small {
    color: var(--ink-2);
  }
  summary {
    cursor: pointer;
    padding: var(--s-2);
    overflow-wrap: anywhere;
  }
  details > ul {
    padding-inline-start: var(--s-3);
  }
</style>
