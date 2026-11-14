<script lang="ts">
  const PATHS = {
    proposals: "M4 5h12M4 10h12M4 15h8",
    combine: "M5 3v5a5 5 0 0 0 5 5v4M15 3v5a5 5 0 0 1-5 5",
    text: "M5 3h10v14H5zM8 7h4M8 10h4",
    comment: "M4 4h12v9H9l-4 3v-3H4z",
    conflict: "M10 3l8 14H2zM10 8v4M10 14.5v.5",
  } as const;
  let { name }: { name: keyof typeof PATHS | "admin" } = $props();
</script>

<svg class="icon" viewBox="0 0 20 20" aria-hidden="true">
  {#if name === "admin"}
    <circle cx="10" cy="7" r="3" /><path d="M4 17a6 6 0 0 1 12 0" />
  {:else}
    <path d={PATHS[name]} />
  {/if}
</svg>
