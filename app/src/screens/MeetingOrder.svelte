<script lang="ts">
  import { refusalText, saveWrite } from "../../core/client";
  import { orderedTops, orderToKeep, textOrder } from "../../core/meeting";
  import { session } from "../../core/session";
  import type { SetSnapshot } from "../../core/snapshot";
  import { snapshot, writeRecovery } from "../../core/state";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import OrderList from "./OrderList.svelte";

  // The chair of the set or an admin orders what is still to decide (SPEC §5, Agenda); the Worker refuses anyone else.
  let { set }: { set: SetSnapshot } = $props();
  const may = $derived($session?.admin === true || $session?.roles[set.id] === "chair");
  const today = () => new Date().toLocaleDateString("en-CA");
  const current = $derived(orderedTops(set, today(), $snapshot ?? undefined));
  const titles = $derived(new Map(set.proposals.map((p) => [p.id, p.title])));
  const amending = $derived(new Map(current.map(({ id, before }) => [id, before])));

  let open = $state(false);
  let order = $state<string[]>([]);
  // What the stored order was when the sheet opened: a save over a newer order must be refused (409), not match a refreshed copy.
  let seenOrder: string[] | null = null;
  let busy = $state(false);
  let error = $state<string | null>(null);
  let toaster: { show: (text: string) => void } | undefined = $state();

  // Seeded when the sheet opens, not on every snapshot refresh: the chair's reordering is not overwritten under them.
  const show = () => {
    order = current.map(({ id }) => id);
    seenOrder = Array.isArray(set.config["agenda_order"]) ? [...(set.config["agenda_order"] as string[])] : null;
    error = null;
    open = true;
  };
  const save = async () => {
    error = null;
    busy = true;
    try {
      // One decided or withdrawn since the sheet opened has left the meeting, and so the order.
      const body = { set: set.id, expected: seenOrder, order: orderToKeep(set, order, today(), $snapshot ?? undefined) };
      const out = await saveWrite((post) => post("/api/meeting-order", body));
      if (out.kind === "preflight-failed") error = out.message;
      else if (out.kind === "refused") {
        error = `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
        if (out.refusal.error === "signed-out") session.set(null);
      } else if (out.kind === "uncertain") error = "The result could not be confirmed. Check the record before trying again.";
      else {
        open = false;
        toaster?.show(out.kind === "saved" ? "Meeting order saved." : "Meeting order saved, but the page could not refresh.");
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "Save failed.";
    } finally {
      busy = false;
    }
  };
</script>

{#if may && current.length > 1}
  <button type="button" class="btn is-plain" onclick={show}>Set meeting order</button>
{/if}
<Sheet bind:open title="Meeting order" wide {footer}>
  {#if error}<p class="notice" role="alert">{error}</p>{/if}
  <button
    class="btn"
    type="button"
    title="Put the items back in the order of the report and the text. Save keeps it."
    onclick={() => (order = textOrder(set, order, today(), $snapshot ?? undefined))}
  >
    Document order
  </button>
  <div class="report-order"><OrderList bind:order {titles} about={withAmendments} /></div>
</Sheet>
{#snippet withAmendments(id: string)}
  {@const before = amending.get(id) ?? []}
  {#if before.length}<span class="meta">after {before.map((x) => `#${x}`).join(", ")}</span>{/if}
{/snippet}
{#snippet footer()}
  <button type="button" class="btn is-plain" onclick={() => (open = false)}>Cancel</button>
  <button type="button" class="btn is-primary" disabled={busy || $writeRecovery !== null} onclick={save}>Save</button>
{/snippet}
<Toast bind:this={toaster} />
