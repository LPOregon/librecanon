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

export async function readArchiveVisibility(file: File): Promise<string | null> {
  for await (const item of readBackup(file)) {
    if (item.kind === "field" && item.key === "instanceSettings") {
      return isBackupRow(item.value) && typeof item.value.visibility === "string" ? item.value.visibility : null;
    }
  }
  return null;
}

export async function restoreBackup(
  file: File,
  confirmOpen: boolean,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  owner = browserSession.get()?.activityOwner ?? null,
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
      for await (const item of readBackup(file)) {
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
    finishing = true;
    const request = { session, ...(confirmOpen && { confirmOpen }) };
    let outcome = await post("restore/finish", request, signal, fetchImpl, headers, true);
    // A running sign-in check only delays the change: keep the validated upload and ask again.
    for (let waits = 0; waits < LEASE_WAITS && !outcome.ok && outcome.refusal.error === "sign-in-busy"; waits++) {
      await wait(10_000, signal);
      outcome = await post("restore/finish", request, signal, fetchImpl, headers, true);
    }
    finishing = false;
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
