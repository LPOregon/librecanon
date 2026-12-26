<script lang="ts">
  import { loadRankings, refusalText, saveWrite } from "../../core/client";
  import { packageList, reportList } from "../../core/report";
  import { session } from "../../core/session";
  import { writeRecovery } from "../../core/state";
  import type { SetSnapshot } from "../../core/snapshot";
  import OrderList from "./OrderList.svelte";
  import { rankGrid, type Ranking } from "../../core/ranking";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";

  // The chair of the set or an admin sets the package order (SPEC §5); the Worker refuses anyone else.
  let { set }: { set: SetSnapshot } = $props();
  const may = $derived($session?.admin === true || $session?.roles[set.id] === "chair");
  // The package only: what is not recommended has no place in the order (SPEC §5).
  const current = $derived(packageList(set).filter((p) => !p.parentId));
  const titles = $derived(new Map(current.map((p) => [p.id, p.title])));

  let open = $state(false);
  let order = $state<string[]>([]);
  // What the stored order was when the sheet opened: a save over a newer order must be refused (409), not match a refreshed copy.
  let seenOrder: string[] | null = null;
  let busy = $state(false);
  let error = $state<string | null>(null);
  let toaster: { show: (text: string) => void } | undefined = $state();

  // The committee's rankings, read when the sheet opens; "Sort by committee ranking" only fills the draft below (SPEC §5).
  let votes = $state<Promise<Ranking[]>>(Promise.resolve([]));
  function sortByRank(rankings: Ranking[]) {
    // Ties keep the chair's draft order, not the saved one.
    const ids = rankGrid(order, rankings).map((row) => row.id);
    order = [...ids.filter((id) => toRatify.has(id)), ...ids.filter((id) => !toRatify.has(id))];
  }
  // Seeded when the sheet opens, not on every snapshot refresh: the chair's reordering is not overwritten under them.
  const show = () => {
    votes = loadRankings(set.id).then((view) => view?.rankings ?? []);
    order = current.map((p) => p.id);
    seenOrder = Array.isArray(set.config.report_order) ? [...(set.config.report_order as string[])] : null;
    error = null;
    open = true;
  };
  // Items to ratify always come first (SPEC §5): each part is ordered on its own, so no move crosses from one part to the other.
  const toRatify = $derived(new Set(current.filter((p) => p.passedFirst !== undefined).map((p) => p.id)));
  const stillOpen = $derived(new Set(reportList(set).map((p) => p.id))); // a closed or withdrawn proposal's place is not kept
  const save = async () => {
    error = null;
    busy = true;
    try {
      const out = await saveWrite((post) =>
        post("/api/report-order", {
          set: set.id,
          expected: seenOrder,
          // What is not in the package keeps its stored place, so the lists that follow it do not lose their order.
          order: [...order, ...(seenOrder ?? []).filter((id) => !order.includes(id) && stillOpen.has(id))],
        }),
      );
      if (out.kind === "preflight-failed") error = out.message;
      else if (out.kind === "refused")
        error = `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
      else if (out.kind === "uncertain") error = "The result could not be confirmed. Check the record before trying again.";
      else {
        open = false;
        toaster?.show(out.kind === "saved" ? "Report order saved." : "Report order saved, but the page could not refresh.");
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "Save failed.";
    } finally {
      busy = false;
    }
  };
</script>

{#if may && current.length > 1}
  <button type="button" class="btn is-plain" onclick={show}>Set report order</button>
{/if}
<Sheet bind:open title="Set report order" {footer}>
  <p class="help">
    Drag a row, or use the arrows. Ones recommended later follow, by number. {#if toRatify.size}
      Items to ratify come first; each part keeps its own order.{/if}
  </p>
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  {#await votes then rankings}
    <button class="btn" type="button" disabled={!rankings.length} onclick={() => sortByRank(rankings)}>Sort by committee ranking</button>
    {#if !rankings.length}<p class="help">No member has ranked the package yet.</p>{/if}
  {:catch}<button class="btn" type="button" disabled>Sort by committee ranking</button>
    <p role="status">Couldn’t load committee rankings.</p>{/await}
  <OrderList bind:order {titles} {toRatify} />
</Sheet>
{#snippet footer()}
  <button type="button" class="btn is-plain" onclick={() => (open = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || $writeRecovery !== null} onclick={save}>Save</button>
{/snippet}
<Toast bind:this={toaster} />

<style>
  /* The line saying why the ranking button is off would otherwise touch it. */
  button + p {
    margin-top: var(--s-2);
  }
</style>
