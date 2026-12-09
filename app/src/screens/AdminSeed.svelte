<script lang="ts">
  // Seed proposals into a set from a YAML file (SPEC §15).
  import type { Snippet } from "svelte";
  import type { AdminContext } from "./adminContext";

  let {
    ctx,
    report,
  }: {
    ctx: AdminContext;
    report: Snippet<[string]>;
  } = $props();

  // A finished seed empties its file field: a selection left there reads as the next one, and a second click would send it again.
  let seedInput: HTMLInputElement | undefined = $state();
  let seedYaml = $state("");
  const seedSet = async () => {
    const data = await ctx.run("seed", "Seeded.", (post) => post("/api/admin/seed", { seed: seedYaml }));
    if (data) {
      const made = (data["proposals"] as unknown[] | undefined)?.length ?? 0;
      const skipped = (data["skipped"] as unknown[] | undefined)?.length ?? 0;
      ctx.notice = `Seeded ${made} proposal(s)${skipped ? `; ${skipped} already there` : ""}.`;
      seedYaml = "";
      if (seedInput) seedInput.value = "";
    }
    if (data && !ctx.isAdmin) await ctx.followGrant();
  };
</script>

<section class="admin-section">
  <h3 id="admin-seed" tabindex="-1">Seed proposals</h3>
  <div class="fields">
    <label class="field">
      Seed file (YAML)
      <textarea
        class="input"
        rows={8}
        disabled={ctx.busy || ctx.blocked}
        value={seedYaml}
        oninput={(e) => (seedYaml = e.currentTarget.value)}></textarea>
    </label>
    <label class="field">
      …or choose a file <input
        class="input"
        type="file"
        accept=".yml,.yaml"
        bind:this={seedInput}
        disabled={ctx.busy || ctx.blocked}
        onchange={(e) => void e.currentTarget.files?.[0]?.text().then((t) => (seedYaml = t))}
      />
    </label>
  </div>
  <div class="actions">
    <button class="btn" disabled={ctx.busy || ctx.blocked || !seedYaml.trim()} onclick={() => void seedSet()}>Check and seed</button>
  </div>
  {@render report("seed")}
</section>
