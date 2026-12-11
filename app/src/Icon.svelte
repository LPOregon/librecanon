<script lang="ts">
  const PATHS = {
    proposals: "M4 5h12M4 10h12M4 15h8",
    combine: "M5 3v5a5 5 0 0 0 5 5v4M15 3v5a5 5 0 0 1-5 5",
    text: "M5 3h10v14H5zM8 7h4M8 10h4",
    reports: "M5 3h10v14H5zM8 8l2 2 3-4M8 14h4",
    pencil: "M4 16l1-4L13 4l3 3-8 8zM11.5 5.5l3 3",
    branch: "M5 4v12M5 8h5a4 4 0 0 0 4-4m-9 8h5a4 4 0 0 1 4 4",
    comment: "M4 4h12v9H9l-4 3v-3H4z",
    conflict: "M10 3l8 14H2zM10 8v4M10 14.5v.5",
    more: "M5 10h.01M10 10h.01M15 10h.01",
    grip: "M7 5h.01M13 5h.01M7 10h.01M13 10h.01M7 15h.01M13 15h.01",
    up: "M5 12l5-5 5 5",
    down: "M5 8l5 5 5-5",
    close: "M5 5l10 10M15 5L5 15",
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
