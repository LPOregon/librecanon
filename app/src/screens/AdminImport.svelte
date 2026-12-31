<script lang="ts">
  // A set and its documents (SPEC §15): the set's config.yml and each document it lists, as the files themselves.
  import type { Snippet } from "svelte";
  import { bodyStats, headingsOf } from "../../core/admin";
  import { configId as idOf } from "../../core/adminFiles";
  import type { SetSnapshot } from "../../core/snapshot";
  import { snapshot } from "../../core/state";
  import ImportResult from "../ImportResult.svelte";
  import type { AdminContext } from "./adminContext";

  let {
    ctx,
    report,
    founded,
  }: {
    ctx: AdminContext;
    report: Snippet<[string]>;
    founded: SetSnapshot | undefined;
  } = $props();

  // A set and its documents (SPEC §15): the set's config.yml and each document it lists, as the files themselves.
  let files = $state<Record<string, string>>({});
  const readFiles = async (list: FileList | null) => {
    const next: Record<string, string> = {};
    for (const f of list ?? []) next[f.name] = await f.text();
    files = next;
  };
  const configName = $derived(Object.keys(files).find((n) => /^config\.ya?ml$/i.test(n)));
  // A finished import or seed empties its file field: a selection left there reads as the next one, and a second click would send it again.
  let importInput: HTMLInputElement | undefined = $state();
  let seedInput: HTMLInputElement | undefined = $state();
  // Replacing a set that exists is asked once, naming it: the import swaps its documents and configuration for the files chosen.
  const configId = $derived(idOf(files[configName ?? ""] ?? ""));
  // What each document file will be read as, shown before it is sent: a title without its # marks is stored as plain text.
  const outlines = $derived(
    Object.entries(files)
      .filter(([name]) => name !== configName)
      .map(([name, text]) => ({ name, headings: headingsOf(text), paragraphs: bodyStats(text.replace(/\r\n?/g, "\n")).paragraphs })),
  );
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const replacing = $derived(
    ctx.isAdmin && Object.keys(files).length > 1 && configId !== undefined && ($snapshot?.sets ?? []).some((x) => x.id === configId),
  );
  let confirmedFor = $state<string | undefined>();
  const confirmed = $derived(replacing && confirmedFor === configId); // a different set named in the file asks again
  $effect(() => {
    if (!replacing) confirmedFor = undefined;
  });
  /** The set the last import replaced, as it was; undefined after the import of a new one. */
  let replacedSet = $state.raw<SetSnapshot>();
  const importedNow = $derived(replacedSet && $snapshot?.sets.find((x) => x.id === replacedSet!.id));
  const importSet = async () => {
    if (replacing && !confirmed) {
      confirmedFor = configId;
      return;
    }
    confirmedFor = undefined;
    if (!configName) {
      ctx.area = "import";
      ctx.error = "Choose the set's config.yml together with the document files it lists.";
      return;
    }
    const { [configName]: config, ...docs } = files;
    const before = $snapshot?.sets.find((x) => x.id === configId);
    replacedSet = undefined;
    if (await ctx.run("import", "Set imported.", (post) => post("/api/admin/import-set", { config, files: docs }))) {
      files = {};
      replacedSet = before;
      if (importInput) importInput.value = "";
      if (!ctx.isAdmin) await ctx.followGrant();
    }
  };
</script>

<section class="admin-section">
  <h3 id="admin-import" tabindex="-1">Import a set</h3>
  {#if ctx.isAdmin}
    <p class="help">
      Choose the set's <code>config.yml</code> together with every document file it lists. Importing a set that already exists replaces it.
      To change only the configuration (statuses, rules, titles), choose <code>config.yml</code> alone.
    </p>
  {:else if founded}
    <p class="help">
      To correct your import, choose <code>config.yml</code> (with the id <code>{founded.id}</code>) together with every document file it
      lists, or alone to change only the configuration.
    </p>
  {:else}
    <p class="help">
      Choose the set's <code>config.yml</code> together with every document file it lists. The set must be new; its id comes from
      <code>config.yml</code> and cannot be changed afterwards.
    </p>
  {/if}
  <p class="help">
    No <code>config.yml</code> yet? <a href="starter-config.yml" download="config.yml">Download a starter config.yml</a> and replace the values
    in capitals.
  </p>
  <div class="fields">
    <label class="field">
      Files <input
        class="input"
        type="file"
        multiple
        accept=".md,.txt,.yml,.yaml"
        bind:this={importInput}
        disabled={ctx.busy || ctx.blocked}
        onchange={(e) => void readFiles(e.currentTarget.files)}
      />
    </label>
  </div>
  {#each outlines as { name, headings, paragraphs } (name)}
    {#if headings.length}
      <details>
        <summary>{name}: {plural(headings.length, "heading")}, {plural(paragraphs, "paragraph")}</summary>
        <ul>
          {#each headings as h, i (i)}<li class:sub={h.level > 2}>{h.text}</li>{/each}
        </ul>
      </details>
    {:else}
      <p class="notice">
        <span>
          {name}: no headings, {plural(paragraphs, "paragraph")}. Begin each heading line with # marks, or the document has no contents
          list:
          <code>#</code> for the title, <code>##</code> and <code>###</code> for the two levels of headings.
        </span>
      </p>
    {/if}
  {/each}
  <div class="actions">
    <button class="btn" disabled={ctx.busy || ctx.blocked || !configName} onclick={() => void importSet()}>
      {confirmed ? `Replace ${configId} and import` : "Check and import"}
    </button>
    {#if confirmed}<p class="notice" role="status">
        {configId} already exists. Importing replaces its configuration and text with these files; its old text is kept so proposals can still
        be updated. Choose the button again to go ahead.
      </p>{/if}
  </div>
  {@render report("import")}
  {#if replacedSet && importedNow}{#key replacedSet}<ImportResult before={replacedSet} set={importedNow} />{/key}{/if}
</section>

<style>
  details,
  .notice {
    margin-top: var(--s-4);
    max-width: 40rem;
    font-size: var(--t-small);
  }
  ul {
    list-style: none;
    padding-left: var(--s-5);
  }
  .sub {
    padding-left: var(--s-5);
  }
</style>
