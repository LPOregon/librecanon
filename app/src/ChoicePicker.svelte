<script module lang="ts">
  const SEARCHABLE_LIST_SIZE = 10;

  type Choice<T> = { value: T; label: string; detail?: string; pinned?: boolean };
  type Group<T> = { key: number; label: string; options: Choice<T>[] };
</script>

<script lang="ts" generics="T extends string | number">
  import type { Snippet } from "svelte";
  import type { HTMLButtonAttributes } from "svelte/elements";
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
    attrs,
    children,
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
    /** For the button that opens the list (an id, a refusal's mark); not for a native list. */
    attrs?: HTMLButtonAttributes;
    /** Stands under that button, inside the field (a refusal's reason); not for a native list. */
    children?: Snippet;
  } = $props();

  let open = $state(false);
  let query = $state("");
  /** Something was typed since it opened: the last search is still there when it opens again, and must not hide "All articles". */
  let typed = $state(false);
  let pinnedList = $state<HTMLUListElement>();
  let results = $state<HTMLDivElement>();

  const terms = $derived(query.toLowerCase().trim().split(/\s+/).filter(Boolean));
  const activeGroup = $derived(groups.find((group) => group.options.some((choice) => choice.value === value)));
  const active = $derived((activeGroup?.options ?? options).find((choice) => choice.value === value));
  const context = (choice: Choice<T>, group?: string) => (group === choice.label ? undefined : group);
  const named = (choice: Choice<T>, group?: string) => [choice.label, context(choice, group)].filter(Boolean).join(" · ");
  const current = $derived(active ? named(active, activeGroup?.label) : placeholder);

  const isPinned = (choice: Choice<T>) => choice.pinned || choice.value === value;
  const matches = (choice: Choice<T>, group = "") => {
    const text = `${choice.label} ${group} ${choice.detail ?? ""}`.toLowerCase();
    return terms.every((term) => text.includes(term));
  };
  // A pinned choice stands outside its group: only the current one has a group's name to be found by.
  const groupOf = (choice: Choice<T>) => (choice.value === value ? activeGroup?.label : undefined);
  const pinned = $derived([...options.filter(isPinned), ...(activeGroup && active ? [active] : [])]);
  const matchingOptions = $derived(options.filter((choice) => !isPinned(choice) && matches(choice)));
  const matchingGroups = $derived(
    groups
      .map((group) => ({ ...group, options: group.options.filter((choice) => !isPinned(choice) && matches(choice, group.label)) }))
      .filter((group) => group.options.length > 0),
  );

  const nothing = $derived(!matchingOptions.length && !matchingGroups.length && !pinned.some((choice) => matches(choice, groupOf(choice))));
  // While a name is typed the first match is marked and Enter takes it: a plank before the two ends of the document.
  const first = $derived(
    terms.length
      ? (matchingOptions[0] ?? matchingGroups[0]?.options[0] ?? pinned.find((choice) => matches(choice, groupOf(choice))))
      : undefined,
  );
  // The mark is only seen: this says it, for a screen reader.
  const firstName = $derived(first ? named(first, matchingGroups.find((g) => g.options.includes(first))?.label ?? groupOf(first)) : "");
  // A long list keeps its height while it is typed in, so the centred window does not move. Pinned choices are not in the box.
  const long = $derived(
    [options, ...groups.map((group) => group.options)].flat().filter((choice) => !isPinned(choice)).length > SEARCHABLE_LIST_SIZE,
  );

  function searchKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (first) choose(first);
      return;
    }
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
  <!-- A fixed entry the search does not name is not listed, but keeps its room, so the window does not move. -->
  <li class:is-gone={typed && isPinned(choice) && !matches(choice, group)}>
    <button
      class="btn is-plain choice"
      class:is-first={choice.value === first?.value}
      type="button"
      aria-current={choice.value === value || undefined}
      data-match={isPinned(choice) && matches(choice, group) ? "" : undefined}
      onclick={() => choose(choice)}
    >
      <span>
        {choice.label}{#if choice.label === group}{" "}<small>(its own heading)</small>{/if}
      </span>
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
      {...attrs}
      class="btn trigger"
      type="button"
      aria-label={`${label} ${current}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onclick={(event) => {
        event.currentTarget.focus();
        typed = false;
        open = true;
      }}
    >
      <span>{current}</span><Icon name="down" />
    </button>
    {@render children?.()}
  </div>
  <Sheet bind:open title={label}>
    <label class="field">
      {searchLabel}
      <!-- svelte-ignore a11y_autofocus: opening this dialog is a request to find a choice. -->
      <input type="search" maxlength="200" autofocus bind:value={query} oninput={() => (typed = true)} onkeydown={searchKey} />
    </label>
    <!-- With nothing found, the fixed entries ("All articles") go too: beside "No matches." they read as what was found. Their room stays, so the window keeps its height. -->
    {#if pinned.length}
      <ul class="pinned" class:is-gone={nothing} bind:this={pinnedList}>
        {#each pinned as choice (choice.value)}
          {@render result(choice, groupOf(choice))}
        {/each}
      </ul>
    {/if}
    <p class="visually-hidden" role="status">{firstName}</p>
    <div class="results" class:is-long={long} bind:this={results}>
      {#if nothing}
        <p role="status">No matches.</p>
      {/if}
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
    width: 100%;
    height: auto;
    justify-content: space-between;
    text-align: start;
    white-space: normal;
  }
  .trigger span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .is-gone {
    visibility: hidden;
  }
  .pinned {
    margin-top: var(--s-2);
  }
  .results {
    max-height: 45dvh;
    overflow-y: auto;
    padding: var(--s-1);
  }
  .results.is-long {
    height: 45dvh;
  }
  .results:empty:not(.is-long) {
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
  .choice.is-first {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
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
