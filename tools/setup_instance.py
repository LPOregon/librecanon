#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# ///
"""Set up a LibreCanon instance on your own Cloudflare account (SPEC.md §15, "Instance setup"; see SETUP.md).

Run it from an unpacked release folder (never from the engine source), one step at a time; every step is safe to repeat:

  setup_instance.py database --org <slug>                    create the D1 database, apply schema.sql, write wrangler.toml
  setup_instance.py secrets  --org <slug> --admin-name NAME  deploy, set FINGERPRINT_KEY, add the first admin
                                                              (--restore-key BACKUP: install a stored key, to restore a backup)
  setup_instance.py access   --org <slug> [--visibility private|public|redacted] [--hostname HOST]
                                                              Access application(s) + sign-in policy, then redeploy
                                                              (without --visibility it keeps the recorded one, else private)
  setup_instance.py deploy   --org <slug>                    just (re)deploy the release in this folder (first applying the database steps it carries)
  setup_instance.py updater  --org <slug> [--release-url URL] optional: a second Worker that takes new releases by itself (needs CF_DEPLOY_TOKEN)
  setup_instance.py check    --org <slug>                    verify the finished instance

Needs Node (it runs wrangler through npx) and network access.
Environment: CLOUDFLARE_API_TOKEN (wrangler and the Access API; an account API token with the Workers product's Admin role, D1 Edit,
Access: Apps and Policies Edit, Access: Organizations, Identity Providers, and Groups Edit), CLOUDFLARE_ACCOUNT_ID (optional if the token
sees one account), CF_ACCESS_TOKEN (a second token with only Access: Policies Edit, which the Worker keeps the sign-in list with),
MEMBER_EMAIL (else asked), FINGERPRINT_KEY (only when the Worker already has one, or with --restore-key), CF_DEPLOY_TOKEN (only for the updater
step: an account token with just the Workers product's Admin role and no expiry; it goes to Cloudflare on standard input and nowhere else).
Nothing here prints, logs or passes on a command line: a key, a token or an address. Instance ids (no secrets) live in instance.json.
"""
from __future__ import annotations

import argparse
import getpass
import gzip
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Mapping

HERE = Path(__file__).resolve().parent
OPEN_READS = ["/api/snapshot", "/api/version", "/api/editions/*", "/api/proposal-wording"]  # SPEC §15 Visibility
SLUG = re.compile(r"^[a-z0-9][a-z0-9-]{1,30}$")
RELEASE_TAG = re.compile(r"v\d+\.\d+\.\d+")
COMMIT_SHA = re.compile(r"[0-9a-f]{40}")  # a build from a commit (the sandbox); any other engine version is refused
SCHEMA_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")  # a schema_steps id; checked before it is written into SQL
RELEASE_URL = re.compile(r"https://[^\s?#\"]+/")  # the folder holding release.json: the updater appends the file name (a stricter form of what app/scripts/release.mjs checks)
# The same guard as additive() in app/updater/policy.ts: a step only adds. It guards against mistakes, not against a hostile publisher.
STEP_FORMS = re.compile(r"(CREATE\s+(UNIQUE\s+)?INDEX|CREATE\s+TABLE|ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN|INSERT\s+INTO|UPDATE)\s", re.I)
STEP_FORBIDDEN = re.compile(r";|/\*|\bOR\s+REPLACE\b|\bDROP\b|\bRENAME\b|\bDELETE\s+FROM\b", re.I)
STALE = timedelta(days=2)  # SPEC §15: the updater runs daily, so a record older than this means it has stopped
KEY = re.compile(r"\S{16,}")  # a stored key may be hand-made; the roster check is what proves it right
LISTS = ("accounts", "apps", "policies", "identity_providers")
PER_PAGE = 50
# Updating an Access application replaces all of it: these settings of an existing one are sent back as they were.
APP_KEPT = ("session_duration", "same_site_cookie_attribute", "http_only_cookie_attribute", "enable_binding_cookie", "path_cookie_attribute",
            "cors_headers", "options_preflight_bypass", "custom_deny_message", "custom_deny_url", "custom_non_identity_deny_url", "custom_pages",
            "service_auth_401_redirect", "skip_interstitial", "app_launcher_visible", "logo_url", "tags",
            "allow_authenticate_via_warp", "allow_iframe", "read_service_tokens_from_header", "mfa_config")
NEEDS = "the Workers Admin role, D1 Edit, Workers KV Storage Edit (the updater step), Access: Apps and Policies Edit and Access: Organizations, Identity Providers, and Groups Edit"

Runner = Callable[[list[str], "str | None", "Mapping[str, str] | None"], str]
Api = Callable[[str, str, "dict | None"], object]


class SetupError(Exception):
    """A fixed, safe message for the operator (never a token, address or Cloudflare's raw answer)."""


def run_real(argv: list[str], stdin: str | None = None, env: Mapping[str, str] | None = None) -> str:
    try:
        done = subprocess.run(argv, input=stdin, capture_output=True, text=True, check=True, cwd=HERE, env={**os.environ, **(env or {})})
    except subprocess.CalledProcessError as e:
        err = (e.stderr or "") + (e.stdout or "")
        if argv[0] == "npx" and re.search(r"authentication|permission|not authorized|code: 10000", err, re.I):
            raise SetupError(f"Cloudflare refused: the API token needs {NEEDS}") from None
        if re.search(r"workers\.dev subdomain", err, re.I):
            raise SetupError("this account has no workers.dev subdomain yet: open Workers & Pages in the dashboard once and choose one") from None
        # Only the subcommand is named, and the tool's own error line is scrubbed of anything shaped like a key or address.
        lines = [line.strip() for line in (e.stderr or "").splitlines() if line.strip()]
        said = next((line for line in lines if "ERROR" in line), lines[-1] if lines else "")
        said = re.sub(r"\S+@\S+|[0-9a-f]{32,}", "[hidden]", said)[:200]
        what = " ".join(["wrangler", *argv[3:5]] if argv[0] == "npx" else argv[:1])
        raise SetupError(f"command failed: {what}" + (f": {said}" if said else "")) from None
    except FileNotFoundError:
        raise SetupError(f"{argv[0]} is not installed") from None
    return done.stdout


def api_real(method: str, path: str, body: dict | None = None) -> object:
    """The `result` of one call; a GET that returns a paged list is followed to its last page."""
    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    if not token:
        raise SetupError("set CLOUDFLARE_API_TOKEN")
    what = f"Cloudflare API {method} {path.split('?')[0]} failed"
    listing = method == "GET" and path.rsplit("/", 1)[1] in LISTS
    items: list = []
    for page in range(1, 101):
        url = "https://api.cloudflare.com/client/v4" + path + (f"?page={page}&per_page={PER_PAGE}" if listing else "")
        req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"authorization": f"Bearer {token}", "content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                answer = json.load(res)
        except (OSError, ValueError) as e:  # OSError covers URLError, HTTPError and a read timeout
            code = e.code if isinstance(e, urllib.error.HTTPError) else "network"
            raise SetupError(f"{what} ({code}); check that the token has {NEEDS}") from None
        if not answer.get("success"):
            raise SetupError(what)
        result = answer.get("result")
        if not listing or not isinstance(result, list):
            return result
        if result and items[:1] == result[:1]:
            return items  # a list that ignores `page` answers the same page again
        items += result
        pages = (answer.get("result_info") or {}).get("total_pages")  # not every list reports it: then a full page means ask again
        if (page >= pages) if pages else len(result) < PER_PAGE:
            return items
    raise SetupError(f"{what}: the list does not end")


def wrangler_spec() -> str:
    """`wrangler@<version>` the release was built with (its package.json), so a setup never runs whatever npm has newest."""
    try:
        return "wrangler@" + json.loads((HERE / "package.json").read_text())["devDependencies"]["wrangler"]
    except (OSError, KeyError, ValueError):
        return "wrangler"


def wrangler(run: Runner, *args: str, stdin: str | None = None, env: Mapping[str, str] | None = None) -> str:
    if (HERE / "package-lock.json").exists() and not (HERE / "node_modules").exists():
        run(["npm", "ci", "--no-audit", "--no-fund"], None, None)  # the locked wrangler tree; npx then uses it
    return run(["npx", "--yes", wrangler_spec(), *args], stdin, env)


def wrangler_json(run: Runner, *args: str) -> list:
    try:
        out = json.loads(wrangler(run, *args) or "[]")
    except ValueError:
        out = None
    if not isinstance(out, list):
        raise SetupError(f"unexpected output from wrangler {' '.join(args[:2])}")
    return out


def query(run: Runner, org: str, config: Path | str, sql: str) -> list:
    out = wrangler_json(run, "d1", "execute", f"librecanon-{org}", "--remote", "--config", str(config), "--json", "--command", sql)
    return out[0].get("results") or [] if out else []


def secret_names(run: Runner, config: Path | str) -> set:
    return {s.get("name") for s in wrangler_json(run, "secret", "list", "--config", str(config))}


# ---- instance state (ids only, no secrets) -------------------------------------------------------------------------------

def state_path(org: str) -> Path:
    return HERE / f"instance.{org}.json"


def load_state(org: str) -> dict:
    p = state_path(org)
    return json.loads(p.read_text()) if p.exists() else {}


def save_state(org: str, state: dict) -> None:
    state_path(org).write_text(json.dumps(state, indent=2, sort_keys=True) + "\n")


def release_engine() -> dict:
    """The `engine` object of the release's package.json (app/scripts/release.mjs): the engine's settings, version, database base and steps."""
    try:
        e = json.loads((HERE / "package.json").read_text())["engine"]
    except (OSError, KeyError, TypeError, ValueError):
        e = None
    if not isinstance(e, dict):
        raise SetupError("package.json is missing the engine settings: run this from an unpacked release folder")
    return e


def engine_settings() -> dict:
    """What the engine's own wrangler.toml fixes, carried in the release's package.json so it is never copied here."""
    e = release_engine()
    try:
        return {k: e[k] for k in ("compatibility_date", "compatibility_flags", "run_worker_first")}
    except KeyError:
        raise SetupError("package.json is missing the engine settings: run this from an unpacked release folder") from None


def d1_block(org: str) -> list[str]:
    return ["[[d1_databases]]", 'binding = "DB"', f'database_name = "librecanon-{org}"', ""]


def render_config(org: str, state: dict) -> str:
    """The wrangler config for a prebuilt release (worker/index.js is already bundled, with its engine version)."""
    engine = engine_settings()
    host = state.get("hostname")
    lines = [
        f'name = "librecanon-{org}"', 'main = "worker/index.js"', f"compatibility_date = {json.dumps(engine['compatibility_date'])}",
        f"compatibility_flags = {json.dumps(engine['compatibility_flags'])}", "preview_urls = false",
        # SPEC §15: Access must cover every hostname that reaches the Worker, so a custom domain turns workers.dev off.
        f"workers_dev = {'false' if host and not host.endswith('.workers.dev') else 'true'}", "",
        "[triggers]", 'crons = ["17 3 * * *"]', "",   # daily sweep of expired restore uploads
        "[assets]", 'directory = "./dist"', 'binding = "ASSETS"', f"run_worker_first = {json.dumps(engine['run_worker_first'])}", "",
        *d1_block(org),
        # SPEC §20: about 20 writes a minute per person; the namespace id must be unique in the account.
        "[[ratelimits]]", 'name = "WRITE_LIMIT"', f'namespace_id = "{1000 + zlib.crc32(org.encode()) % 900_000}"', "[ratelimits.simple]", "limit = 20", "period = 60", "",
        "[vars]",
    ]
    for key, field in (("TEAM_DOMAIN", "team_domain"), ("POLICY_AUD", "aud"), ("CF_ACCOUNT_ID", "account_id"), ("CF_ACCESS_POLICY_ID", "policy_id")):
        if state.get(field):
            lines.append(f"{key} = {json.dumps(state[field])}")
    return "\n".join(lines) + "\n"


def write_config(org: str, state: dict) -> Path:
    save_state(org, state)
    p = HERE / f"wrangler.{org}.toml"
    p.write_text(render_config(org, state))
    return p


def need_release() -> None:
    for rel in ("dist", "worker/index.js", "schema.sql", "add-member.js"):
        if not (HERE / rel).exists():
            raise SetupError(f"{rel} is missing: run this from an unpacked release folder")


# ---- steps ---------------------------------------------------------------------------------------------------------------

def cmd_database(org: str, run: Runner) -> Path:
    need_release()
    name = f"librecanon-{org}"
    config = write_config(org, load_state(org))
    # --config keeps wrangler from picking up some other wrangler.toml above the release folder.
    if not any(d.get("name") == name for d in wrangler_json(run, "d1", "list", "--json", "--config", str(config))):
        wrangler(run, "d1", "create", name, "--config", str(config))
    if not query(run, org, config, "SELECT name FROM sqlite_master WHERE name = 'instance_settings'"):
        wrangler(run, "d1", "execute", name, "--remote", "--config", str(config), "--file", str(HERE / "schema.sql"))
        # A new site starts with its release's base and every step applied; an existing one is never marked here (only deploy applies what it lacks).
        engine = release_engine()
        ids = [engine.get("base"), *(engine.get("steps") or [])]
        if not all(isinstance(i, str) and SCHEMA_ID.fullmatch(i) for i in ids):
            raise SetupError("package.json names no database base: run this from an unpacked release folder")
        query(run, org, config, "INSERT OR IGNORE INTO schema_steps (id, applied_at) VALUES " + ", ".join(f"('{i}', '{now_iso()}')" for i in ids))
    return config


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")  # the form the updater writes (toISOString)


def sync_schema(org: str, config: Path, run: Runner, engine: dict) -> None:
    """Brings the instance's database level with this release before it is deployed (SPEC.md §15 Engine updates). A release applies the
    steps the instance lacks, one request each with its schema_steps row; a build from a commit applies none and takes this build's base."""
    base = engine.get("base")
    if not isinstance(base, str) or not SCHEMA_ID.fullmatch(base):
        raise SetupError("package.json names no database base: run this from an unpacked release folder")
    version = str(engine.get("version"))
    if COMMIT_SHA.fullmatch(version):
        # Pre-release the operator edits schema.sql in the sandbox by hand, and every such edit changes the base.
        query(run, org, config, f"DELETE FROM schema_steps WHERE id LIKE 'base-%'; INSERT INTO schema_steps (id, applied_at) VALUES ('{base}', '{now_iso()}')")
        return
    if not RELEASE_TAG.fullmatch(version):
        raise SetupError("package.json names an engine version that is neither a release (vN.N.N) nor a commit: run this from an unpacked release folder")
    try:
        have = {r["id"] for r in query(run, org, config, "SELECT id FROM schema_steps")}
    except SetupError as e:
        if "no such table" in str(e):
            raise SetupError("this site's database was made before the schema_steps table existed. If it matches this release's schema.sql, run "
                             "`CREATE TABLE schema_steps (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT` and "
                             f"`INSERT INTO schema_steps VALUES ('{base}', '{now_iso()}')` on it by hand (wrangler d1 execute), then deploy again; "
                             "if not, set the site up again from a backup (see SETUP.md, Updating)") from None
        raise
    if {i for i in have if i.startswith("base-")} != {base}:
        raise SetupError("this site's database was not made by this release's base, so it cannot be updated in place: download a backup (Admin › Backup), "
                         "delete its database, set the site up again from this release and restore the backup (SETUP.md, "
                         "\"If the site says it must be set up again\")")
    try:
        steps = json.loads((HERE / "steps.json").read_text())
        todo = [(x["id"], list(x["sql"])) for x in steps if x["id"] not in have]
    except (OSError, ValueError, KeyError, TypeError):
        raise SetupError("steps.json is missing or unreadable: run this from an unpacked release folder") from None
    for id_, sql in todo:  # every step is checked before the first is applied
        if not SCHEMA_ID.fullmatch(id_) or not all(isinstance(x, str) for x in sql):
            raise SetupError("steps.json is unreadable: run this from an unpacked release folder")
        if not all(STEP_FORMS.match(x.strip()) and not STEP_FORBIDDEN.search(x) for x in sql):
            raise SetupError(f"step {id_} does more than add (SPEC.md §15 Engine updates), so it is not applied: run this from an unpacked release folder")
    for id_, sql in todo:
        query(run, org, config, "; ".join([*sql, f"INSERT INTO schema_steps (id, applied_at) VALUES ('{id_}', '{now_iso()}')"]))


def cmd_deploy(org: str, run: Runner) -> None:
    need_release()
    config = write_config(org, load_state(org))
    engine = release_engine()
    tag = engine.get("version")
    if not isinstance(tag, str) or not tag:
        raise SetupError("package.json names no engine version: run this from an unpacked release folder")
    sync_schema(org, config, run, engine)
    # The tag only labels this version in the dashboard's history; nothing reads it back. A commit id is cut to 12 characters (the API's limit is unknown).
    wrangler(run, "deploy", "--no-bundle", "--config", str(config), "--tag", tag[:12] if COMMIT_SHA.fullmatch(tag) else tag)


def updater_names(org: str) -> tuple[str, Path]:
    return f"librecanon-{org}-updater", HERE / f"wrangler.updater.{org}.toml"


def render_updater_config(org: str, state: dict, release_url: str) -> str:
    """The updater Worker's wrangler config (SPEC.md §15 Engine updates): no public address, one daily run at a minute and hour taken from the
    organization's name (so two instances do not start together), a KV namespace for its records, the site's database and a binding to the site."""
    app, (name, _) = f"librecanon-{org}", updater_names(org)
    h = zlib.crc32(org.encode())
    lines = [
        f'name = "{name}"', 'main = "updater/index.js"', f"compatibility_date = {json.dumps(engine_settings()['compatibility_date'])}",
        "workers_dev = false", "preview_urls = false", "",
        "[triggers]", f'crons = ["{h % 60} {h // 60 % 24} * * *"]', "",
        "[observability]", "enabled = true", "",
        "[[kv_namespaces]]", 'binding = "STATE"', f"id = {json.dumps(state['kv_id'])}", "",
        "[[services]]", 'binding = "APP"', f'service = "{app}"', "",
        *d1_block(org),
        "[vars]", f"CF_ACCOUNT_ID = {json.dumps(state['account_id'])}", f'APP_SCRIPT = "{app}"', f'UPDATER_SCRIPT = "{name}"',
        f"RELEASE_URL = {json.dumps(release_url)}",
    ]
    return "\n".join(lines) + "\n"


def cmd_updater(org: str, run: Runner, env: Mapping[str, str], release_url: str | None = None) -> None:
    """The optional second Worker that takes new releases by itself. Safe to repeat: it reuses its KV namespace and replaces its secret."""
    need_release()
    if not (HERE / "updater/index.js").exists():
        raise SetupError("updater/index.js is missing: run this from an unpacked release folder")
    state = load_state(org)
    if not state.get("account_id"):
        raise SetupError("run the access step first: the updater needs the account it recorded")
    release_url = release_url or release_engine().get("releases")
    if not release_url:
        raise SetupError("this release names no place to read releases from: give --release-url, the address of the folder holding release.json, ending in /")
    if not RELEASE_URL.fullmatch(release_url):
        raise SetupError("--release-url must be an https address ending in /")
    token = env.get("CF_DEPLOY_TOKEN")
    if not token:
        raise SetupError("set CF_DEPLOY_TOKEN (an account token with just the Workers product's Admin role and no expiry; SETUP.md, Before you start)")
    name, path = updater_names(org)
    app_config = write_config(org, state)  # the site's own config is what keeps wrangler from picking up another one
    def namespaces() -> list:
        return wrangler_json(run, "kv", "namespace", "list", "--config", str(app_config))
    if not any(n.get("title") == name for n in namespaces()):
        wrangler(run, "kv", "namespace", "create", name, "--config", str(app_config))
    found = [n.get("id") for n in namespaces() if n.get("title") == name]
    if len(found) != 1 or not isinstance(found[0], str):
        raise SetupError(f"expected exactly one Workers KV namespace named {name}: check the dashboard")
    state["kv_id"] = found[0]
    save_state(org, state)
    path.write_text(render_updater_config(org, state, release_url))
    # The secret can only be put on a Worker that exists. A run of the updater between these two calls records an error in `last` and the next day's run is clean.
    wrangler(run, "deploy", "--no-bundle", "--config", str(path))
    wrangler(run, "secret", "put", "CF_DEPLOY_TOKEN", "--config", str(path), stdin=token)


def add_member(run: Runner, key: str, email: str, *args: str) -> str:
    return run(["node", str(HERE / "add-member.js"), *args], None, {"FINGERPRINT_KEY": key, "MEMBER_EMAIL": email})


def cmd_secrets(org: str, admin_name: str, run: Runner, env: Mapping[str, str], new_admin: bool = False, restore_from: str | None = None) -> str | None:
    """Deploys, sets FINGERPRINT_KEY once, adds the first admin. Returns the new key to show once, or None when the operator already holds it."""
    cmd_deploy(org, run)
    config = HERE / f"wrangler.{org}.toml"
    existing = "FINGERPRINT_KEY" in secret_names(run, config)
    if existing or restore_from:
        key = env.get("FINGERPRINT_KEY", "")
        if not key:
            raise SetupError("this instance already has a FINGERPRINT_KEY, which this script never replaces (a new key would mean adding every member again); set FINGERPRINT_KEY to your stored copy to add the admin"
                             if existing else "--restore-key installs your stored key: set FINGERPRINT_KEY to it")
        if not KEY.fullmatch(key):
            raise SetupError("FINGERPRINT_KEY must be at least 16 characters with no spaces: check your stored copy")
    elif env.get("FINGERPRINT_KEY"):
        # Neither used silently (two instances must not share a key by accident) nor ignored (a backup would not restore).
        raise SetupError("FINGERPRINT_KEY is set but this instance has none: to restore a backup here, add --restore-key BACKUP; for a new instance, unset it")
    else:
        key = secrets.token_hex(32)
    email = env.get("MEMBER_EMAIL") or getpass.getpass("First admin's email address: ").strip()
    if not email:
        raise SetupError("an email address is needed for the first admin")
    if restore_from:
        # The check restore itself applies (the caller is an admin in the archive), made while a typo can still be corrected.
        try:
            with Path(restore_from).open("rb") as raw:
                if raw.peek(2)[:2] == b"\x1f\x8b":
                    with gzip.GzipFile(fileobj=raw) as compressed:
                        backup = json.load(compressed)
                else:
                    backup = json.load(raw)
            admins = {member["fingerprint"] for member in backup["members"] if member["admin"] == 1}
        except (OSError, EOFError, ValueError, TypeError, KeyError, zlib.error) as error:
            raise SetupError("cannot read the backup: choose a complete .json.gz or .json file") from error
        if add_member(run, key, email, "--print-fingerprint").strip() not in admins:
            raise SetupError("this FINGERPRINT_KEY and address match no admin in that backup: wrong key, address or file?")
    if existing and not new_admin:
        # The Worker's key cannot be read back, so a wrong stored copy is only visible against the roster it already made.
        known = {r.get("fingerprint") for r in query(run, org, config, "SELECT fingerprint FROM members")}
        if known and add_member(run, key, email, "--print-fingerprint").strip() not in known:
            raise SetupError("this FINGERPRINT_KEY and address match no member: wrong key or address? (add --new-admin only if this person really is not on the roster and the key is right)")
    sql = add_member(run, key, email, "--name", admin_name, "--admin")
    def put_key() -> None:
        wrangler(run, "secret", "put", "FINGERPRINT_KEY", "--config", str(config), stdin=key)

    if not existing and not restore_from:
        put_key()
        # Shown as soon as it exists: if a later command fails there is no other copy.
        print("Your FINGERPRINT_KEY (shown once; store it where the organization controls it, apart from every backup):\n" + key, flush=True)
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "admin.sql"
        f.write_text(sql)
        wrangler(run, "d1", "execute", f"librecanon-{org}", "--remote", "--config", str(config), "--file", str(f))
    if not existing and restore_from:
        put_key()  # last: the operator already holds it, and a failed admin insert then leaves a new instance
    if env.get("CF_ACCESS_TOKEN"):
        wrangler(run, "secret", "put", "CF_ACCESS_TOKEN", "--config", str(config), stdin=env["CF_ACCESS_TOKEN"])
    return None if existing or restore_from else key


def app_names(org: str) -> tuple[str, str, str]:
    return f"librecanon-{org}", f"librecanon-{org}-open-reads", f"librecanon-{org}-members"


def cmd_access(org: str, visibility: str | None, hostname: str | None, api: Api, run: Runner, email: str | None = None) -> None:
    """One reusable policy, one Access application (the whole site, or /api/* when open), and for an open instance a Bypass application."""
    state = load_state(org)
    visibility = visibility or state.get("visibility", "private")
    if visibility not in ("private", "public", "redacted"):
        raise SetupError("visibility is private, public or redacted")
    account = state.get("account_id") or os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if not account:
        accounts = api("GET", "/accounts", None)
        if not isinstance(accounts, list) or len(accounts) != 1:
            raise SetupError("set CLOUDFLARE_ACCOUNT_ID (the token sees more than one account)")
        account = accounts[0]["id"]
    access = f"/accounts/{account}/access"
    host = hostname or state.get("hostname")
    if not host:
        sub = api("GET", f"/accounts/{account}/workers/subdomain", None)
        if not (isinstance(sub, dict) and sub.get("subdomain")):
            raise SetupError("this account has no workers.dev subdomain yet: open Workers & Pages in the dashboard once and choose one")
        host = f"librecanon-{org}.{sub['subdomain']}.workers.dev"
    org_info = api("GET", f"{access}/organizations", None)
    if not (isinstance(org_info, dict) and org_info.get("auth_domain")):
        raise SetupError("enable Zero Trust on the account first (dashboard, Zero Trust)")
    team_domain = "https://" + org_info["auth_domain"]

    # The policy: one per instance (SPEC §15: two instances syncing one policy overwrite each other's list).
    app_name, bypass_name, policy_name = app_names(org)
    mine = {a.get("name"): a for a in api("GET", f"{access}/apps", None)}  # type: ignore[union-attr]
    policies = api("GET", f"{access}/policies", None)
    policy = next((p for p in policies if p["name"] == policy_name), None)  # type: ignore[union-attr]
    main, bypass_app = mine.get(app_name), mine.get(bypass_name)
    bypass = next((p for p in policies if p["name"] == bypass_name), None)  # type: ignore[union-attr]
    for found, holder in ((policy, main), (bypass, bypass_app)):
        if found and found.get("app_count", 0) > sum(p.get("id") == found["id"] for p in (holder or {}).get("policies") or []):
            raise SetupError(f"policy {found['name']} is already used by another application: one policy belongs to one instance "
                             "(detach it there, or give that application this instance's name)")
    others = [str(p.get("name")) for p in (main or {}).get("policies") or [] if not policy or p.get("id") != policy["id"]]
    if others:
        raise SetupError(f"application {app_name} has other policies ({', '.join(others)}), which this step would remove: detach them, "
                         f"or rename its sign-in policy to {policy_name}")

    # Hosts the application covers that this run would drop: ours to move only when the script recorded them.
    dropped = {str(d.get("uri", "")).split("/")[0] for d in (main or {}).get("destinations") or []} - {host, state.get("hostname"), ""}
    if dropped:
        raise SetupError(f"application {app_name} also covers {', '.join(sorted(dropped))}, which this step would leave outside Access: "
                         "remove that address from the application (and the Worker), or pass it as --hostname")
    # Emailed one-time codes are the sign-in method (SPEC §15). Other methods someone added to this app by hand (passkeys) are kept.
    idps = api("GET", f"{access}/identity_providers", None)
    otp = next((i for i in idps if i.get("type") == "onetimepin"), None)  # type: ignore[union-attr]
    if not otp:
        otp = api("POST", f"{access}/identity_providers", {"type": "onetimepin", "name": "One-time PIN", "config": {}})
    allowed = list((main or {}).get("allowed_idps") or [])
    if otp["id"] not in allowed:  # type: ignore[index]
        allowed.append(otp["id"])  # type: ignore[index]

    if not policy:
        if not email:
            email = os.environ.get("MEMBER_EMAIL") or getpass.getpass("First admin's email address (the sign-in list): ").strip()
        if not email:
            raise SetupError("an email address is needed for the sign-in list")
        policy = api("POST", f"{access}/policies", {"name": policy_name, "decision": "allow", "include": [{"email": {"email": email}}]})
    main_uri = f"{host}/api/*" if visibility != "private" else host
    kept = {k: v for k, v in (main or {}).items() if k in APP_KEPT and v is not None}
    app_body = {"session_duration": "24h", **kept, "name": app_name, "type": "self_hosted", "policies": [policy["id"]],  # type: ignore[index]
                "allowed_idps": allowed, "destinations": [{"type": "public", "uri": main_uri}],
                # Skipping the method chooser only works with one method; kept as set while that holds.
                "auto_redirect_to_identity": bool((main or {}).get("auto_redirect_to_identity")) and len(allowed) == 1}
    main = api("PUT", f"{access}/apps/{main['id']}", app_body) if main else api("POST", f"{access}/apps", app_body)

    if visibility != "private":
        bypass = bypass or api("POST", f"{access}/policies", {"name": bypass_name, "decision": "bypass", "include": [{"everyone": {}}]})
        body = {"name": bypass_name, "type": "self_hosted", "session_duration": "24h", "policies": [bypass["id"]],  # type: ignore[index]
                "destinations": [{"type": "public", "uri": f"{host}{p}"} for p in OPEN_READS]}
        api("PUT", f"{access}/apps/{bypass_app['id']}", body) if bypass_app else api("POST", f"{access}/apps", body)
    else:
        # Closing an instance removes the Bypass: left behind, the four reads would stay outside Access.
        if bypass_app:
            api("DELETE", f"{access}/apps/{bypass_app['id']}", None)
        if bypass:
            api("DELETE", f"{access}/policies/{bypass['id']}", None)

    state.update({"account_id": account, "hostname": host, "team_domain": team_domain, "aud": main["aud"], "policy_id": policy["id"], "visibility": visibility})  # type: ignore[index]
    write_config(org, state)
    cmd_deploy(org, run)


def updater_last(run: Runner, config: Path, kv_id: str) -> tuple[str, str]:
    """(status, line) for the updater's last record (KV key `last`, app/updater/run.ts): a failed or unhealthy run is MISSING, one that is old or absent a WARN."""
    try:
        last = json.loads(wrangler(run, "kv", "key", "get", "last", "--namespace-id", kv_id, "--remote", "--text", "--config", str(config)))
        when = datetime.fromisoformat(str(last["at"]).replace("Z", "+00:00"))
        if when.tzinfo is None:
            raise ValueError("no time zone")
        outcome, reason, healthy = str(last["outcome"]), str(last.get("reason", ""))[:200], last["healthy"] is True
    except SetupError as e:
        if re.search(r"not found|10009", str(e), re.I):  # wrangler's answer for a key that was never written
            return "WARN", "the updater has not recorded a run yet (it runs once a day)"
        return "MISSING", f"the updater's last run could not be read ({e})"
    except (ValueError, KeyError, TypeError, AttributeError):
        return "MISSING", "the updater's last run: its record is unreadable (run the updater step again)"
    if datetime.now(timezone.utc) - when > STALE:
        return "WARN", "the updater has stopped running: run the updater step again"
    if outcome in ("error", "rolled back", "reinstall") or not healthy:
        return "MISSING", f"the updater's last run: {outcome}{'' if healthy else ', and the site did not answer'} ({reason})"  # its own sentence: no secret in it
    return "ok", "the updater's last run went well and the site answered"


def cmd_check(org: str, api: Api, run: Runner, get: Callable[[str], tuple[int, str]]) -> int:
    state = load_state(org)
    config = HERE / f"wrangler.{org}.toml"
    results: list[tuple[str, str]] = []

    def item(text: str, probe: Callable[[], "bool | None"]) -> None:
        """One line per item; a probe that cannot run is MISSING, with the reason, and the rest still run."""
        try:
            ok = probe()
        except SetupError as e:
            ok, text = False, f"{text} ({e})"
        except (KeyError, IndexError, TypeError, AttributeError, OSError):
            ok, text = False, f"{text} (unexpected answer)"
        results.append(("ok" if ok else "WARN" if ok is None else "MISSING", text))

    account, host, private = state.get("account_id"), state.get("hostname"), state.get("visibility") == "private"
    team = state.get("team_domain") or "no team domain recorded"
    access = f"/accounts/{account}/access"
    app_name, bypass_name, _ = app_names(org)
    item("Access ids recorded (POLICY_AUD, policy, team domain)", lambda: bool(state.get("aud") and state.get("policy_id") and state.get("team_domain")))
    item("secret FINGERPRINT_KEY set", lambda: "FINGERPRINT_KEY" in secret_names(run, config))
    item("secret CF_ACCESS_TOKEN set (roster changes update the sign-in list)", lambda: "CF_ACCESS_TOKEN" in secret_names(run, config))
    item("WRITE_LIMIT rate limit bound", lambda: config.exists() and "WRITE_LIMIT" in config.read_text())
    item("database has the schema and an admin", lambda: query(run, org, config, "SELECT count(*) AS n FROM members WHERE admin = 1")[0]["n"] >= 1)
    if account and state.get("policy_id"):
        item("the sign-in policy belongs to this instance's application only",
             lambda: api("GET", f"{access}/policies/{state['policy_id']}", None)["app_count"] == 1)  # type: ignore[index]

        def apps() -> dict:
            return {a.get("name"): a for a in api("GET", f"{access}/apps", None)}  # type: ignore[union-attr]

        def otp() -> bool:
            ids = {i["id"] for i in api("GET", f"{access}/identity_providers", None) if i.get("type") == "onetimepin"}  # type: ignore[union-attr]
            return bool(ids & set(apps()[app_name].get("allowed_idps") or []))

        def bypass() -> bool:
            found = apps().get(bypass_name)
            if private:
                return found is None
            return found is not None and sorted(d["uri"] for d in found["destinations"]) == sorted(f"{host}{p}" for p in OPEN_READS)

        item("the Access application covers " + ("the whole site" if private else "/api/*"),
             lambda: [d["uri"] for d in apps()[app_name]["destinations"]] == [host if private else f"{host}/api/*"])
        item("emailed one-time codes are a sign-in method on the application", otp)
        item("no Bypass application is left on a private instance" if private else "the Bypass application covers exactly the open reads", bypass)
    if host:
        def to_sign_in(path: str) -> bool:
            # The Worker refuses a stranger by itself, so only a redirect to the team's sign-in page shows that Access is in front.
            code, location = get(f"https://{host}{path}")
            return code == 302 and location.startswith(team + "/")

        item("Access sends an anonymous request for the roster to sign-in", lambda: to_sign_in("/api/members"))
        item("the home page asks for sign-in" if private else "the home page opens without sign-in", lambda: to_sign_in("/") if private else get(f"https://{host}/")[0] == 200)

        def version() -> "bool | None":
            if private:
                return None
            code, body = get(f"https://{host}/api/version")
            return code == 200 and "0.0.0-local" not in body

        item("the release version is reported (on a private instance, check it while signed in)", version)
    _, updater_config = updater_names(org)
    if state.get("kv_id"):
        item("the updater holds its token (CF_DEPLOY_TOKEN)", lambda: "CF_DEPLOY_TOKEN" in secret_names(run, updater_config))
        results.append(updater_last(run, updater_config, state["kv_id"]))
    else:
        results.append(("WARN", "updates are manual (the updater step was not run)"))
    for status, text in results:
        print(f"{status:7} {text}")
    if host:
        print(f"address https://{host}")
    return 1 if any(s == "MISSING" for s, _ in results) else 0


def http_get(url: str) -> tuple[int, str]:
    """(status, body), or for a redirect (status, where it points); nothing is followed."""
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):  # type: ignore[no-untyped-def]
            return None
    # Cloudflare answers urllib's default User-Agent with 403 before Access is reached, so the check names itself.
    req = urllib.request.Request(url, headers={"user-agent": "librecanon-setup-check"})
    try:
        with urllib.request.build_opener(NoRedirect).open(req, timeout=20) as r:
            return r.status, r.read(2000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("location", "")
    except OSError:
        return 0, ""


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("step", choices=["database", "secrets", "access", "updater", "deploy", "check"])
    ap.add_argument("--org", required=True, help="a short lowercase name for this instance, e.g. mycommittee")
    ap.add_argument("--admin-name")
    ap.add_argument("--visibility", help="access only; default: the recorded one, else private")
    ap.add_argument("--hostname")
    ap.add_argument("--new-admin", action="store_true", help="secrets only: add an admin who is not yet on an existing instance's roster")
    ap.add_argument("--restore-key", metavar="BACKUP", help="secrets only: install the stored FINGERPRINT_KEY that this backup was made with, so it restores")
    ap.add_argument("--release-url", metavar="URL", help="updater only: the https folder holding release.json, ending in /; default: the one this release names")
    a = ap.parse_args(argv)
    if not SLUG.match(a.org):
        print("--org must be 2-31 characters: lowercase letters, digits and hyphens", file=sys.stderr)
        return 2
    try:
        if a.step == "database":
            cmd_database(a.org, run_real)
            print("Database ready. Next: secrets")
        elif a.step == "secrets":
            if not a.admin_name:
                raise SetupError("give --admin-name")
            cmd_secrets(a.org, a.admin_name, run_real, os.environ, a.new_admin, a.restore_key)
            print("Admin added. Next: access")
        elif a.step == "access":
            if a.visibility not in (None, "private"):
                print("Start private — you can open up later. The reverse is not true: once proposals are public, mirrors and search caches keep them public.")
            cmd_access(a.org, a.visibility, a.hostname, api_real, run_real)
            print("Access ready and deployed. Next: check")
        elif a.step == "updater":
            cmd_updater(a.org, run_real, os.environ, a.release_url)
            print("Updater ready: it runs once a day. Next: check")
        elif a.step == "deploy":
            cmd_deploy(a.org, run_real)
        else:
            return cmd_check(a.org, api_real, run_real, http_get)
    except SetupError as e:
        print(f"setup_instance: {e}", file=sys.stderr)
        return 2
    except (KeyError, IndexError, TypeError, ValueError, OSError):
        print("setup_instance: unexpected answer or unreadable file; run check, then repeat the step", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
