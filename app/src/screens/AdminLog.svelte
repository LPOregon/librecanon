<script lang="ts">
  // The admin log (SPEC §10): read when opened, a page at a time. Admin keys this on the account, so nothing read for one person outlasts them.
  import { onDestroy, tick } from "svelte";
  import { AUDIT_ACTIONS, detailWords, type AuditRow } from "../../core/auditLog";
  import { loadAdminLog } from "../../core/client";
  import { fmtDateTime, fmtLocalDate } from "../../core/format";
  import type { SetSnapshot } from "../../core/snapshot";

  /** The sets as they are now, for their names and their documents' titles: a deleted set's rows show its id. */
  let { sets }: { sets: readonly SetSnapshot[] } = $props();
  const setOf = (id: string | undefined) => sets.find((s) => s.id === id);
  const words = (r: AuditRow) =>
    r.detail ? detailWords(r.action, r.detail, (doc) => setOf(r.set)?.config.documents.find((d) => d.id === doc)?.title) : "";

  let mounted = true;
  onDestroy(() => (mounted = false));
  let rows = $state<AuditRow[]>([]);
  let more = $state(false);
  let status = $state<"loading" | "failed" | "refused" | "ok">("loading");
  let asked: string | null = null;
  let reads = 0;
  let table = $state<HTMLTableElement>();
  /** The line that says there is nothing to show: a refusal, or an empty log. */
  let said = $state<HTMLParagraphElement>();
  /** What the button said when it was pressed, while that read runs; null for a read the disclosure started. */
  let pressed = $state<"Try again" | "Show earlier" | null>(null);

  /** A pressed read leaves the focus somewhere: on the first row it brings, on the line saying there is none, or on the button, which stays for a failure. */
  async function load(before: string | null, by: typeof pressed = null) {
    pressed = by;
    const mine = ++reads;
    const held = before === null ? 0 : rows.length;
    asked = before;
    status = "loading";
    try {
      const out = await loadAdminLog(before);
      if (!mounted || mine !== reads) return;
      // Refused (signed out, or no longer an admin): what was read goes off the page.
      // `fromTop`: the row read back from has been swept, so what came replaces what was shown.
      const from = out?.fromTop ? 0 : held;
      rows = !out ? [] : from === 0 ? out.rows : [...rows, ...out.rows];
      more = out?.more ?? false;
      status = out ? "ok" : "refused";
      if (!by) return;
      await tick();
      // The last row when the sweep has left nothing earlier to add.
      if (out && rows.length) table?.tBodies[0]?.rows[Math.min(from, rows.length - 1)]?.focus();
      else said?.focus();
    } catch {
      if (mounted && mine === reads) status = "failed";
    }
  }
  const again = () => {
    if (status === "loading") return;
    if (status === "failed") void load(asked, "Try again");
    else void load(rows.at(-1)!.uid, "Show earlier");
  };
  const toggled = (e: Event) => {
    if ((e.currentTarget as HTMLDetailsElement).open) void load(null);
  };
</script>

<section class="admin-section">
  <h3 id="admin-log" tabindex="-1">Admin log</h3>
  <details ontoggle={toggled}>
    <summary>Changes to people, settings and sets</summary>
    {#if rows.length}
      <table bind:this={table}>
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Who</th>
            <th scope="col">What</th>
            <th scope="col">To whom</th>
            <th scope="col">Set</th>
            <th scope="col">Detail</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as r (r.uid)}
            <tr tabindex="-1">
              <td data-label="When" title={fmtDateTime(r.at)}>{fmtLocalDate(r.at, true)}</td>
              <td data-label="Who">{r.actor}</td>
              <td data-label="What">{AUDIT_ACTIONS[r.action] ?? r.action}</td>
              <td data-label="To whom">{r.target ?? ""}</td>
              <td data-label="Set">{r.set ? (setOf(r.set)?.config.name ?? r.set) : ""}</td>
              <td data-label="Detail">{words(r)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    {#if status === "loading"}
      <p role="status">Reading the log…</p>
    {:else if status === "failed"}
      <p class="notice" role="alert">The log could not be read.</p>
    {:else if status === "refused"}
      <p class="notice" role="alert" tabindex="-1" bind:this={said}>You are signed out, or no longer an admin.</p>
    {:else if !rows.length}
      <p tabindex="-1" bind:this={said}>Nothing is logged.</p>
    {/if}
    <!-- One button, kept while it reads, so the focus is not dropped. -->
    {#if status === "failed" || (status !== "refused" && (more || (status === "loading" && pressed)))}
      <p>
        <button type="button" class="btn" aria-disabled={status === "loading"} onclick={again}>
          {status === "loading" && pressed ? pressed : status === "failed" ? "Try again" : "Show earlier"}
        </button>
      </p>
    {/if}
  </details>
</section>

<style>
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--t-small);
    margin-top: var(--s-4);
  }
  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: var(--s-3) var(--s-4) var(--s-3) 0;
    border-bottom: 1px solid var(--line);
    overflow-wrap: anywhere;
  }
  thead th {
    color: var(--ink-2);
    font-weight: normal;
  }
  @media (max-width: 40rem) {
    thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    tr,
    td {
      display: block;
    }
    tr {
      padding: var(--s-3) 0;
      border-bottom: 1px solid var(--line);
    }
    td {
      border-bottom: 0;
      padding: var(--s-1) 0;
    }
    td:empty {
      display: none;
    }
    td[data-label]::before {
      content: attr(data-label) ": ";
      color: var(--ink-2);
    }
  }
</style>
