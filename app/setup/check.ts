import type { Last } from "../updater/run";
import { OPEN_READS, accessNames } from "./access";
import { SetupError, type Cf } from "./cf";
import { dbName, query } from "./database";
import { FIRST_DEPLOY_CRON, PLACEHOLDER_TAG, liveVersion, secretNames, siteName, updaterName } from "./workers";

// `check`: every part of an instance, found by name, one line each (SPEC.md §15, "Instance setup"). Nothing is written.

const STALE = 2 * 24 * 3600_000; // the updater runs daily, so a record older than this means it has stopped
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/; // a time with a zone: a naive or date-only one is unreadable

/** (status, line) for the updater's last record (KV key `last`, app/updater/run.ts): a failed or unhealthy run is MISSING, an old or absent one a WARN. */
export function updaterLast(raw: string | null, now: number): [string, string] {
  if (raw === null) return ["WARN", "the updater has not recorded a run yet (it runs once a day)"];
  let last: Last;
  let when: number;
  try {
    last = JSON.parse(raw);
    if (!TIME.test(String(last.at))) throw new Error("time");
    when = Date.parse(last.at);
    if (Number.isNaN(when) || typeof last.outcome !== "string" || typeof last.healthy !== "boolean") throw new Error("shape");
  } catch {
    return ["MISSING", "the updater's last run: its record is unreadable (run setup again)"];
  }
  if (now - when > STALE) return ["WARN", "the updater has stopped running: run setup again"];
  const healthy = last.healthy === true;
  if (["error", "rolled back", "reinstall"].includes(last.outcome) || !healthy)
    return [
      "MISSING",
      `the updater's last run: ${last.outcome}${healthy ? "" : ", and the site did not answer"} (${String(last.reason ?? "").slice(0, 200)})`,
    ]; // its own sentence: no secret in it
  return ["ok", "the updater's last run went well and the site answered"];
}

/** (status, body) of a GET, or for a redirect (status, where it points); nothing is followed. Offline: (0, ""). */
async function get(http: typeof fetch, url: string): Promise<[number, string]> {
  try {
    // Cloudflare answers some default User-Agents with 403 before Access is reached, so the check names itself.
    const res = await http(url, {
      redirect: "manual",
      headers: { "user-agent": "librecanon-setup-check" },
      signal: AbortSignal.timeout(20_000),
    });
    return [res.status, res.status >= 300 && res.status < 400 ? (res.headers.get("location") ?? "") : (await res.text()).slice(0, 2000)];
  } catch {
    return [0, ""];
  }
}

export async function check(
  c: Cf,
  org: string,
  http: typeof fetch,
  now: number = Date.now(),
): Promise<{ lines: string[]; missing: number }> {
  const results: [string, string][] = [];
  /** One line per item; a probe that cannot run is MISSING with the reason, and the rest still run. true ok, null WARN, false MISSING. */
  const item = async (text: string, probe: () => Promise<boolean | null> | boolean | null): Promise<void> => {
    try {
      const ok = await probe();
      results.push([ok ? "ok" : ok === null ? "WARN" : "MISSING", text]);
    } catch (e) {
      results.push([
        "MISSING",
        `${text} (${e instanceof SetupError || (e as Error).name === "Error" ? (e as Error).message : "unexpected answer"})`,
      ]);
    }
  };

  const site = siteName(org);
  const updater = updaterName(org);
  const names = accessNames(org);
  const live = await liveVersion(c, site).catch(() => null);
  const bound = new Map((live?.bindings ?? []).map((b) => [b.name, b]));
  const plain = (name: string): string => String(bound.get(name)?.["text"] ?? "");
  const info = await c("GET", "/access/organizations").catch(() => null);
  const team = info?.auth_domain ? `https://${info.auth_domain}` : "no team domain";
  const apps: any[] = await c.list("/access/apps").catch(() => []);
  const main = apps.find((a) => a.name === names.app);
  const uri: string = String(main?.destinations?.[0]?.uri ?? "");
  const host = uri.split("/")[0]!;
  const priv = !uri.includes("/");

  await item("the site's Access ids match the application (POLICY_AUD, CF_ACCESS_POLICY_ID, TEAM_DOMAIN)", () =>
    Boolean(main && plain("POLICY_AUD") === main.aud && plain("CF_ACCESS_POLICY_ID") && plain("TEAM_DOMAIN") === team),
  );
  await item(
    "the first deploy has happened (the site runs a release, not the placeholder)",
    () => Boolean(live) && live!.tag !== PLACEHOLDER_TAG,
  );
  const secrets = await secretNames(c, site).catch(() => new Set<string>());
  await item("secret FINGERPRINT_KEY set", () => secrets.has("FINGERPRINT_KEY"));
  await item("secret CF_ACCESS_TOKEN set (roster changes update the sign-in list)", () => secrets.has("CF_ACCESS_TOKEN"));
  await item("WRITE_LIMIT rate limit bound", () => bound.has("WRITE_LIMIT"));
  await item("database has the schema and an admin", async () => {
    const db = (await c.list("/d1/database")).find((d) => d.name === dbName(org));
    return (await query(c, String(db?.uuid), "SELECT count(*) AS n FROM members WHERE admin = 1"))[0]?.n >= 1;
  });
  if (main) {
    const policyId = plain("CF_ACCESS_POLICY_ID");
    await item(
      "the sign-in policy belongs to this instance's application only",
      async () => (await c("GET", `/access/policies/${policyId}`)).app_count === 1,
    );
    await item(
      `the Access application covers ${priv ? "the whole site" : "/api/*"}`,
      () => main.destinations.length === 1 && (priv || uri === `${host}/api/*`),
    );
    await item("emailed one-time codes are a sign-in method on the application", async () => {
      const ids = (await c.list("/access/identity_providers")).filter((i) => i.type === "onetimepin").map((i) => i.id);
      return ids.some((i) => (main.allowed_idps ?? []).includes(i));
    });
    const bypass = apps.find((a) => a.name === names.bypass);
    await item(priv ? "no Bypass application is left on a private instance" : "the Bypass application covers exactly the open reads", () =>
      priv
        ? !bypass
        : Boolean(bypass) &&
          JSON.stringify(bypass.destinations.map((d: { uri: string }) => d.uri).sort()) ===
            JSON.stringify(OPEN_READS.map((p) => `${host}${p}`).sort()),
    );
    const toSignIn = async (path: string): Promise<boolean> => {
      // The Worker refuses a stranger by itself, so only a redirect to the team's sign-in page shows that Access is in front.
      const [code, location] = await get(http, `https://${host}${path}`);
      return code === 302 && location.startsWith(`${team}/`);
    };
    await item("Access sends an anonymous request for the roster to sign-in", () => toSignIn("/api/members"));
    await item(priv ? "the home page asks for sign-in" : "the home page opens without sign-in", async () =>
      priv ? toSignIn("/") : (await get(http, `https://${host}/`))[0] === 200,
    );
    await item("the release version is reported (on a private instance, check it while signed in)", async () => {
      if (priv) return null;
      const [code, body] = await get(http, `https://${host}/api/version`);
      return code === 200 && !body.includes("0.0.0-local");
    });
  } else results.push(["MISSING", `the Access application ${names.app} is missing: run setup`]);

  // The tokens are found by name; a lesser token may not read the list, which is a WARN, not a failure of the instance.
  const tokens: any[] | null = await c.list("/tokens").catch(() => null);
  for (const kind of ["worker", "updater"]) {
    await item(`the ${kind} token exists and is active`, () =>
      tokens ? tokens.some((t) => t.name === `librecanon-${org}-${kind}` && t.status === "active") : null,
    );
  }
  if (tokens?.some((t) => t.name === `librecanon-${org}-setup` && t.status === "active"))
    results.push(["WARN", "delete the setup token in the dashboard (it can make any token in the account)"]);

  if (await liveVersion(c, updater).catch(() => null)) {
    await item("the updater holds the updater token (CF_DEPLOY_TOKEN)", async () => (await secretNames(c, updater)).has("CF_DEPLOY_TOKEN"));
    const crons: { cron: string }[] = (await c("GET", `/workers/scripts/${updater}/schedules`).catch(() => null))?.schedules ?? [];
    if (crons.some((s) => s.cron === FIRST_DEPLOY_CRON))
      results.push(["WARN", "the updater still runs every five minutes (the first deploy did not finish): run setup again"]);
    const kv = (await c.list("/storage/kv/namespaces").catch(() => [])).find((n) => n.title === updater);
    results.push(
      kv
        ? await c.text(`/storage/kv/namespaces/${kv.id}/values/last`).then(
            (raw) => updaterLast(raw, now),
            (e: Error) => ["MISSING", `the updater's last run could not be read (${e.message})`] as [string, string],
          )
        : ["MISSING", "the updater's records (its Workers KV namespace) are missing: run setup again"],
    );
  } else results.push(["WARN", "updates are off: run setup to turn them on again"]);

  const lines = results.map(([status, text]) => `${status.padEnd(7)} ${text}`);
  if (host) lines.push(`address https://${host}`);
  return { lines, missing: results.filter(([s]) => s === "MISSING").length };
}
