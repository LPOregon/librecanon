<script lang="ts">
  let { label, detail }: { label: string; detail?: string } = $props();
</script>

{#if label}
  <span class="proc-badge" title={detail}>{label}</span>
{/if}
