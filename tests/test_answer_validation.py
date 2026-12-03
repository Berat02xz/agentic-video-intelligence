import unittest

from postprocess.answer_validation import premise_issue, validation_failure, ANSWER_KEYS


class AnswerValidationTests(unittest.TestCase):
    class Evidence:
        def __init__(self, scenes):
            self.by_id = {scene["scene_id"]: scene for scene in scenes}
            self.scenes = scenes

    def test_show_kitchen_passes_despite_show_elsewhere(self):
        evidence = self.Evidence([
            {
                "scene_id": "scene_0001",
                "analysis": {"visual_summary": "A bright kitchen with counters", "setting": "Kitchen", "objects": [], "subjects": [], "visible_actions": [], "character_actions": []},
                "dialogue": [],
            },
            {
                "scene_id": "scene_0002",
                "analysis": {"visual_summary": "A hallway", "setting": "Hallway", "objects": [], "subjects": [], "visible_actions": [], "character_actions": []},
                "dialogue": [{"start_time": 0, "end_time": 1, "text": "I'll show you something else"}],
            },
        ])
        answer = {"kind": "answer", "text": "Kitchen at scene_0001", "scene_ids": ["scene_0001"], "found": True, "premise_supported": True}
        self.assertIsNone(premise_issue(answer, "Show me the kitchen", evidence))

    def test_trap_neo_drives_car_flags_unrelated_scene(self):
        evidence = self.Evidence([
            {
                "scene_id": "scene_0001",
                "analysis": {"visual_summary": "Hands on a steering wheel", "objects": [], "subjects": [], "visible_actions": ["holding"], "character_actions": []},
                "dialogue": [],
            },
            {
                "scene_id": "scene_0002",
                "analysis": {"visual_summary": "A parked car in the street", "objects": [], "subjects": [], "visible_actions": [], "character_actions": []},
                "dialogue": [{"start_time": 0, "end_time": 2, "text": "he can drive the car"}],
            },
        ])
        weak = {"kind": "answer", "text": "Driving at scene_0001", "scene_ids": ["scene_0001"], "found": True, "premise_supported": True}
        self.assertIsNotNone(premise_issue(weak, "When does Neo drive a car?", evidence))

    def test_not_found_allows_empty_citations(self):
        evidence = self.Evidence([])
        payload = {"kind": "answer", "text": "No evidence of driving.", "scene_ids": [], "found": False, "premise_supported": False}
        self.assertIsNone(validation_failure(payload, "When does Neo drive a car?", evidence, set()))

    def test_mismatched_found_and_premise_supported_fails(self):
        payload = {"kind": "answer", "text": "Maybe.", "scene_ids": [], "found": False, "premise_supported": True}
        self.assertIn("premise_supported", validation_failure(payload, "question", self.Evidence([]), set()) or "")

    def test_validation_ignores_premise_for_character_names(self):
        evidence = self.Evidence([
            {
                "scene_id": "scene_0100",
                "analysis": {
                    "visual_summary": "Two figures sit at a restaurant table over a meal",
                    "setting": "Restaurant",
                    "objects": ["table"],
                    "subjects": ["people"],
                    "visible_actions": ["talking"],
                    "character_actions": [],
                },
                "dialogue": [{"start_time": 0, "end_time": 2, "text": "Get my body back in a power plant"}],
            },
            {
                "scene_id": "scene_0200",
                "analysis": {"visual_summary": "Cypher and an agent in a restaurant", "objects": [], "subjects": [], "visible_actions": [], "character_actions": []},
                "dialogue": [],
            },
        ])
        answer = {"kind": "answer", "text": "Restaurant deal scene_0100", "scene_ids": ["scene_0100"], "found": True, "premise_supported": True}
        self.assertIsNotNone(premise_issue(answer, "Where does Cypher meet Agent Smith?", evidence))
        self.assertIsNone(validation_failure(answer, "Where does Cypher meet Agent Smith?", evidence, {"scene_0100"}))


if __name__ == "__main__":
    unittest.main()