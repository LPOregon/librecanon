import unittest

from bylaws2md import split_sentences


class SplitSentencesTest(unittest.TestCase):
    def test_initial_lowercase_marker_stays_with_its_sentence(self):
        self.assertEqual(
            split_sentences("a. Each delegate votes. The chair counts."),
            "a. Each delegate votes.\nThe chair counts.",
        )
