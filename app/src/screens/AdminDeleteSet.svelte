<script lang="ts">
  // Delete a set (SPEC §7, §12, §15): the set and everything it owns, after its id is typed. Anyone who still holds a role in it is cleared first.
  import { tick } from "svelte";
  import type { Snippet } from "svelte";
  import { refreshSnapshot, snapshot, writeRecovery } from "../../core/state";
  import Sheet from "../Sheet.svelte";
  import type { AdminContext } from "./adminContext";

  let { ctx, report }: { ctx: AdminContext; report: Snippet<[string]> } = $props();

  const sets = $derived($snapshot?.sets ?? []);
  let chosen = $state("");
  let typed = $state("");
  let open = $state(false);
  /** The record the admin was looking at when the confirmation opened: every step of the delete is held to it. */
  let seen = $state<number | undefined>(undefined);
  const proposals = $derived(sets.find((s) => s.id === chosen)?.proposals.length ?? 0);

  const remove = async () => {
    const id = chosen;
    const expectedDataVersion = seen;
    open = false;
    const cleared: { data?: Record<string, unknown> } = {};
    const data = await ctx.run("delete-set", `Deleted ${id}.`, async (post) => {
      const first = await post("/api/admin/delete-set", { set: id, expectedDataVersion });
      if (first.ok || first.refusal.error !== "has-people") return first;
      // The set's people go the way New term clears them: roles, then the roster and the sign-in list. Then the record is the one just written.
      const people = await post("/api/members", { action: "clear-set", set: id, expectedDataVersion });
      // clear-set's own wording is about a cycle archive; here the record simply moved.
      if (!people.ok)
        return people.refusal.error === "archive-changed" ? { ok: false, refusal: { ...people.refusal, error: "conflict" } } : people;
      cleared.data = people.data;
      return post("/api/admin/delete-set", { set: id, expectedDataVersion: people.data["dataVersion"] });
    });
    const note = cleared.data ? await ctx.clearedPeople(cleared.data) : "";
    if (!data) {
      if (cleared.data) {
        ctx.error = `Its people were removed, but ${id} was not deleted. ${ctx.error ?? ""}`.trim();
        // A refusal reads no record: the next try must start from what the removal wrote (an uncertain result keeps its own recovery).
        if ($writeRecovery === null) await refreshSnapshot().catch(() => undefined);
      }
      return;
    }
    ctx.notice = cleared.data ? `Deleted ${id}. Its people were removed first.${note}` : `Deleted ${id}.`;
    chosen = typed = "";
    await tick();
    document.getElementById("admin-delete-set")?.focus();
  };
</script>

<section class="admin-section">
  <h3 id="admin-delete-set" tabindex="-1">Delete a set</h3>
  <p class="help">
    Deletes a set with its proposals, comments, decisions, editions and adopted texts. This cannot be undone except by restoring a backup,
    so download one under Backup first. If anyone still holds a role in the set, they are removed from it first; anyone left with no role
    leaves the roster and the sign-in list.
  </p>
  <div class="fields">
    <label class="field">
      Set to delete
      <select class="input" disabled={ctx.busy || ctx.blocked} value={chosen} onchange={(e) => (chosen = e.currentTarget.value)}>
        <option value="">Choose a set</option>
        {#each sets as s (s.id)}<option value={s.id}>{s.config.name} ({s.id})</option>{/each}
      </select>
    </label>
  </div>
  <div class="actions">
    <button
      class="btn is-danger"
      disabled={ctx.busy || ctx.blocked || !chosen}
      onclick={() => {
        typed = "";
        seen = $snapshot?.revision;
        open = true;
      }}
    >
      Delete…
    </button>
  </div>
  {@render report("delete-set")}

  <Sheet bind:open title={`Delete ${chosen}?`}>
    <p>
      {chosen} will be deleted: its {proposals} filed
      {proposals === 1 ? "proposal" : "proposals"}, any drafts, comments, decisions, editions and its adopted texts. This cannot be undone
      except by restoring a backup.
    </p>
    <label class="field">
      Type <code>{chosen}</code> to confirm
      <input
        class="input"
        autocomplete="off"
        value={typed}
        oninput={(e) => (typed = e.currentTarget.value)}
        onkeydown={(e) => {
          if (e.key === "Enter" && !ctx.busy && !ctx.blocked && typed.trim() === chosen) void remove();
        }}
      />
    </label>
    <div class="actions">
      <button class="btn is-danger" disabled={ctx.busy || ctx.blocked || typed.trim() !== chosen} onclick={() => void remove()}>
        Delete {chosen}
      </button>
      <button class="btn is-plain" onclick={() => (open = false)}>Cancel</button>
    </div>
  </Sheet>
</section>
