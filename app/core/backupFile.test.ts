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
async function collect(file: Blob) {
  const items: ArchiveItem[] = [];
  for await (const item of readBackup(file)) items.push(item);
  return items;
}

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
