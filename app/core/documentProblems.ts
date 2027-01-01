// What makes a document text unfit to store (SPEC.md §4, §15). The Worker refuses it on import, and setting up from a PDF asks the
// same in the browser before it sends (§10).
import { FAILSAFE_SCHEMA, JSON_SCHEMA, load } from "js-yaml";
import { tooDeep } from "./markdown";
import { inputProblems } from "./merge/blank-lines";
import { splitlines } from "./merge/merge";
import { HIDDEN } from "./setConfig";

export const MAX_FILE = 1_000_000; // bytes: a D1 row holds at most 2 MB

/** Bytes of the text in UTF-8: what D1 limits (a row holds 2 MB), where `length` counts UTF-16 units. */
export const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/** Every character the merge's `splitlines` treats as a line break, other than the newline itself. Text holding one would hash and merge as different texts. */
export const LINE_BREAKS = /[\r\v\f\u001c-\u001e\u0085\u2028\u2029]/;
export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const parseYaml = (text: string, failsafe = false): unknown => {
  try {
    // JSON_SCHEMA: true/false and numbers, but a bare date stays text. FAILSAFE: every scalar is text (front matter).
    // No aliases: a few hundred bytes of them expand to megabytes.
    return load(text, { schema: failsafe ? FAILSAFE_SCHEMA : JSON_SCHEMA, maxAliases: 0 });
  } catch {
    return undefined;
  }
};

/** `source` and `adopted` from a document's front matter (the block between two `---` lines at the top), as text. */
export function frontMatter(text: string): { source: string | null; adopted: string | null } | undefined {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return { source: null, adopted: null };
  const v = parseYaml(m[1] ?? "", true);
  if (!isObj(v)) return undefined;
  const pick = (k: string) => (typeof v[k] === "string" && v[k].length <= 500 ? v[k] : null);
  return { source: pick("source"), adopted: pick("adopted") };
}

/** What makes a document text unfit to store (SPEC §4, §15): every problem, so the admin fixes them in one pass. */
export function documentProblems(text: string): string[] {
  return [
    ...(text.trim() === "" ? ["is empty"] : []),
    ...(byteLength(text) > MAX_FILE ? [`is longer than ${MAX_FILE} bytes`] : []),
    ...(LINE_BREAKS.test(text) || text.includes("\u0000") ? ["contains a line break other than a newline, or NUL"] : []),
    ...(HIDDEN.test(text) ? ["contains a text-direction control, a tag character or half of a surrogate pair"] : []),
    ...(tooDeep(text) ? ["nests quotes or lists more than 32 deep"] : []),
    ...inputProblems(splitlines(text)),
    ...(frontMatter(text) ? [] : ["has front matter that is not a mapping"]),
    ...frontTooLong(text),
  ];
}

/** Front-matter values the store would drop (`frontMatter` keeps at most 500 characters of each): refused, not silently lost. */
function frontTooLong(text: string): string[] {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  const v = m ? parseYaml(m[1] ?? "", true) : undefined;
  return isObj(v)
    ? ["source", "adopted"]
        .filter((k) => typeof v[k] === "string" && v[k].length > 500)
        .map((k) => `front matter ${k} is longer than 500 characters`)
    : [];
}
