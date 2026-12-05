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
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import setup_instance as s  # noqa: E402

KEY_SENTINEL = "ADMIN@EXAMPLE.ORG"


class FakeCloud:
    def __init__(self, secrets=(), dbs=(), schema=False, policies=(), apps=(), members=(), idps=()):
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
                return json.dumps([{"results": [{"n": 1}]}])
            if a[a.index("--file") + 1].endswith("schema.sql"):
                self.schema = True
            return ""
        if a[:2] == ["secret", "list"]:
            return json.dumps([{"name": n} for n in sorted(self.secrets)])
        if a[:2] == ["secret", "put"]:
            self.secrets.add(a[2])
            return ""
        return ""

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


def release_dir() -> Path:
    d = Path(tempfile.mkdtemp())
    (d / "dist").mkdir()
    (d / "worker").mkdir()
    (d / "worker/index.js").write_text("")
    for f in ("schema.sql", "add-member.js"):
        (d / f).write_text("")
    engine = {"compatibility_date": "2030-01-02", "compatibility_flags": [], "run_worker_first": ["/api/*"]}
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
    cloud = FakeCloud()
    s.cmd_database("acme", cloud.run)
    assert "librecanon-acme" in cloud.dbs and cloud.schema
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
    assert [c[0] for c in cloud.calls] == [["npx", "--yes", "wrangler@9.9.9", "deploy", "--no-bundle", "--config", str(d / "wrangler.acme.toml")]]
    assert not cloud.api_calls


def test_locked_install_comes_first():
    d = release_dir()
    (d / "package-lock.json").write_text("{}")
    cloud = FakeCloud()
    s.cmd_deploy("acme", cloud.run)
    assert [c[0][:2] for c in cloud.calls] == [["npm", "ci"], ["npx", "--yes"]]
    (d / "node_modules").mkdir()
    s.cmd_deploy("acme", cloud.run)
    assert len(cloud.calls) == 3, "installed once"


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


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
    print(f"setup_instance: {len(tests)} checks passed")
