#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
import os
import subprocess
import sys
import tempfile
import unittest

import yaml

from bylaws2md import ARTICLE, SECTION, convert, split_sentences


class SplitSentencesTest(unittest.TestCase):
    def test_initial_lowercase_marker_stays_with_its_sentence(self):
        self.assertEqual(
            split_sentences("a. Each delegate votes. The chair counts."),
            "a. Each delegate votes.\nThe chair counts.",
        )


class FrontMatterTest(unittest.TestCase):
    def test_front_matter_is_valid_yaml(self):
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


class HeadingTest(unittest.TestCase):
    def test_sentence_starting_with_article_or_section_is_not_a_heading(self):
        for line in ["Article XV of these bylaws governs dues.", "Article 5 applies here.", "Section 3 of this Article is void."]:
            self.assertFalse(ARTICLE.match(line) or SECTION.match(line), line)

    def test_headings_still_match(self):
        for line in ["ARTICLE IV", "Article IV – Officers", "Article 4. Officers", "Article IV: (Part)"]:
            self.assertTrue(ARTICLE.match(line), line)
        self.assertTrue(SECTION.match("Section 3."))
        self.assertTrue(SECTION.match("Section 2. Classes of Membership. There shall be."))

    def test_a_section_line_alone_keeps_its_whole_title(self):
        title = "Late Payment Because of Illness or Loss of Work"
        out = convert(["ARTICLE III", "", f"Sec. 3. {title}", "", "A member may ask to pay late."], "T")
        self.assertIn(f"### Sec. 3. {title}\n\nA member may ask to pay late.\n", out)
        wrapped = convert(["ARTICLE III", "Sec. 2. The Executive Committee shall", "", "meet monthly."], "T")
        self.assertIn("### Sec. 2.\n", wrapped)
        self.assertNotIn("### Sec. 2. The", wrapped)

    def test_a_first_line_broken_after_a_joining_word_is_not_a_title(self):
        out = convert(["ARTICLE III", "Sec. 1. Members may appeal to the", "", "Judicial Committee within thirty days."], "T")
        self.assertIn("### Sec. 1.\n", out)
        self.assertNotIn("### Sec. 1. Members", out)


if __name__ == "__main__":
    unittest.main()
