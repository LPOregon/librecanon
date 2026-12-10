<script lang="ts">
  // A set and its documents (SPEC §15): the set's config.yml and each document it lists, as the files themselves.
  import type { Snippet } from "svelte";
  import type { SetSnapshot } from "../../core/snapshot";
  import { snapshot } from "../../core/state";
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
  const configId = $derived(/^id:\s*["']?([^"'\s#]+)/m.exec(files[configName ?? ""] ?? "")?.[1]);
  const replacing = $derived(
    ctx.isAdmin && Object.keys(files).length > 1 && configId !== undefined && ($snapshot?.sets ?? []).some((x) => x.id === configId),
  );
  let confirmedFor = $state<string | undefined>();
  const confirmed = $derived(replacing && confirmedFor === configId); // a different set named in the file asks again
  $effect(() => {
    if (!replacing) confirmedFor = undefined;
  });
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
    if (await ctx.run("import", "Set imported.", (post) => post("/api/admin/import-set", { config, files: docs }))) {
      files = {};
      if (importInput) importInput.value = "";
      if (!ctx.isAdmin) await ctx.followGrant();
    }
  };
</script>

<section class="admin-section">
  <h3 id="admin-import" tabindex="-1">Import a set</h3>
  {#if ctx.isAdmin}
    <p class="help">
      Choose the set's <code>config.yml</code> together with every document file it lists. Importing a set that already exists replaces it;
      its old text is kept so its proposals can still be updated. To change only the configuration (statuses, rules, titles), choose
      <code>config.yml</code> alone. It must list the same documents; their stored text and the committee's report order are kept.
    </p>
  {:else if founded}
    <p class="help">
      To correct your import, choose <code>config.yml</code> (with the id <code>{founded.id}</code>) together with every document file it
      lists, or alone to change only the configuration. You can do this while the set has no proposals and no admin has changed it. A
      document already imported cannot be dropped from the list.
    </p>
  {:else}
    <p class="help">
      Choose the set's <code>config.yml</code> together with every document file it lists. The set must be new; its id comes from
      <code>config.yml</code> and cannot be changed afterwards. While it has no proposals and no admin has changed it, you can import it again
      to correct it.
    </p>
  {/if}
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
</section>
