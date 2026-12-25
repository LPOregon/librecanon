<script lang="ts">
  import { onMount } from "svelte";
  import { pastedWording } from "../core/edit/paste";

  let {
    text,
    caption,
    caret,
    readonly,
    onInput,
  }: { text: string; caption: string; caret: [number, number]; readonly: boolean; onInput: (text: string) => void } = $props();

  let area: HTMLTextAreaElement;
  onMount(() => {
    area.focus();
    area.setSelectionRange(...caret);
  });

  function paste(event: ClipboardEvent) {
    const raw = event.clipboardData?.getData("text/plain");
    // Read-only refuses the paste by itself; setRangeText below would not.
    if (raw === undefined || area.readOnly) return;
    event.preventDefault();
    const clean = pastedWording(raw);
    // execCommand keeps the browser's undo; setRangeText is for where it refuses.
    if (document.execCommand("insertText", false, clean)) return;
    area.setRangeText(clean, area.selectionStart, area.selectionEnd, "end");
    onInput(area.value);
  }
</script>

<p class="meta">{caption}</p>
<div class="field change-field">
  <textarea
    bind:this={area}
    class="is-rule"
    aria-label="Wording of this paragraph"
    rows="3"
    value={text}
    {readonly}
    oninput={(e) => onInput(e.currentTarget.value)}
    onpaste={paste}></textarea>
</div>
