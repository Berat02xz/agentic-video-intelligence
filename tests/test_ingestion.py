"""Queue and progress tests use fake CLIs; no models or paid requests run."""
import json
import os
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch

from postprocess.ingestion import (
    ProcessingJobs,
    Progress,
    analysis_environment,
    ingestion_device_preference,
    preprocessing_environment,
    public_status,
    write_status,
)


def preprocess_stage_from_command(command):
    if "process.analyze_frames" in command:
        return "analysis"
    index = command.index("--stage")
    return command[index + 1]


def complete_stage(folder, stage, analysis_status="completed"):
    manifest = json.loads((folder / "manifest.json").read_text()) if (folder / "manifest.json").exists() else {}
    manifest.setdefault("stages", {})[stage] = {"status": "completed"}
    if stage == "scenes":
        (folder / "frames").mkdir(exist_ok=True)
        (folder / "frames/scene_0001.jpg").write_bytes(b"frame")
        (folder / "scenes.json").write_text('{"scenes":[{"frames":[{"path":"frames/scene_0001.jpg"}]}]}')
    elif stage == "transcription":
        (folder / "transcript.json").write_text('{"status":"completed","segments":[]}')
    elif stage == "faces":
        (folder / "characters.json").write_text('{"status":"completed","characters":[]}')
    else:
        (folder / "analysis").mkdir(exist_ok=True)
        (folder / "analysis/scenes_analysis.json").write_text(json.dumps({"summary":{"status":analysis_status}}))
    (folder / "manifest.json").write_text(json.dumps(manifest))


class IngestionTests(unittest.TestCase):
    def test_api_metrics_publish_immediately_and_reject_invalid_provider_values(self):
        state = {"status": "failed", "phase": "analysis", "stage": "analysis"}
        progress = Progress(self.folder, state)
        self.assertEqual(state["requests_sent"], 0)
        progress.consume('INFO API_METRICS {"requests_sent": 1, "responses_received": 0, "estimated_cost_usd": 0.0}')
        self.assertEqual(json.loads((self.folder / "ingestion.json").read_text()), state)
        self.assertEqual(public_status(self.folder)["requests_sent"], 1)
        progress.consume('INFO API_METRICS {"requests_sent": 1, "responses_received": 1, "estimated_cost_usd": 0.000205}')
        status = public_status(self.folder)
        self.assertEqual(status["responses_received"], 1)
        self.assertEqual(status["estimated_cost_usd"], .000205)
        for invalid in ('{"requests_sent": 1, "responses_received": 2, "estimated_cost_usd": 0}',
                        '{"requests_sent": true, "responses_received": 0, "estimated_cost_usd": 0}',
                        '{"requests_sent": 2, "responses_received": 1, "estimated_cost_usd": -1}', '[]'):
            progress.consume('API_METRICS ' + invalid)
        self.assertEqual(public_status(self.folder), status)
        progress.consume('API_METRICS {"requests_sent": 2, "responses_received": 2, "estimated_cost_usd": null}')
        self.assertIsNone(public_status(self.folder)["estimated_cost_usd"])

    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.folder = self.root / "video"
        self.folder.mkdir()
        self.source = self.folder / "source.mp4"
        self.source.write_bytes(b"fixture")

    def test_voice_progress_uses_transcribed_source_time_and_analysis_counts_finished_frames(self):
        state = {"status": "running", "phase": "inspection", "completed_phases": []}
        progress = Progress(self.folder, state)
        progress.consume("Video: 120.0s, 1920x1080")
        progress.consume("[6/7] Transcribing speech")
        progress.consume("Transcribed through 30.0 seconds (4 segments)")
        self.assertEqual(state["done"] / state["total"], .25)
        self.assertEqual(state["transcript_count"], 4)
        progress.consume("[3/4] 8 frames need requests; 2 cached")
        progress.consume("Analyzing frame 1/8: scene_0001")
        self.assertEqual(state["done"], 2)
        progress.consume("scene_0001: completed, input=100, output=20")
        self.assertEqual(state["done"], 3)
        self.assertEqual(state["total"], 10)
        self.assertIn("transcription", state["completed_phases"])

    def test_parallel_analysis_start_lines_do_not_advance_done(self):
        state = {"status": "running", "phase": "inspection", "completed_phases": []}
        progress = Progress(self.folder, state)
        progress.consume("[3/4] 8 frames need requests; 2 cached")
        for index in range(1, 9):
            progress.consume(f"Analyzing frame {index}/8: scene_{index:04d}")
        self.assertEqual(state["done"], 2)
        progress.consume('API_METRICS {"requests_sent": 8, "responses_received": 3, "estimated_cost_usd": 0.0}')
        self.assertEqual(state["done"], 5)
        self.assertEqual(state["responses_received"], 3)

    def test_new_face_portraits_publish_immediately_and_remain_bounded(self):
        state = {"status": "running", "phase": "faces", "stage": "faces"}
        progress = Progress(self.folder, state)
        (self.folder / "faces").mkdir()
        for index in range(1, 31):
            identifier = f"character_{index:03d}"
            (self.folder / f"faces/{identifier}.jpg").write_bytes(b"crop")
            progress.consume(f"INFO Saved new character: {identifier}")
            saved = json.loads((self.folder / "ingestion.json").read_text())
            self.assertEqual(saved["face_previews"][-1]["character_id"], identifier)
        progress.consume("INFO Saved new character: character_030")
        self.assertEqual(len(state["face_previews"]), 24)
        self.assertEqual(state["face_previews"][0]["character_id"], "character_007")
        self.assertEqual(state["character_count"], 30)
        progress.consume("Faces 9/100: 2 detected, 2 assigned, 30 characters in bank")
        self.assertEqual(state["done"], 9)
        self.assertEqual(state["character_count"], 30)

    def test_face_status_only_exposes_saved_public_crops(self):
        (self.folder / "faces").mkdir()
        (self.folder / "faces/character_001.jpg").write_bytes(b"crop")
        previews = [
            {"character_id": "character_001", "reference_path": "faces/character_001.jpg", "embedding": [1, 2]},
            {"character_id": "character_002", "reference_path": "../private.jpg"},
            {"character_id": "character_003", "reference_path": "faces/character_003.jpg"},
            {"character_id": "../private", "reference_path": "../private.jpg"},
        ]
        write_status(self.folder, {"status": "waiting", "phase": "faces", "face_previews": previews, "character_count": 3})
        status = public_status(self.folder)
        self.assertEqual(status["face_previews"], [{"character_id": "character_001", "reference_path": "faces/character_001.jpg"}])
        self.assertEqual(status["character_count"], 3)
        self.assertNotIn("embedding", json.dumps(status))

    def test_resumed_face_stage_seeds_existing_portraits_without_exposing_embeddings(self):
        (self.folder / "faces").mkdir()
        characters = []
        for index in range(1, 31):
            relative = f"faces/character_{index:03d}.jpg"
            (self.folder / relative).write_bytes(b"crop")
            characters.append({"character_id": f"character_{index:03d}", "reference_path": relative, "embedding": [1, 2]})
        (self.folder / "characters.json").write_text(json.dumps({"characters": characters}))
        state = {"status": "running", "phase": "inspection", "stage": "faces"}
        Progress(self.folder, state)
        self.assertEqual(state["character_count"], 30)
        self.assertEqual(len(state["face_previews"]), 24)
        self.assertNotIn("embedding", json.dumps(state))

    def test_workspace_credentials_use_the_project_file_without_mutating_the_server(self):
        (self.root / ".env").write_text('OPENAI_API_KEY=project-key\nOPENAI_MODEL=project-model\n', encoding="utf-8")
        with patch("postprocess.ingestion.PROJECT_ROOT", self.root), patch.dict(os.environ, {"OPENAI_API_KEY": "inherited-key"}):
            environment = analysis_environment()
            self.assertEqual(environment["OPENAI_API_KEY"], "project-key")
            self.assertEqual(environment["OPENAI_MODEL"], "project-model")
            self.assertEqual(os.environ["OPENAI_API_KEY"], "inherited-key")

    def test_worker_reads_ingestion_device_from_project_env(self):
        (self.root / ".env").write_text("INGESTION_DEVICE=cpu\n", encoding="utf-8")
        with patch("postprocess.ingestion.PROJECT_ROOT", self.root), patch.dict(os.environ, {"INGESTION_DEVICE": "cuda"}, clear=False):
            self.assertEqual(ingestion_device_preference(), "cpu")
            self.assertEqual(preprocessing_environment()["INGESTION_DEVICE"], "cpu")

    def test_worker_passes_project_device_to_preprocessing_subprocess(self):
        (self.root / ".env").write_text("INGESTION_DEVICE=cpu\n", encoding="utf-8")
        captured = {}

        class FakePopen:
            def __init__(self, command, **kwargs):
                captured["env"] = kwargs.get("env")
                self.stdout = iter([])

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def wait(self):
                return 0

        command = ["python", "-m", "preprocessing.process_video", str(self.source), "--stage", "scenes"]
        with patch("postprocess.ingestion.PROJECT_ROOT", self.root), patch(
            "postprocess.ingestion.subprocess.Popen", FakePopen
        ):
            ProcessingJobs.run_command(command, self.folder, Progress(self.folder, {"status": "running"}))
        self.assertEqual(captured["env"]["INGESTION_DEVICE"], "cpu")

    def test_expired_key_stops_before_preparing_or_sending_frames_and_reports_the_reason(self):
        from openai import APIStatusError
        state = {"status": "running", "phase": "analysis", "stage": "analysis"}
        progress = Progress(self.folder, state)
        error = APIStatusError("SECRET provider response", response=MagicMock(status_code=401, headers={}), body={"code": "expired_secret_key"})
        with patch("postprocess.ingestion.analysis_environment", return_value={"OPENAI_API_KEY": "test-key"}), patch("openai.OpenAI") as client, patch("postprocess.ingestion.subprocess.Popen") as popen:
            client.return_value.__enter__.return_value.models.retrieve.side_effect = error
            self.assertEqual(ProcessingJobs.run_command(["python", "-m", "process.analyze_frames"], self.folder, progress), 1)
            popen.assert_not_called()
        self.assertEqual(state["error_code"], "api_key_expired")
        self.assertIn("expired", state["message"])
        self.assertNotIn("SECRET", (self.folder / "ingestion.log").read_text())
        state["status"] = "failed"
        write_status(self.folder, state)
        self.assertEqual(public_status(self.folder)["error_code"], "api_key_expired")

    def test_one_active_run_per_project_and_durable_completion(self):
        entered, release = threading.Event(), threading.Event()
        calls = []
        def runner(command, folder, progress):
            calls.append(command)
            entered.set(); release.wait(3)
            complete_stage(folder, preprocess_stage_from_command(command))
            return 0
        manager = ProcessingJobs(self.root, runner)
        try:
            manager.start(self.folder, self.source, "scenes")
            self.assertTrue(entered.wait(2))
            self.assertIn(public_status(self.folder)["status"], {"queued", "running"})
            manager.start(self.folder, self.source, "scenes")
            release.set()
        finally:
            release.set(); manager.close()
        self.assertEqual(len(calls), 1)
        self.assertIn("preprocessing.process_video", calls[0])
        self.assertIn("--stage", calls[0])
        self.assertEqual(calls[0][calls[0].index("--stage") + 1], "scenes")
        self.assertIn("--device", calls[0])
        self.assertEqual(public_status(self.folder)["status"], "waiting")
        self.assertEqual(public_status(self.folder)["next_stage"], "transcription")
        self.assertEqual(public_status(self.folder)["progress"], 1)

    def test_cached_completed_analysis_never_runs_the_pipeline_again(self):
        (self.folder / "analysis").mkdir()
        (self.folder / "analysis/scenes_analysis.json").write_text('{"summary":{"status":"completed"}}')
        calls = []
        manager = ProcessingJobs(self.root, lambda *args: calls.append(args))
        result = manager.start(self.folder, self.source, "scenes"); manager.close()
        self.assertEqual(calls, [])
        self.assertEqual(result["status"], "completed")

    def test_each_stage_requires_a_distinct_click_and_api_cannot_be_skipped_to(self):
        calls = []
        def runner(command, folder, progress):
            calls.append(command)
            stage = preprocess_stage_from_command(command)
            complete_stage(folder, stage)
            return 0
        manager = ProcessingJobs(self.root, runner)
        try:
            with self.assertRaises(ValueError):
                manager.start(self.folder, self.source, "analysis")
            self.assertEqual(calls, [])
            for index, stage in enumerate(("scenes", "transcription", "faces", "analysis")):
                manager.start(self.folder, self.source, stage)
                manager.executor.submit(lambda: None).result(3)
                self.assertEqual(len(calls), index + 1)
                status = public_status(self.folder)
                self.assertEqual(status["status"], "completed" if stage == "analysis" else "waiting")
                if stage != "analysis":
                    self.assertNotIn("process.analyze_frames", calls[-1])
                    # Retried/stale requests for the completed stage cannot advance.
                    manager.start(self.folder, self.source, stage)
                    self.assertEqual(len(calls), index + 1)
            self.assertIn("process.analyze_frames", calls[-1])
            self.assertIn("--service-tier", calls[-1])
            self.assertEqual(calls[-1][-1], "standard")
        finally:
            manager.close()

    def test_analysis_passes_selected_flex_tier_to_cli(self):
        calls = []
        manager = ProcessingJobs(self.root, lambda command, folder, progress: calls.append(command) or 0)
        try:
            complete_stage(self.folder, "scenes")
            complete_stage(self.folder, "transcription")
            complete_stage(self.folder, "faces")
            manager.start(self.folder, self.source, "analysis", "flex")
            manager.executor.submit(lambda: None).result(3)
        finally:
            manager.close()
        self.assertIn("--service-tier", calls[-1])
        self.assertEqual(calls[-1][-1], "flex")

    def test_flex_only_applies_to_analysis(self):
        manager = ProcessingJobs(self.root, lambda *args: 0)
        try:
            with self.assertRaises(ValueError):
                manager.start(self.folder, self.source, "scenes", "flex")
        finally:
            manager.close()

    def test_scene_progress_uses_decoded_frames_between_integer_percent_changes(self):
        state = {"status": "running", "phase": "scenes"}
        progress = Progress(self.folder, state)
        progress.consume("Detected: 784 | Progress:  36%|###6 | 70804/196069 [09:55, 89frames/s]")
        self.assertEqual(state["done"], 70804)
        self.assertEqual(state["total"], 196069)
        self.assertEqual(state["scene_count"], 785)
        progress.consume("Detected: 784 | Progress:  36%|###6 | 70813/196069 [09:55, 89frames/s]")
        self.assertEqual(state["done"], 70813)

    def test_status_polling_can_overlap_frequent_atomic_updates(self):
        from postprocess.ingestion import read_record
        state = {"status": "running", "phase": "frames", "done": 0, "total": 100}
        write_status(self.folder, state)
        stopped = threading.Event()
        invalid = []
        def poll():
            while not stopped.is_set():
                record = read_record(self.folder, "ingestion.json")
                if record.get("total") != 100 or not 0 <= record.get("done", -1) <= 100:
                    invalid.append(record)
        reader = threading.Thread(target=poll)
        reader.start()
        try:
            for done in range(101):
                state["done"] = done
                write_status(self.folder, state)
        finally:
            stopped.set(); reader.join(3)
        self.assertFalse(reader.is_alive())
        self.assertEqual(invalid, [])
        self.assertEqual(read_record(self.folder, "ingestion.json")["done"], 100)

    def test_failure_preserves_source_and_can_be_explicitly_resumed(self):
        manager = ProcessingJobs(self.root, lambda *args: 1)
        with self.assertLogs("postprocess.ingestion", level="ERROR"):
            manager.start(self.folder, self.source, "scenes"); manager.close()
        self.assertEqual(public_status(self.folder)["status"], "failed")
        self.assertTrue(self.source.is_file())
        def success(command, folder, progress):
            complete_stage(folder, "scenes")
            return 0
        retry = ProcessingJobs(self.root, success)
        retry.start(self.folder, self.source, "scenes"); retry.close()
        self.assertEqual(public_status(self.folder)["status"], "waiting")

    def test_abandoned_running_status_is_reported_as_interrupted_without_auto_retry(self):
        write_status(self.folder, {"status": "running", "phase": "transcription", "done": 15, "total": 30,
                                  "api_key": "private", "raw_log": "private"})
        status = public_status(self.folder)
        self.assertEqual(status["status"], "interrupted")
        self.assertEqual(status["progress"], .5)
        self.assertNotIn("private", json.dumps(status))

    def test_upload_saved_by_older_server_is_explicitly_not_started(self):
        (self.folder / "manifest.json").write_text('{"uploaded":true,"source_path":"source.mp4"}')
        status = public_status(self.folder)
        self.assertEqual(status["status"], "not_started")
        self.assertEqual(status["label"], "Ready to process")
        self.assertIsNone(status["progress"])
        self.assertNotIn("ingestion.json", [path.name for path in self.folder.iterdir()])


if __name__ == "__main__":
    unittest.main()
