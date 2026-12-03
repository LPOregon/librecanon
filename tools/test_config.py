#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
import os
import subprocess
import sys
import tempfile
import traceback
import unittest

import yaml

import check_seed
import build_snapshot_local


class FrontMatterTests(unittest.TestCase):
    def test_bylaws2md_front_matter_is_valid_yaml(self):
        title = 'Bylaws: "Draft" – 2026'
        source = "https://example.org/a?b: c"
        adopted = "2025-10-15"  # a bare date would load as a datetime.date; the quotes keep it a string
        with tempfile.TemporaryDirectory() as directory:
            raw = os.path.join(directory, "raw.txt")
            with open(raw, "w", encoding="utf-8") as f:
                f.write("ARTICLE I\n")
            out = subprocess.run(
                [sys.executable, os.path.join(os.path.dirname(__file__), "bylaws2md.py"), raw, "--title", title, "--source", source, "--adopted", adopted],
                capture_output=True, text=True, check=True, encoding="utf-8",
            ).stdout
        meta = yaml.safe_load(out.removeprefix("---\n").split("\n---\n")[0])
        self.assertEqual(meta, {"title": title, "source": source, "adopted": adopted})


class ConfigVersionTests(unittest.TestCase):
    def test_v2_decision_values(self):
        for value in (True, False):
            check_seed.validate_set_config_version({"v": 2, "statuses": [{"decided": value}]}, "config.yml")
        for value in (None, "true", 1):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "decided"):
                check_seed.validate_set_config_version({"v": 2, "statuses": [{"decided": value}]}, "config.yml")

    def test_local_builder_rejects_a_config_that_is_not_the_current_version(self):
        for config in ("v: 1\n", "id: x\n"):
            with self.subTest(config=config), tempfile.TemporaryDirectory() as directory:
                with open(os.path.join(directory, "config.yml"), "w") as f:
                    f.write(config)
                seed = os.path.join(directory, "seed.yml")
                with open(seed, "w") as f:
                    f.write("proposals: []\n")
                with self.assertRaisesRegex(ValueError, "invalid version|v must be"):
                    build_snapshot_local.build_set(seed, directory)

    def test_a_refused_config_publishes_no_snapshot(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, "config.yml"), "w") as f:
                f.write("v: 1\n")
            seed = os.path.join(directory, "seed.yml")
            with open(seed, "w") as f:
                f.write("proposals: []\n")
            output = os.path.join(directory, "snapshot.json")
            result = subprocess.run([sys.executable, build_snapshot_local.__file__, os.path.join(root, "seed/birthday-party-2027.yml"), os.path.join(root, "texts/birthday-party"), seed, directory, "--out", output], capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("v must be", result.stderr)
            self.assertFalse(os.path.exists(output))

    def test_versions_and_disclosure(self):
        check_seed.validate_set_config_version({"v": 2}, "texts/test/config.yml")
        for config in ({}, {"v": 1}):
            with self.assertRaises(ValueError):
                check_seed.validate_set_config_version(config, "texts/test/config.yml")
        for value in (0, -1, 1.5, "secret-value", None, True, {"secret": "secret-value"}):
            with self.subTest(value=value), self.assertRaises(ValueError) as error:
                check_seed.validate_set_config_version({"v": value}, "texts/test/config.yml")
            self.assertIn("texts/test/config.yml", str(error.exception))
            self.assertNotIn("secret-value", str(error.exception))
        for config in (None, [], "secret-value"):
            with self.assertRaises(ValueError):
                check_seed.validate_set_config_version(config, "texts/test/config.yml")
        with self.assertRaisesRegex(ValueError, r"config.yml v3.*v2.*upgrade"):
            check_seed.validate_set_config_version({"v": 3}, "texts/test/config.yml")

    def test_malformed_yaml_hides_source_in_traceback(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "config.yml")
            with open(path, "w") as f:
                f.write("v: [secret-marker\n")
            seed = os.path.join(directory, "seed.yml")
            with open(seed, "w") as f:
                f.write("proposals: []\n")
            for action in (lambda: check_seed.load_set(directory), lambda: build_snapshot_local.build_set(seed, directory)):
                try:
                    action()
                    self.fail("malformed config accepted")
                except Exception as error:
                    self.assertIsInstance(error, ValueError)
                    rendered = "".join(traceback.format_exception(error))
                    self.assertIn(path, rendered)
                    self.assertNotIn("secret-marker", rendered)

    def test_future_config_precedes_document_or_record_processing(self):
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, "config.yml"), "w") as f:
                f.write("v: 3\ndocuments:\n  - {id: doc, file: missing.md}\n")
            seed = os.path.join(directory, "seed.yml")
            with open(seed, "w") as f:
                f.write("proposals: []\n")
            for action in (lambda: check_seed.load_set(directory), lambda: build_snapshot_local.build_set(seed, directory)):
                with self.assertRaisesRegex(ValueError, r"config.yml v3.*v2.*upgrade"):
                    action()


if __name__ == "__main__":
    unittest.main()
