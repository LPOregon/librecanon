<script lang="ts">
  // Backup (SPEC §7, §11): export the whole record, or restore from an archive. The archive holds every table whole, names and
  // unpublished work included, and never a key, or an address but as a name v0.11.0 took (SPEC §10).
  import { onDestroy } from "svelte";
  import type { Snippet } from "svelte";
  import { OPENING, visibilityRank } from "../../core/admin";
  import {
    addressNamesWords,
    archiveWords,
    BackupRefused,
    downloadBackup,
    openBackupDownload,
    readArchiveSummary,
    restoreBackup,
    restoreStopped,
    type ArchiveSummary,
    type BackupDownload,
  } from "../../core/backupTransfer";
  import { today } from "../../core/format";
  import { session } from "../../core/session";
  import { snapshot } from "../../core/state";
  import Sheet from "../Sheet.svelte";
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
    reading?.abort();
  });
  let heading: HTMLElement | undefined = $state();
  /** Stops the run under way; the button goes with it, so the focus moves to the section first. */
  const cancel = () => {
    heading?.focus();
    backupOperation?.abort(backupRunning === "export" ? new Error("The download was cancelled.") : restoreStopped());
  };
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
  // Backup (SPEC §7, §11): the archive holds every table whole, names and unpublished work included, and never a key.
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
          : { blob: await downloadBackup(signal), filename: "librecanon-backup-" + today() + ".json.gz" };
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
  // What the file holds, read when it is chosen: shown before the tick, and its visibility decides whether opening the site is asked about.
  let archive = $state<ArchiveSummary | null>(null);
  let reading: AbortController | undefined;
  let parsing = $state(false);
  let backupInput: HTMLInputElement | undefined = $state();
  const chooseBackup = async (file: File | null) => {
    restoreFile = file;
    restoreOpen = false;
    restoreSure = false;
    archive = null;
    parsing = file !== null;
    reading?.abort();
    if (!file) return;
    const mine = (reading = new AbortController());
    try {
      const held = await readArchiveSummary(file, mine.signal);
      if (reading === mine) archive = held;
    } catch {
      // Not a backup: the Restore button says so when it is pressed.
    } finally {
      if (reading === mine) parsing = false;
    }
  };
  const opensRecord = $derived(
    !!archive?.visibility && visibilityRank(archive.visibility) > visibilityRank($snapshot?.visibility ?? "public"),
  );
  // Who gains rights by the restore, asked once the whole file has been checked: the upload waits for the answer.
  let rights = $state<string[]>([]);
  let rightsOpen = $state(false);
  let answerRights: ((yes: boolean) => void) | undefined;
  const confirmRights = (lines: string[]) =>
    new Promise<boolean>((resolve) => {
      rights = lines;
      answerRights = resolve;
      rightsOpen = true;
    });
  const answer = (yes: boolean) => {
    answerRights?.(yes);
    answerRights = undefined;
    rightsOpen = false;
  };
  // Escape and Close are a no.
  $effect(() => {
    if (!rightsOpen) answer(false);
  });
  const restore = async () => {
    const file = restoreFile;
    if (!file) return;
    const { signal, unsubscribe } = backupSignal();
    backupRunning = "restore";
    const data = await ctx
      .run("backup", archive ? `Restored. ${archiveWords(archive)}` : "Restored.", (_post, owner) =>
        restoreBackup(file, opensRecord && restoreOpen, signal, undefined, owner, confirmRights),
      )
      .finally(() => {
        unsubscribe();
        backupRunning = null;
        answer(false);
      });
    if (data) {
      restoreFile = null;
      restoreSure = false;
      restoreOpen = false;
      archive = null;
      if (backupInput) backupInput.value = ""; // choosing the same file again must fire a change
    }
  };

  export { exportBackup };
</script>

<section class="admin-section">
  <h3 id="admin-backup" tabindex="-1" bind:this={heading}>Backup</h3>
  <p class="help">
    The backup holds everything, including names and unpublished work. The file is not encrypted: store it where only admins can read it.
  </p>
  <div class="actions">
    <button
      class="btn"
      title="Download the whole site's record. A large one can take a few minutes."
      disabled={ctx.busy}
      aria-busy={backupRunning === "export"}
      onclick={() => void exportBackup()}
    >
      Export backup (.json.gz)
    </button>
    {#if backupRunning === "export"}<button class="btn is-plain" onclick={cancel}>Cancel</button>{/if}
  </div>
  {#if backupRunning}<p class="help is-state">Keep this page open. Any change to the record cancels the run.</p>{/if}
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
    <p class="meta" aria-live="polite">{parsing ? "Reading the file…" : archive ? archiveWords(archive) : ""}</p>
    <div aria-live="polite">
      {#if archive?.addressNames}<p class="help is-state">{addressNamesWords(archive)}</p>{/if}
    </div>
    <label class="field">
      <span>
        <input type="checkbox" checked={restoreSure} onchange={(e) => (restoreSure = e.currentTarget.checked)} /> I understand that restoring
        replaces every record here with the records in this file, including who is an admin.
      </span>
    </label>
    {#if opensRecord}
      <label class="field">
        <span>
          <input type="checkbox" checked={restoreOpen} onchange={(e) => (restoreOpen = e.currentTarget.checked)} /> This backup makes the
          record {archive?.visibility === "public"
            ? "public (anyone can read it, names included)"
            : "redacted (anyone can read it, names hidden)"}; it is {$snapshot?.visibility} now. Restore it and open the record.
          {OPENING[$snapshot?.visibility === "private" ? "private" : "redacted"]}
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
    {#if backupRunning === "restore"}<button class="btn is-plain" onclick={cancel}>Cancel</button>{/if}
  </div>
  {@render report("backup")}
</section>

<Sheet bind:open={rightsOpen} title="Who gains rights">
  <p>After this restore these people gain rights:</p>
  <ul>
    {#each rights as line, i (i)}<li>{line}</li>{/each}
  </ul>
  <div class="actions">
    <button class="btn is-danger" onclick={() => answer(true)}>Restore and give these rights</button>
    <button class="btn is-plain" onclick={() => answer(false)}>Cancel</button>
  </div>
</Sheet>
