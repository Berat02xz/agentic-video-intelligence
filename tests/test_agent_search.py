"""Offline checks for evidence boundaries, MCP, and the paid request loop."""

import json
import threading
import unittest
from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

from postprocess.agent_search import search
from postprocess.retrieval import VideoEvidence
from postprocess.serve import ViewerHandler
from postprocess.search_history import SearchMetrics, request_history


def response(output, usage=None):
    payload = usage or {"input_tokens": 10, "output_tokens": 5}
    return SimpleNamespace(model_dump=lambda **_: {"status": "completed", "output": output, "usage": payload})


def call(name="get_video_scenes", arguments=None):
    return {"type": "function_call", "name": name, "call_id": "call_1", "arguments": json.dumps(arguments or {"offset": 0, "limit": 10})}


def answer(kind="scenes", ids=None, text="Room matches.", found=True, premise_supported=None):
    supported = found if premise_supported is None else premise_supported
    return {"type": "message", "content": [{"type": "output_text", "text": json.dumps({
        "kind": kind, "text": text, "scene_ids": ids or [], "found": found, "premise_supported": supported,
    })}]}


class AgentSearchTests(unittest.TestCase):
    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.root = Path(self.temporary.name).resolve()
        self.folder = self.root / "video"
        (self.folder / "analysis").mkdir(parents=True)
        (self.folder / "source.mp4").write_bytes(b"video")
        (self.folder / "manifest.json").write_text(json.dumps({"source_path": "source.mp4", "metadata": {"duration": 30}}))
        raw, frames = [], []
        for i, setting in enumerate(["Kitchen", "Desert", "Kitchen"]):
            scene_id = f"scene_{i + 1:04d}"
            raw.append({"scene_id": scene_id, "start_time": i * 10, "end_time": i * 10 + 10})
            frames.append({"status": "completed", "source": {"scene_id": scene_id}, "analysis": {"visual_summary": f"In a {setting}", "setting": setting, "characters": []}})
        (self.folder / "scenes.json").write_text(json.dumps({"scenes": raw}))
        (self.folder / "analysis/scenes_analysis.json").write_text(json.dumps({"frames": frames}))

    def tearDown(self):
        self.temporary.cleanup()

    def test_search_paginates_and_context_stays_in_selected_video(self):
        evidence = VideoEvidence(self.folder)
        first = evidence.call("search_video_segments", {"query": "kitchen", "offset": 0, "limit": 1})
        self.assertEqual((first["total"], first["next_offset"]), (2, 1))
        self.assertEqual(first["scenes"][0]["scene_id"], "scene_0001")
        self.assertEqual(evidence.call("get_segment_context", {"scene_id": "scene_0003", "neighbors": 1})["scenes"][0]["scene_id"], "scene_0002")
        after_only = evidence.call("get_segment_context", {"scene_id": "scene_0001", "neighbors": 2, "direction": "after"})
        self.assertEqual([scene["scene_id"] for scene in after_only["scenes"]], ["scene_0001", "scene_0002", "scene_0003"])
        before_only = evidence.call("get_segment_context", {"scene_id": "scene_0003", "neighbors": 2, "direction": "before"})
        self.assertEqual([scene["scene_id"] for scene in before_only["scenes"]], ["scene_0001", "scene_0002", "scene_0003"])
        with self.assertRaises(ValueError):
            evidence.call("get_segment_context", {"scene_id": "../../.env", "neighbors": 1})
        with self.assertRaises(ValueError):
            evidence.call("get_video_scenes", {"offset": -1, "limit": 10})

    def test_bridge_replays_tool_items_and_validates_selected_ids(self):
        client = Mock()
        client.responses.create.side_effect = [response([call()]), response([answer(ids=["scene_0003", "scene_0001", "scene_0001"])])]
        events = []
        result = search(self.folder, "this room", "scene_0001", 2, client=client, on_event=events.append)
        self.assertEqual([e["phase"] for e in events], ["preparing", "waiting", "tool", "tool_result", "waiting", "validating"])
        self.assertEqual(events[3]["scene_count"], 3)
        self.assertEqual(events[2]["tool"], "get_video_scenes")
        self.assertEqual(result["scene_ids"], ["scene_0001", "scene_0003"])
        self.assertEqual(result["diagnostics"]["usage"]["requests"], 2)
        sent = client.responses.create.call_args.kwargs
        self.assertEqual(sent["reasoning"], {"effort": "none"})
        self.assertFalse(sent["store"])
        self.assertTrue(any(i.get("type") == "function_call_output" for i in sent["input"]))

    def test_all_scene_tools_enforce_field_allowlist_and_dialogue_opt_in(self):
        path = self.folder / "analysis/scenes_analysis.json"
        frames = json.loads(path.read_text())["frames"]
        frames[0]["analysis"].update({
            "objects": ["teapot"], "subjects": ["person"], "visible_actions": ["pouring"],
            "characters": [{"character_id": "identitysecret", "face_id": "facesecret", "appearance": "appearanceonly",
                            "actions": ["stirring"]}],
            "limitations": ["limitationonly"], "visible_text": ["signonly"], "dialogue_summary": "summaryonly",
        })
        frames[0]["source"]["dialogue_context"] = [{"start_time": 1, "end_time": 2, "text": "speechonly", "speaker": "speakersecret"}]
        path.write_text(json.dumps({"frames": frames}))
        evidence = VideoEvidence(self.folder)
        allowed = {"scene_id", "start_time", "end_time", "has_visual_evidence", "has_dialogue_evidence",
                   "visual_summary", "setting", "objects", "subjects", "visible_actions", "visible_text", "character_actions"}
        for name, arguments in [
            ("get_video_scenes", {"offset": 0, "limit": 1}),
            ("search_video_segments", {"query": "teapot", "offset": 0, "limit": 1}),
            ("get_segment_context", {"scene_id": "scene_0001", "neighbors": 0}),
        ]:
            with self.subTest(tool=name):
                scene = evidence.call(name, arguments)["scenes"][0]
                self.assertEqual(set(scene), allowed)
                self.assertEqual(scene["character_actions"], ["stirring"])
                self.assertTrue(scene["has_dialogue_evidence"])
                spoken = evidence.call(name, arguments | {"include_dialogue": True})["scenes"][0]
                self.assertEqual(spoken["dialogue"], [{"start_time": 1, "end_time": 2, "text": "speechonly"}])
                self.assertEqual(set(spoken), allowed | {"dialogue"})
                self.assertEqual(scene["visible_text"], ["signonly"])
        for word in ["identitysecret", "facesecret", "appearanceonly", "limitationonly", "summaryonly"]:
            self.assertEqual(evidence.call("search_video_segments", {"query": word, "offset": 0, "limit": 10})["total"], 0)
        self.assertEqual(evidence.call("search_video_segments", {"query": "signonly", "offset": 0, "limit": 10})["total"], 1)
        speech_hits = evidence.call("search_video_segments", {"query": "speechonly", "offset": 0, "limit": 10})
        self.assertEqual(speech_hits["total"], 1)
        self.assertIn("dialogue", speech_hits["scenes"][0])
        self.assertEqual(evidence.call("search_video_segments", {"query": "speechonly", "offset": 0, "limit": 10, "include_dialogue": True})["total"], 1)
        for word in ["teapot", "person", "pouring", "stirring"]:
            self.assertEqual(evidence.call("search_video_segments", {"query": word, "offset": 0, "limit": 10})["total"], 1)
        with self.assertRaisesRegex(ValueError, "dialogue option"):
            evidence.call("get_video_scenes", {"offset": 0, "limit": 1, "include_dialogue": "true"})

    def test_bridge_sends_only_projected_evidence_to_model(self):
        client = Mock()
        client.responses.create.side_effect = [response([call()]), response([answer(ids=["scene_0001"])])]
        search(self.folder, "room", None, 0, client=client)
        sent = client.responses.create.call_args.kwargs
        payload = json.loads(next(item["output"] for item in sent["input"] if item.get("type") == "function_call_output"))
        scene = payload["scenes"][0]
        self.assertIn("visual_summary", scene)
        self.assertNotIn("characters", scene)
        self.assertNotIn("dialogue", scene)
        for tool in sent["tools"]:
            if "include_dialogue" in tool["parameters"]["properties"]:
                self.assertEqual(tool["parameters"]["properties"]["include_dialogue"]["type"], "boolean")
                self.assertIn("include_dialogue", tool["parameters"]["required"])

    def test_top_ten_and_measurements_across_repeated_reads(self):
        raw = [{"scene_id": f"scene_{i:04d}", "start_time": i, "end_time": i + 1} for i in range(1, 13)]
        (self.folder / "scenes.json").write_text(json.dumps({"scenes": raw}))
        metrics, client = SearchMetrics("all rooms"), Mock()
        client.responses.create.side_effect = [response([call()]), response([call()]),
            response([call(arguments={"offset": 10, "limit": 10})]),
            response([answer(ids=[s["scene_id"] for s in reversed(raw)])])]
        result = search(self.folder, "all rooms", None, 0, client=client, metrics=metrics)
        self.assertEqual(result["scene_ids"], [s["scene_id"] for s in raw[2:]])
        metrics.save(self.folder, "completed", result)
        row = request_history(self.folder)["requests"][0]
        self.assertEqual((row["tool_calls"], row["scenes_read"], row["scenes_returned"]), (3, 12, 10))
        self.assertEqual([step["scenes_read"] for step in row["tools"]], [10, 10, 2])
        self.assertEqual(len(row["model_calls"]), 4)
        self.assertAlmostEqual(row["estimated_cost_usd"], .000014)
        with self.assertRaises(ValueError):
            VideoEvidence(self.folder).call("get_video_scenes", {"offset": 0, "limit": 11})

    def test_rejects_invalid_json_after_validation_retry(self):
        client = Mock()
        client.responses.create.side_effect = [
            response([call(arguments={"offset": 0, "limit": 1})]),
            response([{"type": "message", "content": [{"type": "output_text", "text": "not-json"}]}]),
            response([{"type": "message", "content": [{"type": "output_text", "text": "still bad"}]}]),
        ]
        with self.assertRaisesRegex(ValueError, "unavailable evidence"):
            search(self.folder, "question", "scene_0001", 0, client=client)

    def test_strips_unseen_scene_ids_after_failed_validation_retry(self):
        client = Mock()
        bad = answer(ids=["scene_0001", "scene_9999"], text="Kitchen scene_0001 and scene_9999")
        client.responses.create.side_effect = [
            response([call(arguments={"offset": 0, "limit": 1})]),
            response([bad]),
            response([bad]),
        ]
        result = search(self.folder, "kitchen", "scene_0001", 0, client=client)
        self.assertEqual(result["scene_ids"], ["scene_0001"])

    def test_final_two_rounds_use_tool_choice_none(self):
        choices = []

        def provider(*_, **kwargs):
            choices.append(kwargs.get("tool_choice"))
            if len(choices) < 8:
                return response([call()])
            return response([answer(ids=["scene_0001"], text="scene_0001")])

        client = Mock()
        client.responses.create.side_effect = provider
        search(self.folder, "kitchen", None, 0, client=client)
        self.assertEqual(choices[0], "required")
        self.assertEqual(choices[5], "auto")
        self.assertEqual(choices[6], "none")
        self.assertEqual(choices[7], "none")
        self.assertEqual(len(choices), 8)

    def test_grounding_retry_recovers_before_failing(self):
        client = Mock()
        client.responses.create.side_effect = [
            response([call(arguments={"offset": 0, "limit": 1})]),
            response([answer(ids=["scene_9999"], text="See scene_9999")]),
            response([answer(ids=["scene_0001"], text="Kitchen scene_0001")]),
        ]
        result = search(self.folder, "this room", "scene_0001", 0, client=client)
        self.assertEqual(result["scene_ids"], ["scene_0001"])
        self.assertEqual(client.responses.create.call_count, 3)

    def test_not_found_answers_skip_scene_citations(self):
        client = Mock()
        client.responses.create.side_effect = [
            response([call(arguments={"offset": 0, "limit": 3})]),
            response([answer("answer", ids=[], text="No saved evidence shows Neo driving a car.", found=False, premise_supported=False)]),
            response([call(arguments={"query": "car driving", "offset": 0, "limit": 10, "include_dialogue": True})]),
            response([answer("answer", ids=[], text="No saved evidence shows Neo driving a car.", found=False, premise_supported=False)]),
        ]
        result = search(self.folder, "When does Neo drive a car?", None, 0, client=client)
        self.assertFalse(result["found"])
        self.assertEqual(result["scene_ids"], [])
        self.assertEqual(client.responses.create.call_count, 4)

    def test_refusal_nudge_requests_broader_pass_before_accepting_not_found(self):
        client = Mock()
        client.responses.create.side_effect = [
            response([call(arguments={"offset": 0, "limit": 3})]),
            response([answer("answer", ids=[], text="Nothing found.", found=False, premise_supported=False)]),
            response([call(arguments={"query": "spoon", "offset": 0, "limit": 10, "include_dialogue": True})]),
            response([answer(ids=["scene_0001"], text="Kitchen scene_0001")]),
        ]
        events = []
        result = search(self.folder, "Where is the spoon?", None, 0, client=client, on_event=events.append)
        self.assertTrue(result["found"])
        self.assertIn("Second pass before refusing", [e["label"] for e in events])
        nudge_payloads = [
            json.loads(item["content"])
            for call in client.responses.create.call_args_list
            for item in call.kwargs["input"]
            if item.get("role") == "user" and isinstance(item.get("content"), str) and item["content"].startswith("{")
        ]
        self.assertTrue(any("broader retrieval pass" in p.get("check", "") for p in nudge_payloads))

    def test_search_dialogue_finds_transcript_only_matches(self):
        path = self.folder / "analysis/scenes_analysis.json"
        frames = json.loads(path.read_text())["frames"]
        frames[0]["source"]["dialogue_context"] = [{"start_time": 1, "end_time": 2, "text": "There is no spoon"}]
        frames[0]["analysis"]["visual_summary"] = "Empty tabletop"
        path.write_text(json.dumps({"frames": frames}))
        evidence = VideoEvidence(self.folder)
        self.assertEqual(evidence.call("search_dialogue", {"query": "no spoon", "offset": 0, "limit": 1})["total"], 1)
        visual = evidence.call("search_video_segments", {"query": "spoon", "offset": 0, "limit": 10})
        self.assertEqual(visual["total"], 1)
        self.assertIn("dialogue", visual["scenes"][0])

    def test_weak_visual_match_merges_dialogue_for_partial_query(self):
        path = self.folder / "analysis/scenes_analysis.json"
        frames = json.loads(path.read_text())["frames"]
        frames[0]["analysis"].update({"visual_summary": "A bright red door", "setting": "Hallway", "objects": ["door"], "subjects": [], "visible_actions": []})
        frames[0]["source"]["dialogue_context"] = []
        frames[1]["analysis"].update({"visual_summary": "A plain office", "setting": "Office", "objects": [], "subjects": [], "visible_actions": []})
        frames[1]["source"]["dialogue_context"] = [{"start_time": 20, "end_time": 22, "text": "You take the red pill or the blue pill"}]
        frames[1]["source"]["scene_id"] = "scene_0002"
        path.write_text(json.dumps({"frames": frames}))
        evidence = VideoEvidence(self.folder)
        result = evidence.call("search_video_segments", {"query": "red pill", "offset": 0, "limit": 10})
        ids = [scene["scene_id"] for scene in result["scenes"]]
        self.assertIn("scene_0002", ids)
        self.assertIn("dialogue", result["scenes"][ids.index("scene_0002")])

    def test_time_window_filters_search_and_browse(self):
        raw = [{"scene_id": f"scene_{i:04d}", "start_time": i * 100, "end_time": i * 100 + 10} for i in range(3)]
        frames = [{"status": "completed", "source": {"scene_id": s["scene_id"]},
                   "analysis": {"visual_summary": f"Beat {i}", "setting": "Room", "characters": []}} for i, s in enumerate(raw)]
        (self.folder / "scenes.json").write_text(json.dumps({"scenes": raw}))
        (self.folder / "analysis/scenes_analysis.json").write_text(json.dumps({"frames": frames}))
        evidence = VideoEvidence(self.folder)
        windowed = evidence.call("search_video_segments", {"query": "beat", "offset": 0, "limit": 10, "time_min_seconds": 100, "time_max_seconds": 199})
        self.assertEqual([scene["scene_id"] for scene in windowed["scenes"]], ["scene_0001"])
        browse = evidence.call("get_video_scenes", {"offset": 0, "limit": 10, "time_min_seconds": 0, "time_max_seconds": 99})
        self.assertEqual([scene["scene_id"] for scene in browse["scenes"]], ["scene_0000"])

    def test_evidence_budgets_can_be_adjusted_independently(self):
        client = Mock()
        with patch.dict("os.environ", {"OPENAI_SEARCH_MAX_TOOL_CHARS": "1", "OPENAI_SEARCH_MAX_EVIDENCE_CHARS": "100000"}):
            client.responses.create.return_value = response([call()])
            with self.assertRaisesRegex(ValueError, "per-result search budget"):
                search(self.folder, "room", None, 0, client=client)
        with patch.dict("os.environ", {"OPENAI_SEARCH_MAX_TOOL_CHARS": "100000", "OPENAI_SEARCH_MAX_EVIDENCE_CHARS": "1"}):
            with self.assertRaisesRegex(ValueError, "total search budget"):
                search(self.folder, "room", None, 0, client=client)
        with patch.dict("os.environ", {"OPENAI_SEARCH_MAX_TOOL_CHARS": "100000", "OPENAI_SEARCH_MAX_EVIDENCE_CHARS": "200000"}):
            client.responses.create.side_effect = [response([call()]), response([answer(ids=["scene_0001"])])]
            self.assertEqual(search(self.folder, "room", None, 0, client=client)["scene_ids"], ["scene_0001"])
        for invalid in ("0", "-1", "many"):
            with patch.dict("os.environ", {"OPENAI_SEARCH_MAX_TOOL_CHARS": invalid}):
                with self.assertRaisesRegex(ValueError, "positive integer"):
                    search(self.folder, "room", None, 0, client=Mock())

    def test_sdk_tool_call_aliases_survive_replay(self):
        from openai.types.responses import Response
        first = Response.model_construct(id="response_test", status="completed", output=[
            {**call(), "async": False}], usage=None)
        # Validate a real SDK item so async_ is serialized under its API name.
        from openai.types.responses.response_function_tool_call import ResponseFunctionToolCall
        first.output = [ResponseFunctionToolCall(**{**call(), "async": False})]
        client = Mock()
        client.responses.create.side_effect = [first, response([answer(ids=["scene_0001"])])]
        search(self.folder, "room", None, 0, client=client)
        replay = client.responses.create.call_args.kwargs["input"]
        tool = next(i for i in replay if i.get("type") == "function_call")
        self.assertIn("async", tool)
        self.assertNotIn("async_", tool)

    def test_duration_answer_and_missing_visual_evidence(self):
        (self.folder / "analysis/scenes_analysis.json").unlink()
        self.assertEqual(VideoEvidence(self.folder).overview()["analyzed_scenes"], 0)
        client = Mock()
        client.responses.create.side_effect = [response([dict(call("list_videos"), arguments="{}")]), response([answer("answer", text="The video ends at 00:30.")])]
        self.assertEqual(search(self.folder, "when does it end", None, 0, client=client)["kind"], "answer")

    def test_tool_budget_and_incomplete_responses_stop(self):
        client = Mock()
        client.responses.create.return_value = response([call()])
        with self.assertRaisesRegex(ValueError, "step limit"):
            search(self.folder, "question", None, 0, client=client)
        client.responses.create.return_value = SimpleNamespace(model_dump=lambda **_: {"status": "incomplete", "output": []})
        with self.assertRaisesRegex(ValueError, "could not complete"):
            search(self.folder, "question", None, 0, client=client)

    def test_keyword_search_ignores_field_names_and_uses_word_boundaries(self):
        path = self.folder / "analysis/scenes_analysis.json"
        frames = json.loads(path.read_text())["frames"]
        frames[0]["analysis"].update({
            "visual_summary": "A woman walks through the kitchen",
            "setting": "Kitchen",
            "objects": ["teapot"],
            "subjects": ["woman"],
            "visible_actions": ["walking"],
        })
        frames[1]["analysis"].update({
            "visual_summary": "A man sits at a desk",
            "setting": "Office",
            "objects": [],
            "subjects": ["man"],
            "visible_actions": ["sitting"],
        })
        frames[2]["analysis"].update({
            "visual_summary": "An empty hallway",
            "setting": "Hallway",
            "objects": [],
            "subjects": [],
            "visible_actions": [],
        })
        path.write_text(json.dumps({"frames": frames}))
        evidence = VideoEvidence(self.folder)
        for generic in ("setting", "object", "action"):
            self.assertEqual(evidence.call("search_video_segments", {"query": generic, "offset": 0, "limit": 10})["total"], 0,
                             f"field name {generic!r} should not match every scene")
        self.assertEqual(evidence.call("search_video_segments", {"query": "man", "offset": 0, "limit": 10})["total"], 1)
        self.assertEqual(evidence.call("search_video_segments", {"query": "man", "offset": 0, "limit": 10})["scenes"][0]["scene_id"], "scene_0002")
        self.assertEqual(evidence.call("search_video_segments", {"query": "woman", "offset": 0, "limit": 10})["total"], 1)
        self.assertEqual(evidence.call("search_video_segments", {"query": "woman", "offset": 0, "limit": 10})["scenes"][0]["scene_id"], "scene_0001")

    def test_keyword_search_links_silent_e_and_plural_forms(self):
        path = self.folder / "analysis/scenes_analysis.json"
        frames = json.loads(path.read_text())["frames"]
        frames[0]["analysis"].update({
            "visual_summary": "People dodge incoming objects",
            "setting": "Street",
            "objects": ["debris"],
            "subjects": ["people"],
            "visible_actions": ["dodging"],
        })
        frames[1]["analysis"].update({
            "visual_summary": "Suburban houses line the road",
            "setting": "Suburb",
            "objects": [],
            "subjects": [],
            "visible_actions": [],
        })
        frames[2]["analysis"].update({
            "visual_summary": "An empty hallway",
            "setting": "Hallway",
            "objects": [],
            "subjects": [],
            "visible_actions": [],
        })
        path.write_text(json.dumps({"frames": frames}))
        evidence = VideoEvidence(self.folder)
        queries = {
            "dodging": "scene_0001",
            "dodges": "scene_0001",
            "dodged": "scene_0001",
            "dodge": "scene_0001",
            "house": "scene_0002",
            "houses": "scene_0002",
        }
        for query, scene_id in queries.items():
            with self.subTest(query=query):
                hits = evidence.call("search_video_segments", {"query": query, "offset": 0, "limit": 10})
                self.assertEqual(hits["total"], 1)
                self.assertEqual(hits["scenes"][0]["scene_id"], scene_id)

    def test_canonical_stems_keep_precision_and_doubled_consonants(self):
        raw, frames = [], []
        samples = [
            ("scene_0001", "People dodge incoming debris"),
            ("scene_0002", "Suburban houses line the road"),
            ("scene_0003", "Athletes run laps"),
            ("scene_0004", "Students sit quietly"),
            ("scene_0005", "Drivers care for the vehicle"),
            ("scene_0006", "Crowds hate the delay"),
            ("scene_0007", "A cartoon doge appears"),
        ]
        for index, (scene_id, summary) in enumerate(samples):
            raw.append({"scene_id": scene_id, "start_time": index, "end_time": index + 1})
            frames.append({"status": "completed", "source": {"scene_id": scene_id},
                           "analysis": {"visual_summary": summary, "setting": "Room", "characters": []}})
        (self.folder / "scenes.json").write_text(json.dumps({"scenes": raw}))
        (self.folder / "analysis/scenes_analysis.json").write_text(json.dumps({"frames": frames}))
        evidence = VideoEvidence(self.folder)
        matches = {
            "dodge": "scene_0001", "dodging": "scene_0001", "dodges": "scene_0001", "dodged": "scene_0001",
            "house": "scene_0002", "houses": "scene_0002",
            "run": "scene_0003", "running": "scene_0003",
            "sit": "scene_0004", "sitting": "scene_0004",
        }
        for query, scene_id in matches.items():
            with self.subTest(query=query):
                hits = evidence.call("search_video_segments", {"query": query, "offset": 0, "limit": 10})
                self.assertEqual([scene["scene_id"] for scene in hits["scenes"]], [scene_id])
        for query in ("car", "hat", "dog", "setting", "object", "action", "man"):
            with self.subTest(query=query):
                self.assertEqual(evidence.call("search_video_segments", {"query": query, "offset": 0, "limit": 10})["total"], 0)

    def test_search_filters_filler_words_and_prefers_rare_terms(self):
        path = self.folder / "analysis/scenes_analysis.json"
        frames = json.loads(path.read_text())["frames"]
        frames[0]["analysis"]["visual_summary"] = "People talk during the time in this scene."
        frames[1]["analysis"]["visual_summary"] = "Another quiet time in the hallway."
        frames[2]["analysis"]["visual_summary"] = "Neo dodges bullets on the rooftop."
        path.write_text(json.dumps({"frames": frames}))
        result = VideoEvidence(self.folder).call("search_video_segments", {"query": "bullet dodging scene", "offset": 0, "limit": 10})
        self.assertEqual([s["scene_id"] for s in result["scenes"]], ["scene_0003"])
        ctx = VideoEvidence(self.folder).call("get_segment_context", {"scene_id": "scene_0001", "neighbors": 6})
        self.assertEqual(len(ctx["scenes"]), 3)

    def test_http_stream_delivers_progress_before_completion(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(ViewerHandler, data_dir=self.root))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        release = threading.Event()
        def provider(*args, on_event=None, **kwargs):
            on_event({"phase": "waiting", "label": "Waiting for response", "seconds": 0})
            if not release.wait(3):
                raise ValueError("Test did not release the response")
            return {"kind": "answer", "text": "Done", "scene_ids": []}
        connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        try:
            with patch("postprocess.agent_search.search", side_effect=provider):
                connection.request("POST", "/api/videos/video/search", json.dumps({"question": "question"}),
                                   {"Content-Type": "application/json", "Accept": "application/x-ndjson"})
                result = connection.getresponse()
                self.assertEqual(result.status, 200)
                self.assertIn("application/x-ndjson", result.getheader("Content-Type"))
                first = json.loads(result.readline())
                self.assertEqual(first["type"], "activity")
                self.assertFalse(release.is_set())
                release.set()
                self.assertEqual(json.loads(result.readline())["type"], "result")
            connection.close()
            connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            with patch("postprocess.agent_search.search", side_effect=ValueError("Budget reached")):
                connection.request("POST", "/api/videos/video/search", json.dumps({"question": "question"}),
                                   {"Content-Type": "application/json", "Accept": "application/x-ndjson"})
                result = connection.getresponse()
                self.assertEqual(json.loads(result.readline()), {"type": "error", "data": {"error": "Budget reached"}})
        finally:
            release.set(); connection.close(); server.shutdown(); server.server_close(); thread.join()

    def test_http_mcp_and_search_validation_never_call_provider(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(ViewerHandler, data_dir=self.root))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        def post(suffix, payload, origin=None):
            connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            try:
                headers = {"Content-Type": "application/json"}
                if origin:
                    headers["Origin"] = origin
                connection.request("POST", f"/api/videos/video/{suffix}", json.dumps(payload), headers)
                result = connection.getresponse()
                return result.status, json.loads(result.read() or "null")
            finally:
                connection.close()
        try:
            code, body = post("mcp", {"jsonrpc": "2.0", "id": 1, "method": "initialize"})
            self.assertEqual((code, body["result"]["protocolVersion"]), (200, "2025-06-18"))
            self.assertEqual(post("mcp", {"jsonrpc": "2.0", "method": "notifications/initialized"})[0], 202)
            code, body = post("mcp", {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
            self.assertEqual(len(body["result"]["tools"]), 5)
            with patch("postprocess.agent_search.search") as provider:
                self.assertEqual(post("search", {"question": " "})[0], 400)
                self.assertEqual(post("search", {"question": "test", "playback_time": float("nan")})[0], 400)
                self.assertEqual(post("search", {"question": "test"}, "https://other.example")[0], 403)
                provider.assert_not_called()
                provider.return_value = {"kind": "answer", "text": "Ends at 00:30", "scene_ids": []}
                self.assertEqual(post("search", {"question": "when does it end"})[1]["text"], "Ends at 00:30")
                class RejectedKey(Exception):
                    status_code = 401
                provider.side_effect = RejectedKey("provider private error")
                code, body = post("search", {"question": "question"})
                self.assertEqual(code, 502)
                self.assertIn("rejected the API key", body["error"])
                self.assertNotIn("private", body["error"])
            connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
            try:
                connection.request("GET", "/api/videos/video/search-history?limit=1")
                result = connection.getresponse()
                history = json.loads(result.read())
                self.assertEqual(result.status, 200)
                self.assertEqual((history["total"], history["next_offset"]), (2, 1))
                self.assertEqual(history["requests"][0]["status"], "failed")
                connection.request("GET", "/api/videos/video/search-history?offset=-1")
                result = connection.getresponse()
                self.assertEqual(result.status, 400)
                result.read()
                connection.request("GET", "/api/videos/missing/search-history")
                result = connection.getresponse()
                self.assertEqual(result.status, 404)
                result.read()
            finally:
                connection.close()
        finally:
            server.shutdown(); server.server_close(); thread.join()


if __name__ == "__main__":
    unittest.main()
