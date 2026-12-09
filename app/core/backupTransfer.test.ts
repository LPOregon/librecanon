import { gzipSync, gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { BACKUP_TABLES } from "./backupFile";
import { downloadBackup, restoreBackup } from "./backupTransfer";
import { WriteUncertain } from "./client";
import { BACKUP_FORMAT_V } from "./snapshot";

const settings = { visibility: "private", data_version: 8 };
const header = { version: 8, exportedAt: "2026-12-05", instanceSettings: settings, tables: BACKUP_TABLES };
const archive = {
  format: "librecanon-backup",
  v: BACKUP_FORMAT_V,
  exportedAt: header.exportedAt,
  instanceSettings: settings,
  ...Object.fromEntries(BACKUP_TABLES.map((table) => [table, []])),
};
const signal = new AbortController().signal;

it("drains validation before handing the browser a complete gzip download", async () => {
  let ends = 0;
  const send = vi.fn<typeof fetch>(async (path) => {
    if (String(path).endsWith("/start")) return Response.json(header);
    if (String(path).endsWith("/end")) return Response.json({ done: ++ends === 2 });
    return Response.json({ rows: [], next: null });
  });
  const file = await downloadBackup(signal, send);
  expect(JSON.parse(gunzipSync(Buffer.from(await file.arrayBuffer())).toString())).toEqual(archive);
  expect(ends).toBe(2);
});

it("does not seal or install an archive with a broken gzip trailer", async () => {
  const bytes = new Uint8Array(gzipSync(JSON.stringify(archive)));
  bytes[bytes.length - 8] = bytes[bytes.length - 8]! ^ 1;
  const send = vi.fn<typeof fetch>(async (path, request) => {
    const body = JSON.parse(String(request?.body));
    return Response.json(String(path).endsWith("/start") ? { session: body.requestId, nextSeq: 0 } : { nextSeq: body.seq + 1 });
  });
  const outcome = await restoreBackup(new File([bytes], "bad.json.gz"), false, signal, send);
  expect(outcome.ok).toBe(false);
  expect(send.mock.calls.map(([path]) => path)).not.toContain("/api/admin/restore/finish");
  expect(send.mock.calls.map(([path]) => path)).not.toContain("/api/admin/restore/seal");
});

it("retries the same download step after rate limiting", async () => {
  vi.useFakeTimers();
  let starts = 0;
  try {
    const send = vi.fn<typeof fetch>(async (path) => {
      if (String(path).endsWith("/start")) {
        if (++starts === 1) return Response.json({ error: "rate-limited" }, { status: 429, headers: { "retry-after": "1" } });
        return Response.json({ ...header, tables: [] });
      }
      return Response.json({ done: true });
    });
    const downloading = downloadBackup(signal, send);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await downloading).size).toBeGreaterThan(0);
    expect(starts).toBe(2);
    expect(send.mock.calls[0]?.[1]?.body).toEqual(send.mock.calls[1]?.[1]?.body);
  } finally {
    vi.useRealTimers();
  }
});

/** A restore server whose steps succeed unless `answer` says otherwise. */
function server(answer: (step: string, count: number) => Response | undefined) {
  const counts: Record<string, number> = {};
  const send = vi.fn<typeof fetch>(async (path, request) => {
    const step = String(path).split("/").at(-1)!;
    counts[step] = (counts[step] ?? 0) + 1;
    const body = JSON.parse(String(request?.body));
    return (
      answer(step, counts[step]!) ??
      (step === "start"
        ? Response.json({ session: body.requestId, nextSeq: 0 })
        : step === "chunk"
          ? Response.json({ nextSeq: body.seq + 1 })
          : step === "finish"
            ? Response.json({ ok: true }, { status: 201 })
            : Response.json({ done: true }))
    );
  });
  return { send, counts };
}
const plain = () => new File([JSON.stringify(archive)], "backup.json");
const unavailable = () => Response.json({ error: "unavailable" }, { status: 503 });

async function restored(send: typeof fetch) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let settled = false;
    const result = restoreBackup(plain(), false, signal, send)
      .then(
        (outcome) => ({ outcome }),
        (error: unknown) => ({ error }),
      )
      .finally(() => {
        settled = true;
      });
    // Reading the file is real I/O, so the waits between attempts are advanced as they are scheduled.
    while (!settled) {
      await vi.advanceTimersByTimeAsync(1000);
      await new Promise((resolve) => setImmediate(resolve));
    }
    return await result;
  } finally {
    vi.useRealTimers();
  }
}

it("repeats an unanswered step before finish, and gives up without calling the record uncertain", async () => {
  const once = server((step, count) => (step === "validate" && count === 1 ? unavailable() : undefined));
  expect(await restored(once.send)).toMatchObject({ outcome: { ok: true } });
  const never = server((step) => (step === "validate" ? unavailable() : undefined));
  expect(await restored(never.send)).toMatchObject({ outcome: { ok: false, refusal: { error: "backup-interrupted" } } });
  expect(never.counts).toMatchObject({ validate: 6, cancel: 1 });
  expect(never.counts.finish).toBeUndefined();
});

it("keeps the validated upload while a sign-in check runs, and reports an unanswered finish as uncertain", async () => {
  const busy = server((step, count) =>
    step === "finish" && count < 3 ? Response.json({ error: "sign-in-busy" }, { status: 409 }) : undefined,
  );
  expect(await restored(busy.send)).toMatchObject({ outcome: { ok: true } });
  expect(busy.counts).toMatchObject({ finish: 3 });
  expect(busy.counts.cancel).toBeUndefined();
  const silent = server((step) => (step === "finish" ? unavailable() : undefined));
  expect(await restored(silent.send)).toMatchObject({ error: expect.any(WriteUncertain) });
  expect(silent.counts.cancel).toBeUndefined();
});

it("ends a cancelled transfer as cancelled, not as an uncertain write", async () => {
  const operation = new AbortController();
  const { send, counts } = server((step) => {
    if (step === "validate") operation.abort();
    return undefined;
  });
  await expect(restoreBackup(plain(), false, operation.signal, send)).rejects.toMatchObject({ name: "AbortError" });
  expect(counts.finish).toBeUndefined();
});
