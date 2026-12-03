import unittest

from postprocess.question_temporal import has_temporal_cue, temporal_neighbor_direction


class QuestionTemporalTests(unittest.TestCase):
    def test_detects_common_temporal_phrases(self):
        for question in (
            "What happens right before the lobby shootout?",
            "What does Neo do after taking the pill?",
            "Show the scene earlier than the training",
            "What happens next in the hallway?",
        ):
            with self.subTest(question=question):
                self.assertTrue(has_temporal_cue(question))

    def test_non_temporal_questions(self):
        self.assertFalse(has_temporal_cue("Where is the kitchen scene?"))

    def test_neighbor_direction(self):
        self.assertEqual(temporal_neighbor_direction("What happens right before X?"), "before")
        self.assertEqual(temporal_neighbor_direction("What happens after X?"), "after")
        self.assertEqual(temporal_neighbor_direction("What happens before and after X?"), "both")


if __name__ == "__main__":
    unittest.main()