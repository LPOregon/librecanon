#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Create an instance's GitHub App from the manifest and store its credentials as Worker secrets
(SPEC.md §10 Credential, §15 Instance setup step 3).

    uv run tools/create_github_app.py --owner LPOregon --worker librecanon-sandbox \\
        --url https://librecanon.deathbutt.org [--name NAME] [--user] [--port 8765]
    uv run tools/create_github_app.py --owner LPOregon --url ... --print-manifest

Opens a local page that sends the manifest to GitHub; you click "Create GitHub App" there. GitHub
redirects back to this script, which exchanges the one-time code and pipes the App's id and private key
straight into `wrangler secret put` (GITHUB_APP_ID, GITHUB_APP_KEY). Neither value is printed, logged or
written to disk. The key is converted to PKCS#8, which is what the Worker reads. Run it from the repo
root with wrangler logged in. It does not make the fingerprint key (keep a copy of that one yourself).
"""
import argparse
import hmac
import html
import json
import os
import secrets
import subprocess
import sys
import threading
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

# Fixed at install (SPEC.md §10): no Workflows, no Administration, no webhook.
PERMISSIONS = {"contents": "write", "pull_requests": "write", "issues": "write", "metadata": "read"}


def manifest(name: str, url: str, redirect: str) -> dict:
    if not 1 <= len(name) <= 34:
        raise SystemExit("--name must be 1 to 34 characters (a GitHub limit)")
    if not url.startswith("https://"):
        raise SystemExit("--url must be an https:// address")
    return {
        "name": name,
        "url": url,
        "redirect_url": redirect,
        "public": False,
        "default_permissions": dict(PERMISSIONS),
        "default_events": [],
    }


def form_page(owner: str, is_org: bool, man: dict, state: str) -> str:
    base = "https://github.com/settings/apps/new" if not is_org else f"https://github.com/organizations/{owner}/settings/apps/new"
    return (
        f'<!doctype html><meta charset="utf-8"><title>Create the App</title>'
        f'<form id="f" method="post" action="{html.escape(base)}?state={html.escape(state)}">'
        f'<input type="hidden" name="manifest" value="{html.escape(json.dumps(man), quote=True)}">'
        f'<button>Continue to GitHub</button></form><script>document.getElementById("f").submit()</script>'
    )


def run_secret(worker: str, name: str, value: bytes) -> None:
    """`wrangler secret put` with the value on stdin; its output is not shown."""
    cwd = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app")
    subprocess.run(["npx", "wrangler", "secret", "put", name, "--name", worker], input=value, cwd=cwd, check=True, capture_output=True)


def to_pkcs8(pem: str) -> bytes:
    return subprocess.run(["openssl", "pkcs8", "-topk8", "-nocrypt"], input=pem.encode(), check=True, capture_output=True).stdout


def convert(code: str) -> dict:
    req = urllib.request.Request(
        f"https://api.github.com/app-manifests/{code}/conversions", data=b"", method="POST",
        headers={"Accept": "application/vnd.github+json", "User-Agent": "librecanon-setup"},
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.load(res)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--owner", required=True, help="the organization (or, with --user, the account) that owns the App and the repo")
    ap.add_argument("--user", action="store_true", help="the owner is a personal account, not an organization")
    ap.add_argument("--url", required=True, help="the App's homepage: the instance's site address")
    ap.add_argument("--name", help="App name, 34 characters at most, unique on GitHub (default: LibreCanon <owner>)")
    ap.add_argument("--worker", help="the Worker that receives the secrets")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--print-manifest", action="store_true")
    a = ap.parse_args()
    redirect = f"http://127.0.0.1:{a.port}/callback"
    man = manifest(a.name or f"LibreCanon {a.owner}", a.url, redirect)
    if a.print_manifest:
        print(json.dumps(man, indent=2))
        return
    if not a.worker:
        raise SystemExit("--worker is required")

    state = secrets.token_urlsafe(24)
    done = threading.Event()
    result: dict = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):  # the request line carries the one-time code
            pass

        def _send(self, status: int, text: str) -> None:
            self.send_response(status)
            self.send_header("content-type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(text.encode())

        def do_GET(self):
            u = urlparse(self.path)
            q = parse_qs(u.query)
            if u.path == "/":
                return self._send(200, form_page(a.owner, not a.user, man, state))
            if u.path != "/callback" or not hmac.compare_digest(q.get("state", [""])[0], state) or "code" not in q:
                return self._send(400, "Unexpected request.")
            try:
                app = convert(q["code"][0])
                result["slug"] = app["slug"]
                run_secret(a.worker, "GITHUB_APP_ID", str(app["id"]).encode())
                try:
                    run_secret(a.worker, "GITHUB_APP_KEY", to_pkcs8(app["pem"]))
                except Exception:
                    result["key_failed"] = True
                result["ok"] = True
            except Exception:
                result["ok"] = False
            self._send(200, "Done. You can close this tab and return to the terminal.")
            done.set()

    server = HTTPServer(("127.0.0.1", a.port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"Opening http://127.0.0.1:{a.port}/ ; click 'Create GitHub App' on GitHub.")
    webbrowser.open(f"http://127.0.0.1:{a.port}/")
    done.wait(timeout=600)
    server.shutdown()

    if not result.get("ok"):
        raise SystemExit("The App was not created or its id could not be stored. Check the App list on GitHub before trying again.")
    slug = result["slug"]
    if result.get("key_failed"):
        print(f"The App '{slug}' exists but its key was NOT stored. On its settings page, generate a private key, then:")
        print(f"  openssl pkcs8 -topk8 -nocrypt -in KEY.pem | (cd app && npx wrangler secret put GITHUB_APP_KEY --name {a.worker}); then delete KEY.pem")
        sys.exit(1)
    print(f"Created '{slug}'. GITHUB_APP_ID and GITHUB_APP_KEY are set on Worker '{a.worker}'.")
    print(f"Next: install it on the instance repo only: https://github.com/apps/{slug}/installations/new")
    print(f'      librecanon.yml: bots: ["{slug}[bot]"]   (quoted: YAML reads a bare [ as a list)')
    print(f"      Worker setting: GITHUB_REPO=<owner>/<repo>, then deploy.")


if __name__ == "__main__":
    main()
