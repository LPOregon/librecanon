<script lang="ts" module>
  /** The screen whose task page "?" opens (SPEC §18): one page in docs/help/ each. */
  export type HelpPage = "proposals" | "proposal" | "editor" | "text" | "combine" | "reports" | "admin";
</script>

<script lang="ts">
  import Markdown from "./Markdown.svelte";
  import Sheet from "./Sheet.svelte";

  // Bundled with the app and fetched only when opened: help renders here through the one Markdown component, never on another site.
  const files = import.meta.glob<string>(["../../docs/help/*.md", "../../docs/publishing.md"], { query: "?raw", import: "default" });
  const PUBLISHING: HelpPage[] = ["combine", "reports"];

  let { page }: { page: HelpPage } = $props();
  let open = $state(false);
  // The sheet stays in the page until its dialog has closed, so the browser returns focus to "?"; then it leaves, so a closed sheet's
  // heading and body are not in the page (or inside the editor's sheet).
  let mounted = $state(false);
  $effect(() => {
    if (open || !mounted) return;
    const later = setTimeout(() => (mounted = false));
    return () => clearTimeout(later);
  });
  let pages = $state<string[] | "failed" | null>(null);
  // Back and Forward still work under a modal: another screen's help is the wrong page, so the sheet closes with the route.
  $effect.pre(() => {
    void page;
    open = false;
  });

  async function show() {
    mounted = true;
    open = true;
    pages = null;
    const want = page;
    const paths = [`../../docs/help/${want}.md`, ...(PUBLISHING.includes(want) ? ["../../docs/publishing.md"] : [])];
    try {
      const loaded = await Promise.all(paths.map((path) => files[path]!()));
      if (want === page) pages = loaded;
    } catch {
      if (want === page) pages = "failed";
    }
  }
</script>

<button type="button" class="btn is-plain is-icon help-btn" aria-label="Help" title="Help" onclick={() => void show()}>?</button>
{#if mounted}
  <Sheet bind:open wide title="Help">
    {#if pages === "failed"}
      <p class="notice" role="alert">Help couldn’t load. Check your connection and try again.</p>
    {:else if pages === null}
      <p role="status">Loading…</p>
    {:else}
      <!-- Under the sheet's own h2, each page's title is an h3. -->
      {#each pages as text, i (i)}<Markdown {text} minHeading={3} />{/each}
    {/if}
  </Sheet>
{/if}
