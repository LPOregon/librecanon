// The decision, pure: what one run does about a release (#140, Decisions 2 to 4, 7). No I/O, no Cloudflare imports.

export type Upload = {
  file: string;
  sha256: string;
  module: string;
  metadata: Record<string, unknown> & { bindings: { type: string; name: string }[] };
};
export type SiteFile = { hash: string; size: number; type: string; file: string; sha256: string };
export type SchemaStep = { id: string; sql: string[] }; // not `Step`: index.ts's entrypoint class is `Step`
export type Release = {
  v: 1;
  version: string;
  security: boolean;
  reinstall: boolean;
  base: string;
  steps: SchemaStep[];
  site: Record<string, SiteFile>;
  app: Upload;
  updater: Upload;
};
export type Deployed = { versionId: string; bindings: { name: string; type: string }[] };

// The `engine` the placeholder site answers on /api/health (app/setup/workers.ts): the one running value that is not a version and is deployed over.
export const FRESH = "none";

export const HOUR = 3_600_000;
export const WAIT = Object.freeze({ routine: 7 * 24 * HOUR, security: 48 * HOUR });

const FORMS = /^(CREATE\s+(UNIQUE\s+)?INDEX|CREATE\s+TABLE|ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN|INSERT\s+INTO|UPDATE)\s/i;
// `;` (the splitter cuts only at a line end), `/*` (hides a word break), OR REPLACE and ON CONFLICT REPLACE (delete the row they replace),
// DROP, RENAME, DELETE FROM. A guard against mistakes, not against a hostile publisher. Plain DELETE passes: `ON DELETE CASCADE`.
const FORBIDDEN = /;|\/\*|\b(OR|ON\s+CONFLICT)\s+REPLACE\b|\bDROP\b|\bRENAME\b|\bDELETE\s+FROM\b/i;
// A `--` comment can split those words; matching a quoted string or name first keeps a `--` inside one.
const COMMENT = /('[^']*'|"[^"]*"|`[^`]*`|\[[^\]]*\])|--[^\n]*/g;

export function additive(statement: string): boolean {
  const s = statement.trim();
  // Raw too, so a quote this misreads cannot hide what follows it.
  return FORMS.test(s) && !FORBIDDEN.test(s) && !FORBIDDEN.test(s.replace(COMMENT, "$1 "));
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, re: RegExp) => typeof x === "string" && re.test(x);
const FILE = /^(?!\.)(?!.*\.\.)[\w.-]+$/; // a flat name: no `/`, no leading dot, no `..`
export const flatName = (name: string) => FILE.test(name); // for a file name that arrives some way other than release.json
const SAFE = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

function upload(x: unknown): x is Upload {
  return (
    isObj(x) &&
    str(x.file, FILE) &&
    str(x.sha256, /^[0-9a-f]{64}$/) &&
    typeof x.module === "string" &&
    isObj(x.metadata) &&
    Array.isArray(x.metadata.bindings) &&
    x.metadata.bindings.every(isObj)
  );
}

function siteFile(x: unknown): x is SiteFile {
  return (
    isObj(x) &&
    str(x.hash, /^[0-9a-f]{32}$/) &&
    SAFE(x.size) &&
    typeof x.type === "string" &&
    str(x.file, FILE) &&
    str(x.sha256, /^[0-9a-f]{64}$/)
  );
}

function schemaStep(x: unknown): x is SchemaStep {
  return isObj(x) && str(x.id, /^\d{4}-[a-z0-9-]+$/) && Array.isArray(x.sql) && x.sql.every((q) => typeof q === "string");
}

export function parseRelease(text: string): Release | null {
  let r: unknown;
  try {
    r = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(r) || r.v !== 1) return null;
  if (typeof r.version !== "string" || !parseVersion(r.version)) return null;
  if (typeof r.security !== "boolean" || typeof r.reinstall !== "boolean" || typeof r.base !== "string" || r.base === "") return null;
  // Strictly ascending ids: a repeated step would be returned twice by `decide`, and the second batch would fail on `schema_steps`' key.
  if (!Array.isArray(r.steps) || !r.steps.every((s, k, all) => schemaStep(s) && (k === 0 || s.id > (all[k - 1] as SchemaStep).id)))
    return null;
  if (!isObj(r.site) || !Object.entries(r.site).every(([k, f]) => k.startsWith("/") && siteFile(f))) return null;
  if (!upload(r.app) || !upload(r.updater)) return null;
  return r as Release;
}

export function parseVersion(v: string | null): [number, number, number] | null {
  const m = v === null ? null : /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(v);
  const n = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [];
  return n.length === 3 && n.every(Number.isSafeInteger) ? [n[0]!, n[1]!, n[2]!] : null;
}

export const higher = (a: number[], b: number[]) => {
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i]! > b[i]!;
};

// No additive step can bring this database to the release.
const unfit = (release: Release, applied: string[] | null) => release.reinstall || applied === null || !applied.includes(release.base);

// A running site that this higher release can reach only by being set up again. It says nothing of the wait: `setupNotice` does.
export function needsSetup(release: Release, running: string, applied: string[] | null): boolean {
  const from = parseVersion(running);
  const to = parseVersion(release.version);
  return from !== null && to !== null && higher(to, from) && unfit(release, applied);
}

// The set-up-again notice's own clock. It starts at the first release that needs a fresh setup and a newer one does not restart it, so
// releases in quick succession cannot hold the notice back. `version` is the last release that served its own wait while it was the latest.
export type SetupClock = { running: string; since: number; up: boolean; version: string | null };

export function setupNotice(i: {
  release: Release;
  running: string;
  firstSeen: number | null;
  waited: boolean; // this release has served its own wait
  clock: SetupClock | null;
  now: number;
}): SetupClock {
  // A clock kept from another running version is not this site's: it was set up again since, on the same KV namespace.
  const kept = i.clock?.running === i.running ? i.clock : null;
  const since = kept?.since ?? i.firstSeen ?? i.now;
  const named = parseVersion(kept?.version ?? null);
  // A named version above the latest was withdrawn; one that is the latest again but waits was published again with other content.
  const standing = named && higher(parseVersion(i.release.version)!, named) ? kept!.version : null;
  return {
    running: i.running,
    since,
    up: kept?.up === true || i.waited || i.now - since >= (i.release.security ? WAIT.security : WAIT.routine),
    version: i.waited ? i.release.version : standing,
  };
}

export function decide(i: {
  release: Release;
  running: string;
  applied: string[] | null;
  firstSeen: number | null;
  skipped: string | null;
  now: number;
}): { action: "deploy" | "remember" | "none" | "reinstall" | "error"; reason: string; steps: SchemaStep[] } {
  const none = (reason: string) => ({ action: "none" as const, reason, steps: [] });
  // The placeholder setup installs answers engine FRESH: it has no version to compare, no first sight to wait for, and nothing to lose.
  const fresh = i.running === FRESH;
  if (!fresh) {
    const running = parseVersion(i.running);
    if (!running) return none("this site runs a build that is not a release; it is updated by hand");
    const next = parseVersion(i.release.version);
    if (!next || !higher(next, running)) return none("up to date");
  }
  // A fresh site has nothing a bad release could harm (it answers 503 already), and its KV namespace may be an old instance's: no give-up applies.
  if (i.skipped !== null && !fresh) {
    const since = Date.parse(i.skipped);
    const lapsed = i.now >= since + (i.release.security ? WAIT.security : WAIT.routine);
    // Date.parse reads almost any text with a digit as a date: only the exact form run.ts writes can lapse, anything else stays given up.
    if (!lapsed || new Date(since).toISOString() !== i.skipped) return none("given up: " + i.skipped);
  }
  if (!fresh) {
    // A first-seen time that is not a finite number restarts the wait: fail closed.
    if (typeof i.firstSeen !== "number" || !Number.isFinite(i.firstSeen)) return { action: "remember", reason: "first seen", steps: [] };
    if (typeof i.now !== "number" || !Number.isFinite(i.now)) return none("the current time is not a number");
  }

  // `reinstall` says this release cannot be applied to a running site's database; a fresh site has just had its database made from the release's own base.
  const cannot = unfit(fresh ? { ...i.release, reinstall: false } : i.release, i.applied);
  const steps = cannot ? [] : i.release.steps.filter((s) => !i.applied!.includes(s.id));
  if (!fresh) {
    const wait = i.release.security ? WAIT.security : WAIT.routine;
    if (!(i.now - i.firstSeen! >= wait)) return none("waiting until " + new Date(i.firstSeen! + wait).toISOString());
  }
  if (cannot) return { action: "reinstall", reason: "this release cannot be applied to this site's database", steps: [] };
  const bad = steps.find((s) => !s.sql.every(additive));
  if (bad) return { action: "error", reason: `step ${bad.id} is not additive`, steps: [] };
  return { action: "deploy", reason: fresh ? "first deploy" : "due", steps };
}
