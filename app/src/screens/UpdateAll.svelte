<script lang="ts">
  import RecoveryBar from "../RecoveryBar.svelte";
  import { onDestroy } from "svelte";
  import { saveWrite } from "../../core/client";
  import { hashFor, parseHash } from "../../core/route";
  import { session, settleSession } from "../../core/session";
  import type { SetSnapshot } from "../../core/snapshot";
  import { refreshSnapshot, snapshot, writeRecovery } from "../../core/state";
  import { behindCount, updateAll } from "../../core/updateAll";

  let { set, scope }: { set: SetSnapshot; scope: "package" | "all" } = $props();
  const allowed = (id: string) => session.get()?.admin === true || session.get()?.roles[id] === "chair";
  const canUpdate = $derived($session?.admin === true || $session?.roles[set.id] === "chair");
  const count = $derived(behindCount(set, scope));
  let active = true;
  onDestroy(() => {
    active = false;
  });

  let busy = $state(false);
  let refreshing = $state(false);
  let result = $state<Awaited<ReturnType<typeof updateAll>>>();
  let refreshError = $state("");

  async function run() {
    if (busy || refreshing || writeRecovery.get() !== null || !allowed(set.id)) return;
    busy = true;
    result = undefined;
    refreshError = "";
    const start = set;
    try {
      result = await updateAll(start, scope, {
        current: () => snapshot.get()?.sets.find((record) => record.id === start.id),
        settle: settleSession,
        stop: () => {
          const here = parseHash(location.hash);
          if (!active || here.kind !== (scope === "package" ? "reports" : "set") || here.set !== start.id) return "You left this screen.";
          if (!allowed(start.id)) return "Your role no longer allows this update.";
        },
        save: async (request) => {
          const out = await saveWrite(request);
          if (out.kind === "refused" && out.refusal.error === "signed-out") session.set(null);
          return out;
        },
      });
    } finally {
      busy = false;
    }
  }

  async function refresh() {
    if (refreshing || busy || writeRecovery.get() === "pending") return;
    refreshing = true;
    refreshError = "";
    try {
      await refreshSnapshot();
      if (result?.message) result.message = "Record refreshed.";
    } catch {
      refreshError = "Couldn't refresh the record. Try again.";
    } finally {
      refreshing = false;
    }
  }
</script>

{#if (canUpdate && count > 0) || busy || result || $writeRecovery === "refresh" || $writeRecovery === "uncertain"}
  <div class="update no-print">
    {#if canUpdate && count > 0}
      <div class="toolbar">
        <button type="button" class="btn" disabled={busy || refreshing || $writeRecovery !== null} onclick={run}>
          {scope === "package"
            ? "Update all recommended proposals"
            : `Update all ${count} ${count === 1 ? "proposal" : "proposals"} on an earlier text`}
        </button>
        <p class="meta">
          {#if scope === "package"}
            The recommended proposals are the ones the committee put in the Report and Notice. Updating brings the wording of each proposal
            on an earlier text up to date. One that no longer fits is fitted by hand.
          {:else}
            Brings the wording of every proposal on an earlier text up to date, whoever wrote it and whatever the list is narrowed to. One
            that no longer fits is fitted by hand.
          {/if}
          Left as they are: a minority report, a proposal whose vote is open, and an amendment whose parent cannot be updated.
        </p>
      </div>
    {/if}
    <div role="status">
      {#if busy}
        <p>Updating proposals…</p>
      {:else if result}
        <p>{result.message ?? "Finished checking for updates."}</p>
      {/if}
    </div>
    {#if result?.items.length}
      <ul aria-label="Update results">
        {#each result.items as item (item.id)}
          <li>
            <a href={hashFor({ kind: "proposal", set: set.id, id: item.id })}>#{item.id} {item.title}</a>
            · {item.outcome}{#if item.reason}
              — {item.reason}{/if}
          </li>
        {/each}
      </ul>
    {/if}
    <RecoveryBar />
    {#if $writeRecovery === null && result?.items.some((item) => item.outcome === "Failed" || item.outcome === "Not attempted")}
      <button type="button" class="btn" disabled={refreshing || busy || $writeRecovery === "pending"} onclick={refresh}>
        Refresh record
      </button>
    {/if}
    {#if refreshError}<p role="alert">{refreshError}</p>{/if}
  </div>
{/if}

<style>
  /* A row of its own wherever it sits, including as the last row of the Proposals toolbar. */
  .update {
    width: 100%;
  }
  .update .meta {
    margin: 0;
  }
</style>
