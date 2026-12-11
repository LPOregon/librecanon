<script lang="ts">
  import { refusalText, saveWrite } from "../../core/client";
  import { moveId, moveTo, packageList, reportList } from "../../core/report";
  import { session } from "../../core/session";
  import { writeRecovery } from "../../core/state";
  import type { SetSnapshot } from "../../core/snapshot";
  import Icon from "../Icon.svelte";
  import IdChip from "../IdChip.svelte";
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

  // Seeded when the sheet opens, not on every snapshot refresh: the chair's reordering is not overwritten under them.
  const show = () => {
    order = current.map((p) => p.id);
    seenOrder = Array.isArray(set.config.report_order) ? [...(set.config.report_order as string[])] : null;
    error = null;
    open = true;
  };
  const move = (id: string, by: -1 | 1) => (order = moveId(order, id, by));
  // Items to ratify always come first (SPEC §5): each part is ordered on its own, so no move crosses from one part to the other.
  const toRatify = $derived(new Set(current.filter((p) => p.passedFirst !== undefined).map((p) => p.id)));
  const crosses = (i: number, j: number) => toRatify.has(order[i]!) !== toRatify.has(order[j]!);
  // Drag and drop is the pointer path; the move buttons stay the keyboard and touch path. A drop never crosses between the two parts.
  const stillOpen = $derived(new Set(reportList(set).map((p) => p.id))); // a closed or withdrawn proposal's place is not kept
  let dragging = $state<string | null>(null);
  const drop = (to: number) => {
    if (dragging !== null && !crosses(order.indexOf(dragging), to)) order = moveTo(order, dragging, to);
    dragging = null;
  };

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
  <button type="button" class="btn" onclick={show}>Set report order</button>
{/if}
<Sheet bind:open title="Set report order" {footer}>
  <p class="help">
    The order in which the committee considers and presents the recommended proposals. Drag a row, or use the arrows. Ones recommended later
    follow, by number.{#if toRatify.size}
      Items to ratify come first; each part keeps its own order.{/if}
  </p>
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  <ul class="order">
    {#each order as id, i (id)}
      <li
        draggable="true"
        class:dragging={dragging === id}
        ondragstart={(e) => {
          dragging = id;
          e.dataTransfer?.setData("text/plain", id);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
        }}
        ondragover={(e) => dragging !== null && !crosses(order.indexOf(dragging), i) && e.preventDefault()}
        ondrop={(e) => {
          e.preventDefault();
          drop(i);
        }}
        ondragend={() => (dragging = null)}
      >
        <span class="grip" aria-hidden="true"><Icon name="grip" /></span>
        <IdChip {id} />
        <span class="title">{titles.get(id) ?? "(no longer open)"}</span>
        <span class="moves">
          <button
            type="button"
            class="btn is-plain is-icon"
            aria-label={`Move #${id} up`}
            disabled={i === 0 || crosses(i, i - 1)}
            onclick={() => move(id, -1)}
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            class="btn is-plain is-icon"
            aria-label={`Move #${id} down`}
            disabled={i === order.length - 1 || crosses(i, i + 1)}
            onclick={() => move(id, 1)}
          >
            <Icon name="down" />
          </button>
        </span>
      </li>
    {/each}
  </ul>
</Sheet>
{#snippet footer()}
  <button type="button" class="btn is-plain" onclick={() => (open = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || $writeRecovery !== null} onclick={save}>Save</button>
{/snippet}
<Toast bind:this={toaster} />

<style>
  .order {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s-2);
  }
  .order li {
    display: flex;
    align-items: center;
    gap: var(--s-2);
  }
  .order li.dragging {
    opacity: 0.45;
  }
  .grip {
    display: inline-flex;
    cursor: grab;
    color: var(--ink-3);
  }
  .title {
    flex: 1 1 auto;
    min-width: 0;
  }
  .moves {
    display: inline-flex;
    gap: var(--s-1);
  }
</style>
