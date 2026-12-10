<script lang="ts">
  /** The link in a selected, read-only field: what to show when the clipboard refused it. */
  let { url, onDone }: { url: string; onDone: () => void } = $props();
  let field: HTMLInputElement | undefined = $state();
  $effect(() => {
    field?.focus();
    field?.select();
  });
</script>

<p class="meta" role="status">Couldn’t copy the link. Select it below and copy it yourself.</p>
<div class="link-field no-print">
  <input
    class="input"
    type="text"
    readonly
    aria-label="Link to copy"
    value={url}
    bind:this={field}
    onfocus={(e) => e.currentTarget.select()}
  />
  <button type="button" class="btn is-plain" onclick={onDone}>Done</button>
</div>

<style>
  .link-field {
    display: flex;
    gap: var(--s-2);
    align-items: center;
  }
  .link-field .input {
    flex: 1;
    min-width: 0;
  }
</style>
