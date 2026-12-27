<script lang="ts">
  import { loadRankings, refusalText, saveWrite, type RankingsView } from "../../core/client";
  import { rankingDraft, rankGrid } from "../../core/ranking";
  import { packageList } from "../../core/report";
  import { session, mayPropose, mayComment } from "../../core/session";
  import { writeRecovery } from "../../core/state";
  import type { SetSnapshot } from "../../core/snapshot";
  import OrderList from "./OrderList.svelte";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import IdChip from "../IdChip.svelte";
  let { set }: { set: SetSnapshot } = $props();
  const current = $derived(packageList(set).filter((p) => !p.parentId));
  const titles = $derived(new Map(current.map((p) => [p.id, p.title])));
  const voter = $derived(mayPropose($session, set.id));
  let open = $state(false);
  let view = $state<RankingsView | null>(null);
  let draft = $state<string[]>([""]);
  const order = $derived(rankingDraft([...titles.keys()], draft));
  let loaded = $state<string[]>([""]);
  const dirty = $derived(voter && !!view && order.join() !== rankingDraft([...titles.keys()], loaded).join());
  const mayClose = () => !dirty || window.confirm("Discard your changes to the ranking?");
  let busy = $state(false);
  let error = $state("");
  let toaster = $state<Toast>();
  const rows = $derived(rankGrid([...titles.keys()], view?.rankings ?? []));
  async function show() {
    open = true;
    busy = true;
    error = "";
    view = null;
    try {
      await reload(set.id);
    } catch {
      error = "Couldn’t load committee rankings.";
    } finally {
      busy = false;
    }
  }
  async function reload(id: string) {
    const data = await loadRankings(id);
    if (!data) throw new Error("Couldn’t load committee rankings.");
    view = data;
    draft = loaded = [...(data.mine?.order ?? []), "", ...(data.mine?.out ?? [])];
    error = "";
  }
  async function save() {
    busy = true;
    error = "";
    const id = set.id;
    const submitted = order;
    const cut = submitted.indexOf("");
    try {
      const result = await saveWrite(
        (post) => post("/api/rankings", { set: id, order: submitted.slice(0, cut), out: submitted.slice(cut + 1) }),
        undefined,
        () => reload(id),
      );
      if (result.kind === "refused") error = refusalText(result.refusal);
      else if (result.kind === "preflight-failed") error = result.message;
      else if (result.kind === "uncertain") {
        error = "Close this sheet and choose Check the record to reload your saved ranking.";
        // They may be saved: nothing to ask about until the next move.
        loaded = submitted;
      } else {
        open = false;
        toaster?.show("Ranking saved.");
      }
    } catch {
      error = "Couldn’t save your ranking.";
    } finally {
      busy = false;
    }
  }
</script>

{#if ($session?.admin || mayComment($session, set.id)) && current.length > 1}
  <button class="btn is-plain" type="button" disabled={busy} onclick={show}>Committee ranking</button>
  <Sheet bind:open title="Committee ranking" wide {footer} beforeClose={mayClose}>
    {#if error}<p role="alert" class="notice">{error}</p>{/if}
    {#if view}
      {#if voter}<h3>My ranking</h3>
        <p class="help">
          Drag or use the arrows to put your first choice at the top. Move items you’d omit below Would leave out. An item you never move is
          still ranked where it stands. The committee sees your name and ranking.
        </p>
        <OrderList bind:order={() => order, (next) => (draft = next)} {titles} />
        <h3>The committee’s rankings</h3>{/if}
      {#if view.rankings.length}
        <div class="grid">
          <table aria-label="Committee ranking">
            <thead>
              <tr>
                <th scope="col">Item</th>{#each view.rankings as vote}<th scope="col">{vote.name}</th>{/each}
                <th scope="col">Median</th><th scope="col">Mean</th><th scope="col">Would leave out</th>
              </tr>
            </thead>
            <tbody>
              {#each rows as row}
                <tr>
                  <th scope="row"><IdChip id={row.id} /> {titles.get(row.id)}</th>
                  {#each row.ranks as rank, i}<td data-label={view.rankings[i]?.name}>{rank ?? "–"}</td>{/each}
                  <td data-label="Median">{row.median}</td><td data-label="Mean">{Number(row.mean.toFixed(2))}</td><td
                    data-label="Would leave out"
                  >
                    {row.out}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <p class="help">A dash counts as last place. Only items explicitly left out count toward Would leave out.</p>
      {:else}<p>No member has ranked the package yet.</p>{/if}
    {:else if busy}<p>Loading rankings…</p>{/if}
  </Sheet>
{/if}
{#snippet footer()}
  <button type="button" class="btn is-plain" onclick={() => (open = !mayClose())}>{voter ? "Cancel" : "Close"}</button>
  {#if voter && view}<button type="button" class="btn is-primary" disabled={busy || $writeRecovery !== null} onclick={save}>
      Save
    </button>{/if}
{/snippet}
<Toast bind:this={toaster} />

<style>
  .grid {
    overflow: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    padding: var(--s-2);
    text-align: start;
  }
  tbody tr {
    border-top: 1px solid var(--line);
  }
  @media (max-width: 40rem) {
    /* The same stacked-row treatment as the Admin roster: the header row stays for screen readers. */
    thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    tbody,
    tr,
    th,
    td {
      display: block;
    }
    td {
      display: flex;
      justify-content: space-between;
    }
    td::before {
      content: attr(data-label);
    }
  }
</style>
