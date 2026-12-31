<script lang="ts">
  // Replace throughout (SPEC §9 Coordinated changes): the words to find, the words to put in their place, and every place they stand,
  // each ticked. With nothing to put there the places are only found, and each opens its passage. Nothing here is stored.
  import { onMount, tick } from "svelte";
  import { fillProblem } from "../../core/edit/passage";
  import { hitContext } from "../../core/edit/split";
  import { carriedUnticks, inPlace, type Query, type ThroughoutRow } from "../../core/edit/throughout";
  import { plainLine } from "../../core/outline";
  import { pastePlain } from "../pastePlain";
  import { visible } from "../stripHidden";

  let {
    id,
    search,
    titleOf,
    manyDocs,
    busy,
    onReplace,
    onOpen,
    onCancel,
  }: {
    id: string;
    search: (query: Query) => ThroughoutRow[];
    titleOf: (doc: string) => string;
    /** The set has more than one document, so each row says which it is in. */
    manyDocs: boolean;
    busy: boolean;
    /** False, with nothing changed, when what was searched reads differently now. */
    onReplace: (query: Query, found: readonly ThroughoutRow[], ticked: ReadonlySet<string>) => boolean;
    onOpen: (row: ThroughoutRow) => void;
    onCancel: () => void;
  } = $props();

  let find = $state("");
  let to = $state("");
  let anyCase = $state(false);
  /** The search the list is of: null before Find, and again once a field changes. */
  let asked = $state.raw<Query | null>(null);
  let found = $state.raw<ThroughoutRow[]>([]);
  /** Kept when the list is read again, so a place unticked stays unticked. */
  let unticked = $state.raw<ReadonlySet<string>>(new Set());
  let reread = $state(false);
  /** Only finding: the list follows the draft, since nothing is replaced from it. */
  const finding = $derived(!!asked && !asked.to.trim());
  const rows = $derived(asked ? (finding ? search(asked) : found) : []);
  const ticked = $derived(new Set(rows.filter((r) => !r.why && !unticked.has(r.id)).map((r) => r.id)));
  const problem = $derived(fillProblem(to));
  const places = (n: number): string => `${n} ${n === 1 ? "place" : "places"}`;
  /** Rows side by side under one heading. */
  const groups = $derived.by(() => {
    const out: Array<{ doc: string; under: string; rows: ThroughoutRow[] }> = [];
    for (const row of rows) {
      const last = out.at(-1);
      if (last?.doc === row.doc && last.under === row.under) last.rows.push(row);
      else out.push({ doc: row.doc, under: row.under, rows: [row] });
    }
    return out;
  });

  let box: HTMLInputElement | undefined = $state();
  onMount(() => box?.focus());

  function changed() {
    asked = null;
    found = [];
    unticked = new Set();
    reread = false;
  }
  function read(query: Query) {
    const next = search(query);
    unticked = carriedUnticks(found, unticked, next);
    found = next;
  }
  function run() {
    if (!find.trim() || problem) return;
    asked = { find, to, anyCase };
    read(asked);
    reread = false;
  }
  function onEnter(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    run();
  }
  function tickRow(rowId: string, on: boolean) {
    const next = new Set(unticked);
    if (on) next.delete(rowId);
    else next.add(rowId);
    unticked = next;
  }
  async function replace() {
    if (!asked || onReplace(asked, found, ticked)) return;
    read(asked);
    // Cleared first, so a second time round is announced too.
    reread = false;
    await tick();
    reread = true;
    // With nothing left the button is gone.
    if (!found.length) box?.focus();
  }
</script>

<!-- A heading is shown without its marks, so the hit moves along by their length. -->
{#snippet words(row: ThroughoutRow, will?: string)}
  {@const plain = plainLine(row.text)}
  {@const marker = row.text.length - plain.length}
  {@const text = row.at < marker ? row.text : plain}
  {@const at = row.at < marker ? row.at : row.at - marker}
  {@const { lead, tail } = hitContext(text, at, row.length)}
  {lead > 0 ? "…" : ""}{text.slice(lead, at)}{#if will === undefined}<mark>{text.slice(at, at + row.length)}</mark>{:else}<del>
      {text.slice(at, at + row.length)}
    </del>{" "}<ins>{will}</ins>{/if}{text.slice(at + row.length, tail)}{tail < text.length ? "…" : ""}
{/snippet}

<div class="editor-card" {id} role="group" aria-label="Replace throughout">
  <label class="field">
    Find<input
      bind:this={box}
      maxlength="200"
      value={find}
      onpaste={(e) => pastePlain(e, true)}
      oninput={(e) => {
        find = visible(e.currentTarget);
        changed();
      }}
      onkeydown={onEnter}
    />
  </label>
  <label class="field">
    Replace with<input
      maxlength="200"
      value={to}
      aria-invalid={problem ? true : undefined}
      aria-describedby={problem ? `${id}-problem` : undefined}
      title="Leave it empty to only find."
      onpaste={(e) => pastePlain(e, true)}
      oninput={(e) => {
        to = visible(e.currentTarget);
        changed();
      }}
      onkeydown={onEnter}
    />
  </label>
  {#if problem}<span class="help is-state" id={`${id}-problem`}>{problem}</span>{/if}
  <label class="tick-row">
    <input
      class="check"
      type="checkbox"
      checked={anyCase}
      onchange={(e) => {
        anyCase = e.currentTarget.checked;
        changed();
      }}
    />
    Ignore capitals
  </label>
  <div class="editor-actions">
    <button type="button" class="btn" disabled={!find.trim() || !!problem} onclick={run}>Find</button>
    <button type="button" class="btn is-plain" onclick={onCancel}>Cancel</button>
  </div>
  <!-- There from the start, so that what comes into it is announced. -->
  <div role="status">
    {#if asked}<p class="help is-state">{rows.length ? `${places(rows.length)} found.` : "No places found."}</p>{/if}
    {#if reread}<p class="help is-state">
        The wording changed since this list was made. It has been read again: check it, then replace.
      </p>{/if}
  </div>
  {#if rows.length}
    <div class="editor-preview-pane editor-found">
      {#each groups as group, g (group.rows[0]!.id)}
        {#if manyDocs && groups[g - 1]?.doc !== group.doc}<p class="label editor-doc">{titleOf(group.doc)}</p>{/if}
        <fieldset>
          <legend class="help is-state">{group.under || titleOf(group.doc)}</legend>
          {#each group.rows as row (row.id)}
            {#if !finding}
              <label class="tick-row">
                <input
                  class="check"
                  type="checkbox"
                  checked={ticked.has(row.id)}
                  disabled={!!row.why || busy}
                  onchange={(e) => tickRow(row.id, e.currentTarget.checked)}
                />
                <span>
                  {@render words(row, row.why || !asked ? undefined : inPlace(row, asked))}{#if row.why}<span
                      class="help is-state editor-why"
                    >
                      {row.why}
                    </span>{/if}
                </span>
              </label>
            {:else}
              {#if row.box || row.open}
                <button type="button" class="btn is-plain is-wrap" disabled={busy} onclick={() => onOpen(row)}>
                  <span>{@render words(row)}</span>
                </button>
              {:else}
                <span>{@render words(row)}</span>
              {/if}
              {#if row.why}<span class="help is-state">{row.why}</span>{/if}
            {/if}
          {/each}
        </fieldset>
      {/each}
    </div>
    {#if !finding}
      <div class="editor-actions">
        <button type="button" class="btn" disabled={busy || !ticked.size} onclick={() => void replace()}>
          Replace {places(ticked.size)}
        </button>
      </div>
    {/if}
  {/if}
</div>
