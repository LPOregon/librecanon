import { gzipSync, gunzipSync } from "node:zlib";
import { expect, it, vi } from "vitest";
import { BACKUP_TABLES } from "./backupFile";
import { addressNamesWords, archiveWords, downloadBackup, readArchiveSummary, restoreBackup } from "./backupTransfer";
import { sha256Hex } from "./hash";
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

const confirm = (problems: string[]) => Response.json({ error: "confirm-required", problems }, { status: 409 });
const finishes = (send: ReturnType<typeof server>["send"]) =>
  send.mock.calls.filter(([path]) => String(path).endsWith("/finish")).map(([, init]) => JSON.parse(String(init?.body)));

it("shows who gains rights, and finishes the same upload with that list confirmed", async () => {
  const lines = ["Admin: Sam Whitlock", "Chair of Bylaws: Theo Brandt"];
  const { send, counts } = server((step, count) => (step === "finish" && count === 1 ? confirm(lines) : undefined));
  const ask = vi.fn(async (_: string[]) => true);
  expect(await restoreBackup(plain(), true, signal, send, null, ask)).toMatchObject({ ok: true });
  expect(ask.mock.calls).toEqual([[lines]]);
  const [first, second] = finishes(send);
  expect(first).toEqual({ session: expect.any(String), confirmOpen: true });
  expect(second).toEqual({ ...first, confirmRights: await sha256Hex(JSON.stringify(lines)) });
  expect(counts).toMatchObject({ start: 1, seal: 1, finish: 2 });
  expect(counts.cancel).toBeUndefined();
});

it("asks again for a list that changed, and cancels the upload when the answer is no", async () => {
  const lists = [["Admin: Sam Whitlock"], ["Admin: Sam Whitlock", "Admin: Dev Anand"]];
  const { send, counts } = server((step, count) => (step === "finish" ? confirm(lists[count - 1]!) : undefined));
  const ask = vi.fn(async (lines: string[]) => lines.length === 1);
  await expect(restoreBackup(plain(), false, signal, send, null, ask)).rejects.toThrow("Nothing was restored.");
  expect(ask.mock.calls).toEqual(lists.map((list) => [list]));
  expect(counts).toMatchObject({ finish: 2, cancel: 1 });
});

it("cancels the upload when the transfer is ended while the list is on screen", async () => {
  const operation = new AbortController();
  const { send, counts } = server((step) => (step === "finish" ? confirm(["Admin: Sam Whitlock"]) : undefined));
  const ask = () => {
    setTimeout(() => operation.abort(new Error("Stopped.")), 1);
    return new Promise<boolean>(() => {});
  };
  await expect(restoreBackup(plain(), false, operation.signal, send, null, ask)).rejects.toThrow("Stopped.");
  expect(counts).toMatchObject({ finish: 1, cancel: 1 });
});

it("hands back the refusal where nobody can be asked, and for a site that would open", async () => {
  const open = server((step) => (step === "finish" ? Response.json({ error: "confirm-required" }, { status: 409 }) : undefined));
  const ask = vi.fn(async () => true);
  expect(await restoreBackup(plain(), false, signal, open.send, null, ask)).toMatchObject({ refusal: { error: "confirm-required" } });
  expect(ask).not.toHaveBeenCalled();
  const alone = server((step) => (step === "finish" ? confirm(["Admin: Sam Whitlock"]) : undefined));
  expect(await restoreBackup(plain(), false, signal, alone.send)).toMatchObject({ refusal: { problems: ["Admin: Sam Whitlock"] } });
});

it("says what a backup holds: when it was made, who could read the site, and its proposals, people and editions", async () => {
  const rows = {
    proposals: [{ number: 1 }, { number: 2 }, { number: null }],
    members: [{ name: "Pat Member" }, { name: "pat@example.org" }],
    editions: [{}],
  };
  const file = new File([gzipSync(JSON.stringify({ ...archive, ...rows }))], "backup.json.gz");
  expect(await readArchiveSummary(file, signal)).toEqual({
    exportedAt: "2026-12-05",
    visibility: "private",
    proposals: 2,
    people: 2,
    editions: 1,
    addressNames: 1,
  });
  await expect(readArchiveSummary(new File(["nonsense"], "b.json"), signal)).rejects.toThrow();
});

it("puts what a backup holds in words", () => {
  const holds = { exportedAt: "2026-12-05", visibility: "private", proposals: 1, people: 1200, editions: 0, addressNames: 0 };
  expect(archiveWords(holds)).toBe("Backup of 2026-12-05: 1 proposal, 1,200 people, 0 editions.");
  expect(archiveWords({ ...holds, exportedAt: "2026-12-05T12:00:00Z" })).toMatch(/^Backup of 5 Dec 2026, \d\d:00: 1 proposal/);
  expect(archiveWords({ ...holds, exportedAt: "the day before" })).toBe("Backup: 1 proposal, 1,200 people, 0 editions.");
  expect(addressNamesWords(holds)).toBe("");
  expect(addressNamesWords({ ...holds, addressNames: 1 })).toMatch(/^1 person in this backup has an email address as their name\./);
  expect(addressNamesWords({ ...holds, addressNames: 2 })).toMatch(/^2 people in this backup have an email address as their name\./);
});
