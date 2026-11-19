import { expect, it } from "vitest";
import { sha256Hex } from "./hash";

it("hashes text as lowercase SHA-256 hex (the documents.sha and baseSha form)", async () => {
  expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
