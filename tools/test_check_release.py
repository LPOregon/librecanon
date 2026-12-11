# /// script
# ///
"""The release guard refuses a release folder that carries the fixture set's id or an operator id. Run: uv run tools/test_check_release.py"""
import base64
import hashlib
import json
import tempfile
from pathlib import Path

import check_release


STEPS = [{"id": "0001-a", "sql": ["SELECT 1"]}]
WORKER = '"v1" "base-aa" "0001-a"'


def make_feed(feed, headers="", worker="w", site_js="p"):
    """A minimal valid feed for version v1: one page, one script, the Worker and the updater."""
    feed.mkdir()
    page = base64.b64encode(b"<p>hi</p>").decode()
    script = base64.b64encode(site_js.encode()).decode()
    files = {"site-aa.b64": page, "site-bb.b64": script, "worker.js": worker, "updater.js": "u"}
    for name, text in files.items():
        (feed / name).write_text(text)
    sha = lambda name: hashlib.sha256(files[name].encode()).hexdigest()
    release = {
        "v": 1,
        "version": "v1",
        "base": "base-aa",
        "steps": STEPS,
        "site": {
            "/index.html": {"hash": "aa", "file": "site-aa.b64", "sha256": sha("site-aa.b64")},
            "/assets/app.js": {"hash": "bb", "file": "site-bb.b64", "sha256": sha("site-bb.b64")},
        },
        "app": {"file": "worker.js", "sha256": sha("worker.js"), "metadata": {"assets": {"config": {"_headers": headers}}}},
        "updater": {"file": "updater.js", "sha256": sha("updater.js")},
    }
    (feed / "release.json").write_text(json.dumps(release))


def feed_problems(change, headers="x"):
    with tempfile.TemporaryDirectory() as d:
        feed = Path(d) / "feed"
        make_feed(feed, "x")
        change(feed)
        return check_release.check_feed(feed, "v1", headers)


def test_feed_ok():
    assert feed_problems(lambda f: None) == []


def test_feed_tampered_file():
    problems = feed_problems(lambda f: (f / "worker.js").write_text("evil"))
    assert any("worker.js" in p for p in problems), problems


def test_feed_extra_file():
    problems = feed_problems(lambda f: (f / "stray.txt").write_text("x"))
    assert any("stray.txt" in p for p in problems), problems


def test_feed_headers_differ():
    problems = feed_problems(lambda f: None, headers="other")
    assert any("_headers" in p for p in problems), problems


def test_feed_forbidden_text():
    # the planted id is inside a site file, which is stored as base64: the check must decode it
    def plant(f):
        text = base64.b64encode(b"see #/birthday-party/p/1").decode()
        (f / "site-aa.b64").write_text(text)
        release = json.loads((f / "release.json").read_text())
        release["site"]["/index.html"]["sha256"] = hashlib.sha256(text.encode()).hexdigest()
        (f / "release.json").write_text(json.dumps(release))

    problems = feed_problems(plant)
    assert problems == ["feed/site-aa.b64 contains 'birthday-party'"], problems


def test_feed_malformed():
    problems = feed_problems(lambda f: (f / "release.json").write_text("{"))
    assert len(problems) == 1 and "malformed" in problems[0], problems


def test_feed_file_not_named_after_hash():
    def rename(f):
        release = json.loads((f / "release.json").read_text())
        release["site"]["/index.html"]["hash"] = "bb"
        (f / "release.json").write_text(json.dumps(release))

    problems = feed_problems(rename)
    assert any("named after its hash" in p for p in problems), problems


def run(text="a clean release", steps_in_package=("0001-a",), base="base-aa", worker=WORKER, listed=None, drop=(), extra=None, site_js='"v1"', updater="u", bin_name="setup.js"):
    """A release folder: npm/ and feed/, as release.mjs writes them, then changed as asked."""
    headers = check_release.HEADERS.read_text()
    files = {name: "" for name in check_release.NPM_FILES}
    files |= {
        "package.json": json.dumps({"name": "librecanon", "bin": {"librecanon": bin_name}, "engines": {"node": ">=26"}, "engine": {"version": "v1", "base": base, "steps": list(steps_in_package)}}),
        "steps.json": json.dumps(STEPS),
        "updater.js": updater,
        "README.md": text,
    }
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        (root / "npm").mkdir()
        for name, body in files.items():
            if name not in drop:
                (root / "npm" / name).write_text(body)
        for name, body in (extra or {}).items():
            (root / "npm" / name).write_text(body)
        make_feed(root / "feed", headers, worker=worker, site_js=site_js)
        if listed:
            release = json.loads((root / "feed/release.json").read_text())
            (root / "feed/release.json").write_text(json.dumps(release | listed))
        return check_release.main(str(root))


assert run() == 0
assert run(steps_in_package=["0002-b"]) == 1, "steps.json must match package.json"
assert run(listed={"steps": []}) == 1, "steps.json must match the feed's list"
assert run(listed={"steps": [{"id": "0001-a", "sql": ["SELECT 2"]}]}) == 1, "the SQL must match the feed's too"
assert run(base="base-bb", worker='"v1" "base-bb" "0001-a"') == 1, "package.json's base must match the feed's"
assert run(worker='"v1" "0001-a"') == 1, "the Worker must check for the base"
assert run(worker='"v1" "base-aa"') == 1, "the Worker must check for every step"
assert run(site_js='"v2"') == 1, "the site must be built as the package's version"
assert run(updater="other") == 1, "npm/updater.js must be the feed's updater"
assert run(drop=("setup.js",)) == 1, "the command must be there"
assert run(extra={"stray.txt": "x"}) == 1, "nothing else may ship"
assert run(bin_name="other.js") == 1, "package.json must name the command"
for planted in ("#/birthday-party/p/1", "librecanon.cloudflareaccess"):
    assert run(planted) == 1, planted
print("ok release guard refuses planted ids")
def test_feed_data_path():
    def plant(f):
        release = json.loads((f / "release.json").read_text())
        release["site"]["/data/snapshot.json"] = release["site"]["/index.html"]
        (f / "release.json").write_text(json.dumps(release))

    problems = feed_problems(plant)
    assert any("/data/" in p for p in problems), problems


test_feed_ok()
test_feed_tampered_file()
test_feed_extra_file()
test_feed_headers_differ()
test_feed_forbidden_text()
test_feed_malformed()
test_feed_file_not_named_after_hash()
test_feed_data_path()
print("ok feed check")
