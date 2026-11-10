<script lang="ts">
  let { label }: { label: string } = $props();
</script>

<span class="status-chip">{label}</span>

<style>
  .status-chip {
    display: inline-block;
    padding: 0.125em 0.625em;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font-size: var(--text-s);
    white-space: nowrap;
  }
</style>
