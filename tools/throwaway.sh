#!/bin/bash
# The persistent test instance librecanon-throwaway.
#   bash tools/throwaway.sh                build this checkout and deploy it (sets the instance up the first time)
#   bash tools/throwaway.sh restore-test   back up, delete the instance, rebuild it, restore, compare; the instance stays
#   bash tools/throwaway.sh delete         remove the instance (the saved secrets stay)
#   bash tools/throwaway.sh updater-test   rebuild the instance at v0.0.1 and test the updater Worker (#140) against it with a temporary feed; 45 to 60 minutes, one Enter at the start
#   DRY=1 bash tools/throwaway.sh updater-test   builds v0.0.1, v0.0.2 and the test feeds and prints what the live run would do: no Keychain, no Cloudflare
# The account ID and secrets are asked once and kept in the macOS Keychain (item "librecanon-throwaway"; updater-test also keeps CF_DEPLOY_TOKEN there). The FINGERPRINT_KEY is made here and never shown.
# What it builds and keeps (instance ids, backups) goes under release/, which git ignores.
set -euo pipefail
export PATH=/opt/homebrew/bin:$PATH   # Node 26
unset CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN CF_ACCESS_TOKEN CF_DEPLOY_TOKEN MEMBER_EMAIL FINGERPRINT_KEY   # only the saved ones: a shell export may be another instance's
export ORG=throwaway
REPO=$(cd "$(dirname "$0")/.." && pwd)
SRC="$REPO/release"
NAME=librecanon-throwaway-test
KEEP="$SRC/throwaway-instance"       # instance ids and backups, kept between runs
RUN="$SRC/throwaway-run"             # the unpacked release, replaced every run
MODE=${1:-update}
export DRY=${DRY:-}                      # updater-test only: build and print, run nothing live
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
       case $1 in CLOUDFLARE_API_TOKEN) echo "Token librecanon-throwaway-setup needs: Workers Admin role; D1 Edit; Workers KV Storage Edit (updater-test only); Access: Apps and Policies, Access: Organizations, Identity Providers, and Groups: Edit." ;; CF_DEPLOY_TOKEN) echo "Token librecanon-throwaway-updater needs: the Workers product's Admin role, no expiry." ;; *) echo "Token librecanon-throwaway-worker needs: Access: Policies Edit." ;; esac
       echo "Cloudflare refused $1 (above). It is removed from the Keychain; run again to paste a working one."; exit 1 ;;
    *) echo "Not a refused token (see above): if it is an HTTP error, running again will not change it."; exit 1 ;;
  esac
}

nosecrets() { env -u CLOUDFLARE_API_TOKEN -u CF_ACCESS_TOKEN -u CF_DEPLOY_TOKEN -u MEMBER_EMAIL -u FINGERPRINT_KEY "$@"; }   # build tools and install scripts need none of them
release_build() { # release_build TAG OUTDIR: build this checkout into OUTDIR as release TAG (empty: as its commit) and check the archive
  say "Building the release${1:+ $1} from this checkout"
  (cd "$REPO" && nosecrets env ${1:+RELEASE_TAG=$1} npm --prefix app run release -- "$2" "$NAME" >"$KEEP/build.log" 2>&1) || { tail -30 "$KEEP/build.log"; exit 1; }
  (cd "$REPO" && nosecrets uv run tools/check_release.py "$2/$NAME.tar.gz")
}
release() { # release [TAG [OUTNAME]]: build this checkout (into release/OUTNAME), unpack it fresh, bring the instance's ids along
  local out=$SRC${2:+/$2}
  release_build "${1:-}" "$out"
  rm -rf "$RUN"; mkdir -p "$RUN"
  tar -xzf "$out/$NAME.tar.gz" -C "$RUN"
  cd "$RUN/$NAME"
  if [ -f "$KEEP/instance.$ORG.json" ]; then cp "$KEEP/instance.$ORG.json" .; fi
  nosecrets npm ci --no-audit --no-fund >/dev/null
}
setup() {
  uv run setup_instance.py "$@" --org "$ORG"
  if [ -f "instance.$ORG.json" ]; then cp "instance.$ORG.json" "$KEEP/"; fi
}
py() { uv run --no-project --python '>=3.11' python -; }   # in the unpacked folder, so setup_instance imports

place_key() { # place_key 0|1(new): the Worker holds the saved key; a new one replaces another only while the instance has no record
  export NEW_KEY=$1
  py <<'PY'
import os, setup_instance as s
org = os.environ["ORG"]
cfg = s.HERE / f"wrangler.{org}.toml"
new = os.environ["NEW_KEY"] == "1"
if new and s.query(s.run_real, org, cfg, "SELECT count(*) AS n FROM sets")[0]["n"]:
    raise SystemExit("There is no saved FINGERPRINT_KEY, but the instance holds a record: its key is not replaced.")
if new or "FINGERPRINT_KEY" not in s.secret_names(s.run_real, cfg):
    s.wrangler(s.run_real, "secret", "put", "FINGERPRINT_KEY", "--config", str(cfg), stdin=os.environ["FINGERPRINT_KEY"])
if new:
    s.query(s.run_real, org, cfg, "DELETE FROM members")   # rows made under a key nobody kept; `secrets` adds the admin again
PY
}

bring_up() {
  local key
  say "Database and site"
  setup database
  setup deploy
  if key=$(saved FINGERPRINT_KEY); then
    export FINGERPRINT_KEY=$key; place_key 0
  else
    key=$(openssl rand -hex 32); export FINGERPRINT_KEY=$key; place_key 1; save FINGERPRINT_KEY "$key"
  fi
  say "Admin and sign-in"
  setup secrets --admin-name "Throwaway Admin"
  setup access
  setup check || echo "check reported MISSING (above)."
}

teardown() { # removes only objects named librecanon-throwaway*
  [ -n "${ASKED:-}" ] || pause "About to DELETE the Worker (with its updater and test-feed Workers and the updater's KV namespace), database and Access application of librecanon-$ORG."
  py <<'PY'
import os, setup_instance as s
s.write_config(os.environ["ORG"], s.load_state(os.environ["ORG"]))
PY
  say "Deleting the Worker, its updater and test feed (if any) and the updater's KV namespace"   # through the API: `wrangler delete` also lists KV, which the setup token may not do
  py <<'PY'
import os, setup_instance as s
org, account = os.environ["ORG"], os.environ["CLOUDFLARE_ACCOUNT_ID"]
scripts = f"/accounts/{account}/workers/scripts"
have = {w["id"] for w in s.api_real("GET", scripts)}
for name in (f"librecanon-{org}-updater", f"librecanon-{org}-feed", f"librecanon-{org}"):   # the one that is bound to the site goes first
    if name in have:
        s.api_real("DELETE", f"{scripts}/{name}?force=true")
        print("deleted Worker", name)
state = s.load_state(org)
ids = {state["kv_id"]} if state.get("kv_id") else set()
try:
    ids |= {n["id"] for n in s.wrangler_json(s.run_real, "kv", "namespace", "list", "--config", str(s.write_config(org, state))) if n.get("title") == f"librecanon-{org}-updater"}
except s.SetupError:
    pass   # the setup token may not list KV: the id the updater step recorded is deleted below
for i in ids:
    try:
        s.api_real("DELETE", f"/accounts/{account}/storage/kv/namespaces/{i}")
        print("deleted KV namespace", i)
    except s.SetupError:
        print(f"delete KV namespace librecanon-{org}-updater by hand (id {i}; it may be gone already): the setup token cannot")
PY
  say "Deleting the database"
  local left
  left=$(npx wrangler d1 list --json --config "wrangler.$ORG.toml")
  if [[ "$left" == *"\"librecanon-$ORG\""* ]]; then npx wrangler d1 delete "librecanon-$ORG" --skip-confirmation --config "wrangler.$ORG.toml"; fi
  say "Deleting the Access application and policy"
  py <<'PY'
import os, setup_instance as s
org = os.environ["ORG"]
account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
app, bypass, members = s.app_names(org)
for kind, names in (("apps", {app, bypass}), ("policies", {bypass, members})):
    for item in s.api_real("GET", f"/accounts/{account}/access/{kind}"):
        if item["name"] in names:
            s.api_real("DELETE", f"/accounts/{account}/access/{kind}/{item['id']}")
            print("deleted", kind, item["name"])
PY
  rm -f "$KEEP/instance.$ORG.json" "instance.$ORG.json"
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

live() { # live "what the run does": under DRY=1 it prints the line and the caller skips the step; otherwise it announces the step
  if [ -n "$DRY" ]; then printf '  would: %s\n' "$1"; return 1; fi
  say "$1"
}

# The gate of #140 (plan 2026-12-08-140-updater-worker, Task 5): the updater Worker takes releases from a temporary feed, step by step.
# Everything is built first, so a failed build touches nothing; with DRY=1 nothing else is done.
updater_test() {
  export UT="$SRC/updater-test"   # feeds/<variant>/ (what the feed Worker serves), stage/ (feeds/<variant> as data/, plus _redirects), wrangler.feed.toml
  rm -rf "$UT"; mkdir -p "$UT"
  release v0.0.1 v001                    # unpacked into $RUN: the folder everything below runs from, and what the instance is first built from
  release_build v0.0.2 "$SRC/v002"       # its feed/ is what the updater is offered
  say "Test feeds, made from the v0.0.2 feed (the steps are added here: steps.test.ts forbids them under app/worker/steps/)"
  nosecrets node --input-type=module - "$SRC/v002/feed" "$UT/feeds" <<'JS'
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
const [src, out] = process.argv.slice(2);
const sha = (d) => createHash("sha256").update(d).digest("hex");
const probe = { id: "0001-probe", sql: ["CREATE TABLE updater_probe (x TEXT) STRICT"] };
const fail = { id: "0002-fail", sql: ["CREATE TABLE probe_a (x TEXT)", "INSERT INTO no_such_table VALUES (1)"] };
const throws = 'export default { fetch(request, env) { if (new URL(request.url).pathname.startsWith("/api/")) throw new Error("updater-test: this build throws"); return env.ASSETS.fetch(request); } };\n';
const make = (name, version, steps, worker) => {
  const dir = join(out, name);
  rmSync(dir, { recursive: true, force: true });
  cpSync(src, dir, { recursive: true });
  const r = JSON.parse(readFileSync(join(dir, "release.json"), "utf8"));
  if (r.version !== "v0.0.2" || r.steps.length) throw new Error("expected the plain v0.0.2 feed, without steps");
  Object.assign(r, { version, steps });
  // The updater replaces itself with this metadata (phase 1): a Worker's fetch() to another Worker of the same workers.dev is refused (error 1042) unless it is strictly public.
  r.updater.metadata.compatibility_flags = ["global_fetch_strictly_public"];
  // 12 small files more, so that one bucket of the upload session can hold more than 10 files (point 7: a bucket sent in several requests).
  for (let i = 0; i < 12; i++) {
    const body = Buffer.from(`updater-test probe file ${i}\n`);
    const text = body.toString("base64");
    const file = `site-${sha(text + "txt").slice(0, 32)}.b64`;
    writeFileSync(join(dir, file), text);
    r.site[`/probe/${String(i).padStart(2, "0")}.txt`] = { hash: sha(text + "txt").slice(0, 32), size: body.length, type: "text/plain", file, sha256: sha(text) };
  }
  // New hashes (the file names stay): every site file is new to Cloudflare, so the first deploy uploads all of them through the feed.
  for (const f of Object.values(r.site)) f.hash = sha(`updater-test:${f.hash}`).slice(0, 32);
  if (worker) {
    writeFileSync(join(dir, "worker.js"), worker);
    r.app.sha256 = sha(worker);
  }
  for (const e of [r.app, r.updater, ...Object.values(r.site)])
    if (sha(readFileSync(join(dir, e.file))) !== e.sha256) throw new Error(`${name}: ${e.file} does not match its listed SHA-256`);
  const text = `${JSON.stringify(r, null, 2)}\n`;
  writeFileSync(join(dir, "release.json"), text);
  console.log(`  ${name}: ${version}, steps [${steps.map((s) => s.id)}], ${Object.keys(r.site).length} site files, release.json sha256 ${sha(text).slice(0, 12)}`);
};
make("probe", "v0.0.2", [probe]);
make("fail", "v0.0.3", [probe, fail]);
make("throw", "v0.0.3", [probe], throws);
JS
  # Where the updater is left reading releases when the test is over (the repository's own release address).
  RELEASES_URL=$(git -C "$REPO" remote get-url origin 2>/dev/null | sed -nE 's#^(git@github\.com:|https://github\.com/)([^/.]+/[^/.]+)(\.git)?$#https://github.com/\2/releases/latest/download/#p') || RELEASES_URL=
  export RELEASES_URL
  if [ -n "$DRY" ]; then say "DRY=1: nothing below is done. This is what the live run does, in order (every PASS or FAIL line is an expectation)"; fi

  if live "Delete the instance and what an earlier run left (the updater and feed Workers, the updater's KV namespace; teardown does it), after one Enter"; then
    pause "About to DELETE librecanon-$ORG (Worker, database, Access application) and its updater and feed Workers and KV namespace, then rebuild it at v0.0.1."
    ASKED=1
    teardown
  fi
  if live "Bring the instance up from the v0.0.1 build: database and schema_steps base (cmd_database), deploy --tag v0.0.1, key, admin, Access, check"; then bring_up; fi

  local rc=0
  py <<'PY' || rc=$?
import hashlib, json, os, re, shutil, signal, subprocess, sys, time, tomllib, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
import setup_instance as s

DRY = bool(os.environ.get("DRY"))
DEPLOY = {"CF_DEPLOY_TOKEN": os.environ.pop("CF_DEPLOY_TOKEN", "")}   # given to cmd_updater alone (it puts it on a command's stdin)
for _name in ("CF_ACCESS_TOKEN", "MEMBER_EMAIL", "FINGERPRINT_KEY"):   # nothing in this part needs them: no wrangler or npx child inherits them
    os.environ.pop(_name, None)
org, UT = os.environ["ORG"], Path(os.environ["UT"])
FEEDS = UT / "feeds"
APP, UPD, FEED = f"librecanon-{org}", f"librecanon-{org}-updater", f"librecanon-{org}-feed"
acct = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
RELEASES = os.environ.get("RELEASES_URL", "")
cfg = s.HERE / f"wrangler.{org}.toml"
UPDCFG = s.HERE / f"wrangler.updater.{org}.toml"
FEEDCFG = UT / "wrangler.feed.toml"
S = {"kv": "", "seen": ("", ""), "handled": set(), "bucket": 0}
fails = 0


class Stop(Exception):
    pass


def out(text):  # a closed terminal (SIGHUP) makes print fail with EIO: the cleanup must not stop for that
    try:
        print(text, flush=True)
    except OSError:
        pass


def step(text):
    print(f"  would: {text}" if DRY else f"\n== {text}", flush=True)
    return not DRY


def check(ok, text, more=""):
    global fails
    fails += not ok
    print(f"{'PASS' if ok else 'FAIL'}  {text}" + (f"  [{more}]" if more else ""), flush=True)
    return ok


def must(ok, text, more=""):  # a FAIL after which nothing else can be judged
    if not check(ok, text, more):
        raise Stop(text)


def now():
    return datetime.now(timezone.utc)


def iso(t):  # the shape of `last.at`, so that the two compare as text
    return t.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def api(method, script, path="", body=None):
    return s.api_real(method, f"/accounts/{acct}/workers/scripts/{script}{path}", body)


def live_id(script):  # the version serving 100% now
    newest = sorted(api("GET", script, "/deployments")["deployments"], key=lambda d: d["created_on"], reverse=True)[0]
    return next(v["version_id"] for v in newest["versions"] if v["percentage"] == 100)


def sql(text):
    return s.query(s.run_real, org, cfg, text)


def kv(*args):
    return s.wrangler(s.run_real, "kv", "key", *args, "--namespace-id", S["kv"], "--remote")


def kv_get(key):
    try:
        return kv("get", key, "--text").strip()
    except s.SetupError:
        return ""


def last():
    m = re.search(r"\{.*\}", kv_get("last"), re.S)
    try:
        return json.loads(m.group(0)) if m else {}
    except ValueError:
        return {}


def put_seen(variant):  # first seen 15 days ago: a release with a step waits 14
    digest = hashlib.sha256((FEEDS / variant / "release.json").read_bytes()).hexdigest()
    S["seen"] = (f"seen:{digest}", iso(now() - timedelta(days=15)))
    kv("put", *S["seen"])


def restore_seen():  # the first-seen time as we put it: a run that read the key before KV showed our write has written its own
    if kv_get(S["seen"][0]) != S["seen"][1]:
        kv("put", *S["seen"])
        print("  first-seen time put again", flush=True)


def wait_last(t0, done, minutes=12):
    """The first `last` of a run that began after t0 and that `done` accepts. Every run that only remembered the list is answered by putting
    our first-seen time back (once per run, whatever its `at`: a run that started just before t0 can end after the put)."""
    end = time.time() + minutes * 60
    ran = {}
    while time.time() < end:
        l = last()
        if l.get("outcome") == "remembered" and l.get("at") not in S["handled"]:
            S["handled"].add(l.get("at"))
            kv("put", *S["seen"])
        if l.get("at", "") > t0:
            ran = l
            if done(l):
                print("  last:", json.dumps(l), flush=True)
                return l
        time.sleep(20)
    if ran:
        print(f"  a run finished within {minutes} minutes, but not the one expected: {json.dumps(ran)}")
    else:
        print(f"  no run at all within {minutes} minutes since {t0} (a new schedule can take about 15 minutes to start); the newest `last` is {json.dumps(last())}")
    return {}


FINAL = lambda l: l.get("outcome") not in ("none", "remembered")


def serve(variant):  # the feed Worker, assets only: /download/* -> /files/* -> /data/* are two redirects, as GitHub's release downloads are
    stage = UT / "stage"
    shutil.rmtree(stage, ignore_errors=True)
    shutil.copytree(FEEDS / variant, stage / "data")
    (stage / "_redirects").write_text("/download/* /files/:splat 302\n/files/* /data/:splat 302\n")
    FEEDCFG.write_text(
        f'name = "{FEED}"\ncompatibility_date = {json.dumps(s.engine_settings()["compatibility_date"])}\n'
        'workers_dev = true\npreview_urls = false\n\n[assets]\ndirectory = "./stage"\n'
    )
    s.wrangler(s.run_real, "deploy", "--config", str(FEEDCFG))


def feed_check(url, variant):
    """release.json of the variant through the feed's two redirects, as the updater will ask for it (retried: a new workers.dev address takes a moment)."""
    want = (FEEDS / variant / "release.json").read_bytes()

    class Hold(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None  # the redirects are counted here, not followed

    opener, said = urllib.request.build_opener(Hold), ""
    for _ in range(12):
        u, hops = url + "release.json", 0
        while True:
            try:
                with opener.open(urllib.request.Request(u, headers={"user-agent": "librecanon-updater-test"}), timeout=20) as r:
                    said = f"{hops} redirects, then {r.status}"
                    if hops == 2 and r.read() == want:
                        return True, said
            except urllib.error.HTTPError as e:
                said = f"{hops} redirects, then {e.code}"
                if e.code in (301, 302, 307, 308) and hops < 4:
                    u, hops = urllib.parse.urljoin(u, e.headers.get("location", "")), hops + 1
                    continue
            except OSError as e:
                said = str(e)[:100]
            break
        time.sleep(10)
    return False, said


def put_secret(name):
    s.wrangler(s.run_real, "secret", "put", name, "--config", str(cfg), stdin="updater-test, not a secret")  # on stdin, never an argument


def tag_of(script, vid):
    m = re.search(r'"workers/tag":\s*("[^"]*")', json.dumps(api("GET", script, f"/versions/{vid}")))
    return m.group(1) if m else "absent"


def main():
    before = upd_before = None  # the live version of the site and of the updater, once known
    t0 = rolled = iso(now())
    sub = "" if DRY else s.api_real("GET", f"/accounts/{acct}/workers/subdomain")["subdomain"]
    url = f"https://{FEED}.{sub or '<subdomain>'}.workers.dev/download/"
    probe = json.loads((FEEDS / "probe" / "release.json").read_text())
    n = len(probe["site"])

    if step("check that schema_steps holds the base the v0.0.2 release names (the v0.0.1 build made the database)"):
        ids = {r["id"] for r in sql("SELECT id FROM schema_steps")}
        must(probe["base"] in ids, "the database holds the release's base", str(sorted(ids)))

    if step(f"deploy {FEED} (assets only, workers.dev) with the probe feed: v0.0.2 + step 0001-probe, {n} site files (12 of them dummies, to fill a bucket), every one under a new hash so every one uploads; {url} answers each file with two 302s; PASS if release.json comes through exactly two redirects with the file's own bytes (seen from here)"):
        serve("probe")
        ok, said = feed_check(url, "probe")
        check(ok, "the feed answers release.json through two redirects with the file's own bytes (if not, the updater cannot read it either)", said)

    if step(f"ask Cloudflare for an upload session on the app with that manifest ({n} files; nothing is uploaded); PASS if its buckets hold every file and make at most 18 jobs of 10 (point 7: only a bucket of more than 10 files exercises it)"):
        r = api("POST", APP, "/assets-upload-session", {"manifest": {p: {"hash": f["hash"], "size": f["size"]} for p, f in probe["site"].items()}})
        sizes = [len(b) for b in r.get("buckets") or []]
        jobs = sum(-(-k // 10) for k in sizes)
        check(sum(sizes) == n and jobs <= 18, f"upload session: {n} files, buckets {sizes}, {jobs} bucket jobs (limit 18)")
        S["bucket"] = max(sizes, default=0)
        print(f"  largest bucket {S['bucket']} (the updater asks for a session of its own at deploy time, which may bucket differently)")

    if step(f"setup_instance.py updater --release-url {url}, its cron replaced by */5 * * * * and (TEST ONLY, never in a release) compatibility_flags = [\"global_fetch_strictly_public\"] added, because a Worker's fetch() to another Worker of the same workers.dev is refused (error 1042); PASS if the generated config has both, once"):
        render = s.render_updater_config

        def patched(*a):
            text = render(*a)
            if "compatibility_flags" in text:
                raise s.SetupError("the generated updater config already sets compatibility_flags: this script has to change")
            text = re.sub(r"crons = \[[^\]]*\]", 'crons = ["*/5 * * * *"]', text, count=1)
            return re.sub(r"(compatibility_date = [^\n]*\n)", r'\1compatibility_flags = ["global_fetch_strictly_public"]\n', text, count=1)

        s.render_updater_config = patched
        try:
            s.cmd_updater(org, s.run_real, DEPLOY, url)
        finally:
            s.render_updater_config = render
        S["kv"] = s.load_state(org)["kv_id"]
        conf = tomllib.loads(UPDCFG.read_text())  # a repeated key would not parse
        check(conf.get("compatibility_flags") == ["global_fetch_strictly_public"] and conf["triggers"]["crons"] == ["*/5 * * * *"], "the updater config has the 5-minute cron and the test-only flag, once each")

    if step("note the updater's live version, put seen:<sha256 of release.json> 15 days back (a release with a step waits 14 days; 8 would not be enough), wait 60 s for KV, put it again if KV shows another value"):
        upd_before = live_id(UPD)
        t0 = iso(now())
        put_seen("probe")
        time.sleep(60)
        restore_seen()

    if step("poll KV `last` (up to 25 min: a new cron schedule can take about 15 minutes to start) for deployed v0.0.2; PASS if deployed and healthy and the updater's live version changed (it replaced itself); a reason that looks like a refused feed fetch is printed as 'feed fetch refused (error 1042?)'; PASS point 7 only with a bucket of more than 10 files, else it is printed as NOT EXERCISED"):
        l = wait_last(t0, FINAL, minutes=25)
        reason = l.get("reason", "")
        if l.get("outcome") != "deployed" and re.search(r"1042|answered \d{3}|not a valid release list", reason):
            print(f"  feed fetch refused (error 1042?): last.reason = {reason}")
        must(l.get("outcome") == "deployed" and l.get("version") == "v0.0.2", "the updater deployed v0.0.2 after the wait (points 1 and 7)", reason or "no run finished")
        check(l.get("healthy") is True and "updater failed" not in reason, "the site is healthy and the updater did not report a failed self-update", reason)
        upd_after = live_id(UPD)
        check(upd_after != upd_before, "the updater replaced itself (its live version changed)", f"{upd_before} -> {upd_after}, workers/tag {tag_of(UPD, upd_after)}")
        before = live_id(APP)
        if S["bucket"] > 10:
            check(True, f"point 7: the deploy succeeded with a session bucket of {S['bucket']} files (more than 10, so one bucket went up in several requests)")
        else:
            print(f"  NOT EXERCISED  point 7: the largest bucket held {S['bucket']} files (10 or fewer), so no bucket was split; the deploy itself still passed")

    if step("check that table updater_probe and the schema_steps row 0001-probe exist and that the deployed version's bindings list DB, FINGERPRINT_KEY and ASSETS (point 2)"):
        check(bool(sql("SELECT name FROM sqlite_master WHERE name = 'updater_probe'")), "step 0001-probe created updater_probe")
        check(bool(sql("SELECT id FROM schema_steps WHERE id = '0001-probe'")), "schema_steps holds 0001-probe")
        b = {x["name"]: x["type"] for x in api("GET", APP, f"/versions/{before}")["resources"]["bindings"]}
        check({"DB", "FINGERPRINT_KEY", "ASSETS"} <= b.keys(), "the new version's bindings include DB, FINGERPRINT_KEY and ASSETS (point 2)", str(b))

    if step("serve the failing feed (v0.0.3, 0002-fail = CREATE TABLE probe_a + INSERT INTO no_such_table), seen back; PASS last.outcome error, no probe_a, no 0002-fail row, same deployed version"):
        t0 = iso(now())
        put_seen("fail")
        serve("fail")
        l = wait_last(t0, FINAL)
        check(l.get("outcome") == "error", "a failing step ends the run as an error", l.get("reason", "no run finished"))
        check(not sql("SELECT name FROM sqlite_master WHERE name = 'probe_a'") and not sql("SELECT id FROM schema_steps WHERE id = '0002-fail'"), "the failed DB.batch left neither probe_a nor its schema_steps row")
        check(live_id(APP) == before, "nothing was deployed")

    if step("setup_instance.py's path: one wrangler d1 execute --remote --command, the same two statements and the schema_steps insert joined by ';' (point 9); PASS only if wrangler refuses with `no such table` and no probe_a or 0002-fail row is left; a left row, or a refusal for another reason (NOT EXERCISED), STOPS the test"):
        stmts = "; ".join(["CREATE TABLE probe_a (x TEXT)", "INSERT INTO no_such_table VALUES (1)", f"INSERT INTO schema_steps (id, applied_at) VALUES ('0002-fail', '{s.now_iso()}')"])
        # Not through s.run_real: its error text keeps one line, and the SQLite message may be on another.
        done = subprocess.run(["npx", "--yes", s.wrangler_spec(), "d1", "execute", f"librecanon-{org}", "--remote", "--config", str(cfg), "--json", "--command", stmts], capture_output=True, text=True, cwd=s.HERE)
        text = (done.stderr or "") + (done.stdout or "")
        shown = re.sub(r"\S+@\S+|[0-9a-f]{32,}", "[hidden]", " ".join(text.split()))[:300]
        if sql("SELECT name FROM sqlite_master WHERE name = 'probe_a'") or sql("SELECT id FROM schema_steps WHERE id = '0002-fail'"):
            sql("DROP TABLE IF EXISTS probe_a; DELETE FROM schema_steps WHERE id = '0002-fail'")
            must(False, "point 9: several statements in one wrangler d1 execute are NOT all or nothing: `setup_instance.py deploy` needs another way to stay so. STOP and report", shown)
        if done.returncode == 0 or "no such table" not in text.lower():
            print(f"  NOT EXERCISED  point 9: wrangler did not refuse with `no such table` (exit {done.returncode}): {shown}")
            raise Stop("point 9 not exercised")
        check(True, "point 9: several statements in one wrangler d1 execute are all or nothing (refused with no such table, nothing left)")

    if step("serve the probe feed again (v0.0.2), wrangler secret put UPDATER_TEST_1 on the app (stdin); PASS the next run is healthy and 'up to date' (Decision 3); print the live version change and whether the new version has workers/tag"):
        serve("probe")
        t0 = iso(now())
        put_secret("UPDATER_TEST_1")
        vid = live_id(APP)
        print(f"  live version {before} -> {vid}; workers/tag of it: {tag_of(APP, vid)}")
        l = wait_last(t0, lambda l: l.get("version") == "v0.0.2")  # not a run that still saw the failing feed
        check(l.get("outcome") == "none" and l.get("reason") == "up to date" and l.get("healthy") is True, "after a secret put the updater finds the site healthy and up to date", l.get("reason", "no run finished"))
        before = live_id(APP)

    if step("serve the throwing feed (v0.0.3, worker.js throws on /api/, its SHA-256 corrected), seen back; PASS last.outcome rolled back, the deployment is back at the version before, skip:v0.0.3 is set"):
        t0 = iso(now())
        put_seen("throw")
        serve("throw")
        l = wait_last(t0, FINAL)
        check(l.get("outcome") == "rolled back", "a build that fails its health check is rolled back", l.get("reason", "no run finished"))
        check(live_id(APP) == before, "the deployment is back at the version from before the release")
        check(bool(re.search(r"\d{4}-\d\d-\d\dT", kv_get("skip:v0.0.3"))), "skip:v0.0.3 is set")
        rolled = l.get("at", t0)

    after_put = None
    if step("right after the rollback: wrangler secret put UPDATER_TEST_2 on the app (point 8); PASS or FAIL, with the error text when refused; print the live version change"):
        try:
            put_secret("UPDATER_TEST_2")
            err = ""
            after_put = live_id(APP)
            print(f"  live version {before} -> {after_put}")
        except s.SetupError as e:
            err = str(e)
        check(not err, "point 8: wrangler secret put works on the app after a rollback", err)
        if err:
            print("  SETUP.md must then give the workaround: `uv run setup_instance.py deploy` before `secrets` (a given-up release blocks it until then)")

    if step("the next run: PASS the site is healthy again, which says the live version is the rolled-back build and NOT the throwing one (FAIL, in so many words, if not), and v0.0.3 is given up (last.reason starts 'given up')"):
        l = wait_last(rolled, lambda l: l.get("version") == "v0.0.3" and l.get("outcome") != "rolled back")
        reason = l.get("reason", "no run finished")
        if after_put and l:
            check(l.get("healthy") is True, "point 8: after the secret put the live version is the rolled-back build, not the throwing one", f"live {before} -> {after_put}" + ("" if l.get("healthy") is True else ": the site is unhealthy, so wrangler secret put made the THROWING build live"))
        check(l.get("healthy") is True and reason.startswith("given up"), "the next run finds the site healthy and v0.0.3 given up", reason)

    if DRY:
        step(f"at the end, or on Ctrl-C or a STOP: delete {FEED}; redeploy the updater without the test flag, with its daily cron and RELEASE_URL {RELEASES or '(no GitHub remote found: the updater Worker and its KV namespace are deleted instead)'}")
        print("  would: remind you that point 4 holds only if the updater token has just the Workers product's Admin role, and ask you to open the site once and sign in (PASS if the page loads and a signed-in read works)")
    else:
        out(f"\nSite address: https://{s.load_state(org).get('hostname') or f'{APP}.{sub}.workers.dev'}")
        out("Point 4 (the updater's token needs just the Workers product's Admin role) holds only if librecanon-throwaway-updater has exactly that role: this run cannot see it.")


def cleanup():
    out("\n== Cleaning up: the feed Worker is deleted, the updater goes back to its daily run")
    try:
        scripts = f"/accounts/{acct}/workers/scripts"
        have = {w["id"] for w in s.api_real("GET", scripts)}
        if FEED in have:
            s.api_real("DELETE", f"{scripts}/{FEED}?force=true")
            out(f"deleted Worker {FEED}")
        if not UPDCFG.exists():
            out("this run did not install the updater: nothing to put back")
        elif RELEASES:
            s.cmd_updater(org, s.run_real, DEPLOY, RELEASES)  # no test flag: GitHub's host needs none
            out(f"the updater reads {RELEASES} once a day. While that repository is private its daily run reads a 404 and records `error`; Admin shows `failing` after 3 such days")
        else:
            if UPD in have:
                s.api_real("DELETE", f"{scripts}/{UPD}?force=true")
                out(f"deleted Worker {UPD}")
            kv_id = s.load_state(org).get("kv_id")
            if kv_id:
                try:
                    s.api_real("DELETE", f"/accounts/{acct}/storage/kv/namespaces/{kv_id}")
                    out("deleted the updater's KV namespace")
                except s.SetupError:
                    out(f"delete KV namespace librecanon-{org}-updater by hand (id {kv_id})")
            out("No GitHub remote was found, so the updater and its KV namespace are deleted rather than left on a 5-minute schedule against a feed that is gone: `setup_instance.py updater --release-url <address>` installs it again.")
    except (s.SetupError, KeyError, OSError, ValueError) as e:
        out(f"cleanup incomplete: {e}")


stopped = False
signal.signal(signal.SIGTERM, signal.default_int_handler)  # a closed terminal or a kill cleans up like Ctrl-C
signal.signal(signal.SIGHUP, signal.default_int_handler)
try:
    main()
except Stop:
    stopped = True
except KeyboardInterrupt:
    out("\nInterrupted.")
    stopped = True
except Exception as e:  # a bug here, or an answer nobody expected: say so and still clean up
    out(f"STOP  unexpected {type(e).__name__}: {e}")
    stopped = True
finally:
    if not DRY:
        cleanup()
if not DRY:
    out("\n" + ("STOPPED" if stopped else "ALL PASS" if not fails else f"{fails} FAIL") + " (the lines above say what was seen)")
sys.exit(2 if stopped else 1 if fails else 0)

PY
  if [ -n "$DRY" ]; then return 0; fi
  if [ "$rc" -ge 2 ]; then echo "The test stopped early (above)."; return "$rc"; fi
  say "The manual checks (points 3 and 4, the inherited secrets)"
  echo "  Open the site address above once and sign in: the page must load and a read that needs sign-in (a proposal, or Admin) must work."
  echo "  And point 4: the token librecanon-throwaway-updater must hold just the Workers product's Admin role (the run cannot see its rights)."
  read -r -p "  Both true? [y/N] " yn
  case $yn in [yY]*) echo "PASS  the site loads, a signed-in read works, and the updater token is just Workers Admin" ;; *) echo "FAIL  the site did not load, a signed-in read failed (point 3 or an inherited secret), or the updater token holds more than Workers Admin (point 4)"; rc=1 ;; esac
  return "$rc"
}

case "$MODE" in update | restore-test | delete | updater-test) ;; *) echo "usage: throwaway.sh [update|restore-test|delete|updater-test]   (DRY=1 with updater-test: build and print only)"; exit 2 ;; esac
if [ -n "$DRY" ] && [ "$MODE" != updater-test ]; then echo "DRY=1 is only for updater-test: any other mode would run for real."; exit 2; fi
if [ -n "$DRY" ]; then updater_test; exit 0; fi   # reads no Keychain item, asks for nothing, touches nothing in Cloudflare
secret CLOUDFLARE_ACCOUNT_ID "Your Cloudflare account ID (on the account's overview page)"
[[ "$CLOUDFLARE_ACCOUNT_ID" =~ ^[0-9a-f]{32}$ ]] || { forget CLOUDFLARE_ACCOUNT_ID; echo "That is not an account ID (32 hex characters). Run again."; exit 1; }
secret CLOUDFLARE_API_TOKEN "Value of the account API token librecanon-throwaway-setup"
preflight CLOUDFLARE_API_TOKEN /accounts/ACCOUNT/d1/database /accounts/ACCOUNT/workers/scripts /accounts/ACCOUNT/workers/subdomain /accounts/ACCOUNT/access/apps /accounts/ACCOUNT/access/identity_providers
secret CF_ACCESS_TOKEN "Value of the account API token librecanon-throwaway-worker"
preflight CF_ACCESS_TOKEN /accounts/ACCOUNT/access/policies
secret MEMBER_EMAIL "Your email address (the instance's admin)"
if [ "$MODE" = updater-test ]; then
  secret CF_DEPLOY_TOKEN "Value of the account API token librecanon-throwaway-updater (the Workers product's Admin role, no expiry)"
  preflight CF_DEPLOY_TOKEN /accounts/ACCOUNT/workers/scripts
  preflight CLOUDFLARE_API_TOKEN /accounts/ACCOUNT/storage/kv/namespaces   # the updater step creates a KV namespace; the Workers Admin role does not cover it
  updater_test; exit $?
fi
# Removing the instance must not depend on this checkout still building.
if [ "$MODE" = delete ] && [ -d "$RUN/$NAME/node_modules" ]; then cd "$RUN/$NAME"; else release; fi

if [ "$MODE" = delete ]; then teardown; exit 0; fi
bring_up

if [ "$MODE" = update ]; then
  say "Done: the instance runs this checkout (address above)."
  test_data
  exit 0
fi

touch "$KEEP/marker"
say "In the browser"
test_data
echo '  Then Admin > Backup > "Export backup (.json)". Leave the file in ~/Downloads.'
pause "Backup downloaded?"
fetch_backup "$KEEP/before.json"

say "Simulating total loss"
teardown
say "Rebuilding with the saved key"
setup database
key=$(saved FINGERPRINT_KEY) || { echo "No saved FINGERPRINT_KEY: cannot restore."; exit 1; }
export FINGERPRINT_KEY=$key
setup secrets --admin-name "Throwaway Admin" --restore-key "$KEEP/before.json"
setup access
setup check || echo "check reported MISSING (above)."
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
