<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let {
    open = $bindable(false),
    title,
    children,
    footer,
    actions,
    wide = false,
    beforeClose,
  }: {
    open?: boolean;
    title: string;
    children: Snippet;
    footer?: Snippet;
    /** Buttons in the header before Close (the editor's Help). */ actions?: Snippet;
    wide?: boolean;
    /** Asked before Escape or Close dismisses the sheet; false keeps it open. */ beforeClose?: () => boolean;
  } = $props();

  const uid = $props.id();
  let dlg: HTMLDialogElement | undefined = $state();

  function syncClosed(event: Event & { currentTarget: HTMLDialogElement }) {
    // A queued close event can arrive after the dialog has opened again.
    if (!event.currentTarget.open) open = false;
  }

  // Native modal dialog: Esc closes it and focus returns to the opener without any code here.
  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  });
</script>

<dialog
  class:is-wide={wide}
  class="sheet"
  bind:this={dlg}
  aria-labelledby={`${uid}-title`}
  oncancel={(e) => {
    if (beforeClose && !beforeClose()) e.preventDefault();
  }}
  onclose={syncClosed}
>
  <header>
    <h2 id={`${uid}-title`}>{title}</h2>
    {@render actions?.()}
    <button
      type="button"
      class="btn is-plain is-icon"
      aria-label="Close"
      onclick={() => {
        if (!beforeClose || beforeClose()) open = false;
      }}
    >
      <Icon name="close" />
    </button>
  </header>
  <div class="body">
    {#if open}{@render children()}{/if}
  </div>
  {#if footer && open}
    <footer>{@render footer()}</footer>
  {/if}
</dialog>
