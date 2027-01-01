import { BACKUP_FORMAT_V } from "./snapshot";

export const BACKUP_FORMAT = "librecanon-backup";
export const MAX_BACKUP_ROW_BYTES = 2_000_000;
export const MAX_ENCODED_BACKUP_ROW = 6 * MAX_BACKUP_ROW_BYTES + 16_384;
/** The most characters of JSON one backup may hold: an export stops there, so whatever it writes can be read back. */
const MAX_BACKUP_CHARACTERS = 512 * 1024 * 1024;
/** One transfer step: about this much of the archive, or this many items, whichever comes first. */
export const BACKUP_PAGE_BYTES = 512 * 1024;
export const BACKUP_PAGE_ITEMS = 500;
/** An ISO 8601 UTC time as the Worker writes one (`new Date().toISOString()`, seconds optional). */
export const isInstant = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(v) && !Number.isNaN(Date.parse(v));
export const BACKUP_FIELDS = ["format", "v", "exportedAt", "instanceSettings"] as const;
export const BACKUP_TABLES = [
  "sets",
  "documents",
  "baseTexts",
  "members",
  "memberRoles",
  "proposals",
  "proposalRevisions",
  "passageIdeas",
  "passageSuggestions",
  "minorityReports",
  "minoritySigners",
  "comments",
  "statusEvents",
  "reportRationales",
  "editions",
  "auditLog",
] as const;

/**
 * The tables added since v0.11.0: a backup made before one existed has no key for it, and it is read as empty (SPEC §7). Nothing says which
 * release made a file, so a later backup that has lost its `auditLog` reads as one with an empty log too; a restore removes no log row.
 */
const LATER_TABLES: readonly BackupTable[] = ["auditLog"];

export type BackupTable = (typeof BACKUP_TABLES)[number];
type BackupField = (typeof BACKUP_FIELDS)[number];
export type BackupRow = Record<string, unknown>;
export type ArchiveItem =
  | { kind: "field"; key: BackupField; value: unknown }
  | { kind: "start"; table: BackupTable }
  | { kind: "row"; table: BackupTable; row: BackupRow }
  | { kind: "end"; table: BackupTable };

const encoder = new TextEncoder();
const whitespace = /[ \t\n\r]/;

export const isBackupRow = (value: unknown): value is BackupRow => typeof value === "object" && value !== null && !Array.isArray(value);

function invalid(): never {
  throw new Error("That file is not a complete LibreCanon backup.");
}

/** Keep one JSON value and one stream chunk at a time. JSON.parse checks the grammar within a value. */
class JsonReader {
  private buffer = "";
  private offset = 0;
  private eof = false;
  private total = 0;

  constructor(
    private readonly stream: ReadableStreamDefaultReader<string>,
    private readonly signal: AbortSignal | undefined,
    private readonly most: number,
  ) {}

  private async refill(): Promise<boolean> {
    if (this.offset < this.buffer.length) return true;
    if (this.eof) return false;
    this.signal?.throwIfAborted();
    const part = await this.stream.read();
    this.eof = part.done;
    this.buffer = part.value ?? "";
    this.offset = 0;
    this.total += this.buffer.length;
    if (this.total > this.most) invalid();
    return !this.eof;
  }

  async peek(): Promise<string | undefined> {
    while (await this.refill()) {
      while (this.offset < this.buffer.length) {
        const character = this.buffer[this.offset]!;
        if (!whitespace.test(character)) return character;
        this.offset++;
      }
    }
  }

  async take(character: string): Promise<void> {
    if ((await this.peek()) !== character) invalid();
    this.offset++;
  }

  async value(limit = MAX_ENCODED_BACKUP_ROW): Promise<unknown> {
    if ((await this.peek()) === undefined) invalid();
    const parts: string[] = [];
    let length = 0;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    let complete = false;
    while (!complete && (await this.refill())) {
      const start = this.offset;
      for (; this.offset < this.buffer.length; this.offset++) {
        const c = this.buffer[this.offset]!;
        if (quoted) {
          if (escaped) escaped = false;
          else if (c === "\\") escaped = true;
          else if (c === '"') quoted = false;
        } else if (c === '"') quoted = true;
        else if (c === "[" || c === "{") depth++;
        else if (depth && (c === "]" || c === "}")) depth--;
        else if (!depth && (c === ":" || c === "," || c === "]" || c === "}" || whitespace.test(c))) {
          complete = true;
          break;
        }
      }
      length += this.offset - start;
      if (length > limit) invalid();
      parts.push(this.buffer.slice(start, this.offset));
    }
    const raw = parts.join("");
    if (encoder.encode(raw).length > limit) invalid();
    return JSON.parse(raw) as unknown;
  }
}

/** The archive's items in the file's order. `signal` ends the reading between two pieces of the file, whatever has been found in them. */
export async function* readBackup(file: Blob, signal?: AbortSignal, most = MAX_BACKUP_CHARACTERS): AsyncGenerator<ArchiveItem> {
  const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const bytes = signature[0] === 0x1f && signature[1] === 0x8b ? file.stream().pipeThrough(new DecompressionStream("gzip")) : file.stream();
  const stream = bytes.pipeThrough(new TextDecoderStream("utf-8", { fatal: true })).getReader();
  const reader = new JsonReader(stream, signal, most);
  const seen = new Set<string>();
  try {
    await reader.take("{");
    while ((await reader.peek()) !== "}") {
      if (seen.size) await reader.take(",");
      const key = await reader.value(1024);
      if (typeof key !== "string" || seen.has(key)) invalid();
      seen.add(key);
      await reader.take(":");
      const table = BACKUP_TABLES.find((name) => name === key);
      if (table !== undefined) {
        await reader.take("[");
        yield { kind: "start", table };
        let first = true;
        while ((await reader.peek()) !== "]") {
          if (!first) await reader.take(",");
          const row = await reader.value();
          if (!isBackupRow(row)) invalid();
          yield { kind: "row", table, row };
          first = false;
        }
        await reader.take("]");
        yield { kind: "end", table };
      } else {
        const field = BACKUP_FIELDS.find((name) => name === key);
        if (!field && key !== "confirmOpen") invalid();
        const value = await reader.value();
        if (
          (field === "format" && value !== BACKUP_FORMAT) ||
          (field === "v" && value !== BACKUP_FORMAT_V) ||
          (field === "exportedAt" && typeof value !== "string") ||
          (field === "instanceSettings" && !isBackupRow(value))
        )
          invalid();
        if (field) yield { kind: "field", key: field, value };
      }
    }
    await reader.take("}");
    for (const table of LATER_TABLES) {
      if (seen.has(table)) continue;
      seen.add(table);
      yield { kind: "start", table };
      yield { kind: "end", table };
    }
    // Reading through EOF also verifies the gzip checksum and trailer.
    if ((await reader.peek()) !== undefined || [...BACKUP_FIELDS, ...BACKUP_TABLES].some((key) => !seen.has(key))) invalid();
  } finally {
    await stream.cancel().catch(() => {});
    stream.releaseLock();
  }
}

export function encodeBackup(items: AsyncIterable<ArchiveItem>, most = MAX_BACKUP_CHARACTERS): ReadableStream<Uint8Array<ArrayBuffer>> {
  async function* parts() {
    yield "{";
    let first = true;
    let firstRow = true;
    for await (const item of items) {
      if (item.kind === "field" || item.kind === "start") {
        const key = item.kind === "field" ? item.key : item.table;
        yield (first ? "" : ",") + JSON.stringify(key) + ":" + (item.kind === "field" ? JSON.stringify(item.value) : "[");
        first = false;
        firstRow = true;
      } else if (item.kind === "end") yield "]";
      else {
        yield (firstRow ? "" : ",") + JSON.stringify(item.row);
        firstRow = false;
      }
    }
    yield "}";
  }
  const source = parts();
  let total = 0;
  return new ReadableStream({
    async pull(controller) {
      const part = await source.next();
      if (part.done) return controller.close();
      total += part.value.length;
      if (total > most) throw new Error("This record is too large for one backup file.");
      controller.enqueue(encoder.encode(part.value));
    },
    async cancel() {
      await source.return(undefined);
    },
  });
}
