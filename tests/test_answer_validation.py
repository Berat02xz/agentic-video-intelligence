import unittest

from postprocess.answer_validation import premise_issue, validation_failure


class AnswerValidationTests(unittest.TestCase):
    class Evidence:
        def __init__(self, scenes):
            self.by_id = {scene["scene_id"]: scene for scene in scenes}
            self.scenes = scenes

    def test_premise_requires_two_overlapping_stems(self):
        evidence = self.Evidence([
            {
                "scene_id": "scene_0001",
                "analysis": {"visual_summary": "Hands on a steering wheel", "objects": [], "subjects": [], "visible_actions": ["holding"], "character_actions": []},
                "dialogue": [],
            },
            {
                "scene_id": "scene_0002",
                "analysis": {"visual_summary": "A parked car in the street", "objects": [], "subjects": [], "visible_actions": [], "character_actions": []},
                "dialogue": [],
            },
        ])
        evidence.scenes = list(evidence.by_id.values())
        weak = {"kind": "answer", "text": "A car at scene_0001", "scene_ids": ["scene_0001"], "found": True}
        issue = premise_issue(weak, "Where is the car and steering wheel?", evidence)
        self.assertIsNotNone(issue)
        good = {"kind": "answer", "text": "Steering wheel scene_0001", "scene_ids": ["scene_0001"], "found": True}
        self.assertIsNone(premise_issue(good, "Where is the steering wheel shown?", evidence))

    def test_not_found_allows_empty_citations(self):
        evidence = self.Evidence([])
        payload = {"kind": "answer", "text": "No evidence of driving.", "scene_ids": [], "found": False}
        self.assertIsNone(validation_failure(payload, "When does Neo drive a car?", evidence, set()))


if __name__ == "__main__":
    unittest.main()