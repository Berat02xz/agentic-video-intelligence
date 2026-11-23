"""Offline tests: python -m unittest process.test_process -v.

Images and JSON files are real. Provider responses are mocked; no API key, paid
request, network access, or model download is needed to run this suite.
"""

import base64
import json
import tempfile
import threading
import time
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from filelock import FileLock
import httpx2
from openai import APIConnectionError, APIStatusError, OpenAI
from PIL import Image
from pydantic import ValidationError

from preprocessing.storage import file_hash, load_json, save_json

from process.analyze_frames import (
    analyze_frames, prepare_requests, publish_results, read_result, result_path, run_immediate, save_result,
)
from process.openai_client import (
    Settings, FLEX_TIMEOUT_SECONDS, api_error, create_client, create_response,
    create_response_resilient, estimate_cost, frame_concurrency, interpret_response,
    request_body, resource_unavailable, submit_batch, write_batch_files,
)
from process.schema import FrameAnalysis, response_format


def analysis_text(summary="A person stands in a desert.", dialogue=None):
    return {"visual_summary": summary, "setting": "Desert", "subjects": ["Person"],
            "characters": [],
            "objects": [], "visible_actions": ["Standing"], "visible_text": [],
            "dialogue_summary": dialogue, "limitations": []}


def response(identifier="resp_1", summary="A person stands in a desert.", dialogue=None):
    return {"id": identifier, "model": "gpt-6-luna", "status": "completed", "error": None,
            "output": [{"type": "message", "content": [
                {"type": "output_text", "text": json.dumps(analysis_text(summary, dialogue))},
            ]}], "usage": {"input_tokens": 800, "output_tokens": 250,
                            "input_tokens_details": {"cached_tokens": 0}}}


def batch(identifier="batch_1", status="in_progress", output=None, error=None):
    return SimpleNamespace(id=identifier, status=status, output_file_id=output,
                           error_file_id=error, metadata={}, created_at=9999999999,
                           request_counts={"total": 2, "completed": 0, "failed": 0})


def fake_client():
    client = MagicMock()
    client.with_options.return_value = client
    client.files.create.return_value = SimpleNamespace(id="file_input")
    client.batches.create.return_value = batch()
    client.batches.retrieve.return_value = batch()
    return client


class SchemaAndCostTests(unittest.TestCase):
    @staticmethod
    def character(face_id="face_01", character_id="character_001"):
        return {"face_id": face_id, "character_id": character_id, "appearance": "Dark coat",
                "facial_expression": "Furrowed brow", "apparent_emotion": "Appears tense",
                "actions": ["Looking to the left"]}

    def test_character_links_reject_invented_swapped_and_duplicate_ids(self):
        faces = [{"face_id": "face_01", "character_id": "character_001"},
                 {"face_id": "face_02", "character_id": None}]
        from process.schema import validate_character_links

        valid = FrameAnalysis.model_validate({**analysis_text(), "characters": [self.character()]})
        validate_character_links(valid, faces)
        invalid = [self.character("face_99"), self.character(character_id="character_002"),
                   self.character(None, "character_001"), self.character("face_02", "character_001")]
        for character in invalid:
            with self.subTest(character=character), self.assertRaises(ValueError):
                validate_character_links(FrameAnalysis.model_validate(
                    {**analysis_text(), "characters": [character]}), faces)
        with self.assertRaises(ValueError):
            validate_character_links(FrameAnalysis.model_validate(
                {**analysis_text(), "characters": [self.character(), self.character()]}), faces)

    def test_invented_interaction_and_excessive_actions_are_rejected(self):
        from process.schema import validate_character_links

        character = {**self.character(), "actions": ["Looking at character_999"]}
        with self.assertRaises(ValueError):
            validate_character_links(FrameAnalysis.model_validate(
                {**analysis_text(), "characters": [character]}),
                [{"face_id": "face_01", "character_id": "character_001"}])
        with self.assertRaises(ValidationError):
            FrameAnalysis.model_validate({**analysis_text(), "characters": [
                {**self.character(), "actions": ["Walking"] * 4}]})

    def test_unknown_person_can_have_null_identity_and_emotion(self):
        character = {**self.character(None, None), "facial_expression": None, "apparent_emotion": None}
        body = response()
        body["output"][0]["content"][0]["text"] = json.dumps({**analysis_text(), "characters": [character]})
        self.assertEqual(interpret_response(body, False)[0], "completed")

    def test_schema_requires_every_field_and_forbids_extra_keys(self):
        schema = response_format()
        self.assertTrue(schema["strict"])
        self.assertFalse(schema["schema"]["additionalProperties"])
        self.assertEqual(set(schema["schema"]["required"]), set(analysis_text()))
        with self.assertRaises(ValidationError):
            FrameAnalysis.model_validate({**analysis_text(), "invented_field": "value"})
        with self.assertRaises(ValidationError):
            FrameAnalysis.model_validate({"visual_summary": "Incomplete"})

    def test_complete_response_and_absent_dialogue(self):
        status, analysis, error = interpret_response(response(), False)
        self.assertEqual(status, "completed")
        self.assertIsNone(analysis["dialogue_summary"])
        self.assertIsNone(error)

    def test_refusal_incomplete_malformed_and_invented_dialogue(self):
        refused = {**response(), "output": [{"type": "message", "content": [{"type": "refusal"}]}]}
        malformed = {**response(), "output": []}
        cases = [(refused, "refused"), ({**response(), "status": "incomplete"}, "failed"),
                 (malformed, "failed"), (response(dialogue="Invented speech"), "failed")]
        for body, expected in cases:
            with self.subTest(expected=expected, body=body["output"]):
                self.assertEqual(interpret_response(body, False)[0], expected)

    def test_standard_batch_cached_and_reasoning_token_costs(self):
        usage = response()["usage"]
        self.assertAlmostEqual(estimate_cost(usage, "gpt-6-luna", "immediate"), 0.000205)
        self.assertAlmostEqual(estimate_cost(usage, "gpt-6-luna", "batch"), 0.0001025)
        self.assertAlmostEqual(estimate_cost(usage, "gpt-6-luna", "flex"), 0.0001025)
        # output_tokens already includes reasoning tokens; do not add them twice.
        cached = {"input_tokens": 1000, "output_tokens": 100,
                  "input_tokens_details": {"cached_tokens": 600, "cache_write_tokens": 200},
                  "output_tokens_details": {"reasoning_tokens": 80}}
        self.assertAlmostEqual(estimate_cost(cached, "gpt-6-luna", "immediate"), 0.000101)
        self.assertIsNone(estimate_cost(usage, "other-model", "batch"))

    def test_settings_reject_invalid_values(self):
        for changed in ({"model": ""}, {"reasoning": "invalid"}, {"max_edge": 0},
                        {"jpeg_quality": 100}, {"detail": "invalid"}, {"max_output_tokens": -1}):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                replace(Settings(), **changed).validate()

    def test_missing_key_is_actionable(self):
        with patch.dict("os.environ", {"OPENAI_API_KEY": ""}), self.assertRaisesRegex(ValueError, ".env"):
            create_client()

    def test_api_errors_do_not_echo_credentials(self):
        error = APIStatusError("SECRET_KEY request dump", response=MagicMock(status_code=401, headers={}), body={})
        message, fatal = api_error(error)
        self.assertTrue(fatal)
        self.assertIn("401", message)
        self.assertNotIn("SECRET", message)

    def test_flex_capacity_errors_are_nonfatal(self):
        capacity = APIStatusError("429", response=MagicMock(status_code=429, headers={}), body={"error": {"code": "flex_unavailable", "type": "resource_unavailable"}})
        quota = APIStatusError("429", response=MagicMock(status_code=429, headers={}), body={"error": {"code": "insufficient_quota"}})
        self.assertTrue(resource_unavailable(capacity))
        self.assertFalse(resource_unavailable(quota))
        message, fatal = api_error(capacity)
        self.assertFalse(fatal)
        self.assertIn("unavailable", message.lower())


class ProcessTests(unittest.TestCase):
    def add_faces(self):
        faces = [{"face_id": "face_01", "character_id": "character_001",
                  "bbox": [200, 180, 180, 200], "match_status": "new", "similarity": None}]
        self.document["scenes"][0]["frames"][0]["faces"] = faces
        save_json(self.folder / "scenes.json", self.document)
        save_json(self.folder / "characters.json", {
            "status": "completed", "characters": [{"character_id": "character_001"}],
            "frames": [{"path": "frames/first.jpg", "sha256": file_hash(self.folder / "frames/first.jpg"),
                        "faces": faces}],
        })
        return faces

    def test_labels_context_cache_and_original_frame_preservation(self):
        original = self.items()[0]
        source = self.folder / "frames/first.jpg"
        contents = source.read_bytes()
        faces = self.add_faces()
        labeled = self.items()[0]
        self.assertNotEqual(labeled["custom_id"], original["custom_id"])
        self.assertNotEqual(labeled["image"]["sha256"], original["image"]["sha256"])
        self.assertEqual(contents, source.read_bytes())
        context = json.loads(request_body(labeled, self.folder, self.settings)["input"][0]["content"][0]["text"])
        self.assertEqual(context["face_context"], [{"face_id": "face_01", "character_id": "character_001"}])
        self.assertNotIn("embedding", json.dumps(context))
        from process.images import validate_faces
        validate_faces(faces, 1280, 720)

    def test_bad_boxes_missing_registry_and_stale_mappings_fail_before_api(self):
        self.add_faces()
        for status in ("processing", "completed"):
            registry = load_json(self.folder / "characters.json")
            registry["status"] = status
            registry["frames"][0]["sha256"] = "stale"
            save_json(self.folder / "characters.json", registry)
            with self.assertRaisesRegex(ValueError, "stale"):
                self.items()
        self.add_faces()
        (self.folder / "characters.json").unlink()
        with self.assertRaisesRegex(ValueError, "stale"):
            self.items()
        from process.images import validate_faces
        for box in ([0, 0, -1, 20], [0, 0, float("nan"), 20], [1270, 0, 20, 20]):
            with self.subTest(box=box), self.assertRaises(ValueError):
                validate_faces([{"face_id": "face_01", "character_id": None, "bbox": box}], 1280, 720)

    def test_character_retrieval_and_wrong_identity_response(self):
        self.add_faces()
        item = self.items()[0]
        body = response()
        text = {**analysis_text(), "characters": [SchemaAndCostTests.character()]}
        body["output"][0]["content"][0]["text"] = json.dumps(text)
        save_result(self.folder, item, self.settings, "immediate", body=body)
        self.assertEqual(publish_results(self.folder, [item])["completed"], 1)
        retrieval = load_json(self.folder / "analysis/scenes_analysis.json")["frames"][0]["retrieval_text"]
        self.assertIn("character_001", retrieval)
        self.assertIn("expression (observed): Furrowed brow", retrieval)
        self.assertIn("emotion (interpretation): Appears tense", retrieval)
        text["characters"][0]["character_id"] = "character_002"
        body["id"] = "wrong_id"
        body["output"][0]["content"][0]["text"] = json.dumps(text)
        save_result(self.folder, item, self.settings, "immediate", body=body)
        self.assertEqual(read_result(self.folder, item)["status"], "failed")

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.folder = Path(self.temporary.name) / "video"
        frames = self.folder / "frames"
        frames.mkdir(parents=True)
        Image.new("RGB", (1280, 720), "red").save(frames / "first.jpg")
        Image.new("RGB", (640, 360), "blue").save(frames / "second.jpg")
        self.document = {"video_id": "video_1", "scenes": [
            {"scene_id": "scene_0001", "start_time": 0.0, "end_time": 2.0,
             "frames": [{"timestamp": 1.0, "path": "frames/first.jpg"}],
             "transcript_segment_ids": [], "transcript_text": ""},
            {"scene_id": "scene_0002", "start_time": 2.0, "end_time": 4.0,
             "frames": [{"timestamp": 3.0, "path": "frames/second.jpg"}],
             "transcript_segment_ids": ["speech_1"], "transcript_text": "We must leave now."},
        ]}
        self.transcript = {"segments": [{"segment_id": "speech_1", "start_time": 1.8,
                                         "end_time": 3.6, "text": "We must leave now.", "words": []}]}
        save_json(self.folder / "scenes.json", self.document)
        save_json(self.folder / "transcript.json", self.transcript)
        self.settings = Settings()

    def items(self):
        return prepare_requests(self.folder, self.settings)

    def test_resize_preserves_ratio_original_and_does_not_upscale(self):
        source = self.folder / "frames" / "first.jpg"
        original = source.read_bytes()
        items = self.items()
        self.assertEqual((items[0]["image"]["width"], items[0]["image"]["height"]), (768, 432))
        self.assertEqual((items[1]["image"]["width"], items[1]["image"]["height"]), (640, 360))
        self.assertEqual(source.read_bytes(), original)
        with Image.open(self.folder / items[0]["image"]["path"]) as image:
            self.assertEqual(image.mode, "RGB")

    def test_corrupt_optimized_image_is_rebuilt(self):
        first = self.items()[0]
        path = self.folder / first["image"]["path"]
        path.write_bytes(b"damaged")
        self.assertEqual(self.items()[0]["image"]["sha256"], first["image"]["sha256"])

    def test_context_contains_whole_speech_and_original_times(self):
        items = self.items()
        self.assertEqual(items[0]["source"]["dialogue_context"], [])
        context = items[1]["source"]["dialogue_context"][0]
        self.assertEqual(context["text"], "We must leave now.")
        self.assertEqual(context["start_time"], 1.8)
        self.assertNotIn("words", context)

    def test_fingerprint_changes_with_dialogue_model_and_resolution(self):
        original = self.items()[1]["custom_id"]
        self.assertEqual(self.items()[1]["custom_id"], original)
        for changed in ({"model": "other-model"}, {"max_edge": 512}, {"reasoning": "low"}):
            self.assertNotEqual(prepare_requests(self.folder, replace(self.settings, **changed))[1]["custom_id"], original)
        self.transcript["segments"][0]["text"] = "Different full sentence."
        save_json(self.folder / "transcript.json", self.transcript)
        self.assertNotEqual(self.items()[1]["custom_id"], original)

    def test_paths_timestamps_missing_speech_and_duplicates_are_rejected(self):
        invalid = [
            ("path", "../outside.jpg"), ("timestamp", float("nan")), ("timestamp", 10.0),
        ]
        for field, value in invalid:
            with self.subTest(field=field, value=value):
                document = json.loads(json.dumps(self.document))
                document["scenes"][0]["frames"][0][field] = value
                # NaN is deliberately written as malformed input to validate the reader.
                (self.folder / "scenes.json").write_text(json.dumps(document), encoding="utf-8")
                with self.assertRaises(ValueError):
                    self.items()
        save_json(self.folder / "scenes.json", self.document)
        (self.folder / "transcript.json").unlink()
        with self.assertRaisesRegex(ValueError, "Missing transcript"):
            self.items()
        save_json(self.folder / "transcript.json", self.transcript)
        self.document["scenes"][0]["frames"] *= 2
        save_json(self.folder / "scenes.json", self.document)
        with self.assertRaisesRegex(ValueError, "Duplicate frame"):
            self.items()

    def test_flex_request_body_and_retry(self):
        item = self.items()[0]
        standard = request_body(item, self.folder, self.settings)
        flex = request_body(item, self.folder, self.settings, service_tier="flex")
        self.assertNotIn("service_tier", standard)
        self.assertEqual(flex["service_tier"], "flex")
        client = MagicMock()
        flex_client = MagicMock()
        client.with_options.return_value = flex_client
        flex_call = flex_client.responses.create
        flex_call.side_effect = [
            APIStatusError("429", response=MagicMock(status_code=429, headers={}), body={"error": {"code": "flex_unavailable"}}),
            MagicMock(model_dump=MagicMock(return_value=response("resp_flex"))),
        ]
        with patch("process.openai_client.time.sleep"):
            result = create_response(client, item, self.folder, self.settings, "flex")
        self.assertEqual(result.model_dump.return_value["id"], "resp_flex")
        self.assertEqual(flex_call.call_count, 2)
        self.assertEqual(flex_call.call_args.kwargs.get("service_tier"), "flex")

    def test_request_contains_real_jpeg_strict_schema_and_explicit_reasoning(self):
        item = self.items()[1]
        body = request_body(item, self.folder, self.settings)
        content = body["input"][0]["content"]
        image = base64.b64decode(content[1]["image_url"].split(",", 1)[1])
        self.assertTrue(image.startswith(b"\xff\xd8"))
        self.assertEqual(body["reasoning"], {"effort": "none"})
        self.assertEqual(body["model"], "gpt-6-luna")
        self.assertTrue(body["text"]["format"]["strict"])
        self.assertFalse(body["store"])
        self.assertNotIn("API_KEY", json.dumps(body))
        self.assertNotIn("video_id", json.loads(content[0]["text"]))

    def test_actual_sdk_sends_request_and_parses_response_without_network(self):
        captured = []

        def transport(request):
            captured.append(json.loads(request.content))
            return httpx2.Response(200, json=response())

        with OpenAI(api_key="offline-test-key", max_retries=0,
                    http_client=httpx2.Client(transport=httpx2.MockTransport(transport))) as client:
            summary = analyze_frames(self.folder, mode="immediate", limit=1, client=client)
        self.assertEqual(summary["completed"], 1)
        self.assertEqual(captured[0]["model"], "gpt-6-luna")
        self.assertEqual(captured[0]["text"]["format"]["schema"], response_format()["schema"])

    def test_actual_sdk_file_content_property_supports_jsonl_downloads(self):
        def transport(request):
            self.assertTrue(str(request.url).endswith("/files/file_results/content"))
            return httpx2.Response(200, text='{"custom_id":"test"}\n')

        with OpenAI(api_key="offline-test-key", max_retries=0,
                    http_client=httpx2.Client(transport=httpx2.MockTransport(transport))) as client:
            self.assertEqual(client.files.content("file_results").text, '{"custom_id":"test"}\n')

    def test_dry_run_never_creates_client(self):
        with patch("process.analyze_frames.create_client") as create:
            summary = analyze_frames(self.folder, dry_run=True)
        create.assert_not_called()
        self.assertEqual(summary, {"status": "prepared", "frames": 2})
        self.assertTrue((self.folder / "analysis" / "preview.json").is_file())

    def test_immediate_results_resume_and_retrieval_keeps_full_speech(self):
        client = fake_client()
        responses = iter([
            MagicMock(model_dump=MagicMock(return_value=response("resp_1"))),
            MagicMock(model_dump=MagicMock(return_value=response("resp_2", dialogue="They must leave."))),
        ])
        client.responses.create.side_effect = lambda *args, **kwargs: next(responses)
        first = analyze_frames(self.folder, mode="immediate", client=client)
        second = analyze_frames(self.folder, mode="immediate", client=client)
        self.assertEqual(client.responses.create.call_count, 2)
        self.assertEqual(first, second)
        self.assertEqual(first["completed"], 2)
        self.assertEqual(first["input_tokens"], 1600)
        saved = load_json(self.folder / "analysis" / "scenes_analysis.json")
        self.assertIn("We must leave now.", saved["frames"][1]["retrieval_text"])
        self.assertTrue((self.folder / "analysis" / "analysis.log").is_file())

    def test_live_api_metrics_distinguish_sends_replies_and_network_failures(self):
        items = self.items()
        client = fake_client()
        attempts = {"n": 0}

        def flaky_create(*args, **kwargs):
            attempts["n"] += 1
            if attempts["n"] == 1:
                raise APIConnectionError(request=MagicMock())
            return MagicMock(model_dump=MagicMock(return_value=response("resp_live", dialogue="Leave.")))

        with patch("process.openai_client.create_response", side_effect=flaky_create):
            with patch("process.openai_client.time.sleep"):
                with self.assertLogs("process.analyze_frames", level="INFO") as logs:
                    run_immediate(client, items[:1], self.folder, self.settings, concurrency=1)
        metrics = [json.loads(line.split("API_METRICS ", 1)[1]) for line in logs.output if "API_METRICS " in line]
        self.assertEqual(metrics[-1]["requests_sent"], 1)
        self.assertEqual(metrics[-1]["responses_received"], 1)
        self.assertGreater(metrics[-1]["estimated_cost_usd"], 0)
        client.responses.create.side_effect = APIStatusError("SECRET", response=MagicMock(status_code=401, headers={}), body={})
        with self.assertLogs("process.analyze_frames", level="INFO") as logs, self.assertRaisesRegex(RuntimeError, "HTTP 401"):
            run_immediate(client, items[:1], self.folder, self.settings, concurrency=1)
        last = [json.loads(line.split("API_METRICS ", 1)[1]) for line in logs.output if "API_METRICS " in line][-1]
        self.assertEqual(last["requests_sent"], 1)
        self.assertEqual(last["responses_received"], 1)
        self.assertEqual(last["estimated_cost_usd"], 0.0)

    def test_transient_failure_preserves_success_and_only_retries_failed_frame(self):
        client = fake_client()
        attempts = {"n": 0}

        def flaky(*args, **kwargs):
            attempts["n"] += 1
            if attempts["n"] <= 5:
                raise APIConnectionError(request=MagicMock())
            if attempts["n"] == 6:
                return MagicMock(model_dump=MagicMock(return_value=response("resp_2", dialogue="Leave.")))
            return MagicMock(model_dump=MagicMock(return_value=response("resp_3")))

        client.responses.create.side_effect = flaky
        first = analyze_frames(self.folder, mode="immediate", client=client, concurrency=1)
        self.assertEqual(first["failed"], 1)
        second = analyze_frames(self.folder, mode="immediate", client=client, concurrency=1)
        self.assertEqual(second["completed"], 2)
        self.assertEqual(client.responses.create.call_count, 7)
        self.assertEqual(second["unpriced_attempts"], 1)

    def test_authentication_failure_stops_remaining_requests(self):
        client = fake_client()
        client.responses.create.side_effect = APIStatusError(
            "SECRET_KEY", response=MagicMock(status_code=401, headers={}), body={})
        with self.assertRaisesRegex(RuntimeError, "HTTP 401"):
            analyze_frames(self.folder, mode="immediate", client=client, concurrency=1)
        self.assertEqual(client.responses.create.call_count, 1)
        saved = load_json(self.folder / "analysis" / "scenes_analysis.json")
        self.assertEqual(saved["summary"]["pending"], 1)
        self.assertNotIn("SECRET_KEY", json.dumps(saved))

    def test_parallel_preserves_scene_order_in_snapshot(self):
        items = self.items()
        client = fake_client()
        calls = {"n": 0}

        def slow(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                time.sleep(0.08)
            return MagicMock(model_dump=MagicMock(return_value=response(f"resp_{calls['n']}")))

        client.responses.create.side_effect = slow
        run_immediate(client, items, self.folder, self.settings, concurrency=2)
        publish_results(self.folder, items)
        saved = load_json(self.folder / "analysis" / "scenes_analysis.json")
        self.assertEqual([frame["source"]["scene_id"] for frame in saved["frames"]],
                         [item["source"]["scene_id"] for item in items])

    def test_parallel_failure_isolation_continues_other_frames(self):
        items = self.items()
        client = fake_client()
        client.responses.create.side_effect = (
            [APIConnectionError(request=MagicMock())] * 5
            + [MagicMock(model_dump=MagicMock(return_value=response("resp_ok", dialogue="Leave.")))]
        )
        run_immediate(client, items, self.folder, self.settings, concurrency=1)
        summary = publish_results(self.folder, items)
        self.assertEqual(summary["failed"], 1)
        self.assertEqual(summary["completed"], 1)

    def test_resilient_response_retries_transient_errors(self):
        item = self.items()[0]
        client = fake_client()
        client.responses.create.side_effect = [
            APIConnectionError(request=MagicMock()),
            MagicMock(model_dump=MagicMock(return_value=response("resp_retry"))),
        ]
        with patch("process.openai_client.time.sleep"):
            result = create_response_resilient(client, item, self.folder, self.settings)
        self.assertEqual(result.model_dump.return_value["id"], "resp_retry")
        self.assertEqual(client.responses.create.call_count, 2)

    def test_flex_immediate_client_uses_long_timeout(self):
        item = self.items()[0]
        client = MagicMock()
        flex_client = MagicMock()
        flex_client.responses.create.return_value = MagicMock(model_dump=MagicMock(return_value=response("resp_flex")))
        client.with_options.return_value = flex_client
        create_response(client, item, self.folder, self.settings, "flex")
        client.with_options.assert_called_with(timeout=FLEX_TIMEOUT_SECONDS)

    def test_frame_concurrency_env_and_cap(self):
        self.assertEqual(frame_concurrency(4), 4)
        with patch.dict("os.environ", {"OPENAI_FRAME_CONCURRENCY": "99"}):
            self.assertEqual(frame_concurrency(), 64)

    def test_keyboard_interrupt_cancels_queued_frame_requests(self):
        base = self.items()[0]
        items = []
        for index in range(12):
            item = json.loads(json.dumps(base))
            item["custom_id"] = f"custom_{index}"
            item["source"] = {**item["source"], "scene_id": f"scene_{index + 1:04d}"}
            items.append(item)
        client = fake_client()
        calls = {"n": 0}

        def resilient(client, item, folder, settings, service_tier="standard"):
            calls["n"] += 1
            time.sleep(0.15)
            return MagicMock(model_dump=MagicMock(return_value=response(f"resp_{calls['n']}")))

        def as_completed_interrupt(futures):
            time.sleep(0.03)
            raise KeyboardInterrupt()

        with patch("process.analyze_frames.create_response_resilient", side_effect=resilient):
            with patch("process.analyze_frames.as_completed", side_effect=as_completed_interrupt):
                with self.assertRaises(KeyboardInterrupt):
                    run_immediate(client, items, self.folder, self.settings, concurrency=1)
        self.assertLess(calls["n"], len(items))

    def test_refusal_is_reused_until_force_is_explicit(self):
        client = fake_client()
        body = {**response(), "output": [{"type": "message", "content": [{"type": "refusal"}]}]}
        client.responses.create.return_value.model_dump.return_value = body
        first = analyze_frames(self.folder, mode="immediate", limit=1, client=client)
        analyze_frames(self.folder, mode="immediate", limit=1, client=client)
        self.assertEqual(first["refused"], 1)
        self.assertEqual(client.responses.create.call_count, 1)
        client.responses.create.return_value.model_dump.return_value = response("resp_new")
        analyze_frames(self.folder, mode="immediate", limit=1, force=True, client=client)
        self.assertEqual(client.responses.create.call_count, 2)

    def test_corrupt_result_is_repaired(self):
        item = self.items()[0]
        save_result(self.folder, item, self.settings, "immediate", body=response())
        result_path(self.folder, item).write_text("invalid json", encoding="utf-8")
        self.assertIsNone(read_result(self.folder, item))
        save_result(self.folder, item, self.settings, "immediate", body=response("resp_fixed"))
        self.assertEqual(read_result(self.folder, item)["status"], "completed")

    def test_result_import_is_idempotent(self):
        item = self.items()[0]
        for _ in range(2):
            save_result(self.folder, item, self.settings, "batch", body=response(), attempt_id="batch_1:frame_1")
        saved = read_result(self.folder, item)
        self.assertEqual(len(saved["attempts"]), 1)
        self.assertEqual(publish_results(self.folder, [item])["output_tokens"], 250)

    def test_legacy_paid_results_and_batch_responses_remain_readable(self):
        item = self.items()[0]
        del item["source"]["faces"]  # A request saved before character support.
        body = response()
        old_analysis = analysis_text()
        del old_analysis["characters"]
        body["output"][0]["content"][0]["text"] = json.dumps(old_analysis)
        self.assertEqual(interpret_response(body, False)[0], "failed")
        save_result(self.folder, item, self.settings, "batch", body=body)
        record = read_result(self.folder, item)
        self.assertEqual(record["status"], "completed")
        self.assertEqual(record["schema_version"], 1)
        self.assertEqual(record["analysis"]["characters"], [])
        self.assertEqual(publish_results(self.folder, [item])["completed"], 1)
        # Existing disk entries may also omit the new field entirely.
        record["analysis"] = old_analysis
        save_json(result_path(self.folder, item), record)
        self.assertEqual(read_result(self.folder, item)["analysis"]["characters"], [])

    def test_batch_chunks_respect_count_and_byte_limits(self):
        items = self.items()
        jobs = write_batch_files(items, self.folder, self.settings, max_items=1)
        self.assertEqual(len(jobs), 2)
        self.assertEqual(json.loads((self.folder / jobs[0]["input_path"]).read_text())["custom_id"], items[0]["custom_id"])
        first_bytes = (self.folder / jobs[0]["input_path"]).stat().st_size
        second_bytes = (self.folder / jobs[1]["input_path"]).stat().st_size
        jobs = write_batch_files(items, self.folder, self.settings, max_bytes=max(first_bytes, second_bytes))
        self.assertEqual(len(jobs), 2)
        with self.assertRaisesRegex(ValueError, "single request"):
            write_batch_files(items, self.folder, self.settings, max_bytes=1)

    def test_pending_batch_is_reused_and_settings_changes_are_blocked(self):
        client = fake_client()
        first = analyze_frames(self.folder, client=client)
        second = analyze_frames(self.folder, client=client)
        self.assertEqual(first["pending"], 2)
        self.assertEqual(second["pending"], 2)
        self.assertEqual(client.batches.create.call_count, 1)
        self.assertEqual(client.files.create.call_count, 1)
        with self.assertRaisesRegex(ValueError, "existing Batch"):
            analyze_frames(self.folder, settings=replace(self.settings, max_edge=512), client=client)
        with self.assertRaisesRegex(ValueError, "existing Batch"):
            analyze_frames(self.folder, mode="immediate", client=client)

    def test_out_of_order_batch_results_match_scene_ids_and_collect_repeats_safely(self):
        client = fake_client()
        analyze_frames(self.folder, client=client)
        items = self.items()
        output = [
            {"custom_id": items[1]["custom_id"], "response": {"status_code": 200,
              "body": response("resp_2", "A blue vehicle.", "Leave now.")}},
            {"custom_id": items[0]["custom_id"], "response": {"status_code": 200,
              "body": response("resp_1", "A red vehicle.")}},
        ]
        client.batches.retrieve.return_value = batch(status="completed", output="file_results")
        client.files.content.return_value.text = "\n".join(json.dumps(line) for line in output)
        first = analyze_frames(self.folder, mode="collect", client=client)
        second = analyze_frames(self.folder, mode="collect", client=client)
        self.assertEqual(first, second)
        self.assertEqual(first["completed"], 2)
        self.assertEqual(read_result(self.folder, items[0])["analysis"]["visual_summary"], "A red vehicle.")
        self.assertAlmostEqual(first["known_estimated_cost_usd"], 0.000205)
        self.assertEqual(client.files.content.call_count, 1)

    def test_expired_batch_saves_partial_success_and_retries_only_missing_item(self):
        client = fake_client()
        analyze_frames(self.folder, client=client)
        items = self.items()
        output = {"custom_id": items[0]["custom_id"], "response": {"status_code": 200, "body": response()}}
        client.batches.retrieve.return_value = batch(status="expired", output="file_results")
        client.files.content.return_value.text = json.dumps(output)
        partial = analyze_frames(self.folder, mode="collect", client=client)
        self.assertEqual((partial["completed"], partial["failed"]), (1, 1))
        client.batches.create.return_value = batch(identifier="batch_2")
        client.batches.retrieve.return_value = batch(identifier="batch_2")
        analyze_frames(self.folder, client=client)
        manifest = load_json(self.folder / "analysis" / "manifest.json")
        self.assertEqual(len(manifest["jobs"][1]["items"]), 1)
        self.assertEqual(manifest["jobs"][1]["items"][0]["custom_id"], items[1]["custom_id"])

    def test_submission_timeout_is_reconciled_without_creating_second_batch(self):
        client = fake_client()
        job = write_batch_files(self.items(), self.folder, self.settings)[0]
        job.update(status="creating", input_file_id="file_input")
        recovered = batch()
        recovered.metadata = {"submission_id": job["submission_id"]}
        client.batches.list.return_value = [recovered]
        submit_batch(client, job, self.folder, lambda: None)
        self.assertEqual(job["batch_id"], "batch_1")
        client.batches.create.assert_not_called()

    def test_uncertain_submission_is_not_blindly_retried(self):
        client = fake_client()
        job = write_batch_files(self.items(), self.folder, self.settings)[0]
        job["status"] = "creating"
        client.batches.list.return_value = []
        with self.assertRaisesRegex(RuntimeError, "uncertain"):
            submit_batch(client, job, self.folder, lambda: None)
        client.batches.create.assert_not_called()

    def test_rejected_batch_submission_remains_safely_retryable(self):
        client = fake_client()
        job = write_batch_files(self.items(), self.folder, self.settings)[0]
        client.batches.create.side_effect = APIStatusError(
            "Unauthorized", response=MagicMock(status_code=401, headers={}), body={})
        with self.assertRaises(APIStatusError):
            submit_batch(client, job, self.folder, lambda: None)
        self.assertEqual(job["status"], "prepared")
        self.assertNotIn("batch_id", job)

    def test_force_batch_is_pending_even_when_previous_analysis_exists(self):
        client = fake_client()
        item = self.items()[0]
        save_result(self.folder, item, self.settings, "immediate", body=response())
        summary = analyze_frames(self.folder, limit=1, force=True, client=client)
        self.assertEqual((summary["completed"], summary["pending"]), (0, 1))

    def test_video_lock_prevents_concurrent_runs(self):
        output = self.folder / "analysis"
        output.mkdir()
        with FileLock(output / ".process.lock"):
            from filelock import Timeout
            with self.assertRaises(Timeout):
                analyze_frames(self.folder, dry_run=True)

    def test_preprocessing_lock_blocks_request_preparation(self):
        from filelock import Timeout

        with FileLock(self.folder / ".preprocessing.lock"):
            with self.assertRaises(Timeout):
                self.items()


if __name__ == "__main__":
    unittest.main()
