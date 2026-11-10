// Admin pure logic (Task 7, SPEC.md §§4/11/12/15). React-free: screens may import this.
import { apiFetch, UPDATE_BRANCH_INTERVAL_MS } from "./api";
import { ensureFresh, utf8ToB64 } from "./edit/save";
import { ITEM, splitSentences } from "./edit/split";

/** SPEC.md §11: lowercase, any run of other characters becomes `-`. */
export function cycleSlug(cycle: string): string {
  return cycle.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}

/** Slugs occurring for more than one cycle (each listed once). */
export function duplicateCycleSlugs(cycles: string[]): string[] {
  const seen = new Map<string, number>();
  for (const c of cycles) {
    const s = cycleSlug(c);
    seen.set(s, (seen.get(s) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([s]) => s);
}

/** SPEC.md §4 blank-line rules, mirroring check_seed.py input_problems. */
export function blankLineErrors(lines: string[]): string[] {
  const bad: string[] = [];
  if (lines.length > 0 && lines[0]!.trim() === "") bad.push("starts with a blank line");
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]!.trim() === "" && lines[i - 1]!.trim() === "") bad.push(`two blank lines at line ${i + 1}`);
  }
  return bad;
}

/** Whitespace-separated word count. */
export function wordCount(text: string): number {
  const words = text.split(/\s+/).filter((w) => w.length > 0);
  return words.length;
}

/**
 * Throw unless the built text carries every pasted word (SPEC.md §15: word-count
 * check vs the pasted source before commit).
 */
export function checkWordCount(sourceText: string, builtText: string): void {
  const source = wordCount(sourceText);
  const built = wordCount(builtText);
  if (source !== built) throw new Error(`word count mismatch: pasted ${source}, built ${built}`);
}

const PAGE_NUMBER = /^\s*\d{1,3}\s*$/;
const HEADING = /^(#{1,3}\s|\(?[a-z0-9]{1,4}[).]\s|o\s)/i;

/**
 * Browser heading + sentence rules (SPEC.md §15): headings and list items pass
 * through, page-number lines drop out, other paragraphs re-split to one
 * sentence per line. Blank-line errors and the word-count check run on the result.
 */
export function importDocument(source: string): { text: string; sourceWords: number; builtWords: number; errors: string[] } {
  const out: string[] = [];
  for (const raw of source.split("\n")) {
    const line = raw.replace(/\f/g, "").trimEnd();
    if (line.trim() === "") {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    if (PAGE_NUMBER.test(line) && line.trim() !== "") continue;
    const t = line.trim();
    if (ITEM.test(t)) {
      // bylaws2md.py:106: short ITEM blocks pass through; long ones split.
      out.push(...(t.length < 200 ? [t] : splitSentences(t)));
      continue;
    }
    if (HEADING.test(t) || t.startsWith("#")) {
      out.push(t);
      continue;
    }
    out.push(...splitSentences(t));
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  const text = out.join("\n") + "\n";
  const sourceWords = wordCount(source);
  const builtWords = wordCount(out.join("\n"));
  // Blank-line errors run on the pasted source: normalization collapses runs,
  // so checking the output would hide the problem instead of rejecting it.
  const errors = blankLineErrors(source.split("\n").map((l) => l.replace(/\f/g, "").trimEnd()));
  if (sourceWords !== builtWords) {
    errors.push(`word count mismatch: pasted ${sourceWords}, built ${builtWords}`);
  }
  return { text, sourceWords, builtWords, errors };
}

/** SPEC.md §12: each seed `find` must occur exactly once in its document. */
export function checkFindOnce(docText: string, find: string): string | null {
  const n = docText.split(find).length - 1;
  return n === 1 ? null : `find occurs ${n} times: ${JSON.stringify(find.slice(0, 80))}`;
}

export type StatusSpec = { id: string; applies_to: string[]; default?: boolean };

/** Status-config validation: id charset, unique ids, one default per kind. */
export function validateStatuses(statuses: StatusSpec[]): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const s of statuses) {
    if (!/^[a-z0-9-]+$/.test(s.id)) errors.push(`status id has invalid characters: ${JSON.stringify(s.id)}`);
    if (seen.has(s.id)) errors.push(`duplicate status id: ${JSON.stringify(s.id)}`);
    seen.add(s.id);
  }
  for (const kind of ["proposal", "amendment"]) {
    const defaults = statuses.filter((s) => s.applies_to.includes(kind) && s.default);
    if (defaults.length > 1) errors.push(`more than one default for ${kind}: ${defaults.map((s) => s.id).join(", ")}`);
    if (statuses.filter((s) => s.applies_to.includes(kind)).length === 0) warnings.push(`no status applies to ${kind}`);
  }
  return { errors, warnings };
}

/** Unknown config keys are warnings so typos get noticed (SPEC.md §15). */
export function unknownKeys(obj: Record<string, unknown>, known: string[]): string[] {
  return Object.keys(obj).filter((k) => !known.includes(k));
}

/** Seed branch plan: proposals whose branch does not exist yet, in order. */
export function seedBranchesToCreate(ids: string[], existing: Set<string>): string[] {
  return ids.filter((id) => !existing.has(id));
}

/** Git ref lookup paths go to the API with slashes raw: encodeURIComponent would turn them into %2F, which the API rejects. */
export function refPath(ref: string): string {
  return `/git/refs/heads/${ref}`;
}

/** Encrypt a bot token under the committee passphrase (SPEC.md §10). Browser twin of
 * tools/make_access.py: PBKDF2-SHA256 600k, AES-256-GCM, random salt/IV. */
export async function encryptAccessToken(
  token: string,
  passphrase: string,
  cycle: string,
  expires: string,
): Promise<{ v: number; kdf: string; iter: number; salt: string; iv: string; ct: string; cycle: string; expires: string }> {
  if (passphrase.split(/\s+/).filter(Boolean).length < 5) throw new Error("passphrase needs at least five words");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw new Error("expiry must be YYYY-MM-DD");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as unknown as ArrayBuffer, iterations: 600000, hash: "SHA-256" },
    await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]),
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as unknown as ArrayBuffer }, key, new TextEncoder().encode(token));
  const b64 = (b: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(b)));
  return { v: 1, kdf: "PBKDF2-SHA256", iter: 600000, salt: b64(salt.buffer as ArrayBuffer), iv: b64(iv.buffer as ArrayBuffer), ct: b64(ct), cycle, expires };
}

/** Default sleeper for seed pacing (injectable in tests). */
export const sleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Space seed branch-creation calls like the Update-all 5 s rule: no wait before
 * the first branch, then UPDATE_BRANCH_INTERVAL_MS between branches.
 */
export async function paceSeedBranch(index: number, sleepImpl: (ms: number) => Promise<void> = sleep): Promise<void> {
  if (index > 0) await sleepImpl(UPDATE_BRANCH_INTERVAL_MS);
}

/** Named error for malformed ref-create/PR-create responses (never cast unchecked). */
export class PrResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PrResponseError";
  }
}

/** Commit files on a fresh branch from main, then open a PR (main is protected). */
export async function commitViaPr(args: {
  token: string;
  branch: string;
  files: Array<{ path: string; text: string; message: string }>;
  pr: { title: string; body: string; labels?: string[] };
  fetchImpl?: typeof fetch;
}): Promise<number> {
  const fetchImpl = args.fetchImpl ?? fetch;
  await ensureFresh(fetchImpl);
  const headers = { authorization: `Bearer ${args.token}` };
  const mainRes = await apiFetch(`/git/refs/heads/main`, { headers }, fetchImpl);
  if (!mainRes.ok) throw new Error(`main ref lookup failed with ${mainRes.status}`);
  const mainJson = (await mainRes.json()) as { object?: { sha?: unknown } };
  const mainSha = mainJson.object?.sha;
  if (typeof mainSha !== "string" || mainSha.length === 0) {
    throw new PrResponseError("main ref lookup: missing object.sha in response.");
  }
  const refRes = await apiFetch(`/git/refs`, { method: "POST", headers, body: JSON.stringify({ ref: `refs/heads/${args.branch}`, sha: mainSha }) }, fetchImpl);
  if (!refRes.ok) throw new Error(`branch create failed with ${refRes.status}`);
  for (const f of args.files) {
    const existing = await apiFetch(`/contents/${f.path}?ref=${encodeURIComponent(args.branch)}`, { headers }, fetchImpl);
    const sha = existing.ok ? ((await existing.json()) as { sha?: unknown }).sha : undefined;
    const put = await apiFetch(`/contents/${f.path}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ message: f.message, content: utf8ToB64(f.text), branch: args.branch, ...(typeof sha === "string" ? { sha } : {}) }),
    }, fetchImpl);
    if (!put.ok) throw new Error(`write ${f.path} failed with ${put.status}`);
  }
  const prRes = await apiFetch(`/pulls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ title: args.pr.title, head: args.branch, base: "main", body: args.pr.body, ...(args.pr.labels ? { labels: args.pr.labels } : {}) }),
  }, fetchImpl);
  if (!prRes.ok) throw new Error(`PR create failed with ${prRes.status}`);
  const prJson = (await prRes.json()) as { number?: unknown };
  if (typeof prJson.number !== "number" || !Number.isInteger(prJson.number)) {
    throw new PrResponseError("PR create: missing or invalid number in response.");
  }
  return prJson.number;
}
