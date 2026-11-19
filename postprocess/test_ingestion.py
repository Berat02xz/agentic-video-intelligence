"""Queue and progress tests use fake CLIs; no models or paid requests run."""
import json
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from .ingestion import ProcessingJobs, Progress, public_status, write_status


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

    def test_one_active_run_per_project_and_durable_completion(self):
        entered, release = threading.Event(), threading.Event()
        calls = []
        def runner(command, folder, progress):
            calls.append(command)
            entered.set(); release.wait(3)
            complete_stage(folder, command[-1])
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
        self.assertEqual(calls[0][-2:], ["--stage", "scenes"])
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
            stage = "analysis" if "process.analyze_frames" in command else command[-1]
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
        from .ingestion import read_record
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
