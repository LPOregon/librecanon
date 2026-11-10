<script lang="ts">
  let { id }: { id: string } = $props();
</script>

<code>#{id}</code>

<style>
  code {
    color: var(--accent);
    font-weight: 600;
  }
</style>
