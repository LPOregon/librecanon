<script lang="ts">
  let { id, href }: { id: string; href?: string } = $props();
</script>

{#if href}<a class="id" {href}>#{id}</a>{:else}<span class="id">#{id}</span>{/if}
