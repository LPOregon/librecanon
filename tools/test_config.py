import os
import tempfile
import traceback
import unittest

import check_seed
import build_snapshot_local


class ConfigVersionTests(unittest.TestCase):
    def test_versions_and_disclosure(self):
        for config in ({}, {"v": 1}):
            check_seed.validate_set_config_version(config, "texts/test/config.yml")
        for value in (0, -1, 1.5, "secret-value", None, True, {"secret": "secret-value"}):
            with self.subTest(value=value), self.assertRaises(ValueError) as error:
                check_seed.validate_set_config_version({"v": value}, "texts/test/config.yml")
            self.assertIn("texts/test/config.yml", str(error.exception))
            self.assertNotIn("secret-value", str(error.exception))
        for config in (None, [], "secret-value"):
            with self.assertRaises(ValueError):
                check_seed.validate_set_config_version(config, "texts/test/config.yml")
        with self.assertRaisesRegex(ValueError, r"config.yml v2.*v1.*upgrade"):
            check_seed.validate_set_config_version({"v": 2}, "texts/test/config.yml")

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
                f.write("v: 2\ndocuments:\n  - {id: doc, file: missing.md}\n")
            seed = os.path.join(directory, "seed.yml")
            with open(seed, "w") as f:
                f.write("proposals: []\n")
            for action in (lambda: check_seed.load_set(directory), lambda: build_snapshot_local.build_set(seed, directory)):
                with self.assertRaisesRegex(ValueError, r"config.yml v2.*v1.*upgrade"):
                    action()


if __name__ == "__main__":
    unittest.main()
