<script lang="ts" module>
  /** The screen whose task page "?" opens (SPEC §18): one page in docs/help/ each. */
  export type HelpPage = "proposals" | "proposal" | "editor" | "text" | "combine" | "reports" | "admin";
</script>

<script lang="ts">
  import { textLabel } from "../core/docLabel";
  import { route, snapshot } from "../core/state";
  import Sheet from "./Sheet.svelte";

  // Help and its renderer are fetched only when opened.
  const files = import.meta.glob<{ default: string }>(["../../docs/help/*.md", "../../docs/publishing.md"], { query: "?raw" });
  const PUBLISHING: HelpPage[] = ["combine", "reports"];
  // In the order of the tabs, under the names the screens use; the text's tab can carry its document's kind (SPEC §8).
  const textName = $derived.by(() => {
    const id = "set" in $route ? $route.set : undefined;
    const set = $snapshot?.sets.find((s) => s.id === id) ?? ($snapshot?.sets.length === 1 ? $snapshot.sets[0] : undefined);
    return textLabel(set?.config.documents ?? []);
  });
  const ORDER: HelpPage[] = ["text", "proposals", "proposal", "editor", "combine", "reports", "admin"];
  const names = $derived<Record<HelpPage, string>>({
    text: textName,
    proposals: "Proposals",
    proposal: "A proposal",
    editor: "Proposing a change",
    combine: "Combined",
    reports: "Reports",
    admin: "Admin",
  });

  // `set`: the active set when the signed-in person holds a role in it, so Help can name its chair (the same read as People, SPEC §10).
  let { page, set = null }: { page: HelpPage; set?: string | null } = $props();
  let open = $state(false);
  // The sheet stays in the page until its dialog has closed, so the browser returns focus to "?"; then it leaves, so a closed sheet's
  // heading and body are not in the page (or inside the editor's sheet).
  let request = $state<{ set: string | null; page: HelpPage; pages: Promise<string[]>; first: Promise<string[]> } | null>(null);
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

  const load = (from: string[]) => Promise.all(from.map(async (path) => (await files[path]!()).default));
  const pagesOf = (of: HelpPage) => load([`../../docs/help/${of}.md`, ...(PUBLISHING.includes(of) ? ["../../docs/publishing.md"] : [])]);

  function show() {
    request = { set, page, pages: pagesOf(page), first: load(["../../docs/help/first-steps.md"]) };
    steps = false;
    open = true;
  }

  /** First steps and back: the way back is to the screen's own page, whichever was open. */
  function swap() {
    if (steps) request = { ...request!, page, pages: pagesOf(page) };
    steps = !steps;
  }

  /** Another page, in the same sheet: it is read from its top, and the pressed button, which leaves, does not take the focus with it. */
  function turn(to: HelpPage, from: HTMLElement) {
    const body = from.closest<HTMLElement>(".body")!;
    body.focus();
    body.scrollTop = 0;
    request = { ...request!, page: to, pages: pagesOf(to) };
    steps = false;
  }
</script>

<button type="button" class="btn is-plain is-icon help-btn" aria-label="Help" title="Help" onclick={show}>?</button>
{#if request}
  <Sheet bind:open wide reading title="Help">
    <nav class="help-pages" aria-label="Help pages">
      {#if !steps}<p>Help for: <strong>{names[request.page]}</strong></p>{/if}
      <!-- On a phone, one row that scrolls sideways: wrapped, the page names took three rows above the text. -->
      <div class="toolbar scroll-x">
        {#each ORDER as other (other)}
          {#if steps || other !== request.page}
            <button type="button" class="btn is-plain" onclick={(e) => turn(other, e.currentTarget)}>{names[other]}</button>
          {/if}
        {/each}
        <button type="button" class="btn is-plain" onclick={swap}>
          {steps ? "Back to this screen’s help" : "First steps"}
        </button>
      </div>
    </nav>
    {#await Promise.all([import("./HelpContent.svelte"), request.pages, request.first])}
      <p role="status">Loading…</p>
    {:then [{ default: HelpContent }, pages, first]}
      <HelpContent pages={steps ? first : pages} set={request.set === set ? set : null} />
    {:catch}
      <p class="notice" role="alert">Help couldn’t load. Check your connection and try again.</p>
    {/await}
  </Sheet>
{/if}

<style>
  /* The first heading under the links stands clear of them. */
  .help-pages {
    margin-bottom: var(--s-4);
  }
  /* `scroll-x` brings the fade on a phone; wider, the toolbar keeps its own gaps and wraps. */
  .help-pages .toolbar {
    gap: var(--s-2) var(--s-3);
  }
  @media (width < 48rem) {
    .help-pages .toolbar {
      flex-wrap: nowrap;
    }
  }
  /* The text is cut at a rule with the sheet's own paper under it, not at the sheet's edge against the page behind. */
  :global(dialog.sheet:has(> .body > .help-pages)) {
    padding-bottom: var(--s-4);
  }
  :global(dialog.sheet > .body:has(> .help-pages)) {
    border-bottom: 1px solid var(--line);
  }
</style>
