import {
  BACKUP_FIELDS,
  BACKUP_FORMAT,
  BACKUP_PAGE_BYTES,
  BACKUP_PAGE_ITEMS,
  BACKUP_TABLES,
  encodeBackup,
  isBackupRow,
  readBackup,
  type ArchiveItem,
  type BackupRow,
} from "./backupFile";
import { refusalText, type Outcome, type Refusal, WriteUncertain, ownerHeader } from "./client";
import { fmtLocalDate } from "./format";
import { sha256Hex } from "./hash";
import { isNewName, isStoredName } from "./members";
import { session as browserSession } from "./session";
import { BACKUP_FORMAT_V } from "./snapshot";

const ATTEMPTS = 6; // per step, waiting 1, 2, 4, 8 then 16 seconds: Workers Free stops the odd step for CPU
const LEASE_WAITS = 8; // a sign-in check holds its lease for at most a minute
const encoder = new TextEncoder();

export class BackupRefused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusalText(refusal));
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

const interrupted = (status = 503): Refusal => ({ status, error: "backup-interrupted" });

/** One transfer step, repeated until answered: every step is safe to send again. Only `finish` changes the live record, so only there can an unanswered step leave the result unknown. */
async function post(
  path: string,
  body: BackupRow,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
  finish = false,
): Promise<Outcome> {
  let unanswered = false;
  const giveUp = (): Outcome => {
    if (unanswered) throw new WriteUncertain();
    signal.throwIfAborted();
    return { ok: false, refusal: interrupted() };
  };
  for (let failures = 0; ;) {
    if (signal.aborted) return giveUp();
    let response: Response;
    let data: unknown;
    try {
      response = await fetchImpl("/api/admin/" + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      });
      if (
        response.status === 401 ||
        response.type === "opaqueredirect" ||
        (response.status === 403 && !(response.headers.get("content-type") ?? "").includes("json"))
      ) {
        return { ok: false, refusal: { status: 401, error: "signed-out" } };
      }
      data = await response.json();
      if (!isBackupRow(data) || (response.status >= 500 && data.error !== "restore-storage-full")) throw new Error("unanswered");
    } catch {
      unanswered ||= finish;
      if (++failures >= ATTEMPTS) return giveUp();
      await wait(1000 * 2 ** (failures - 1), signal).catch(() => {});
      continue;
    }
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after") ?? "60");
      await wait((Number.isFinite(seconds) ? Math.max(1, Math.min(60, seconds)) : 60) * 1000, signal).catch(() => {});
      continue;
    }
    if (response.ok) return { ok: true, status: response.status, data };
    return {
      ok: false,
      refusal: {
        status: response.status,
        error: typeof data.error === "string" ? data.error : "refused",
        ...(Array.isArray(data.problems) && {
          problems: data.problems.filter((problem): problem is string => typeof problem === "string"),
        }),
      },
    };
  }
}

async function successful(
  path: string,
  body: BackupRow,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  headers: Record<string, string>,
): Promise<BackupRow> {
  const outcome = await post(path, body, signal, fetchImpl, headers);
  if (!outcome.ok) throw new BackupRefused(outcome.refusal);
  return outcome.data;
}

export type BackupDownload = {
  version: number;
  items: AsyncIterable<ArchiveItem>;
  verify(): Promise<void>;
};

export async function openBackupDownload(signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<BackupDownload> {
  const headers = ownerHeader();
  const start = await successful("export/start", {}, signal, fetchImpl, headers);
  const version = start.version;
  if (typeof version !== "number" || !isBackupRow(start.instanceSettings) || typeof start.exportedAt !== "string") {
    throw new Error("The backup could not be made.");
  }
  const populated = new Set(Array.isArray(start.tables) ? start.tables : BACKUP_TABLES);
  const header: BackupRow = {
    format: BACKUP_FORMAT,
    v: BACKUP_FORMAT_V,
    exportedAt: start.exportedAt,
    instanceSettings: start.instanceSettings,
  };
  async function* entries(): AsyncGenerator<ArchiveItem> {
    for (const key of BACKUP_FIELDS) yield { kind: "field", key, value: header[key] };
    for (const table of BACKUP_TABLES) {
      yield { kind: "start", table };
      let after: unknown = null;
      if (populated.has(table))
        do {
          const page = await successful("export/page", { version, table, after }, signal, fetchImpl, headers);
          if (!Array.isArray(page.rows) || (page.next !== null && typeof page.next !== "string"))
            throw new Error("The backup could not be made.");
          for (const row of page.rows) {
            if (!isBackupRow(row)) throw new Error("The backup could not be made.");
            yield { kind: "row", table, row };
          }
          after = page.next;
        } while (after !== null);
      yield { kind: "end", table };
    }
  }
  return {
    version,
    items: entries(),
    async verify() {
      while ((await successful("export/end", { version }, signal, fetchImpl, headers)).done !== true) signal.throwIfAborted();
    },
  };
}

/** The stream as a Blob. Reading it ourselves keeps a refusal as it was thrown: browsers' `Response.blob()` puts their own error in its place. */
export async function blobOf(stream: ReadableStream<Uint8Array<ArrayBuffer>>, type: string): Promise<Blob> {
  const parts: BlobPart[] = [];
  const reader = stream.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value);
  return new Blob(parts, { type });
}

export async function downloadBackup(signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<Blob> {
  const archive = await openBackupDownload(signal, fetchImpl);
  // Keep the compressed output private until all integrity and version checks succeed.
  const bytes = encodeBackup(archive.items).pipeThrough(new CompressionStream("gzip"));
  const blob = await blobOf(bytes, "application/gzip");
  await archive.verify();
  return blob;
}

/** What a backup file holds, for the admin to check before restoring it. An idea not yet filed is not counted as a proposal. */
export type ArchiveSummary = { exportedAt: string; visibility: string | null; proposals: number; people: number; editions: number } & {
  /** People on the roster whose name is an email address, which v0.11.0 accepted (SPEC §10). */ addressNames: number;
};

/** Reads the whole file, so one that is cut short or damaged is refused here too. */
export async function readArchiveSummary(file: File, signal: AbortSignal): Promise<ArchiveSummary> {
  const summary: ArchiveSummary = { exportedAt: "", visibility: null, proposals: 0, people: 0, editions: 0, addressNames: 0 };
  for await (const item of readBackup(file, signal)) {
    if (item.kind === "field") {
      if (item.key === "exportedAt") summary.exportedAt = String(item.value);
      if (item.key === "instanceSettings" && isBackupRow(item.value) && typeof item.value.visibility === "string")
        summary.visibility = item.value.visibility;
    } else if (item.kind === "row") {
      if (item.table === "proposals" && item.row.number !== null) summary.proposals++;
      if (item.table === "members") {
        summary.people++;
        if (isStoredName(item.row.name) && !isNewName(item.row.name)) summary.addressNames++;
      }
      if (item.table === "editions") summary.editions++;
    }
  }
  return summary;
}

/** "Backup of 17 Nov 2026, 09:00: 27 proposals, 8 people, 2 editions." The date is the file's own word, so one that is no date is left out. */
export function archiveWords({ exportedAt, proposals, people, editions }: ArchiveSummary): string {
  const count = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
  const made = Number.isNaN(Date.parse(exportedAt)) ? "" : ` of ${fmtLocalDate(exportedAt, true)}`;
  return `Backup${made}: ${[count(proposals, "proposal"), count(people, "person", "people"), count(editions, "edition")].join(", ")}.`;
}

/** What to do about names that are email addresses; "" when there is none. */
export const addressNamesWords = ({ addressNames: n }: ArchiveSummary): string =>
  n === 0
    ? ""
    : n === 1
      ? "1 person in this backup has an email address as their name. Rename them in People after the restore; what they already wrote keeps the old name."
      : `${n.toLocaleString("en-US")} people in this backup have an email address as their name. Rename them in People after the restore; what they already wrote keeps the old name.`;

/** Rejects when `signal` is aborted: what an open question is raced against. */
const aborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });

/** Nobody said yes, or somebody said stop, before the restore was made. */
export const restoreStopped = () => new Error("The restore was cancelled. Nothing was restored.");

/**
 * Uploads, checks and installs a backup. `confirmRights` shows the admin who gains rights by it (SPEC §7) and answers whether to go on; the
 * validated upload waits for the answer.
 */
export async function restoreBackup(
  file: File,
  confirmOpen: boolean,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  owner = browserSession.get()?.activityOwner ?? null,
  confirmRights?: (lines: string[]) => Promise<boolean>,
): Promise<Outcome> {
  const headers = ownerHeader(owner);
  const requestId = crypto.randomUUID();
  let session: string | undefined;
  let finishing = false;
  let finished = false;
  try {
    const start = await successful("restore/start", { requestId }, signal, fetchImpl, headers);
    if (start.session !== requestId || start.nextSeq !== 0) throw new BackupRefused(interrupted(502));
    session = requestId;
    let seq = 0;
    let items: ArchiveItem[] = [];
    let bytes = 0;
    const flush = async () => {
      if (!items.length) return;
      const ack = await successful("restore/chunk", { session, seq, items }, signal, fetchImpl, headers);
      if (ack.nextSeq !== seq + 1) throw new BackupRefused(interrupted(502));
      seq++;
      items = [];
      bytes = 0;
    };
    try {
      for await (const item of readBackup(file, signal)) {
        signal.throwIfAborted();
        const size = encoder.encode(JSON.stringify(item)).length + 1;
        // Half an export page: staging a row costs the Worker more than reading one.
        if (bytes + size > BACKUP_PAGE_BYTES / 2 || items.length >= BACKUP_PAGE_ITEMS / 2) await flush();
        items.push(item);
        bytes += size;
      }
    } catch (error) {
      if (error instanceof BackupRefused || signal.aborted) throw error;
      return { ok: false, refusal: { status: 400, error: "invalid-backup-file" } };
    }
    await flush();
    await successful("restore/seal", { session, nextSeq: seq }, signal, fetchImpl, headers);
    while ((await successful("restore/validate", { session }, signal, fetchImpl, headers)).done !== true) signal.throwIfAborted();
    const request: BackupRow = { session, ...(confirmOpen && { confirmOpen }) };
    const finish = async (): Promise<Outcome> => {
      // A running sign-in check only delays the change: keep the validated upload and ask again.
      for (let waits = 0; ; waits++) {
        finishing = true;
        const outcome = await post("restore/finish", request, signal, fetchImpl, headers, true);
        finishing = false;
        if (outcome.ok || outcome.refusal.error !== "sign-in-busy" || waits === LEASE_WAITS) return outcome;
        await wait(10_000, signal);
      }
    };
    let outcome = await finish();
    while (confirmRights && !outcome.ok && outcome.refusal.error === "confirm-required" && outcome.refusal.problems?.length) {
      const lines = outcome.refusal.problems;
      if (!(await Promise.race([confirmRights(lines), aborted(signal)]))) throw restoreStopped();
      request.confirmRights = await sha256Hex(JSON.stringify(lines)); // exactly the list that was read
      outcome = await finish();
    }
    finished = outcome.ok;
    return outcome;
  } catch (error) {
    if (error instanceof BackupRefused) return { ok: false, refusal: error.refusal };
    throw error;
  } finally {
    if (session && !finished && !finishing) {
      // Best effort: an upload left behind expires, and the same admin's next restore replaces it.
      await fetchImpl("/api/admin/restore/cancel", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ session }),
        redirect: "manual",
        signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    }
  }
}
