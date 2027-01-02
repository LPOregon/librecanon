#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["pyyaml"]
# ///
import os
import subprocess
import sys
import tempfile
import contextlib
import io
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

    def test_a_section_in_capitals_or_without_its_point(self):
        for sec in ("SEC.", "SEC", "Sec"):
            self.assertIn("### Sec. 1. Dues\n\nTen.\n", convert(["ARTICLE III", f"{sec} 1. Dues. Ten."], "T"))

    def test_an_article_number_in_words_and_a_section_with_a_colon_or_dash(self):
        out = convert(["ARTICLE TWENTY-ONE. DUES", "Section 1: Rates. Ten.", "Section 2 – Dates. May.", "Section 12-A Applies."], "T")
        self.assertIn("## Article TWENTY-ONE – DUES\n\n### Sec. 1. Rates\n\nTen.\n\n### Sec. 2. Dates\n\nMay.\n", out)
        self.assertNotIn("Sec. 12", out)
        self.assertNotIn("##", convert(["Article One of these bylaws applies."], "T").replace("# T", ""))

    def test_a_first_line_broken_after_a_joining_word_is_not_a_title(self):
        out = convert(["ARTICLE III", "Sec. 1. Members may appeal to the", "", "Judicial Committee within thirty days."], "T")
        self.assertIn("### Sec. 1.\n", out)
        self.assertNotIn("### Sec. 1. Members", out)


class DecimalTest(unittest.TestCase):
    def test_decimal_build_keeps_the_preamble_and_drops_the_title_line_once(self):
        source = ["House Rules", "", "We share this house.", "", "1.  Living Here", "", "1.1 Quiet Hours", "", "Be quiet at night.", "",
                  "2", "2. Money", "", "Sec. 1. Dues", "", "House Rules"]
        self.assertEqual(
            convert(source, "House Rules"),
            "# House Rules\n\nWe share this house.\n\n## 1. Living Here\n\n### 1.1 Quiet Hours\n\nBe quiet at night.\n\n"
            "## 2. Money\n\n### Sec. 1. Dues\n\nHouse Rules\n",
        )

    def test_a_title_line_after_a_cover_line_is_still_dropped(self):
        out = convert(["Adopted by all", "", "House Rules", "", "We share this house.", "", "1. Living Here"], "House Rules")
        self.assertEqual(out, "# House Rules\n\nAdopted by all\n\nWe share this house.\n\n## 1. Living Here\n")

    def test_a_numbered_list_after_a_colon_stays_a_list(self):
        out = convert(["1. Living Here", "", "Bring:", "", "1. Snacks", "", "2. Drinks", "", "2. Money"], "T")
        self.assertEqual([x for x in out.splitlines() if x.startswith("#")], ["# T", "## 1. Living Here", "## 2. Money"])
        self.assertIn("\n1. Snacks", out)

    def test_an_unpunctuated_list_does_not_become_headings(self):
        out = convert(["1. Living Here", "", "Please bring", "1. Snacks", "2. Drinks", "3. Ice"], "T")
        self.assertEqual([x for x in out.splitlines() if x.startswith("#")], ["# T", "## 1. Living Here"])

    def test_a_subsection_before_any_article_heading(self):
        out = convert(["1.1 Quiet Hours", "", "Be quiet.", "", "1.2 Guests"], "T")
        self.assertEqual(out, "# T\n\n### 1.1 Quiet Hours\n\nBe quiet.\n\n### 1.2 Guests\n")

    def test_a_list_in_a_source_with_only_section_headings_is_not_chapters(self):
        out = convert(["Section 1. Officers", "", "The officers are", "", "1. President", "", "2. Treasurer"], "T")
        self.assertNotIn("##", out)

    def test_the_title_line_is_dropped_in_capitals_too(self):
        self.assertEqual(convert(["HOUSE RULES", "", "1. Living Here"], "House Rules"), "# House Rules\n\n## 1. Living Here\n")

    def test_a_refused_number_is_reported(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            convert(["1. Living Here", "", "Be kind.", "", "3. Money"], "T")
        self.assertEqual(err.getvalue(), "kept as text, check that it is not a heading: 3. Money\n")

    def test_a_source_with_articles_converts_as_before(self):
        source = ["Cover", "", "ARTICLE I", "", "1. Something", "", "Text here.", "", "1.1 Other", "", "More."]
        self.assertEqual(convert(source, "T"), "# T\n\n## Article I\n\n1. Something Text here.\n\n1.1 Other More.\n")


if __name__ == "__main__":
    unittest.main()
