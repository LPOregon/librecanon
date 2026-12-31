import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";
import ledger from "./hints.json" with { type: "json" };

// The standing hints of the whole app, each with its reason (DESIGN.md section 10, SPEC.md section 18). A hint is a bare
// `.help`; a line that reports where things stand is `.help.is-state` and is not listed. Anything else that explains a
// control goes in its `title` (the tooltip) and on the screen's "?" page. A new entry needs the operator's yes.
const KINDS = ["consequence", "readers", "choice", "gesture"];

const SRC = import.meta.dirname;
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".svelte") ? [join(dir, e.name)] : [],
  );

const sources = files(SRC).map((path) => ({ file: relative(SRC, path), source: readFileSync(path, "utf8") }));

/** Every `.help` element: its file, its classes and its text on one line. */
const parsed = sources.flatMap(({ file, source }) =>
  [...source.matchAll(/<(\w+)\b[^<>]*?\bclass="((?:[^"]* )?help(?: [^"]*)?)"[^<>]*>([\s\S]*?)<\/\1>/g)].map((m) => ({
    file,
    classes: m[2]!.split(" "),
    text: m[3]!.replace(/\s+/g, " ").trim(),
  })),
);
const found = parsed.filter((el) => !el.classes.includes("is-state"));

test("the class is always written plainly, so this file can see it", () => {
  expect(
    sources
      .filter(({ source }) =>
        /class:help\b|class=\{[^}]*\bhelp\b|class='|class="[^"]*\{[^"]*\bhelp\b|class="[^"]*\bhelp\b[^"]*\{/.test(source),
      )
      .map(({ file }) => file),
  ).toEqual([]);
  // Every place the class is written is an element the scanner above read: one behind an attribute it cannot
  // parse (an arrow function before `class`), or nested inside another `.help`, would make the counts differ.
  const written = (source: string) => [...source.matchAll(/\bclass="(?:[^"]* )?help(?: [^"]*)?"/g)].length;
  const missed = sources
    .map(({ file, source }) => ({ file, written: written(source), read: parsed.filter((el) => el.file === file).length }))
    .filter((count) => count.written !== count.read);
  expect(missed).toEqual([]);
});

test("every standing hint is in the ledger", () => {
  const left = [...ledger];
  const unlisted = found.filter((hint) => {
    const at = left.findIndex((entry) => entry.file === hint.file && hint.text === entry.text);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
  expect(unlisted, "a new standing hint: use a title and the ? page, or .help.is-state for a state report").toEqual([]);
  expect(left, "ledger entries with no hint left in the source: remove them").toEqual([]);
});

test("a ledger entry is a warning of consequence, of who will read, the one confused choice, or the one gesture", () => {
  expect(ledger.filter((entry) => !KINDS.includes(entry.kind))).toEqual([]);
  expect(ledger.filter((entry) => entry.kind === "choice").map((entry) => entry.file)).toEqual([
    "screens/EditPopover.svelte",
    "screens/EditPopover.svelte",
  ]);
  // The text's own gesture, said once on the screen where it is made.
  expect(ledger.filter((entry) => entry.kind === "gesture").map((entry) => entry.file)).toEqual(["screens/Bylaws.svelte"]);
});
