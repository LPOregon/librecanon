<script lang="ts" module>
  /** The screen whose task page "?" opens (SPEC §18): one page in docs/help/ each. */
  export type HelpPage = "proposals" | "proposal" | "editor" | "text" | "combine" | "reports" | "admin";
</script>

<script lang="ts">
  import Sheet from "./Sheet.svelte";

  // Help and its renderer are fetched only when opened.
  const files = import.meta.glob<{ default: string }>(["../../docs/help/*.md", "../../docs/publishing.md"], { query: "?raw" });
  const PUBLISHING: HelpPage[] = ["combine", "reports"];

  // `set`: the active set when the signed-in person holds a role in it, so Help can name its chair (the same read as People, SPEC §10).
  let { page, set = null }: { page: HelpPage; set?: string | null } = $props();
  let open = $state(false);
  // The sheet stays in the page until its dialog has closed, so the browser returns focus to "?"; then it leaves, so a closed sheet's
  // heading and body are not in the page (or inside the editor's sheet).
  let request = $state<{ set: string | null; pages: Promise<string[]>; first: Promise<string[]> } | null>(null);
  let steps = $state(false);
  $effect(() => {
    if (open || !request) return;
    const later = setTimeout(() => (request = null));
    return () => clearTimeout(later);
  });
  // Back and Forward still work under a modal: another screen's help is the wrong page, so the sheet closes with the route.
  $effect.pre(() => {
    void page;
    open = false;
  });

  function show() {
    const paths = [`../../docs/help/${page}.md`, ...(PUBLISHING.includes(page) ? ["../../docs/publishing.md"] : [])];
    const load = (from: string[]) => Promise.all(from.map(async (path) => (await files[path]!()).default));
    request = { set, pages: load(paths), first: load(["../../docs/help/first-steps.md"]) };
    steps = false;
    open = true;
  }
</script>

<button type="button" class="btn is-plain is-icon help-btn" aria-label="Help" title="Help" onclick={show}>?</button>
{#if request}
  <Sheet bind:open wide reading title="Help">
    {#await Promise.all([import("./HelpContent.svelte"), request.pages, request.first])}
      <p role="status">Loading…</p>
    {:then [{ default: HelpContent }, pages, first]}
      <div class="toolbar">
        <button type="button" class="btn is-plain" onclick={() => (steps = !steps)}>
          {steps ? "Back to this screen’s help" : "First steps"}
        </button>
      </div>
      <HelpContent pages={steps ? first : pages} set={request.set === set ? set : null} />
    {:catch}
      <p class="notice" role="alert">Help couldn’t load. Check your connection and try again.</p>
    {/await}
  </Sheet>
{/if}

<style>
  /* The first heading under the button stands clear of it. */
  .toolbar {
    margin-bottom: var(--s-4);
  }
</style>
