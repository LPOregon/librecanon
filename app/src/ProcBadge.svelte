<script lang="ts">
  let { label, detail, warn = false }: { label: string; detail?: string; warn?: boolean } = $props();
</script>

{#if label}
  <span class={warn ? "chip is-warn" : "chip"} title={detail ?? label}>{label}</span>
{/if}
