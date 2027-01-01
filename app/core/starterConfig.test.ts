import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { expect, it } from "vitest";
import { STARTER_STATUSES, STARTER_TEMPLATE } from "./starterConfig";

it("is what the starter config.yml has", () => {
  const starter = load(readFileSync(resolve(import.meta.dirname, "../public/starter-config.yml"), "utf8")) as Record<string, unknown>;
  expect(starter["statuses"]).toEqual(STARTER_STATUSES);
  expect(starter["template"]).toEqual(STARTER_TEMPLATE);
});
