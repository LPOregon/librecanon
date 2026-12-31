<script lang="ts">
  // The "Make a blank" card (SPEC §9): what is being chosen and the options to choose between. It owns the draft and its refusal;
  // the editor owns where the blank goes, and inserts it when this hands over one that passed `checkBlank`.
  import { tick, untrack } from "svelte";
  import { checkBlank } from "../../core/edit/passage";

  let {
    id,
    options: seed,
    onInsert,
    onCancel,
  }: {
    /** Prefix of this card's label field id, so the editor can focus it. */
    id: string;
    /** The options the card opens with: the selected wording, then an empty one. */
    options: string[];
    onInsert: (blank: { label: string; options: string[] }) => void;
    onCancel: () => void;
  } = $props();

  let label = $state("");
  let options = $state(untrack(() => [...seed]));
  let error = $state("");

  const insert = () => {
    const checked = checkBlank({ label, options });
    if ("error" in checked) error = checked.error;
    else onInsert(checked);
  };
</script>

<div class="editor-card" role="group" aria-label="Make a blank">
  <label class="field" for={`${id}-card-label`}>
    What is being chosen?
    <input id={`${id}-card-label`} bind:value={label} placeholder="For example, the fee" />
  </label>
  <fieldset class="field">
    <legend>Options to choose between</legend>
    {#each options as _, i (i)}
      <span class="editor-actions">
        <input id={`${id}-card-option-${i}`} aria-label={`Option ${i + 1}`} bind:value={options[i]} />
        {#if options.length > 1}<button class="btn is-plain" type="button" onclick={() => (options = options.filter((_, j) => j !== i))}>
            Remove option {i + 1}
          </button>{/if}
      </span>
    {/each}
    <span class="editor-actions">
      <button
        class="btn is-plain"
        type="button"
        onclick={() => {
          options.push("");
          void tick().then(() => document.getElementById(`${id}-card-option-${options.length - 1}`)?.focus());
        }}
      >
        Add an option
      </button>
    </span>
  </fieldset>
  {#if error}<p class="help is-state" role="alert">{error}</p>{/if}
  <div class="editor-actions">
    <button class="btn" type="button" onclick={insert}>Insert blank</button>
    <button class="btn is-plain" type="button" onclick={onCancel}>Cancel</button>
  </div>
</div>
