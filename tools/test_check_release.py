# /// script
# ///
"""The release guard refuses an archive that carries the fixture set's id or an operator id. Run: uv run tools/test_check_release.py"""
import io
import tarfile
import tempfile
from pathlib import Path

import check_release


def run(setup):
    files = {name: "" for name in check_release.REQUIRED}
    files |= {"package.json": '{"engine": {"version": "v1"}}', "worker/index.js": '"v1"', "dist/assets/app.js": '"v1"', "SETUP.md": setup}
    with tempfile.TemporaryDirectory() as d:
        archive = Path(d) / "r.tar.gz"
        with tarfile.open(archive, "w:gz") as tar:
            for name, text in files.items():
                body = text.encode()
                info = tarfile.TarInfo(f"r/{name}")
                info.size = len(body)
                tar.addfile(info, io.BytesIO(body))
        return check_release.main(str(archive))


assert run("a clean release") == 0
for planted in ("#/birthday-party/p/1", "librecanon.cloudflareaccess"):
    assert run(planted) == 1, planted
print("ok release guard refuses planted ids")
