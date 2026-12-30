<script lang="ts">
  // Backup (SPEC §7, §11): export the whole record, or restore from an archive. The archive holds every table whole, names and
  // unpublished work included, and never an address or a key.
  import { onDestroy } from "svelte";
  import type { Snippet } from "svelte";
  import { visibilityRank } from "../../core/admin";
  import {
    BackupRefused,
    downloadBackup,
    openBackupDownload,
    readArchiveVisibility,
    restoreBackup,
    type BackupDownload,
  } from "../../core/backupTransfer";
  import { session } from "../../core/session";
  import { snapshot } from "../../core/state";
  import type { AdminContext } from "./adminContext";

  let {
    ctx,
    report,
    taken = $bindable(),
  }: {
    ctx: AdminContext;
    report: Snippet<[string]>;
    /** The record revision the last plain backup captured: it is a restore point only while the record has not moved. */
    taken?: string | number;
  } = $props();

  let mounted = true;
  let backupOperation: AbortController | undefined;
  let backupRunning = $state<"export" | "restore" | null>(null);
  onDestroy(() => {
    mounted = false;
    backupOperation?.abort();
  });
  function backupSignal() {
    const operation = new AbortController();
    backupOperation?.abort();
    backupOperation = operation;
    const owner = session.get();
    const unsubscribe = session.subscribe((current) => {
      if (current !== owner) operation.abort();
    });
    return { signal: operation.signal, unsubscribe };
  }
  // Backup (SPEC §7, §11): the archive holds every table whole, names and unpublished work included, and never an address or a key.
  /** True once the file is handed to the browser to save. */
  const exportBackup = async (
    where = "backup",
    packageBackup?: (download: BackupDownload, signal: AbortSignal) => Promise<{ blob: Blob; filename: string }>,
  ): Promise<boolean> => {
    const who = session.get();
    if (!who?.admin) return false;
    const current = () => mounted && session.get() === who;
    ctx.area = where;
    ctx.problems = [];
    ctx.error = null;
    ctx.notice = null;
    ctx.busy = true;
    if (!packageBackup) backupRunning = "export";
    const { signal, unsubscribe } = backupSignal();
    try {
      const attempt = async () =>
        packageBackup
          ? await packageBackup(await openBackupDownload(signal), signal)
          : { blob: await downloadBackup(signal), filename: "librecanon-backup-" + new Date().toLocaleDateString("en-CA") + ".json.gz" };
      // Someone else's write cancels an export: on a busy evening one more run by itself usually gets through (SPEC §7).
      const archive = await attempt().catch((e: unknown) => {
        if (current() && e instanceof BackupRefused && e.refusal.error === "backup-version-changed") return attempt();
        throw e;
      });
      if (!current()) return false;
      const url = URL.createObjectURL(archive.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = archive.filename;
      a.click();
      URL.revokeObjectURL(url);
      const downloaded = `${packageBackup ? "Cycle archive" : "Backup"} downloaded.`;
      ctx.notice = `${downloaded} Keep it somewhere private and outside Cloudflare.`;
      ctx.toast(downloaded);
      if (!packageBackup) taken = $snapshot?.revision;
      return true;
    } catch (e) {
      if (current()) {
        if (e instanceof BackupRefused) {
          ctx.problems = e.refusal.problems ?? [];
          ctx.error = ctx.refusedWords(e.refusal);
          if (e.refusal.error === "signed-out") session.set(null);
        } else ctx.error = e instanceof Error ? e.message : "The backup could not be made.";
      }
      return false;
    } finally {
      unsubscribe();
      backupRunning = null;
      ctx.busy = false;
    }
  };
  let restoreFile = $state<File | null>(null);
  let restoreSure = $state(false);
  let restoreOpen = $state(false);
  // The backup's own visibility, read when the file is chosen: the confirmation to open the record is asked only when it would open it.
  let archiveVisibility = $state<string | null>(null);
  let parsing = $state(false);
  let backupInput: HTMLInputElement | undefined = $state();
  const chooseBackup = async (file: File | null) => {
    restoreFile = file;
    restoreOpen = false;
    restoreSure = false;
    archiveVisibility = null;
    parsing = file !== null;
    if (!file) return;
    try {
      const v = await readArchiveVisibility(file);
      if (restoreFile === file && typeof v === "string") archiveVisibility = v;
    } catch {
      // Not a backup: the Restore button says so when it is pressed.
    } finally {
      if (restoreFile === file) parsing = false;
    }
  };
  const opensRecord = $derived(
    archiveVisibility !== null && visibilityRank(archiveVisibility) > visibilityRank($snapshot?.visibility ?? "public"),
  );
  const restore = async () => {
    const file = restoreFile;
    if (!file) return;
    const { signal, unsubscribe } = backupSignal();
    backupRunning = "restore";
    const data = await ctx
      .run("backup", "Restored.", (_post, owner) => restoreBackup(file, opensRecord && restoreOpen, signal, undefined, owner))
      .finally(() => {
        unsubscribe();
        backupRunning = null;
      });
    if (data) {
      restoreFile = null;
      restoreSure = false;
      restoreOpen = false;
      archiveVisibility = null;
      if (backupInput) backupInput.value = ""; // choosing the same file again must fire a change
    }
  };

  export { exportBackup };
</script>

<section class="admin-section">
  <h3 id="admin-backup" tabindex="-1">Backup</h3>
  <p class="help">
    The backup holds everything, including names and unpublished work. The file is not encrypted: store it where only admins can read it.
  </p>
  <p class="help">A large record can take a few minutes. Keep this page open: any change to the record meanwhile cancels the run.</p>
  <div class="actions">
    <button class="btn" disabled={ctx.busy} aria-busy={backupRunning === "export"} onclick={() => void exportBackup()}>
      Export backup (.json.gz)
    </button>
  </div>
  <p class="meta">To read the committee’s work, use “Download full record” on Reports.</p>
  <div class="fields">
    <label class="field">
      Restore from a backup <input
        class="input"
        type="file"
        accept=".json,.gz,application/json,application/gzip"
        disabled={ctx.busy}
        bind:this={backupInput}
        onchange={(e) => void chooseBackup(e.currentTarget.files?.[0] ?? null)}
      />
    </label>
    <label class="field">
      <span>
        <input type="checkbox" checked={restoreSure} onchange={(e) => (restoreSure = e.currentTarget.checked)} /> I understand that restoring
        replaces every record here with the records in this file.
      </span>
    </label>
    {#if opensRecord}
      <label class="field">
        <span>
          <input type="checkbox" checked={restoreOpen} onchange={(e) => (restoreOpen = e.currentTarget.checked)} /> This backup makes the
          record {archiveVisibility === "public"
            ? "public (anyone can read it, names included)"
            : "redacted (anyone can read it, names hidden)"}; it is {$snapshot?.visibility} now. Restore it and open the record. This cannot be
          taken back: copies and caches may keep what was public.
        </span>
      </label>
    {/if}
  </div>
  <div class="actions">
    <button
      class="btn is-danger"
      disabled={ctx.busy || ctx.blocked || parsing || !restoreFile || !restoreSure || (opensRecord && !restoreOpen)}
      aria-busy={backupRunning === "restore"}
      onclick={() => void restore()}
    >
      Restore
    </button>
  </div>
  {@render report("backup")}
</section>
