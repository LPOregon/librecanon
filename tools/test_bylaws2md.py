import unittest

from bylaws2md import ARTICLE, SECTION, split_sentences


class SplitSentencesTest(unittest.TestCase):
    def test_initial_lowercase_marker_stays_with_its_sentence(self):
        self.assertEqual(
            split_sentences("a. Each delegate votes. The chair counts."),
            "a. Each delegate votes.\nThe chair counts.",
        )


class HeadingTest(unittest.TestCase):
    def test_sentence_starting_with_article_or_section_is_not_a_heading(self):
        for line in ["Article XV of these bylaws governs dues.", "Article 5 applies here.", "Section 3 of this Article is void."]:
            self.assertFalse(ARTICLE.match(line) or SECTION.match(line), line)

    def test_headings_still_match(self):
        for line in ["ARTICLE IV", "Article IV – Officers", "Article 4. Officers", "Article IV: (Part)"]:
            self.assertTrue(ARTICLE.match(line), line)
        self.assertTrue(SECTION.match("Section 3."))
        self.assertTrue(SECTION.match("Section 2. Classes of Membership. There shall be."))


if __name__ == "__main__":
    unittest.main()
