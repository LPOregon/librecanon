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

// Browser storage is the other thing no scanner follows here. A new file that touches it must be added to this list on purpose,
// with its key's owner and what clears it settled first (CLAUDE.md, Ticket workflow; SPEC.md §20).
const STORAGE = [
  "core/edit/suggestionDraft.ts",
  "core/formDraft.ts",
  "core/proposalActivity.ts",
  "core/session.ts",
  "core/state.ts",
  "core/theme.ts",
  "src/App.svelte",
  "src/meeting.ts",
  "src/screens/Bylaws.svelte",
  "src/screens/CommentForm.svelte",
  "src/screens/Editor.svelte",
  "src/screens/NewTerm.svelte",
  "src/screens/Proposals.svelte",
  "src/screens/SavedMotions.svelte",
  "src/textDraft.ts",
];

test("only the listed files touch browser storage", () => {
  const using = ["core", "src"].flatMap((dir) =>
    readdirSync(join(SRC, "..", dir), { recursive: true, encoding: "utf8" })
      .filter((f) => /\.(svelte|[cm]?[jt]s)$/.test(f) && !f.endsWith(".test.ts"))
      .filter((f) => /\b(localStorage|sessionStorage)\b/.test(readFileSync(join(SRC, "..", dir, f), "utf8")))
      .map((f) => `${dir}/${f}`),
  );
  expect(using.sort()).toEqual(STORAGE);
});
