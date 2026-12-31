<script lang="ts">
  // The one line a proposal depends on (SPEC §9): the editor's, and each separate proposal's.
  import { oneLine } from "../../core/edit/inline";

  let {
    value,
    readonly,
    onInput,
    id,
    problem,
  }: { value: string; readonly: boolean; onInput: (value: string) => void; id?: string; problem?: string | undefined } = $props();
</script>

<label class="field">
  Depends on (optional)<input
    {id}
    maxlength="200"
    placeholder="Only if #9 passes"
    aria-invalid={problem ? true : undefined}
    {readonly}
    {value}
    oninput={(e) => onInput(oneLine(e.currentTarget.value))}
  />
  {#if problem}<span class="help is-state">{problem}</span>{/if}
</label>
