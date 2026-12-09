# /// script
# ///
"""The release guard refuses an archive that carries the fixture set's id or an operator id. Run: uv run tools/test_check_release.py"""
import base64
import hashlib
import io
import json
import tarfile
import tempfile
from pathlib import Path

import check_release


def make_feed(feed, headers=""):
    """A minimal valid feed for version v1: one site file, the Worker and the updater."""
    feed.mkdir()
    page = base64.b64encode(b"<p>hi</p>").decode()
    files = {"site-aa.b64": page, "worker.js": "w", "updater.js": "u"}
    for name, text in files.items():
        (feed / name).write_text(text)
    sha = lambda name: hashlib.sha256(files[name].encode()).hexdigest()
    release = {
        "v": 1,
        "version": "v1",
        "base": "base-aa",
        "steps": [{"id": "0001-a", "sql": ["SELECT 1"]}],
        "site": {"/index.html": {"hash": "aa", "file": "site-aa.b64","sha256": sha("site-aa.b64")}},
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


def run(setup, steps_in_package=("0001-a",), base="base-aa", worker='"v1" "base-aa" "0001-a"', listed=None):
    files = {name: "" for name in check_release.REQUIRED}
    files |= {"package.json": json.dumps({"engine": {"version": "v1", "base": base, "steps": steps_in_package}}), "worker/index.js": worker,
              "steps.json": '[{"id": "0001-a", "sql": ["SELECT 1"]}]', "dist/assets/app.js": '"v1"', "SETUP.md": setup}
    with tempfile.TemporaryDirectory() as d:
        archive = Path(d) / "r.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            for name, text in files.items():
                body = text.encode()
                info = tarfile.TarInfo(f"r/{name}")
                info.size = len(body)
                tar.addfile(info, io.BytesIO(body))
        make_feed(Path(d) / "feed")
        if listed:
            release = json.loads((Path(d) / "feed/release.json").read_text())
            (Path(d) / "feed/release.json").write_text(json.dumps(release | listed))
        return check_release.main(str(archive))


assert run("a clean release") == 0
assert run("a clean release", ["0002-b"]) == 1, "steps.json must match package.json"
assert run("a clean release", listed={"steps": []}) == 1, "steps.json must match the feed's list"
assert run("a clean release", listed={"steps": [{"id": "0001-a", "sql": ["SELECT 2"]}]}) == 1, "the SQL must match the feed's too"
assert run("a clean release", base="base-bb", worker='"v1" "base-bb" "0001-a"') == 1, "package.json's base must match the feed's"
assert run("a clean release", worker='"v1" "0001-a"') == 1, "the Worker must check for the base"
assert run("a clean release", worker='"v1" "base-aa"') == 1, "the Worker must check for every step"
for planted in ("#/birthday-party/p/1", "librecanon.cloudflareaccess"):
    assert run(planted) == 1, planted
print("ok release guard refuses planted ids")
test_feed_ok()
test_feed_tampered_file()
test_feed_extra_file()
test_feed_headers_differ()
test_feed_forbidden_text()
test_feed_malformed()
test_feed_file_not_named_after_hash()
print("ok feed check")
