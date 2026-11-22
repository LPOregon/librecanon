import { crc32 } from "node:zlib";
import { expect, it } from "vitest";
import { storeZip } from "./zip";

it("writes UTF-8 stored entries with matching central records and CRCs", () => {
  const files = { "café.md": "Café — ☕\n", "empty.txt": "" };
  const bytes = Buffer.from(storeZip(files));
  const end = bytes.length - 22;
  expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
  expect(bytes.readUInt16LE(end + 8)).toBe(2);
  expect(bytes.readUInt16LE(end + 10)).toBe(2);
  const directory = bytes.readUInt32LE(end + 16);
  expect(directory + bytes.readUInt32LE(end + 12)).toBe(end);

  let central = directory;
  let local = 0;
  for (const [name, contents] of Object.entries(files)) {
    const size = Buffer.byteLength(contents);
    const nameSize = Buffer.byteLength(name);
    const crc = crc32(contents);
    expect(bytes.readUInt32LE(central)).toBe(0x02014b50);
    expect(bytes.readUInt16LE(central + 8)).toBe(0x0800);
    expect(bytes.readUInt16LE(central + 10)).toBe(0);
    expect(bytes.readUInt32LE(central + 16)).toBe(crc);
    expect(bytes.readUInt32LE(central + 20)).toBe(size);
    expect(bytes.readUInt32LE(central + 24)).toBe(size);
    expect(bytes.readUInt16LE(central + 28)).toBe(nameSize);
    expect(bytes.readUInt32LE(central + 42)).toBe(local);
    expect(bytes.toString("utf8", central + 46, central + 46 + nameSize)).toBe(name);

    expect(bytes.readUInt32LE(local)).toBe(0x04034b50);
    expect(bytes.subarray(local + 6, local + 28)).toEqual(bytes.subarray(central + 8, central + 30));
    const start = local + 30 + nameSize;
    expect(bytes.toString("utf8", local + 30, start)).toBe(name);
    expect(bytes.toString("utf8", start, start + size)).toBe(contents);
    local = start + size;
    central += 46 + nameSize;
  }
  expect(local).toBe(directory);
  expect(central).toBe(end);
});
