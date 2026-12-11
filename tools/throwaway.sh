#!/bin/bash
# The persistent test instance librecanon-throwaway, set up and kept up to date with the same command an organization runs (`librecanon`, #140).
#   bash tools/throwaway.sh                build this checkout and deploy it (sets the instance up the first time)
#   bash tools/throwaway.sh restore-test   back up, delete the instance, rebuild it, restore, compare; the instance stays
#   bash tools/throwaway.sh delete         remove the instance (the saved secrets stay)
#   bash tools/throwaway.sh setup-test     the live gate of #140 slice 2: delete the instance, set it up from a v0.0.1 package, wait for the updater's first deploy, then an upgrade
#   DRY=1 bash tools/throwaway.sh setup-test   builds the packages and test feeds and prints what the live run would do: no Keychain, no Cloudflare
# The account ID, the setup token and the admin's address are asked once and kept in the macOS Keychain (item "librecanon-throwaway"). The setup token
# is the hand-made one (one-day expiry: paste a new one when it is refused); the worker and updater tokens are minted by `setup` and live only in Worker secrets.
# The FINGERPRINT_KEY is made by `setup`, shown once; this script takes it from that line into the Keychain and does not show it again.
# The old CF_DEPLOY_TOKEN and CF_ACCESS_TOKEN Keychain items are no longer used; delete them if you like.
# What it builds and keeps (backups) goes under release/.
set -euo pipefail
export PATH=/opt/homebrew/bin:$PATH   # Node 26
unset CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN MEMBER_EMAIL FINGERPRINT_KEY   # only the saved ones: a shell export may be another instance's
export ORG=throwaway
REPO=$(cd "$(dirname "$0")/.." && pwd)
SRC="$REPO/release"
KEEP="$SRC/throwaway-instance"       # backups and the set-up marker, kept between runs
MODE=${1:-update}
export DRY=${DRY:-}                  # setup-test only: build and print, run nothing live
mkdir -p "$KEEP"

say() { printf '\n== %s\n' "$1"; }
pause() { read -r -p "$1  [Enter to go on, Ctrl-C to stop] " _; }

saved() { security find-generic-password -s librecanon-throwaway -a "$1" -w 2>/dev/null; }
save() { # save VAR value: on stdin to `security -i`, never on a command line
  case $2 in *[\"\\]*) echo "$1 holds a quote or backslash: not saved."; exit 1 ;; esac
  printf 'add-generic-password -U -s librecanon-throwaway -a %s -w "%s"\n' "$1" "$2" | security -i >/dev/null 2>&1 || true
  [ "$(saved "$1")" = "$2" ] || { echo "Could not save $1 in the Keychain."; exit 1; }
}
forget() { security delete-generic-password -s librecanon-throwaway -a "$1" >/dev/null 2>&1 || true; }
secret() { # secret VAR "what to paste": from the Keychain, asked the first time only
  local v
  if ! v=$(saved "$1"); then
    read -r -s -p "$2 (asked once, then kept in your Keychain): " v; echo
    [ -n "$v" ] || { echo "Nothing pasted."; exit 1; }
    save "$1" "$v"
  fi
  printf -v "$1" %s "$v"; export "$1"
}

preflight() { # preflight VAR path...: read-only calls with the token in $VAR; a refused token is forgotten so the next run asks again
  local rc=0
  python3 -I - "$@" <<'PY' || rc=$?
import json, os, sys, urllib.error, urllib.request
var, paths = sys.argv[1], sys.argv[2:]
bad = 0
for path in paths:
    url = "https://api.cloudflare.com/client/v4" + path.replace("ACCOUNT", os.environ["CLOUDFLARE_ACCOUNT_ID"])
    try:
        urllib.request.urlopen(urllib.request.Request(url, headers={"authorization": "Bearer " + os.environ[var]}), timeout=30).close()
    except urllib.error.HTTPError as e:
        try:
            why = "; ".join(f"{x.get('code')} {x.get('message')}" for x in json.load(e).get("errors") or [])
        except ValueError:
            why = ""
        print(f"  {var} {path.replace('/accounts/ACCOUNT', '')} REFUSED {e.code} {why}")
        bad = 1 if e.code in (400, 401, 403) else bad or 3
    except OSError:
        print("  no network")
        sys.exit(3)
sys.exit(bad)
PY
  case $rc in
    0) ;;
    1) forget "$1"; if [ "$1" = CLOUDFLARE_API_TOKEN ]; then forget CLOUDFLARE_ACCOUNT_ID; fi   # a wrong account ID is refused the same way
       case $1 in CLOUDFLARE_API_TOKEN) echo "The setup token librecanon-throwaway-setup holds: Workers Admin; D1 Write; Workers KV Storage Write; Access: Apps Write; Access: Organizations Identity Providers and Groups Write; Access: Policies Write; Account API Tokens Write (SETUP.md, Before you start). Give it a one-day expiry." ;; esac
       echo "Cloudflare refused $1 (above). It is removed from the Keychain; run again to paste a working one."; exit 1 ;;
    *) echo "Not a refused token (see above): if it is an HTTP error, running again will not change it."; exit 1 ;;
  esac
}

nosecrets() { env -u CLOUDFLARE_API_TOKEN -u MEMBER_EMAIL -u FINGERPRINT_KEY "$@"; }   # build tools need none of them
BASE_SQL="$REPO/app/worker/steps/base.sql"
froze=
freeze_base() { # a release tag needs a frozen base (release.mjs); until the first public release this run freezes a copy and removes it on exit
  if [ ! -f "$BASE_SQL" ]; then cp "$REPO/app/worker/schema.sql" "$BASE_SQL"; froze=1; fi
}
trap '[ -z "${CRON_WAS:-}" ] || gate_restore; [ -z "$froze" ] || rm -f "$BASE_SQL"' EXIT

build() { # build OUTDIR [TAG]: this checkout as release TAG (empty: as its commit), and check it
  say "Building ${2:-the commit} from this checkout"
  (cd "$REPO" && nosecrets env ${2:+RELEASE_TAG=$2} npm --prefix app run release -- "$1" >"$KEEP/build.log" 2>&1) || { tail -30 "$KEEP/build.log"; exit 1; }
  (cd "$REPO" && nosecrets uv run tools/check_release.py "$1")
}
librecanon() { node "$1/npm/setup.js" "${@:2}" --org "$ORG"; }   # librecanon DIR COMMAND...: the built package's command

cfapi() { # cfapi METHOD PATH: one call, the answer's result as JSON on stdout (the token is read from the environment by node, not put on a command line)
  node --input-type=module - "$1" "$2" <<'JS'
const [method, path] = process.argv.slice(2);
const r = await fetch(`https://api.cloudflare.com/client/v4${path.replace("ACCOUNT", process.env.CLOUDFLARE_ACCOUNT_ID)}`, { method, headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` } });
const a = await r.json().catch(() => ({}));
if (!r.ok || a.success === false) { console.error(`${method} ${path} answered ${r.status}`); process.exit(1); }
console.log(JSON.stringify(a.result ?? null));
JS
}

teardown() { # removes only objects named librecanon-throwaway*
  [ -n "${ASKED:-}" ] || pause "About to DELETE the Workers (site, updater, test feed), the updater's KV namespace, the database, the Access applications and policies and the two minted tokens of librecanon-$ORG."
  say "Deleting everything of librecanon-$ORG, found by name"
  node --input-type=module <<'JS'
const org = process.env.ORG, account = process.env.CLOUDFLARE_ACCOUNT_ID, base = `https://api.cloudflare.com/client/v4/accounts/${account}`;
const call = async (method, path) => {
  const r = await fetch(base + path, { method, headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}` } });
  const a = await r.json().catch(() => ({}));
  if (!r.ok || a.success === false) throw new Error(`${method} ${path} answered ${r.status}`);
  return a.result;
};
const list = async (path) => { const out = []; for (let p = 1; ; p++) { const r = await call("GET", `${path}${path.includes("?") ? "&" : "?"}page=${p}&per_page=50`); out.push(...r); if (r.length < 50) return out; } };
const have = new Set((await call("GET", "/workers/scripts")).map((w) => w.id));
for (const n of [`librecanon-${org}-updater`, `librecanon-${org}-feed`, `librecanon-${org}`]) if (have.has(n)) { await call("DELETE", `/workers/scripts/${n}?force=true`); console.log("deleted Worker", n); } // the one bound to the site goes last
for (const k of (await list("/storage/kv/namespaces")).filter((n) => n.title === `librecanon-${org}-updater`)) { await call("DELETE", `/storage/kv/namespaces/${k.id}`); console.log("deleted KV namespace", k.title); }
for (const d of (await list("/d1/database")).filter((d) => d.name === `librecanon-${org}`)) { await call("DELETE", `/d1/database/${d.uuid}`); console.log("deleted database", d.name); }
for (const kind of ["apps", "policies"]) for (const x of await list(`/access/${kind}`)) if ([`librecanon-${org}`, `librecanon-${org}-open-reads`, `librecanon-${org}-members`].includes(x.name)) { await call("DELETE", `/access/${kind}/${x.id}`); console.log("deleted", kind, x.name); }
for (const t of (await list("/tokens")).filter((t) => [`librecanon-${org}-worker`, `librecanon-${org}-updater`].includes(t.name))) { await call("DELETE", `/tokens/${t.id}`); console.log("deleted token", t.name); }
JS
  rm -f "$KEEP/set-up"
}

fetch_backup() { # fetch_backup DEST: the newest backup downloaded since the marker
  local found
  while :; do
    found=$(find "$HOME/Downloads" -maxdepth 1 -name 'librecanon-backup-*.json' -newer "$KEEP/marker" -print0 | xargs -0 ls -t 2>/dev/null | head -1) || true
    if [ -f "$found" ] && [[ "$found" == *librecanon-backup-* ]]; then break; fi
    pause "No new backup in ~/Downloads yet: export it."
  done
  mv "$found" "$1"; echo "saved $1"
}

test_data() {
  cat <<EOF
  Test data, only if the instance has none. Open the address above, sign in, and in Admin:
    - Import a set: choose all three files in $REPO/texts/lp-national, then "Check and import".
    - Seed proposals: choose $REPO/seed/lp-national-2026-test.yml, then "Check and seed".
    - Add person: a +alias of your address, with a role, then "Add person".
EOF
}

# The feed Worker: an assets-only Worker that serves a feed folder, so the updater can read its releases from it (the live stand-in for a GitHub release).
serve_feed() { # serve_feed FEEDDIR: the folder's address (ending in /) on stdout
  local dir=$1 cfg="$KEEP/wrangler.feed.toml" sub
  sub=$(cfapi GET /accounts/ACCOUNT/workers/subdomain | node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).subdomain)')
  printf 'name = "librecanon-%s-feed"\ncompatibility_date = "2026-11-01"\nworkers_dev = true\npreview_urls = false\n\n[assets]\ndirectory = "%s"\n' "$ORG" "$dir" >"$cfg"
  local rc=0
  (cd "$REPO/app" && npx wrangler deploy --config "$cfg" >&2) || rc=$?
  rm -f "$cfg"
  [ "$rc" -eq 0 ] || return "$rc"
  printf 'https://librecanon-%s-feed.%s.workers.dev/\n' "$ORG" "$sub"
}

# TEST ONLY, never in a release: a Worker's fetch() to another Worker of the same workers.dev is refused (error 1042) unless it is strictly public.
# The feed Worker is on workers.dev (the real feed is on github.com), so the test package's flags get the one the updater's feed fetch needs.
test_flag() { # test_flag DIR: in DIR's npm/package.json and feed/release.json
  node --input-type=module - "$1" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const dir = process.argv[2], flag = "global_fetch_strictly_public";
const edit = (file, change) => { const j = JSON.parse(readFileSync(file, "utf8")); change(j); writeFileSync(file, JSON.stringify(j, null, 2) + "\n"); };
edit(`${dir}/npm/package.json`, (j) => { j.engine.compatibility_flags = [...new Set([...j.engine.compatibility_flags, flag])]; });
edit(`${dir}/feed/release.json`, (j) => { j.updater.metadata.compatibility_flags = [...new Set([...(j.updater.metadata.compatibility_flags ?? []), flag])]; });
JS
}

secrets_from_keychain() {
  secret CLOUDFLARE_ACCOUNT_ID "Your Cloudflare account ID (on the account's overview page)"
  [[ "$CLOUDFLARE_ACCOUNT_ID" =~ ^[0-9a-f]{32}$ ]] || { forget CLOUDFLARE_ACCOUNT_ID; echo "That is not an account ID (32 hex characters). Run again."; exit 1; }
  secret CLOUDFLARE_API_TOKEN "Value of the account API token librecanon-throwaway-setup (SETUP.md, Before you start; one-day expiry)"
  preflight CLOUDFLARE_API_TOKEN /accounts/ACCOUNT/d1/database /accounts/ACCOUNT/workers/scripts /accounts/ACCOUNT/workers/subdomain /accounts/ACCOUNT/access/apps /accounts/ACCOUNT/access/identity_providers /accounts/ACCOUNT/tokens/permission_groups /accounts/ACCOUNT/storage/kv/namespaces
  secret MEMBER_EMAIL "Your email address (the instance's admin)"
}

# `setup` from a built v0.0.1 package, whose release address is the feed Worker. The new FINGERPRINT_KEY line is taken into the Keychain and not echoed.
# A key already in the Keychain is handed to `setup` (an instance rebuilt from a backup needs it). Extra arguments go to `setup`.
setup_run() { # setup_run OUT DIR USE_KEY(0|1) [setup args]: one `setup`, its output in OUT, the saved FINGERPRINT_KEY in its environment only when USE_KEY is 1
  local out=$1 dir=$2 use=$3 rc=0; shift 3
  ( unset FINGERPRINT_KEY
    if [ "$use" = 1 ]; then FINGERPRINT_KEY=$(saved FINGERPRINT_KEY); export FINGERPRINT_KEY; fi   # never on a command line
    librecanon "$dir" setup "$@" ) >"$out" 2>&1 || rc=$?
  return "$rc"
}
# The saved key belongs to the instance that made it, which may be gone: `setup` refuses a key it is given for an instance that has none, unless
# --restore-key says so (app/setup/members.ts). So a new instance gets no key (it makes one, saved over the old); the key is given only to a
# restore, or, once, to an instance that says it already has one (a resumed setup, --admin-name again).
bootstrap() { # bootstrap DIR RELEASES_URL [setup args]
  local dir=$1 url=$2 out="$KEEP/setup.out" key a use=0 rc=0; shift 2
  for a in "$@"; do if [ "$a" = --restore-key ] && saved FINGERPRINT_KEY >/dev/null; then use=1; fi; done
  setup_run "$out" "$dir" "$use" --release-url "$url" --admin-name "Throwaway Admin" "$@" || rc=$?
  if [ "$rc" -ne 0 ] && [ "$use" = 0 ] && grep -q 'already has a FINGERPRINT_KEY' "$out" && saved FINGERPRINT_KEY >/dev/null; then
    echo "(this instance already has a key: running setup again with the saved one)"
    rc=0; setup_run "$out" "$dir" 1 --release-url "$url" --admin-name "Throwaway Admin" "$@" || rc=$?
  fi
  grep -v '^Your FINGERPRINT_KEY' "$out" || true
  if grep -q '^Your FINGERPRINT_KEY' "$out"; then
    key=$(sed -n 's/^Your FINGERPRINT_KEY[^:]*: //p' "$out"); save FINGERPRINT_KEY "$key"; echo "(the new FINGERPRINT_KEY is saved in the Keychain)"
  fi
  rm -f "$out"
  if [ "$rc" -eq 0 ]; then touch "$KEEP/set-up"; fi
  return "$rc"
}

# DRY=1: bootstrap against a stand-in `setup` that refuses a key like members.ts does, with a stale saved key; touches no Keychain and no Cloudflare.
bootstrap_selftest() {
  local fails=0 dir="$KEEP/selftest"
  mkdir -p "$dir"
  (
    KEEP=$dir; KEYSTORE="stale-key-from-an-old-instance"
    saved() { [ -n "$KEYSTORE" ] && printf %s "$KEYSTORE"; }
    save() { KEYSTORE=$2; }
    librecanon() { # the two refusals of ensureKey, by the instance's marker file
      local a restore=0 name=0; for a in "${@:2}"; do case $a in --restore-key) restore=1 ;; --admin-name) name=1 ;; esac; done
      if [ -f "$KEEP/instance" ]; then
        if [ "$name" = 1 ] && [ -z "${FINGERPRINT_KEY:-}" ]; then echo "librecanon: this instance already has a FINGERPRINT_KEY, which this command never replaces" >&2; return 1; fi
        echo "admin added in place"
      else
        if [ -n "${FINGERPRINT_KEY:-}" ] && [ "$restore" = 0 ]; then echo "librecanon: FINGERPRINT_KEY is set but this instance has none: unset it" >&2; return 1; fi
        touch "$KEEP/instance"; if [ "$restore" = 0 ]; then echo "Your FINGERPRINT_KEY (shown once; keep it): fresh-key-0123456789abcdef"; fi
      fi
    }
    check() { if [ "$2" = "$3" ]; then echo "PASS  bootstrap self-test: $1"; else echo "FAIL  bootstrap self-test: $1 (got '$3')"; exit 1; fi; }
    bootstrap "$dir" https://example.org/ >/dev/null; check "a new instance ignores a stale saved key and saves its own" fresh-key-0123456789abcdef "$KEYSTORE"
    KEYSTORE=old-stored-key-0123456789; bootstrap "$dir" https://example.org/ >/dev/null; check "an instance that already has a key is retried once with the saved one" old-stored-key-0123456789 "$KEYSTORE"
    rm -f "$dir/instance"; bootstrap "$dir" https://example.org/ --restore-key backup.json >/dev/null; check "--restore-key gives the saved key" old-stored-key-0123456789 "$KEYSTORE"
  ) || fails=1
  rm -rf "$dir"
  return "$fails"
}

update_mode() {
  local rel="$SRC/throwaway-release" url
  freeze_base
  if [ ! -f "$KEEP/set-up" ]; then
    build "$SRC/throwaway-v001" v0.0.1; test_flag "$SRC/throwaway-v001"
    url=$(serve_feed "$SRC/throwaway-v001/feed")
    say "Setting the instance up from v0.0.1 (the updater's first deploy takes up to 25 minutes)"
    bootstrap "$SRC/throwaway-v001" "$url" || echo "setup did not finish (above): run this again to resume."
  fi
  build "$rel"
  say "Deploying this checkout over it"
  librecanon "$rel" deploy --feed "$rel/feed"
  librecanon "$rel" check || echo "check reported MISSING (above)."
}

# The live points of setup-test that need Cloudflare's API directly (no value of a token or secret is ever printed; errors give a status and codes only).
write_gate() {
  cat >"$KEEP/gate.mjs" <<'JS'
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
const org = process.env.ORG, acct = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
const base = `https://api.cloudflare.com/client/v4/accounts/${acct}`;
const site = `librecanon-${org}`, updater = `${site}-updater`;
const cf = async (method, path, body, text) => {
  const init = { method, headers: { authorization: `Bearer ${tok}` } };
  if (body instanceof FormData) init.body = body;
  else if (text !== undefined) { init.body = text; init.headers["content-type"] = "text/plain"; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers["content-type"] = "application/json"; }
  init.signal = AbortSignal.timeout(60_000); // a hung request must not stall a timed wait
  const r = await fetch(base + path, init);
  const raw = await r.text();
  let a = {};
  try { a = JSON.parse(raw); } catch {}
  return { status: r.status, ok: r.ok && a.success !== false, codes: (a.errors ?? []).map((e) => e.code), result: a.result, raw };
};
const must = (r, what) => {
  if (!r.ok) { console.error(`${what}: status ${r.status}, error code ${r.codes.join(",") || "none"}`); process.exit(2); }
  return r;
};
const sha = (d) => createHash("sha256").update(d).digest("hex");
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const kvId = async () => {
  const n = must(await cf("GET", "/storage/kv/namespaces?per_page=100"), "list KV").result.find((x) => x.title === updater);
  if (!n) { console.error("no Workers KV namespace of the updater"); process.exit(2); }
  return n.id;
};
const live = async (script) => {
  const d = must(await cf("GET", `/workers/scripts/${script}/deployments`), "deployments").result.deployments;
  const newest = [...d].sort((a, b) => String(b.created_on).localeCompare(String(a.created_on)))[0];
  const id = newest.versions.find((v) => v.percentage === 100).version_id;
  const v = must(await cf("GET", `/workers/scripts/${script}/versions/${id}`), "version").result;
  // The tag is the code's (app/setup/workers.ts codeTag): the newest tagged version at or before the live one, if it runs the same code (script etag).
  const etag = v.resources?.script?.etag;
  let tag = null, reached = false, found = false;
  for (let page = 1; page <= 20 && !found; page++) {
    const items = must(await cf("GET", `/workers/scripts/${script}/versions?page=${page}&per_page=10`), "versions").result.items ?? [];
    for (const x of items) {
      reached ||= x.id === id;
      const t = x.annotations?.["workers/tag"];
      if (!reached || !t) continue;
      const e = x.id === id ? etag : must(await cf("GET", `/workers/scripts/${script}/versions/${x.id}`), "version").result.resources?.script?.etag;
      tag = e && e === etag ? t : null; found = true; break;
    }
    if (items.length < 10) break;
  }
  return { id, tag, bindings: v.resources?.bindings ?? [] };
};
const dbId = async (name) => (must(await cf("GET", `/d1/database?name=${encodeURIComponent(name)}`), "list databases").result.find((d) => d.name === name) ?? {}).uuid;
const [op, ...args] = process.argv.slice(2);

if (op === "now") console.log(new Date().toISOString());
else if (op === "cron") {
  if (args[0] === "get") console.log(must(await cf("GET", `/workers/scripts/${updater}/schedules`), "schedules").result.schedules?.[0]?.cron ?? "");
  else must(await cf("PUT", `/workers/scripts/${updater}/schedules`, [{ cron: args[1] }]), "set the updater's schedule");
} else if (op === "liveid") console.log((await live(args[0] === "updater" ? updater : site)).id);
else if (op === "wait") {
  // wait RELEASE_JSON T0 MINUTES CONDITIONS LABEL: the first run after T0 that is not a first sighting (and, when CONDITIONS names an outcome, not "up to date"),
  // with the release's first-seen time put 15 days back (a release with a step waits 14), and put again if KV shows another value (a run that read it early wrote its own).
  // Runs are read from the updater's Workers Logs (it logs each run's record), not KV `last`: that record lasts one run, and REST reads of it came back stale (2026-12-11).
  const [file, t0, minutes, conds, label] = args, want = JSON.parse(conds), id = await kvId();
  const key = `seen:${sha(readFileSync(file))}`, value = new Date(Date.now() - 15 * 864e5).toISOString();
  const put = async () => must(await cf("PUT", `/storage/kv/namespaces/${id}/values/${encodeURIComponent(key)}`, undefined, value), "put the first-seen time");
  const runs = async () => {
    const q = { queryId: "gate", view: "events", limit: 500, timeframe: { from: Date.parse(t0) - 60_000, to: Date.now() + 60_000 },
      parameters: { filters: [{ key: "$metadata.service", operation: "eq", type: "string", value: updater }] } };
    const r = await cf("POST", "/workers/observability/telemetry/query", q).catch(() => null);
    return (r?.result?.events?.events ?? []).map((e) => e.source).filter((x) => typeof x?.outcome === "string" && (x.at ?? "") > t0).sort((a, b) => a.at.localeCompare(b.at));
  };
  await put();
  const end = Date.now() + Number(minutes) * 60_000, handled = new Set(), started = Date.now();
  let checked = false, l = {}, ran = false;
  while (!ran && Date.now() < end) {
    if (!checked && Date.now() - started > 60_000) { checked = true; if ((await cf("GET", `/storage/kv/namespaces/${id}/values/${encodeURIComponent(key)}`)).raw !== value) await put(); }
    for (const x of await runs()) {
      if (x.outcome === "remembered") { if (!handled.has(x.at)) { handled.add(x.at); await put(); } continue; }
      if (x.outcome !== "none" || !want.outcome) { l = x; ran = true; break; }
    }
    if (!ran) await sleep(20);
  }
  const bad = !ran ? ["no run finished in time"] : Object.entries(want).filter(([k, v]) => (k === "reason" ? !new RegExp(v).test(l.reason ?? "") : l[k] !== v)).map(([k]) => `${k} was ${JSON.stringify(l[k])}`);
  console.log(`${bad.length ? "FAIL" : "PASS"}  ${label}: run at ${l.at}, outcome ${l.outcome}, version ${l.version}, healthy ${l.healthy}, reason ${l.reason}${bad.length ? ` (${bad.join("; ")})` : ""}`);
  process.exit(bad.length ? 1 : 0);
} else if (op === "upgraded") {
  const got = await dbId(site), q = must(await cf("POST", `/d1/database/${got}/query`, { sql: "SELECT id FROM schema_steps WHERE id = '0001-probe'" }), "schema_steps").result[0].results;
  const tag = (await live(site)).tag;
  console.log(`${q.length ? "PASS" : "FAIL"}  schema_steps holds 0001-probe`);
  console.log(`${tag === "v0.0.2" ? "PASS" : "FAIL"}  the site's version is tagged v0.0.2 (tag ${tag})`);
  process.exit(q.length && tag === "v0.0.2" ? 0 : 1);
} else if (op === "facts") {
  const v = await live(site), d1 = v.bindings.find((b) => b.type === "d1");
  const holder = d1 ? Object.entries(d1).filter(([, x]) => typeof x === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x)).map(([k]) => k) : [];
  console.log(`FACT  the d1 binding in the live versions API has the fields ${d1 ? Object.keys(d1).sort().join(", ") : "(NO d1 binding found)"}; the database id is in: ${holder.join(", ") || "(none)"}. app/setup/workers.ts reads \`id\`: ${holder.includes("id") ? "matches" : "MISMATCH, fix it"}`);
  must(await cf("PATCH", `/workers/scripts/${site}/settings`, (() => { const f = new FormData(); f.append("settings", new Blob([JSON.stringify({ bindings: v.bindings.map((b) => ({ type: "inherit", name: b.name })) })], { type: "application/json" })); return f; })()), "a settings PATCH that changes nothing");
  const after = await live(site);
  console.log(`FACT  the code's workers/tag (that of the last upload) ${after.tag === v.tag ? `is the same` : `CHANGED`} after a settings PATCH that changes nothing (before ${v.tag}, after ${after.tag}; the PATCH made a new version: ${after.id !== v.id})`);
} else if (op === "atomic") {
  const schema = readFileSync(args[0], "utf8"), made = [];
  const mk = async (suffix) => {
    const name = `${site}-scratch-${suffix}`, old = await dbId(name);
    if (old) await cf("DELETE", `/d1/database/${old}`);
    const id = must(await cf("POST", "/d1/database", { name }), `create ${name}`).result.uuid;
    made.push(id);
    return id;
  };
  const q = (id, sql) => cf("POST", `/d1/database/${id}/query`, { sql });
  const tables = async (id) => must(await q(id, "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'"), "count tables").result[0].results[0].n;
  const why = (r) => `${r.ok ? "accepted" : "refused"} (status ${r.status}, error code ${r.codes.join(",") || "none"})`;
  try {
    const a = await mk("a"), first = await q(a, schema), n1 = await tables(a), again = await q(a, schema), n2 = await tables(a);
    const b = await mk("b"), broken = await q(b, `${schema}\n;\nINSERT INTO no_such_table VALUES (1)`), nb = await tables(b);
    console.log(`FACT  schema.sql applied once to a scratch database: ${why(first)}, ${n1} tables; applied again: ${why(again)}, ${n2} tables${first.ok && !again.ok && n1 === n2 ? " (a rerun is refused and changes nothing)" : ""}`);
    console.log(`FACT  schema.sql plus a failing last statement: ${why(broken)}, ${nb} tables left: a multi-statement D1 query is ${!broken.ok && nb === 0 ? "ATOMIC (all or nothing)" : "NOT ATOMIC: STOP, ensureDatabase and syncSchema need another way"}`);
    process.exitCode = first.ok && !broken.ok && nb === 0 ? 0 : 1; // not process.exit: the finally must delete the scratch databases
  } finally {
    for (const id of made) await cf("DELETE", `/d1/database/${id}`);
  }
} else if (op === "secret") {
  const before = (await live(site)).id;
  const r = await cf("PUT", `/workers/scripts/${site}/secrets`, { name: "GATE_TEST_SECRET", text: randomBytes(16).toString("hex"), type: "secret_text" });
  const after = r.ok ? (await live(site)).id : before;
  // A fact, not a pass: 2026-12-10 Cloudflare refused it (400, 10215) until the next deploy; SPEC.md §15 and SETUP.md say so.
  console.log(`FACT  a secret put on the site right after a rollback (the REST call setup uses): Cloudflare ${r.ok ? "accepted" : "refused"} it (status ${r.status}, error code ${r.codes.join(",") || "none"}); live version ${before === after ? "unchanged" : `${before} -> ${after}`}`);
} else if (op === "secret-delete") await cf("DELETE", `/workers/scripts/${site}/secrets/GATE_TEST_SECRET`);
else { console.error(`unknown operation ${op}`); process.exit(2); }
JS
}
gate() { node "$KEEP/gate.mjs" "$@"; }   # the token and account are read from the environment by node
CRON_WAS=
gate_restore() { # the updater's own schedule back, also when the run stops early
  [ -n "$CRON_WAS" ] || return 0
  if gate cron set "$CRON_WAS"; then echo "the updater's schedule is back to $CRON_WAS"; else echo "COULD NOT put the updater's schedule back to $CRON_WAS: do it in the dashboard"; fi
  CRON_WAS=
}

# The live gate of #140 slice 2 (plan 2026-12-10-140-slice2-setup, Task 12). Everything is built first, so a failed build touches nothing.
setup_test() {
  local v1="$SRC/gate-v001" v2="$SRC/gate-v002" url fails=0
  freeze_base
  build "$v1" v0.0.1; test_flag "$v1"
  build "$v2" v0.0.2; test_flag "$v2"
  say "The upgrade feed: the v0.0.2 feed plus one additive probe step (steps.test.ts forbids it under app/worker/steps/)"
  node --input-type=module - "$v2/feed/release.json" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[2], r = JSON.parse(readFileSync(file, "utf8"));
r.steps = [{ id: "0001-probe", sql: ["CREATE TABLE updater_probe (x TEXT) STRICT"] }];
writeFileSync(file, JSON.stringify(r, null, 2) + "\n");
JS
  say "The rollback feed: v0.0.3, whose Worker throws on /api/ (the health check fails, the updater rolls back)"
  node --input-type=module - "$v2/feed" "$SRC/gate-v003-feed" <<'JS'
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
const [src, dir] = process.argv.slice(2), sha = (d) => createHash("sha256").update(d).digest("hex");
rmSync(dir, { recursive: true, force: true });
cpSync(src, dir, { recursive: true });
const r = JSON.parse(readFileSync(join(dir, "release.json"), "utf8"));
const throws = 'export default { fetch(request, env) { if (new URL(request.url).pathname.startsWith("/api/")) throw new Error("setup-test: this build throws"); return env.ASSETS.fetch(request); } };\n';
writeFileSync(join(dir, r.app.file), throws);
Object.assign(r.app, { sha256: sha(throws) });
r.version = "v0.0.3";
writeFileSync(join(dir, "release.json"), JSON.stringify(r, null, 2) + "\n");
JS
  if [ -n "$DRY" ]; then
    bootstrap_selftest || return 1
    cat <<EOF

  would: delete everything named librecanon-$ORG* (Workers, KV, D1, Access, the two minted tokens)
  would: serve $v1/feed from the feed Worker librecanon-$ORG-feed, then setup --org $ORG --release-url <its address>: the placeholder, the updater, the first deploy within 25 minutes
  would: setup again: only "in place" lines, no token minted; check has no MISSING; an anonymous /api/members answers 302
  would: serve $v2/feed (v0.0.2 plus step 0001-probe), run setup --release-url <it>, set the updater's schedule to every five minutes, put its seen:<sha256 of release.json> key 15 days back; PASS when last.outcome is deployed, schema_steps holds 0001-probe and the site is tagged v0.0.2
  would: read three facts: the d1 binding's field names in the live versions API; whether the code's workers/tag (last upload) is unchanged by a settings PATCH that changes nothing; whether a multi-statement D1 query is atomic (scratch databases)
  would: serve $SRC/gate-v003-feed (v0.0.3, its Worker throws on /api/), seen key back 15 days; PASS last.outcome is rolled back; then PUT a secret on the site with the REST call setup uses and print what Cloudflare answered (a FACT)
  would: PASS when the next run finds the site healthy and v0.0.3 given up; serve the v0.0.2 feed again and put the updater's schedule back
EOF
    return 0
  fi
  ASKED=1 teardown
  url=$(serve_feed "$v1/feed")
  local started=$SECONDS
  bootstrap "$v1" "$url" || { echo "FAIL  setup did not finish"; return 1; }
  echo "first deploy $(( (SECONDS - started) / 60 )) minutes after the start of setup"
  say "setup again: only in-place lines, nothing made"
  librecanon "$v1" setup --release-url "$url" | tee "$KEEP/again.out"
  if grep -E 'created|made|minted' "$KEEP/again.out"; then echo "FAIL  the second setup made something"; fails=$((fails + 1)); fi
  librecanon "$v1" check | tee "$KEEP/check.out" || fails=$((fails + 1))
  say "Sign-in: an anonymous /api/members must redirect to the team domain"
  local host code
  host=$(sed -n 's#^address https://##p' "$KEEP/check.out")
  code=$(curl -s -o /dev/null -w '%{http_code}' -A librecanon-setup-check "https://$host/api/members")
  if [ "$code" = 302 ]; then echo "PASS  /api/members answers 302"; else echo "FAIL  /api/members answered $code"; fails=$((fails + 1)); fi
  say "Upgrade: the updater now reads the v0.0.2 feed (with the probe step)"
  url=$(serve_feed "$v2/feed")
  librecanon "$v2" setup --release-url "$url"
  say "Upgrade: the seen key of the v0.0.2 release put 15 days back, the updater's schedule every five minutes (put back at the end)"
  write_gate; : >"$KEEP/facts.out"
  CRON_WAS=$(gate cron get)
  gate cron set "*/5 * * * *"
  local t0 site_before
  t0=$(gate now)
  gate wait "$v2/feed/release.json" "$t0" 12 '{"outcome":"deployed","version":"v0.0.2","healthy":true}' "the updater deploys v0.0.2" || fails=$((fails + 1))
  gate upgraded || fails=$((fails + 1))
  say "Three facts, read back at the end"
  gate facts | tee -a "$KEEP/facts.out" || fails=$((fails + 1))
  gate atomic "$v1/npm/schema.sql" | tee -a "$KEEP/facts.out" || fails=$((fails + 1))
  say "Rollback: v0.0.3 throws on /api/; then a secret put on the site, the REST call setup uses (SPEC.md §20 asks whether Cloudflare refuses it)"
  site_before=$(gate liveid site)
  t0=$(gate now)
  serve_feed "$SRC/gate-v003-feed" >/dev/null
  gate wait "$SRC/gate-v003-feed/release.json" "$t0" 12 '{"outcome":"rolled back","version":"v0.0.3"}' "a build that fails its health check is rolled back" || fails=$((fails + 1))
  t0=$(gate now)
  gate secret | tee -a "$KEEP/facts.out" || fails=$((fails + 1))
  gate wait "$SRC/gate-v003-feed/release.json" "$t0" 12 '{"version":"v0.0.3","healthy":true,"reason":"^given up"}' "the next run finds the site healthy (the rolled-back build is live, not the throwing one) and v0.0.3 given up" || fails=$((fails + 1))
  echo "  (the site's live version before the v0.0.3 release: $site_before)"
  gate secret-delete || true
  serve_feed "$v2/feed" >/dev/null
  gate_restore
  say "The facts, for the operator"
  cat "$KEEP/facts.out"
  if [ "$fails" -eq 0 ]; then echo "No failure in the automatic points."; else echo "$fails failure(s) above."; fi
  return "$fails"
}

case "$MODE" in update | restore-test | delete | setup-test) ;; *) echo "usage: throwaway.sh [update|restore-test|delete|setup-test]   (DRY=1 with setup-test: build and print only)"; exit 2 ;; esac
if [ -n "$DRY" ] && [ "$MODE" != setup-test ]; then echo "DRY=1 is only for setup-test: any other mode would run for real."; exit 2; fi
if [ -n "$DRY" ]; then setup_test; exit $?; fi   # reads no Keychain item, asks for nothing, touches nothing in Cloudflare
secrets_from_keychain

case "$MODE" in
  setup-test) setup_test; exit $? ;;
  delete) teardown; exit 0 ;;
  update) update_mode; say "Done: the instance runs this checkout."; test_data; exit 0 ;;
esac

# restore-test
update_mode
touch "$KEEP/marker"
say "In the browser"
test_data
echo '  Then Admin > Backup > "Export backup (.json)". Leave the file in ~/Downloads.'
pause "Backup downloaded?"
fetch_backup "$KEEP/before.json"

say "Simulating total loss"
teardown
say "Rebuilding with the saved key"
saved FINGERPRINT_KEY >/dev/null || { echo "No saved FINGERPRINT_KEY: cannot restore."; exit 1; }
build "$SRC/throwaway-v001" v0.0.1; test_flag "$SRC/throwaway-v001"
url=$(serve_feed "$SRC/throwaway-v001/feed")
bootstrap "$SRC/throwaway-v001" "$url" --restore-key "$KEEP/before.json" || echo "setup did not finish (above)."
build "$SRC/throwaway-release"
librecanon "$SRC/throwaway-release" deploy --feed "$SRC/throwaway-release/feed"
touch "$KEEP/marker"
say "In the browser"
cat <<EOF
  Open the address above and sign in again. In Admin > Backup:
    - "Restore from a backup": choose $KEEP/before.json
    - Tick "I understand that restoring replaces every record here with the records in this file.", then "Restore".
    - Then "Export backup (.json)" again before changing anything. Leave it in ~/Downloads.
EOF
pause "Second backup downloaded?"
fetch_backup "$KEEP/after.json"

say "Compare"
python3 -I - "$KEEP/before.json" "$KEEP/after.json" <<'PY'
import json, sys
a, b = (json.load(open(p)) for p in sys.argv[1:3])
for d in (a, b):  # the only things a restore is meant to change
    d.pop("exportedAt", None)
    for k in ("data_version", "updated_at"):
        d.get("instanceSettings", {}).pop(k, None)
print("rows:", {k: len(v) for k, v in a.items() if isinstance(v, list)})
thin = [k for k, n in (("documents", 1), ("proposals", 1), ("members", 2), ("memberRoles", 1)) if len(a.get(k, [])) < n]
if thin:
    sys.exit(f"The first backup is too thin to prove anything: {', '.join(thin)}")
diff = sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k))
print("RESTORE MATCHES" if not diff else f"DIFFERENT in: {', '.join(diff)}")
sys.exit(1 if diff else 0)
PY
