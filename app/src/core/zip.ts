const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
const ZIP64_SIZE = 0xffffffff;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** A single-disk ZIP32 archive of UTF-8 text files, stored without compression. */
export function storeZip(files: Readonly<Record<string, string>>): Uint8Array<ArrayBuffer> {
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
  // Fields shared by the local and central headers, starting at version needed.
  const metadata = (offset: number, crc: number, size: number, nameLength: number) => {
    u16(offset, 10);
    u16(offset + 2, 0x0800); // UTF-8 file name
    u16(offset + 8, 33); // Fixed DOS date, 1980-01-01. The manifest holds the generation time.
    u32(offset + 10, crc);
    u32(offset + 14, size);
    u32(offset + 18, size);
    u16(offset + 22, nameLength);
  };

  let local = 0;
  let central = directory;
  for (const { name, data } of entries) {
    const crc = crc32(data);
    u32(local, 0x04034b50);
    metadata(local + 4, crc, data.length, name.length);
    zip.set(name, local + LOCAL_HEADER);
    zip.set(data, local + LOCAL_HEADER + name.length);

    u32(central, 0x02014b50);
    u16(central + 4, 10);
    metadata(central + 6, crc, data.length, name.length);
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
