const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
const ZIP64_SIZE = 0xffffffff;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function crcUpdate(bytes: Uint8Array, crc = 0xffffffff): number {
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]!;
  return crc;
}

// Fields shared by the local and central headers, starting at version needed.
function metadata(view: DataView, offset: number, crc: number, size: number, nameLength: number, at?: Date): void {
  view.setUint16(offset, 10, true);
  view.setUint16(offset + 2, 0x0800, true); // UTF-8 file name
  // DOS time and date, local like every zip tool; with no time given, a fixed 1980-01-01.
  if (at) view.setUint16(offset + 6, (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1), true);
  view.setUint16(offset + 8, at ? ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate() : 33, true);
  view.setUint32(offset + 10, crc, true);
  view.setUint32(offset + 14, size, true);
  view.setUint32(offset + 18, size, true);
  view.setUint16(offset + 22, nameLength, true);
}

/** A single-disk ZIP32 archive of UTF-8 text files, stored without compression. */
export function storeZip(files: Readonly<Record<string, string>>, at?: Date): Uint8Array<ArrayBuffer> {
  const encode = new TextEncoder();
  const entries = Object.entries(files).map(([name, text]) => ({
    name: encode.encode(name),
    data: encode.encode(text),
  }));
  const directory = entries.reduce((size, { name, data }) => size + LOCAL_HEADER + name.length + data.length, 0);
  const directorySize = entries.reduce((size, { name }) => size + CENTRAL_HEADER + name.length, 0);
  const end = directory + directorySize;
  if (entries.length >= 0xffff || end + END_RECORD >= ZIP64_SIZE || entries.some(({ name }) => name.length > 0xffff)) {
    throw new RangeError("The interim record exceeds the ZIP size limit.");
  }

  const zip = new Uint8Array(end + END_RECORD);
  const view = new DataView(zip.buffer);
  const u16 = (offset: number, value: number) => view.setUint16(offset, value, true);
  const u32 = (offset: number, value: number) => view.setUint32(offset, value, true);

  let local = 0;
  let central = directory;
  for (const { name, data } of entries) {
    const crc = (crcUpdate(data) ^ 0xffffffff) >>> 0;
    u32(local, 0x04034b50);
    metadata(view, local + 4, crc, data.length, name.length, at);
    zip.set(name, local + LOCAL_HEADER);
    zip.set(data, local + LOCAL_HEADER + name.length);

    u32(central, 0x02014b50);
    u16(central + 4, 10);
    metadata(view, central + 6, crc, data.length, name.length, at);
    u32(central + 42, local);
    zip.set(name, central + CENTRAL_HEADER);

    local += LOCAL_HEADER + name.length + data.length;
    central += CENTRAL_HEADER + name.length;
  }
  u32(end, 0x06054b50);
  u16(end + 8, entries.length);
  u16(end + 10, entries.length);
  u32(end + 12, directorySize);
  u32(end + 16, directory);
  return zip;
}

/** Build a ZIP from already encoded entries without allocating another copy of the archive. */
export async function storeZipBlobs(files: Readonly<Record<string, string | Blob>>, signal: AbortSignal, at = new Date()): Promise<Blob> {
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const index: BlobPart[] = [];
  let offset = 0;
  let indexSize = 0;
  const entries = Object.entries(files);
  if (entries.length >= 0xffff) throw new RangeError("The archive exceeds the ZIP size limit.");
  for (const [filename, body] of entries) {
    signal.throwIfAborted();
    const name = encoder.encode(filename);
    const data = body instanceof Blob ? body : new Blob([body]);
    if (name.length > 0xffff || offset + LOCAL_HEADER + name.length + data.size >= ZIP64_SIZE) {
      throw new RangeError("The archive exceeds the ZIP size limit.");
    }
    let crc = 0xffffffff;
    for await (const bytes of data.stream()) {
      signal.throwIfAborted();
      crc = crcUpdate(bytes, crc);
    }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = new DataView(new ArrayBuffer(LOCAL_HEADER));
    local.setUint32(0, 0x04034b50, true);
    metadata(local, 4, crc, data.size, name.length, at);
    parts.push(local, name, data);
    const central = new DataView(new ArrayBuffer(CENTRAL_HEADER));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 10, true);
    metadata(central, 6, crc, data.size, name.length, at);
    central.setUint32(42, offset, true);
    index.push(central, name);
    offset += LOCAL_HEADER + name.length + data.size;
    indexSize += CENTRAL_HEADER + name.length;
  }
  if (offset + indexSize + END_RECORD >= ZIP64_SIZE) throw new RangeError("The archive exceeds the ZIP size limit.");
  const end = new DataView(new ArrayBuffer(END_RECORD));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, indexSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...index, end], { type: "application/zip" });
}
