// The "no raw HTML" rule (SPEC.md §10, §20) as a gate: CodeQL does not read .svelte files, so nothing else checks it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const SRC = import.meta.dirname;
const RAW =
  /\{@html[^}]|innerHTML|outerHTML|insertAdjacentHTML|setHTMLUnsafe|parseHTMLUnsafe|DOMParser|document\.write|createContextualFragment|srcdoc/;

test("no component or module renders raw HTML", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
    (f) => /\.(svelte|[cm]?[jt]s)$/.test(f) && !f.endsWith(".test.ts"),
  );
  expect(files.length).toBeGreaterThan(50);
  expect(files.filter((f) => RAW.test(readFileSync(join(SRC, f), "utf8")))).toEqual([]);
});
