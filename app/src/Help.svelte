<script lang="ts" module>
  /** The screen whose task page "?" opens (SPEC §18): one page in docs/help/ each. */
  export type HelpPage = "proposals" | "proposal" | "editor" | "text" | "combine" | "reports" | "admin";
</script>

<script lang="ts">
  import { loadCommittee } from "../core/client";
  import Markdown from "./Markdown.svelte";
  import Sheet from "./Sheet.svelte";

  // Bundled with the app and fetched only when opened: help renders here through the one Markdown component, never on another site.
  const files = import.meta.glob<string>(["../../docs/help/*.md", "../../docs/publishing.md"], { query: "?raw", import: "default" });
  const PUBLISHING: HelpPage[] = ["combine", "reports"];

  // `set`: the active set when the signed-in person holds a role in it, so Help can name its chair (the same read as People, SPEC §10).
  let { page, set = null }: { page: HelpPage; set?: string | null } = $props();
  let chairs = $state<string[]>([]);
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
    chairs = [];
    const want = page;
    const of = set;
    if (of)
      void loadCommittee(of).then((list) => {
        if (want === page && of === set) chairs = (list ?? []).filter((p) => p.role === "chair").map((p) => p.name);
      });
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
      {#if chairs.length > 0}<p>
          To change your role or ask about this committee, ask the chair: {chairs.join(" and ")}. Everyone with a role here is listed under
          <strong>People</strong> in the account menu.
        </p>{/if}
    {/if}
  </Sheet>
{/if}
