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
    reading = false,
    beforeClose,
  }: {
    open?: boolean;
    title: string;
    children: Snippet;
    footer?: Snippet;
    /** Buttons in the header before Close (the editor's Help). */ actions?: Snippet;
    wide?: boolean;
    /** Opened to be read: focus starts on the body, so the keys scroll it at once. */ reading?: boolean;
    /** Asked before Escape or Close dismisses the sheet; false keeps it open. */ beforeClose?: () => boolean;
  } = $props();

  const uid = $props.id();
  let dlg: HTMLDialogElement | undefined = $state();
  let body: HTMLDivElement | undefined = $state();

  function syncClosed(event: Event & { currentTarget: HTMLDialogElement }) {
    // A queued close event can arrive after the dialog has opened again.
    if (!event.currentTarget.open) open = false;
  }

  /** A sheet's focus starts in its head: the keys that scroll move its body from there, and from its foot, too. */
  function scrollBody(event: KeyboardEvent) {
    const target = event.target as Element;
    // Another sheet can stand in this one's head (the editor's Help): its keys are its own.
    if (!body || event.defaultPrevented || body.contains(target) || target.closest("dialog") !== dlg) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const page = body.clientHeight * 0.9;
    const all = body.scrollHeight;
    const by = { ArrowDown: 40, ArrowUp: -40, PageDown: page, PageUp: -page, Home: -all, End: all }[event.key];
    if (by === undefined || all <= body.clientHeight) return;
    event.preventDefault();
    body.scrollBy({ top: by });
  }

  // Native modal dialog: Esc closes it and focus returns to the opener without any code here.
  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
      if (reading) body?.focus();
    } else if (!open && dlg.open) dlg.close();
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
  onkeydown={scrollBody}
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
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (-1 only: focus on open, not a tab stop) -->
  <div
    class="body"
    bind:this={body}
    tabindex={reading ? -1 : undefined}
    role={reading ? "region" : undefined}
    aria-labelledby={reading ? `${uid}-title` : undefined}
  >
    {#if open}{@render children()}{/if}
  </div>
  {#if footer && open}
    <footer>{@render footer()}</footer>
  {/if}
</dialog>
