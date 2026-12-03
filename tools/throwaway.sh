#!/bin/bash
# The persistent test instance librecanon-throwaway.
#   bash tools/throwaway.sh                build this checkout and deploy it (sets the instance up the first time)
#   bash tools/throwaway.sh restore-test   back up, delete the instance, rebuild it, restore, compare; the instance stays
#   bash tools/throwaway.sh delete         remove the instance (the saved secrets stay)
# The account ID and secrets are asked once and kept in the macOS Keychain (item "librecanon-throwaway"). The FINGERPRINT_KEY is made here and never shown.
# What it builds and keeps (instance ids, backups) goes under release/, which git ignores.
set -euo pipefail
export PATH=/opt/homebrew/bin:$PATH   # Node 26
unset CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_API_TOKEN CF_ACCESS_TOKEN MEMBER_EMAIL FINGERPRINT_KEY   # only the saved ones: a shell export may be another instance's
export ORG=throwaway
REPO=$(cd "$(dirname "$0")/.." && pwd)
SRC="$REPO/release"
NAME=librecanon-throwaway-test
KEEP="$SRC/throwaway-instance"       # instance ids and backups, kept between runs
RUN="$SRC/throwaway-run"             # the unpacked release, replaced every run
MODE=${1:-update}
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
       case $1 in CLOUDFLARE_API_TOKEN) echo "Token librecanon-throwaway-setup needs: Workers Admin role; D1, Access: Apps and Policies, Access: Organizations, Identity Providers, and Groups: Edit." ;; *) echo "Token librecanon-throwaway-worker needs: Access: Policies Edit." ;; esac
       echo "Cloudflare refused $1 (above). It is removed from the Keychain; run again to paste a working one."; exit 1 ;;
    *) echo "Not a refused token (see above): if it is an HTTP error, running again will not change it."; exit 1 ;;
  esac
}

nosecrets() { env -u CLOUDFLARE_API_TOKEN -u CF_ACCESS_TOKEN -u MEMBER_EMAIL -u FINGERPRINT_KEY "$@"; }   # build tools and install scripts need none of them
release() { # build this checkout, unpack it fresh, bring the instance's ids along
  say "Building the release from this checkout"
  (cd "$REPO" && nosecrets npm --prefix app run release -- "$SRC" "$NAME" >"$KEEP/build.log" 2>&1) || { tail -30 "$KEEP/build.log"; exit 1; }
  (cd "$REPO" && nosecrets uv run tools/check_release.py "$SRC/$NAME.tar.gz")
  rm -rf "$RUN"; mkdir -p "$RUN"
  tar -xzf "$SRC/$NAME.tar.gz" -C "$RUN"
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
  pause "About to DELETE the Worker, database and Access application of librecanon-$ORG."
  py <<'PY'
import os, setup_instance as s
s.write_config(os.environ["ORG"], s.load_state(os.environ["ORG"]))
PY
  say "Deleting the Worker"   # through the API: `wrangler delete` also lists KV, which the setup token may not do
  py <<'PY'
import os, setup_instance as s
scripts = f"/accounts/{os.environ['CLOUDFLARE_ACCOUNT_ID']}/workers/scripts"
name = f"librecanon-{os.environ['ORG']}"
if any(w["id"] == name for w in s.api_real("GET", scripts)):
    s.api_real("DELETE", f"{scripts}/{name}?force=true")
    print("deleted Worker", name)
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

case "$MODE" in update | restore-test | delete) ;; *) echo "usage: throwaway.sh [update|restore-test|delete]"; exit 2 ;; esac
secret CLOUDFLARE_ACCOUNT_ID "Your Cloudflare account ID (on the account's overview page)"
[[ "$CLOUDFLARE_ACCOUNT_ID" =~ ^[0-9a-f]{32}$ ]] || { forget CLOUDFLARE_ACCOUNT_ID; echo "That is not an account ID (32 hex characters). Run again."; exit 1; }
secret CLOUDFLARE_API_TOKEN "Value of the account API token librecanon-throwaway-setup"
preflight CLOUDFLARE_API_TOKEN /accounts/ACCOUNT/d1/database /accounts/ACCOUNT/workers/scripts /accounts/ACCOUNT/workers/subdomain /accounts/ACCOUNT/access/apps /accounts/ACCOUNT/access/identity_providers
secret CF_ACCESS_TOKEN "Value of the account API token librecanon-throwaway-worker"
preflight CF_ACCESS_TOKEN /accounts/ACCOUNT/access/policies
secret MEMBER_EMAIL "Your email address (the instance's admin)"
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
