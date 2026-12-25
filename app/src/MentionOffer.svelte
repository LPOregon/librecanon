<script lang="ts">
  // The names offered under a comment field while the person types `@` and the start of one (SPEC §9).
  import { tick } from "svelte";
  import { mentionQuery, pickMention, type Person } from "../core/mentions";

  let {
    field,
    people,
    readonly = false,
    onPick,
  }: {
    field: HTMLTextAreaElement | undefined;
    /** Whom to offer by name; the chair is always offered as `@chair`. */
    people: readonly Person[];
    readonly?: boolean;
    onPick: (text: string) => void;
  } = $props();

  const SHOWN = 6;
  let at = $state<{ from: number; query: string } | null>(null);
  /** Where the `@` stands that Escape put away. */
  let dismissed = $state<number | null>(null);

  $effect(() => {
    const el = field;
    if (!el) return;
    const read = () => {
      at = el.selectionStart === el.selectionEnd ? mentionQuery(el.value, el.selectionStart) : null;
      if (at?.from !== dismissed) dismissed = null;
    };
    const reads = ["input", "keyup", "click"] as const;
    for (const name of reads) el.addEventListener(name, read);
    el.addEventListener("keydown", keydown);
    return () => {
      for (const name of reads) el.removeEventListener(name, read);
      el.removeEventListener("keydown", keydown);
    };
  });

  function keydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !names.length) return;
    event.preventDefault();
    event.stopPropagation();
    dismissed = at!.from;
    // From a name's button, which is about to go.
    field?.focus();
  }

  const names = $derived.by(() => {
    if (!at || at.from === dismissed || readonly) return [];
    const typed = at.query.toLowerCase();
    const starts = (name: string) => {
      const lower = name.toLowerCase();
      return lower.startsWith(typed) || lower.split(/\s+/).some((word) => word.startsWith(typed));
    };
    return [...new Set(["chair", ...people.map((p) => p.name)])].filter(starts).slice(0, SHOWN);
  });

  async function pick(name: string) {
    if (!field || !at) return;
    const next = pickMention(field.value, at, name);
    at = null;
    onPick(next.text);
    await tick();
    field.focus();
    field.setSelectionRange(next.caret, next.caret);
  }
</script>

<!-- Always here, so that a screen reader hears it change. -->
<span class="visually-hidden" aria-live="polite">{names.length ? "Names offered below." : ""}</span>
{#if names.length}
  <div class="toolbar" role="group" aria-label="Name someone">
    <span class="meta">Name someone:</span>
    {#each names as name (name)}
      <button
        type="button"
        class="btn is-plain"
        aria-label={`Mention ${name === "chair" ? "the chair" : name}`}
        onkeydown={keydown}
        onclick={() => void pick(name)}
      >
        @{name}
      </button>
    {/each}
  </div>
{/if}
