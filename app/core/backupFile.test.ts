import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { BACKUP_TABLES, encodeBackup, readBackup, type ArchiveItem } from "./backupFile";
import { BACKUP_FORMAT_V } from "./snapshot";

const archive = {
  comments: [{ body: 'a 🐿️ `"]{}\\\n' + '\\"'.repeat(50_000), quote: null }],
  instanceSettings: { visibility: "private" },
  v: BACKUP_FORMAT_V,
  format: "librecanon-backup",
  exportedAt: "2026-12-05T00:00:00.000Z",
  ...Object.fromEntries(BACKUP_TABLES.filter((table) => table !== "comments").map((table) => [table, []])),
};
const plain = JSON.stringify(archive);
async function collectWith(...read: Parameters<typeof readBackup>) {
  const items: ArchiveItem[] = [];
  for await (const item of readBackup(...read)) items.push(item);
  return items;
}
const collect = (file: Blob) => collectWith(file);

it("reads reordered JSON, split UTF-8 and gzip identically", async () => {
  const bytes = new TextEncoder().encode(plain);
  class SplitBlob extends Blob {
    override stream() {
      let i = 0;
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull(controller) {
          if (i === bytes.length) controller.close();
          else {
            controller.enqueue(bytes.slice(i, i + 19));
            i += Math.min(19, bytes.length - i);
          }
        },
      });
    }
  }
  const items = await collect(new SplitBlob([bytes]));
  expect(await collect(new Blob([new Uint8Array(gzipSync(bytes))]))).toEqual(items);
  expect(
    await new Response(
      encodeBackup(
        (async function* () {
          yield* items;
        })(),
      ),
    ).json(),
  ).toEqual(archive);
});

it("reads the admin log as empty in a backup made before there was one, and no other table", async () => {
  const without = (table: string) => new Blob([JSON.stringify(Object.fromEntries(Object.entries(archive).filter(([k]) => k !== table)))]);
  expect((await collect(without("auditLog"))).slice(-2)).toEqual([
    { kind: "start", table: "auditLog" },
    { kind: "end", table: "auditLog" },
  ]);
  for (const table of BACKUP_TABLES.filter((name) => name !== "auditLog")) await expect(collect(without(table)), table).rejects.toThrow();
});

it("rejects a gzip with a corrupt trailer even when all JSON bytes can be read", async () => {
  const bytes = new Uint8Array(gzipSync(plain));
  bytes[bytes.length - 8] = bytes[bytes.length - 8]! ^ 1;
  await expect(collect(new Blob([bytes]))).rejects.toThrow();
  await expect(collect(new Blob([bytes.slice(0, -8)]))).rejects.toThrow();
});

it.each([
  plain.replace('"sets":[]', '"sets":[],"sets":[]'),
  plain.replace(',"sets":[]', ""),
  plain.replace('"sets":[]', '"sets":[{},]'),
  plain.slice(0, -1),
  plain + "{}",
])("rejects ambiguous or incomplete archive %#", async (input) => {
  await expect(collect(new Blob([input]))).rejects.toThrow();
});

/** A file of `total` characters of which all but the archive are spaces, handed over 64 KB at a time without holding them. */
class PaddedBlob extends Blob {
  given = 0;
  constructor(private readonly total: number) {
    super(["{"]);
  }
  override stream() {
    const spaces = new Uint8Array(65_536).fill(32);
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull: async (controller) => {
        await new Promise((resolve) => setImmediate(resolve));
        if (this.given >= this.total) return controller.close();
        this.given += spaces.length;
        controller.enqueue(spaces);
      },
    });
  }
}

it("stops at the most a backup may hold unpacked, spaces included", async () => {
  const file = new PaddedBlob(100_000_000);
  await expect(collectWith(file, undefined, 1_000_000)).rejects.toThrow("not a complete LibreCanon backup");
  expect(file.given).toBeLessThan(2_000_000);
  expect((await collectWith(new Blob([plain]), undefined, plain.length)).length).toBeGreaterThan(0);
  await expect(collectWith(new Blob([plain]), undefined, plain.length - 1)).rejects.toThrow();
});

it("can be cancelled while it reads and has found nothing", async () => {
  const operation = new AbortController();
  const file = new PaddedBlob(100_000_000);
  setTimeout(() => operation.abort(new Error("Stopped.")), 5);
  await expect(collectWith(file, operation.signal)).rejects.toThrow("Stopped.");
  expect(file.given).toBeLessThan(100_000_000);
});

it("writes no backup larger than it can read back", async () => {
  async function* items(): AsyncGenerator<ArchiveItem> {
    yield { kind: "start", table: "comments" };
    for (let i = 0; i < 100; i++) yield { kind: "row", table: "comments", row: { body: "x".repeat(1000) } };
  }
  await expect(new Response(encodeBackup(items(), 50_000)).text()).rejects.toThrow("too large for one backup file");
  expect(await new Response(encodeBackup(items(), 200_000)).text()).toContain("xxx");
});
