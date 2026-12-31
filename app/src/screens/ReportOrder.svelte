<script lang="ts">
  import { tick } from "svelte";
  import { loadRankings, refusalText, saveWrite, type WriteRequest } from "../../core/client";
  import { placementOf } from "../../core/decision";
  import { orderToStore, packageItems, ratifyFirst } from "../../core/report";
  import { session } from "../../core/session";
  import { writeRecovery } from "../../core/state";
  import type { SetSnapshot } from "../../core/snapshot";
  import DecisionSheets from "./DecisionSheets.svelte";
  import OrderList from "./OrderList.svelte";
  import { rankGrid, type Ranking } from "../../core/ranking";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";

  // The chair of the set or an admin sets the package order (SPEC §5); the Worker refuses anyone else.
  let { set }: { set: SetSnapshot } = $props();
  const isChair = $derived($session?.roles[set.id] === "chair");
  const may = $derived($session?.admin === true || isChair);
  // The package only: what is not recommended has no place in the order (SPEC §5).
  const current = $derived(packageItems(set));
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
    order = ratifyFirst(
      current,
      rankGrid(order, rankings).map((row) => row.id),
    );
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
  const save = async () => {
    error = null;
    busy = true;
    try {
      const out = await saveWrite((post) =>
        post("/api/report-order", {
          set: set.id,
          expected: seenOrder,
          order: orderToStore(set, order, seenOrder),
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

  // "Only if there is time" is the committee's vote and not part of the order: the placement form of the item's page records it at once,
  // over this sheet, which keeps the order as it was moved.
  let placing = $state<string | null>(null);
  const placed = $derived(set.proposals.find((p) => p.id === placing));
  let sheets = $state<DecisionSheets>();
  let refused: string | null = null;
  const place = async (id: string) => {
    error = null;
    placing = id;
    await tick();
    sheets?.openPlacement("reserve");
  };
  const act = async (label: string, request: WriteRequest, confirmed?: () => void): Promise<boolean> => {
    error = refused = null;
    busy = true;
    try {
      const out = await saveWrite(request, confirmed);
      if (out.kind === "saved") toaster?.show(label);
      else if (out.kind === "saved-refresh-failed") error = "Recorded, but the page could not refresh.";
      else if (out.kind === "preflight-failed") error = out.message;
      else if (out.kind === "uncertain") error = "The result could not be confirmed. Check the record before trying again.";
      else {
        refused = out.refusal.error;
        error = refusalText(out.refusal);
        if (refused === "signed-out") session.set(null);
      }
      await tick();
      // One the vote removed from the report has no place in its order.
      order = order.filter((id) => titles.has(id));
      return out.kind === "saved" || out.kind === "saved-refresh-failed";
    } catch (e) {
      error = e instanceof Error ? e.message : "Save failed.";
      return false;
    } finally {
      busy = false;
    }
  };
</script>

{#if may && current.length > 1}
  <button type="button" class="btn is-plain" onclick={show}>Set report order</button>
{/if}
<Sheet bind:open title="Set report order" wide {footer}>
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  {#await votes then rankings}
    <button class="btn" type="button" disabled={!rankings.length} onclick={() => sortByRank(rankings)}>Sort by committee ranking</button>
    {#if !rankings.length}<p class="help is-state">No member has ranked the package yet.</p>{/if}
  {:catch}<button class="btn" type="button" disabled>Sort by committee ranking</button>
    <p role="status">Couldn’t load committee rankings.</p>{/await}
  <div class="report-order"><OrderList bind:order {titles} {toRatify} about={placement} /></div>
</Sheet>
{#if placed}
  <DecisionSheets
    bind:this={sheets}
    {set}
    proposal={placed}
    {isChair}
    isAuthor={false}
    {act}
    lastRefusal={() => refused}
    {busy}
    blocked={$writeRecovery !== null}
    bind:error
  />
{/if}
{#snippet placement(id: string)}
  {@const p = set.proposals.find((x) => x.id === id)}
  {#if p && placementOf(set, p)?.placement === "reserve"}<span class="meta">if time permits</span>
  {:else if p && isChair}
    <button
      type="button"
      class="btn is-plain is-wrap"
      aria-label="#{id} only if there is time…"
      title="Record the committee’s vote that the meeting hears this item only if there is time. It is recorded at once, apart from the order."
      disabled={busy || $writeRecovery !== null}
      onclick={() => void place(id)}
    >
      Only if there is time…
    </button>
  {/if}
{/snippet}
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
  /* A long report's order takes the height there is: at the sheet's usual cap a laptop showed nine rows of nineteen. */
  :global(dialog.sheet:has(.report-order)) {
    max-height: calc(100dvh - var(--s-6));
  }
</style>
