#!/usr/bin/env -S uv run
# /// script
# requires-python = ">=3.11"
# ///
"""Self-check for setup_instance.py: a fake wrangler and a fake Cloudflare API, in a throwaway release folder."""
import contextlib
import gzip
import io
import json
import os
import re
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import setup_instance as s  # noqa: E402

KEY_SENTINEL = "ADMIN@EXAMPLE.ORG"


class FakeCloud:
    def __init__(self, secrets=(), dbs=(), schema=False, policies=(), apps=(), members=(), idps=(), rows=None, kv=(), last=None):
        # rows: the ids in schema_steps; None means a site made by the release folder this test unpacks (taken from its package.json when first read)
        self.rows = list(rows) if rows is not None else None
        self.executed: list[str] = []  # every SQL --command that changed schema_steps or the schema, in order
        self.kv_error = None
        self.kv, self.last = [{"id": f"kv-{t}", "title": t} for t in kv], last
        self.calls: list[tuple[list[str], str | None, dict]] = []
        self.secrets, self.dbs, self.schema = set(secrets), set(dbs), schema
        self.policies, self.apps, self.members, self.idps = list(policies), list(apps), set(members), list(idps)
        self.api_calls: list[tuple[str, str, dict | None]] = []

    def run(self, argv, stdin=None, env=None):
        self.calls.append((argv, stdin, dict(env or {})))
        if argv[:2] == ["node", str(s.HERE / "add-member.js")]:
            if "--print-fingerprint" in argv:
                return f"fp-{env['FINGERPRINT_KEY'][:4]}-{env['MEMBER_EMAIL']}\n"
            return "INSERT INTO members VALUES ('fp');\n"
        a = argv[3:]
        if a[:2] == ["d1", "list"]:
            return json.dumps([{"name": n} for n in self.dbs])
        if a[:2] == ["d1", "create"]:
            self.dbs.add(a[2])
            return ""
        if a[:2] == ["d1", "execute"]:
            if "--command" in a:
                cmd = a[a.index("--command") + 1]
                if "sqlite_master" in cmd:
                    return json.dumps([{"results": [{"name": "instance_settings"}] if self.schema else []}])
                if "SELECT fingerprint" in cmd:
                    return json.dumps([{"results": [{"fingerprint": f} for f in self.members]}])
                if "schema_steps" in cmd:
                    rows = self.current()
                    if cmd.startswith("SELECT id FROM schema_steps"):
                        return json.dumps([{"results": [{"id": i} for i in rows]}])
                    self.executed.append(cmd)
                    if "DELETE FROM schema_steps" in cmd:
                        rows[:] = [i for i in rows if not i.startswith("base-")]
                    rows += [i for i in re.findall(r"\('([^']+)', '[^']+'\)", cmd) if i not in rows]
                    return json.dumps([{"results": []}])
                if cmd.startswith(("CREATE", "ALTER", "INSERT")):
                    self.executed.append(cmd)
                return json.dumps([{"results": [{"n": 1}]}])
            if a[a.index("--file") + 1].endswith("schema.sql"):
                self.schema = True
            return ""
        if a[:2] == ["secret", "list"]:
            return json.dumps([{"name": n} for n in sorted(self.secrets)])
        if a[:2] == ["secret", "put"]:
            self.secrets.add(a[2])
            return ""
        if a[:3] == ["kv", "namespace", "list"]:
            return json.dumps(self.kv)
        if a[:3] == ["kv", "namespace", "create"]:
            self.kv.append({"id": f"kv-{a[3]}", "title": a[3]})
            return "Created\n"
        if a[:3] == ["kv", "key", "get"]:
            if self.kv_error:
                raise s.SetupError(self.kv_error)
            if self.last is None:
                raise s.SetupError("command failed: wrangler kv key: Value not found")
            return self.last if isinstance(self.last, str) else json.dumps(self.last)
        return ""

    def current(self):
        if self.rows is None:
            e = s.release_engine()
            self.rows = [e["base"], *e["steps"]]
        return self.rows

    def api(self, method, path, body=None):
        self.api_calls.append((method, path, body))
        if path == "/accounts":
            return [{"id": "acct"}]
        if path.endswith("/workers/subdomain"):
            return {"subdomain": "team"}
        if path.endswith("/access/organizations"):
            return {"auth_domain": "team.cloudflareaccess.com"}
        for kind, store in (("identity_providers", self.idps), ("policies", self.policies), ("apps", self.apps)):
            _, sep, rest = path.partition(f"/access/{kind}")
            if not sep:
                continue
            ident = rest.strip("/")
            if ident and not any(x["id"] == ident for x in store):
                raise s.SetupError(f"Cloudflare API {method} failed (404)")
            if method == "GET":
                return self.counted(next(x for x in store if x["id"] == ident)) if ident else [self.counted(x) for x in store]
            if method == "DELETE":
                store.remove(next(x for x in store if x["id"] == ident))
                return {"id": ident}
            self.made = getattr(self, "made", 0) + 1
            old = next((x for x in store if x["id"] == ident), None)
            new = {"id": ident or f"{kind}{self.made}", "aud": old["aud"] if old and "aud" in old else f"aud{self.made}", **body}
            if kind == "apps":  # the API answers an application with its policies as objects
                new["policies"] = [{"id": i, "name": next(p["name"] for p in self.policies if p["id"] == i)} for i in new["policies"]]
            if old:
                store[store.index(old)] = new
            else:
                store.append(new)
            return new
        raise AssertionError((method, path))

    def counted(self, x):
        if "decision" not in x:
            return x
        return {**x, "app_count": x.get("app_count", sum(any(p["id"] == x["id"] for p in a.get("policies", [])) for a in self.apps))}

    def app(self, name):
        return next((a for a in self.apps if a["name"] == name), None)


STEPS = [{"id": "0001-first", "sql": ["CREATE TABLE a (x TEXT)", "ALTER TABLE a ADD COLUMN y TEXT"]}, {"id": "0002-second", "sql": ["CREATE TABLE b (x TEXT)"]}]
BASE = "base-0123456789abcdef"
RELEASES = "https://example.org/releases/latest/download/"


def release_dir(version="v1.2.3") -> Path:
    d = Path(tempfile.mkdtemp())
    (d / "dist").mkdir()
    (d / "worker").mkdir()
    (d / "updater").mkdir()
    (d / "worker/index.js").write_text("")
    (d / "updater/index.js").write_text("")
    for f in ("schema.sql", "add-member.js"):
        (d / f).write_text("")
    (d / "steps.json").write_text(json.dumps(STEPS))
    engine = {"compatibility_date": "2030-01-02", "compatibility_flags": [], "run_worker_first": ["/api/*"], "version": version,
              "releases": RELEASES, "base": BASE, "steps": [x["id"] for x in STEPS]}
    (d / "package.json").write_text(json.dumps({"devDependencies": {"wrangler": "9.9.9"}, "engine": engine}))
    s.HERE = d
    return d


def never_leaks(cloud: FakeCloud, *secrets_: str) -> None:
    for argv, _, _ in cloud.calls:
        text = " ".join(argv)
        for v in secrets_:
            assert v not in text, "a secret or address reached a command line"


def refused(action, words: str) -> str:
    try:
        action()
    except s.SetupError as e:
        assert words in str(e), str(e)
        return str(e)
    raise AssertionError(f"must refuse: {words}")


def test_database_idempotent():
    d = release_dir()
    cloud = FakeCloud(rows=[])
    s.cmd_database("acme", cloud.run)
    assert "librecanon-acme" in cloud.dbs and cloud.schema
    assert cloud.rows == [BASE, "0001-first", "0002-second"], "a new site starts with its release's base and every step applied"
    cfg = (d / "wrangler.acme.toml").read_text()
    assert "WRITE_LIMIT" in cfg and "librecanon.cloudflareaccess.com" not in cfg
    n = len(cloud.calls)
    s.cmd_database("acme", cloud.run)
    later = [c[0][3:5] for c in cloud.calls[n:]]
    assert ["d1", "create"] not in later and not any(c[0][-2:-1] == ["--file"] for c in cloud.calls[n:]), "second run must create and apply nothing"


def test_secrets_first_run_and_rerun():
    release_dir()
    cloud = FakeCloud(dbs={"librecanon-acme"}, schema=True)
    env = {"MEMBER_EMAIL": KEY_SENTINEL, "CF_ACCESS_TOKEN": "tok-secret"}
    key = s.cmd_secrets("acme", "Ada Admin", cloud.run, env)
    assert key and len(key) == 64 and {"FINGERPRINT_KEY", "CF_ACCESS_TOKEN"} <= cloud.secrets
    never_leaks(cloud, key, KEY_SENTINEL, "tok-secret")
    assert any(stdin == key for _, stdin, _ in cloud.calls), "the key goes in on stdin"
    refused(lambda: s.cmd_secrets("acme", "Ada Admin", cloud.run, {"MEMBER_EMAIL": KEY_SENTINEL}), "FINGERPRINT_KEY")
    assert s.cmd_secrets("acme", "Ada Admin", cloud.run, {"MEMBER_EMAIL": KEY_SENTINEL, "FINGERPRINT_KEY": key}) is None
    puts = [c for c in cloud.calls if c[0][3:5] == ["secret", "put"] and c[0][5] == "FINGERPRINT_KEY"]
    assert len(puts) == 1, "the key is set once"


def test_existing_key_is_checked_against_the_roster():
    release_dir()
    key = "ab" * 32
    cloud = FakeCloud(dbs={"librecanon-acme"}, schema=True, secrets={"FINGERPRINT_KEY"}, members={f"fp-abab-{KEY_SENTINEL}"})
    writes = lambda: [c for c in cloud.calls if c[0][-2:-1] == ["--file"]]
    refused(lambda: s.cmd_secrets("acme", "Ada", cloud.run, {"MEMBER_EMAIL": KEY_SENTINEL, "FINGERPRINT_KEY": "nonsense"}), "16 characters")
    refused(lambda: s.cmd_secrets("acme", "Ada", cloud.run, {"MEMBER_EMAIL": KEY_SENTINEL, "FINGERPRINT_KEY": "cd" * 32}), "match no member")
    refused(lambda: s.cmd_secrets("acme", "Ada", cloud.run, {"MEMBER_EMAIL": "typo@example.org", "FINGERPRINT_KEY": key}), "match no member")
    assert not writes(), "nothing is written with a key or address that matches nobody"
    s.cmd_secrets("acme", "Ada", cloud.run, {"MEMBER_EMAIL": KEY_SENTINEL, "FINGERPRINT_KEY": key})
    s.cmd_secrets("acme", "Bea", cloud.run, {"MEMBER_EMAIL": "new@example.org", "FINGERPRINT_KEY": key}, new_admin=True)
    assert len(writes()) == 2


def test_private_access():
    d = release_dir()
    cloud = FakeCloud()
    s.cmd_access("acme", None, None, cloud.api, cloud.run, email=KEY_SENTINEL)
    created = [c for c in cloud.api_calls if c[0] == "POST"]
    assert [c[1].rsplit("/", 1)[1] for c in created] == ["identity_providers", "policies", "apps"], "one-time codes, one policy, one application"
    app = created[2][2]
    assert app["destinations"] == [{"type": "public", "uri": "librecanon-acme.team.workers.dev"}]
    assert app["allowed_idps"] == [cloud.idps[0]["id"]] and cloud.idps[0]["type"] == "onetimepin"
    assert KEY_SENTINEL not in json.dumps([c for c in cloud.api_calls if c[1].endswith("/apps")])
    state = json.loads((d / "instance.acme.json").read_text())
    aud = cloud.app("librecanon-acme")["aud"]
    assert state["aud"] == aud and state["team_domain"] == "https://team.cloudflareaccess.com"
    assert f'POLICY_AUD = "{aud}"' in (d / "wrangler.acme.toml").read_text()
    assert cloud.calls[-1][0][3] == "deploy"
    cloud.app("librecanon-acme").update(session_duration="168h", auto_redirect_to_identity=True)
    cloud.app("librecanon-acme")["allowed_idps"].append("passkey")
    n = len(cloud.api_calls)
    s.cmd_access("acme", None, None, cloud.api, cloud.run)
    assert not [c for c in cloud.api_calls[n:] if c[0] in ("POST", "DELETE")], "a rerun creates and removes nothing"
    kept = cloud.app("librecanon-acme")
    assert "passkey" in kept["allowed_idps"] and kept["session_duration"] == "168h", "what was set by hand survives"
    assert kept["auto_redirect_to_identity"] is False, "no auto-redirect past a choice of two methods"
    assert f'POLICY_AUD = "{aud}"' in (d / "wrangler.acme.toml").read_text()


TEAM = "https://team.cloudflareaccess.com"


def signed_out(url):
    return 302, TEAM + "/cdn-cgi/access/login"


def test_adopts_a_hand_made_application():
    release_dir()
    policy = {"id": "p", "name": "librecanon-acme-members", "decision": "allow"}
    app = {"id": "a", "name": "librecanon-acme", "aud": "old-aud", "policies": [{"id": "p", "name": policy["name"]}], "session_duration": "168h",
           "same_site_cookie_attribute": "lax", "allowed_idps": ["otp", "passkey"], "created_at": "then"}
    cloud = FakeCloud(policies=[policy], apps=[app], idps=[{"id": "otp", "type": "onetimepin"}])
    s.cmd_access("acme", None, None, cloud.api, cloud.run)
    assert [c[0] for c in cloud.api_calls if c[0] != "GET"] == ["PUT"], "adopted: no new policy, no address asked, nothing removed"
    sent = next(c[2] for c in cloud.api_calls if c[0] == "PUT")
    assert (sent["session_duration"], sent["same_site_cookie_attribute"], sent["allowed_idps"]) == ("168h", "lax", ["otp", "passkey"])
    assert "created_at" not in sent and json.loads((s.HERE / "instance.acme.json").read_text())["aud"] == "old-aud"

    app = {**app, "policies": [{"id": "p", "name": policy["name"]}, {"id": "q", "name": "robots"}]}
    cloud = FakeCloud(policies=[policy], apps=[app])
    refused(lambda: s.cmd_access("acme", None, None, cloud.api, cloud.run), "robots")
    assert not [c for c in cloud.api_calls if c[0] != "GET"]

    app = {**app, "policies": [{"id": "p", "name": policy["name"]}], "destinations": [{"type": "public", "uri": "old.example.org"}]}
    cloud = FakeCloud(policies=[policy], apps=[app])
    refused(lambda: s.cmd_access("acme", None, None, cloud.api, cloud.run), "old.example.org")
    assert not [c for c in cloud.api_calls if c[0] != "GET"]


def test_shared_bypass_policy_refused_before_any_write():
    release_dir()
    cloud = FakeCloud(policies=[{"id": "b", "name": "librecanon-acme-open-reads", "decision": "bypass"}], apps=[{"id": "x", "name": "someone-else", "policies": [{"id": "b"}]}])
    refused(lambda: s.cmd_access("acme", None, None, cloud.api, cloud.run, email=KEY_SENTINEL), "another application")
    assert not [c for c in cloud.api_calls if c[0] != "GET"]


def test_public_then_private():
    d = release_dir()
    cloud = FakeCloud(secrets={"FINGERPRINT_KEY", "CF_ACCESS_TOKEN"})
    s.cmd_access("acme", "public", None, cloud.api, cloud.run, email=KEY_SENTINEL)
    assert cloud.app("librecanon-acme")["destinations"][0]["uri"].endswith("/api/*")
    opened = cloud.app("librecanon-acme-open-reads")
    assert [x["uri"].split(".workers.dev", 1)[1] for x in opened["destinations"]] == ["/api/snapshot", "/api/version", "/api/editions/*", "/api/proposal-wording"]
    assert [p["decision"] for p in cloud.policies] == ["allow", "bypass"]

    def get(url):
        return signed_out(url) if url.endswith("/api/members") else (200, '{"engine":"abc"}')

    assert s.cmd_check("acme", cloud.api, cloud.run, get) == 0, "a public instance passes"
    s.cmd_access("acme", None, None, cloud.api, cloud.run)
    assert cloud.app("librecanon-acme-open-reads"), "no --visibility keeps the recorded one"
    s.cmd_access("acme", "private", None, cloud.api, cloud.run)
    assert not cloud.app("librecanon-acme-open-reads") and [p["decision"] for p in cloud.policies] == ["allow"]
    assert json.loads((d / "instance.acme.json").read_text())["visibility"] == "private"
    assert s.cmd_check("acme", cloud.api, cloud.run, signed_out) == 0


def test_custom_domain_turns_workers_dev_off():
    d = release_dir()
    cloud = FakeCloud()
    s.cmd_access("acme", None, None, cloud.api, cloud.run, email=KEY_SENTINEL)
    assert "workers_dev = true" in (d / "wrangler.acme.toml").read_text()
    s.cmd_access("acme", None, "laws.example.org", cloud.api, cloud.run)
    cfg = (d / "wrangler.acme.toml").read_text()
    assert "workers_dev = false" in cfg and 'compatibility_date = "2030-01-02"' in cfg


def test_policy_used_elsewhere_refused():
    release_dir()
    other = {"id": "x", "name": "someone-else", "aud": "a", "policies": [{"id": "p"}]}
    ours = {"id": "y", "name": "librecanon-acme", "aud": "b", "policies": [{"id": "p"}]}
    for apps in ([other], [other, ours]):
        cloud = FakeCloud(policies=[{"id": "p", "name": "librecanon-acme-members", "decision": "allow"}], apps=apps)
        refused(lambda: s.cmd_access("acme", None, None, cloud.api, cloud.run), "another application")
        assert not [c for c in cloud.api_calls if c[0] in ("POST", "PUT", "DELETE")]


def test_deploy_only_deploys():
    d = release_dir()
    cloud = FakeCloud()
    s.cmd_deploy("acme", cloud.run)
    assert [c[0][3:5] for c in cloud.calls] == [["d1", "execute"], ["deploy", "--no-bundle"]], "one read of schema_steps, then the deploy"
    assert cloud.calls[-1][0] == ["npx", "--yes", "wrangler@9.9.9", "deploy", "--no-bundle", "--config", str(d / "wrangler.acme.toml"), "--tag", "v1.2.3"]
    assert not cloud.api_calls and not cloud.executed


def test_deploy_tags_the_version():
    release_dir("v4.5.6")
    cloud = FakeCloud()
    s.cmd_deploy("acme", cloud.run)
    assert cloud.calls[-1][0][-2:] == ["--tag", "v4.5.6"]


def test_deploy_applies_missing_steps():
    release_dir()
    cloud = FakeCloud(rows=[BASE, "0001-first"])
    s.cmd_deploy("acme", cloud.run)
    assert cloud.rows == [BASE, "0001-first", "0002-second"]
    assert len(cloud.executed) == 1 and cloud.executed[0].startswith("CREATE TABLE b (x TEXT); INSERT INTO schema_steps (id, applied_at) VALUES ('0002-second', '")
    steps_at = [i for i, c in enumerate(cloud.calls) if "--command" in c[0] and "CREATE" in c[0][-1]]
    assert steps_at and steps_at[0] < len(cloud.calls) - 1 and cloud.calls[-1][0][3] == "deploy", "the steps come before the deploy"
    n = len(cloud.executed)
    s.cmd_deploy("acme", cloud.run)
    assert len(cloud.executed) == n, "a second deploy applies nothing"
    gone = FakeCloud(rows=[BASE, "0001-first"])
    (s.HERE / "steps.json").write_text("{")
    refused(lambda: s.cmd_deploy("acme", gone.run), "steps.json")
    assert not any(c[0][3] == "deploy" for c in gone.calls), "nothing is deployed when a step cannot be read"


def test_deploy_refuses_a_step_that_does_more_than_add():
    release_dir()
    for bad in ("DROP TABLE a", "CREATE TABLE b (x TEXT); DELETE FROM a", "DELETE FROM a", "UPDATE a SET x = 1 /* hide */", "INSERT OR REPLACE INTO a VALUES (1)", "ALTER TABLE a RENAME TO b"):
        (s.HERE / "steps.json").write_text(json.dumps([{"id": "0001-first", "sql": ["CREATE TABLE a (x TEXT)"]}, {"id": "0002-second", "sql": [bad]}]))
        cloud = FakeCloud(rows=[BASE])
        refused(lambda: s.cmd_deploy("acme", cloud.run), "does more than add")
        assert cloud.rows == [BASE] and not cloud.executed, f"{bad}: no step is applied, not even the one before it"
        assert not any(c[0][3] == "deploy" for c in cloud.calls)


def test_deploy_refuses_a_different_base():
    release_dir()
    for rows in ([], ["base-ffffffffffffffff", "0001-first"], [BASE, "base-ffffffffffffffff"]):
        cloud = FakeCloud(rows=rows)
        refused(lambda: s.cmd_deploy("acme", cloud.run), "set the site up again")
        assert not cloud.executed and not any(c[0][3] == "deploy" for c in cloud.calls), "nothing is applied or deployed"


def test_commit_build_resets_the_base():
    release_dir("3f2a9c1d0e8b7a6f5e4d3c2b1a09f8e7d6c5b4a3")
    cloud = FakeCloud(rows=["base-ffffffffffffffff", "0001-first"])
    s.cmd_deploy("acme", cloud.run)
    assert cloud.rows == ["0001-first", BASE], "the old base goes, this build's base comes, no step is applied"
    assert len(cloud.executed) == 1 and cloud.executed[0].startswith("DELETE FROM schema_steps WHERE id LIKE 'base-%'; INSERT INTO schema_steps")
    assert cloud.calls[-1][0][-2:] == ["--tag", "3f2a9c1d0e8b"], "a commit id is cut to 12 characters for the tag"


def test_other_versions_are_refused_not_reset():
    for version in ("v1.2.3-rc1", "v2", "main", "3F2A9C1D0E8B7A6F5E4D3C2B1A09F8E7D6C5B4A3", "3f2a9c1d"):
        release_dir(version)
        cloud = FakeCloud(rows=["base-ffffffffffffffff", "0001-first"])
        refused(lambda: s.cmd_deploy("acme", cloud.run), "engine version")
        assert cloud.rows == ["base-ffffffffffffffff", "0001-first"] and not cloud.executed, "the base row is untouched"
        assert not any(c[0][3] == "deploy" for c in cloud.calls), version


def test_a_database_without_schema_steps_is_explained():
    release_dir()

    class Old(FakeCloud):
        def run(self, argv, stdin=None, env=None):
            if "--command" in argv and "schema_steps" in argv[-1]:
                raise s.SetupError("command failed: wrangler d1 execute: no such table: schema_steps")
            return super().run(argv, stdin, env)

    cloud = Old()
    said = refused(lambda: s.cmd_deploy("acme", cloud.run), "CREATE TABLE schema_steps (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL) STRICT")
    assert "before" in said and "Traceback" not in said and not any(c[0][3] == "deploy" for c in cloud.calls)


def test_database_rerun_marks_nothing():
    release_dir()
    cloud = FakeCloud(dbs={"librecanon-acme"}, schema=True, rows=[BASE])
    s.cmd_database("acme", cloud.run)
    assert cloud.rows == [BASE] and not cloud.executed, "an existing site is never marked as having steps it did not run"


def test_locked_install_comes_first():
    d = release_dir()
    (d / "package-lock.json").write_text("{}")
    cloud = FakeCloud()
    s.cmd_deploy("acme", cloud.run)
    assert cloud.calls[0][0][:2] == ["npm", "ci"], "the locked install comes before any wrangler call"
    (d / "node_modules").mkdir()  # what npm ci leaves behind
    n = len(cloud.calls)
    s.cmd_deploy("acme", cloud.run)
    assert not any(c[0][0] == "npm" for c in cloud.calls[n:]), "installed once"


def test_probe_names_itself():
    seen = {}

    class Opener:
        def open(self, req, timeout):
            seen["agent"] = req.get_header("User-agent")
            raise s.urllib.error.URLError("offline")

    real = s.urllib.request.build_opener
    s.urllib.request.build_opener = lambda *a: Opener()
    try:
        assert s.http_get("https://example.org/") == (0, "")
    finally:
        s.urllib.request.build_opener = real
    assert seen["agent"] == "librecanon-setup-check"


def test_list_endpoints_are_paged():
    pages = {1: [1], 2: [2]}

    class Answer(io.BytesIO):
        def __enter__(self):
            return self

    def urlopen(req, timeout):
        n = int(req.full_url.split("page=")[1].split("&")[0])
        return Answer(json.dumps({"success": True, "result": pages[n], "result_info": {"total_pages": 2}}).encode())

    def unpaged_total(req, timeout):  # a list that reports no total_pages: a full page means there may be more
        n = int(req.full_url.split("page=")[1].split("&")[0])
        return Answer(json.dumps({"success": True, "result": list(range(s.PER_PAGE)) if n == 1 else [s.PER_PAGE]}).encode())

    real = s.urllib.request.urlopen
    s.urllib.request.urlopen = urlopen
    os.environ["CLOUDFLARE_API_TOKEN"], before = "t", os.environ.get("CLOUDFLARE_API_TOKEN")
    try:
        assert s.api_real("GET", "/accounts/a/access/apps") == [1, 2]
        s.urllib.request.urlopen = unpaged_total
        assert len(s.api_real("GET", "/accounts/a/access/policies")) == s.PER_PAGE + 1
    finally:
        s.urllib.request.urlopen = real
        os.environ.pop("CLOUDFLARE_API_TOKEN") if before is None else os.environ.__setitem__("CLOUDFLARE_API_TOKEN", before)


def test_errors_are_plain_and_safe():
    s.HERE = Path(tempfile.mkdtemp())
    refused(lambda: s.cmd_database("acme", FakeCloud().run), "release folder")
    fake = Path(tempfile.mkdtemp())
    (fake / "npx").write_text("#!/bin/sh\necho 'Authentication error [code: 10000]' >&2; exit 1\n")
    (fake / "npx").chmod(0o755)
    path = os.environ["PATH"]
    os.environ["PATH"] = f"{fake}:{path}"
    try:
        e = refused(lambda: s.run_real(["npx", "--yes", "wrangler", "d1", "list"]), "D1 Edit")
    finally:
        os.environ["PATH"] = path
    assert "10000" not in e
    refused(lambda: s.run_real(["sh", "-c", "echo 'EACCES permission denied' >&2; exit 1"]), "EACCES")
    e = refused(lambda: s.run_real(["sh", "-c", f"echo 'no such table for ada@example.org {'ab' * 32}' >&2; exit 1"]), "no such table")
    assert "ada@" not in e and "abab" not in e
    release_dir()
    refused(lambda: s.query(lambda *a: "not json", "acme", "c", "SELECT 1"), "unexpected output")


def test_a_new_instance_takes_a_stored_key_only_with_its_backup():
    d = release_dir()
    key = "ab" * 32
    backup = d / "backup.json"
    backup.write_text(json.dumps({"members": [{"fingerprint": f"fp-abab-{KEY_SENTINEL}", "admin": 1}, {"fingerprint": "fp-abab-bea@example.org", "admin": 0}]}))
    cloud = FakeCloud(dbs={"librecanon-acme"}, schema=True)
    puts = lambda: [c for c in cloud.calls if c[0][3:6] == ["secret", "put", "FINGERPRINT_KEY"]]
    writes = lambda: [c for c in cloud.calls if c[0][-2:-1] == ["--file"]]
    go = lambda env, **kw: s.cmd_secrets("acme", "Ada", cloud.run, env, **kw)
    good = {"MEMBER_EMAIL": KEY_SENTINEL, "FINGERPRINT_KEY": key}
    refused(lambda: go(good), "--restore-key")
    refused(lambda: go({"MEMBER_EMAIL": KEY_SENTINEL}, restore_from=str(backup)), "set FINGERPRINT_KEY")
    refused(lambda: go({**good, "FINGERPRINT_KEY": "short"}, restore_from=str(backup)), "16 characters")
    for wrong in ({**good, "FINGERPRINT_KEY": "cd" * 32}, {**good, "MEMBER_EMAIL": "typo@example.org"}, {**good, "MEMBER_EMAIL": "bea@example.org"}):
        refused(lambda: go(wrong, restore_from=str(backup)), "no admin in that backup")
    assert not puts() and not writes(), "a refused run installs and writes nothing"
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        assert go(good, restore_from=str(backup)) is None
    assert [stdin for _, stdin, _ in puts()] == [key], "the stored key is installed, not a new one"
    assert key not in out.getvalue(), "a stored key is not printed again"
    order = [c for c in cloud.calls if c in puts() or c in writes()]
    assert order[-1] in puts(), "the key goes in last, so a failed admin insert leaves a new instance that reruns cleanly"
    # Now the Worker holds a key: the backup check and the roster check both still apply.
    cloud.members = {f"fp-abab-{KEY_SENTINEL}"}
    refused(lambda: go({**good, "FINGERPRINT_KEY": "cd" * 32}, restore_from=str(backup)), "no admin in that backup")
    assert go(good, restore_from=str(backup)) is None and len(puts()) == 1
    never_leaks(cloud, key, KEY_SENTINEL)


def test_restore_key_reads_gzip_and_rejects_a_bad_trailer():
    d = release_dir()
    key = "ab" * 32
    backup = d / "backup.json.gz"
    payload = gzip.compress(json.dumps({"members": [{"fingerprint": f"fp-abab-{KEY_SENTINEL}", "admin": 1}]}).encode())
    cloud = FakeCloud(dbs={"librecanon-acme"}, schema=True)
    env = {"MEMBER_EMAIL": KEY_SENTINEL, "FINGERPRINT_KEY": key}
    backup.write_bytes(payload[:-4])
    refused(lambda: s.cmd_secrets("acme", "Ada", cloud.run, env, restore_from=str(backup)), "cannot read the backup")
    assert not any(call[0][3:6] == ["secret", "put", "FINGERPRINT_KEY"] for call in cloud.calls)
    backup.write_bytes(payload)
    assert s.cmd_secrets("acme", "Ada", cloud.run, env, restore_from=str(backup)) is None


def test_check_reports_every_item():
    release_dir()
    cloud = FakeCloud(dbs={"librecanon-acme"}, schema=True, secrets={"FINGERPRINT_KEY"})
    s.cmd_access("acme", None, None, cloud.api, cloud.run, email=KEY_SENTINEL)
    assert s.cmd_check("acme", cloud.api, cloud.run, signed_out) == 1, "CF_ACCESS_TOKEN missing must fail the check"
    cloud.secrets.add("CF_ACCESS_TOKEN")
    assert s.cmd_check("acme", cloud.api, cloud.run, signed_out) == 0

    assert s.cmd_check("acme", cloud.api, cloud.run, lambda url: (401, "")) == 1, "the Worker's own refusal is not proof of Access"

    def broken(argv, stdin=None, env=None):
        raise s.SetupError("command failed")

    assert s.cmd_check("acme", cloud.api, broken, signed_out) == 1, "a probe that cannot run is MISSING, not a crash"


def access_done(cloud=None):
    cloud = cloud or FakeCloud(dbs={"librecanon-acme"}, schema=True, secrets={"FINGERPRINT_KEY", "CF_ACCESS_TOKEN"})
    s.cmd_access("acme", None, None, cloud.api, cloud.run, email=KEY_SENTINEL)
    return cloud


def test_updater_step_is_repeatable():
    d = release_dir()
    cloud = access_done()
    token = "tok-SECRET-0123456789"
    env = {"CF_DEPLOY_TOKEN": token}
    s.cmd_updater("acme", cloud.run, env)
    s.cmd_updater("acme", cloud.run, env, RELEASES)
    assert len(cloud.kv) == 1 and cloud.kv[0]["title"] == "librecanon-acme-updater", "a second run reuses the namespace"
    state = json.loads((d / "instance.acme.json").read_text())
    assert state["kv_id"] == "kv-librecanon-acme-updater" and token not in json.dumps(state)
    puts = [c for c in cloud.calls if c[0][3:6] == ["secret", "put", "CF_DEPLOY_TOKEN"]]
    assert len(puts) == 2 and all(c[1] == token for c in puts), "the token goes on standard input"
    for argv, _, _ in cloud.calls:
        assert token not in " ".join(argv), "the token reached a command line"
    deploys = [c[0] for c in cloud.calls if c[0][3] == "deploy" and "wrangler.updater.acme.toml" in c[0][-1]]
    assert len(deploys) == 2 and deploys[0][-3:] == ["--no-bundle", "--config", str(d / "wrangler.updater.acme.toml")]
    cfg = (d / "wrangler.updater.acme.toml").read_text()
    h = __import__("zlib").crc32(b"acme")
    for line in ('name = "librecanon-acme-updater"', 'main = "updater/index.js"', 'compatibility_date = "2030-01-02"', "workers_dev = false", "preview_urls = false",
                 f'crons = ["{h % 60} {h // 60 % 24} * * *"]', "[observability]", 'binding = "STATE"', 'id = "kv-librecanon-acme-updater"', 'binding = "APP"',
                 'service = "librecanon-acme"', "[[d1_databases]]", 'database_name = "librecanon-acme"', 'CF_ACCOUNT_ID = "acct"',
                 'APP_SCRIPT = "librecanon-acme"', 'UPDATER_SCRIPT = "librecanon-acme-updater"', f'RELEASE_URL = "{RELEASES}"'):
        assert line in cfg, line
    assert token not in cfg
    for bad in ("http://example.org/", "https://example.org/no-slash", "https://example.org/a b/", "https://example.org/?x=1#/"):
        refused(lambda: s.cmd_updater("acme", cloud.run, env, bad), "--release-url")


def test_updater_needs_access_first():
    release_dir()
    cloud = FakeCloud(dbs={"librecanon-acme"}, schema=True)
    env = {"CF_DEPLOY_TOKEN": "tok-SECRET-0123456789"}
    refused(lambda: s.cmd_updater("acme", cloud.run, env), "access step first")
    assert not cloud.calls, "nothing is created before the account is known"
    access_done(cloud)
    n = len(cloud.calls)
    refused(lambda: s.cmd_updater("acme", cloud.run, {}), "CF_DEPLOY_TOKEN")
    pkg = json.loads((s.HERE / "package.json").read_text())
    pkg["engine"]["releases"] = ""
    (s.HERE / "package.json").write_text(json.dumps(pkg))
    refused(lambda: s.cmd_updater("acme", cloud.run, env), "--release-url")
    assert len(cloud.calls) == n and not cloud.kv, "a refusal leaves no namespace and no secret"
    never_leaks(cloud, env["CF_DEPLOY_TOKEN"])


def test_check_reports_the_updater():
    d = release_dir()
    cloud = access_done()

    def check(**state):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = s.cmd_check("acme", cloud.api, cloud.run, signed_out)
        return code, out.getvalue()

    code, out = check()
    assert code == 0 and "WARN    updates are manual (the updater step was not run)" in out
    s.cmd_updater("acme", cloud.run, {"CF_DEPLOY_TOKEN": "tok-SECRET-0123456789"})
    ago = lambda **kw: (datetime.now(timezone.utc) - timedelta(**kw)).isoformat().replace("+00:00", "Z")
    good = {"at": ago(hours=3), "outcome": "none", "failures": 0, "healthy": True, "version": "v1.2.3", "reason": "up to date"}
    for last, status, words in (
        (None, "WARN", "has not recorded a run yet"),
        ("not json", "MISSING", "unreadable"),
        ({**good, "at": "2026-12-09T10:00:00"}, "MISSING", "unreadable"),
        ({**good, "at": "2026-12-09"}, "MISSING", "unreadable"),
        (good, "ok", "went well"),
        ({**good, "at": ago(days=3)}, "WARN", "the updater has stopped running: run the updater step again"),
        ({**good, "outcome": "error", "failures": 1, "reason": "release.json answered 404"}, "MISSING", "error (release.json answered 404)"),
        ({**good, "outcome": "rolled back"}, "MISSING", "rolled back"),
        ({**good, "outcome": "reinstall"}, "MISSING", "reinstall"),
        ({**good, "healthy": False}, "MISSING", "the site did not answer"),
    ):
        cloud.last = last
        code, out = check()
        line = next(x for x in out.splitlines() if "updater's last run" in x or "updater has" in x)
        assert line.startswith(f"{status:7} ") and words in line, (last, line)
        assert code == (1 if status == "MISSING" else 0), (last, code)
        assert "the updater holds its token" in out and "updates are manual" not in out
    for failure, status, words in (("key not found: last (code 10009)", "WARN", "has not recorded a run yet"), ("command failed: wrangler kv key: Authentication error",
                                   "MISSING", "Authentication error")):
        cloud.last = None
        cloud.kv_error = failure
        code, out = check()
        line = next(x for x in out.splitlines() if "updater" in x and "token" not in x and "last run" in x or "recorded a run" in x)
        assert line.startswith(f"{status:7} ") and words in line, (failure, line)
        assert code == (1 if status == "MISSING" else 0)
    cloud.kv_error = None
    token_line = next(x for x in out.splitlines() if "holds its token" in x)
    assert token_line.startswith("ok"), "the updater step put its secret"
    cloud.secrets.discard("CF_DEPLOY_TOKEN")
    cloud.last = good
    code, out = check()
    assert code == 1 and any(x.startswith("MISSING") and "holds its token" in x for x in out.splitlines())


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
    print(f"setup_instance: {len(tests)} checks passed")
