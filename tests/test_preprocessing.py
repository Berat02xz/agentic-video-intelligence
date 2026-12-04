"""Run all tests with: python -m unittest preprocessing.test_preprocessing -v.

The media tests create tiny real videos. Pipeline tests replace speech recognition
with deterministic results, so the suite never downloads a model or uses a GPU.
"""

import json
import hashlib
import io
import os
import subprocess
import tempfile
import unittest
import wave
import zipfile
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np

from preprocessing.process_video import process_video
from preprocessing.faces import FaceSettings, analyze_faces, download_models, match_character, normalize_embedding, process_faces, reconcile_faces
from preprocessing.scenes import detect_scenes, extract_scene_frames
from preprocessing.storage import file_hash, load_json, register_video, save_json
from preprocessing.transcription import match_transcript_to_scenes, transcribe_audio
from preprocessing.video import extract_audio, get_ffmpeg, inspect_video


def timed_word(identifier, start, end, text):
    """Create a saved word record for matching tests."""
    return {"word_id": identifier, "start_time": start, "end_time": end,
            "text": text, "probability": 1.0}


def recognized_segment(start, end, text):
    """Create a minimal Faster-Whisper result without running a model."""
    from types import SimpleNamespace

    return SimpleNamespace(start=start, end=end, text=text, words=[
        SimpleNamespace(start=start, end=end, word=text, probability=1.0),
    ])


class StorageTests(unittest.TestCase):
    def test_unicode_json_round_trip(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "nested" / "transcript.json"
            contents = {"text": "Добар ден! Përshëndetje!"}
            save_json(path, contents)
            self.assertEqual(load_json(path), contents)
            self.assertFalse(path.with_suffix(".json.tmp").exists())

    def test_failed_json_write_preserves_previous_result(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "result.json"
            save_json(path, {"value": 1})
            with self.assertRaises(ValueError):
                save_json(path, {"value": float("nan")})
            self.assertEqual(load_json(path), {"value": 1})

    def test_registration_keeps_extension_and_reuses_identical_content(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "input.mkv"
            source.write_bytes(b"video content")
            folder, copied, identifier = register_video(source, root / "output")
            self.assertEqual(copied.name, "source.mkv")
            self.assertEqual(copied.read_bytes(), source.read_bytes())
            renamed = root / "renamed.mkv"
            renamed.write_bytes(source.read_bytes())
            self.assertEqual(register_video(renamed, root / "output")[0], folder)
            self.assertEqual(identifier, file_hash(source))


class TranscriptTests(unittest.TestCase):
    def setUp(self):
        self.scenes = [
            {"scene_id": "scene_0001", "start_time": 0.0, "end_time": 5.0},
            {"scene_id": "scene_0002", "start_time": 5.0, "end_time": 10.0},
        ]

    def test_sentence_crossing_cut_stays_whole_in_best_scene(self):
        transcript = {"segments": [{"segment_id": "t1", "start_time": 4.0,
                                     "end_time": 6.0, "text": "Across the cut", "words": [
                                         timed_word("w1", 4.0, 4.5, "Across"),
                                         timed_word("w2", 5.0, 5.3, " the"),
                                         timed_word("w3", 5.3, 6.0, " cut"),
                                     ]}]}
        result = match_transcript_to_scenes(self.scenes, transcript)
        self.assertEqual([scene["transcript_segment_ids"] for scene in result], [[], ["t1"]])
        self.assertEqual([scene["transcript_text"] for scene in result], ["", "Across the cut"])
        self.assertTrue(all("transcript_words" not in scene for scene in result))
        self.assertNotIn("transcript_text", self.scenes[0])

    def test_touching_boundaries_do_not_duplicate_speech(self):
        transcript = {"segments": [
            {"segment_id": "t1", "start_time": 1.0, "end_time": 5.0, "text": "First",
             "words": [timed_word("w1", 1.0, 5.0, "First")]},
            {"segment_id": "t2", "start_time": 5.0, "end_time": 7.0, "text": "Second",
             "words": [timed_word("w2", 5.0, 7.0, "Second")]},
        ]}
        result = match_transcript_to_scenes(self.scenes, transcript)
        self.assertEqual(result[0]["transcript_segment_ids"], ["t1"])
        self.assertEqual(result[1]["transcript_segment_ids"], ["t2"])

    def test_long_parent_segment_does_not_spread_short_phrase(self):
        transcript = {"segments": [{"segment_id": "t1", "start_time": 0.0,
                                    "end_time": 10.0, "text": "All treaties.", "words": [
                                        timed_word("w1", 6.0, 6.3, "All"),
                                        timed_word("w2", 6.3, 6.9, " treaties."),
                                    ]}]}
        result = match_transcript_to_scenes(self.scenes, transcript)
        self.assertEqual(result[0]["transcript_text"], "")
        self.assertEqual(result[1]["transcript_text"], "All treaties.")

    def test_utterance_crossing_cut_is_assigned_once_by_greatest_overlap(self):
        transcript = {"segments": [{"segment_id": "t1", "words": [
            timed_word("w1", 4.9, 5.4, "Hello"),
        ]}]}
        result = match_transcript_to_scenes(self.scenes, transcript)
        self.assertEqual([s["transcript_text"] for s in result], ["", "Hello"])

    def test_equal_speech_overlap_has_deterministic_single_assignment(self):
        transcript = {"segments": [{"segment_id": "t1", "words": [
            timed_word("w1", 4.5, 5.5, "Hello"),
        ]}]}
        result = match_transcript_to_scenes(self.scenes, transcript)
        self.assertEqual([s["transcript_text"] for s in result], ["Hello", ""])

    def test_zero_duration_word_at_cut_belongs_to_following_scene(self):
        transcript = {"segments": [{"segment_id": "t1", "words": [
            timed_word("w1", 5.0, 5.0, "Hello"),
        ]}]}
        result = match_transcript_to_scenes(self.scenes, transcript)
        self.assertEqual([s["transcript_text"] for s in result], ["", "Hello"])

    def test_legacy_transcript_is_rejected_instead_of_duplicated(self):
        with self.assertRaisesRegex(ValueError, "word timestamps"):
            match_transcript_to_scenes(self.scenes, {"segments": [
                {"segment_id": "t1", "start_time": 0, "end_time": 10, "text": "Hello"},
            ]})

    def test_matching_again_clears_previous_scene_text(self):
        original = [{**self.scenes[0], "transcript_text": "Old text",
                     "transcript_segment_ids": ["old"], "transcript_words": []}]
        transcript = {"segments": [{"segment_id": "t1", "words": [
            timed_word("w1", 1.0, 2.0, "New text"),
        ]}]}
        first = match_transcript_to_scenes(original, transcript)
        self.assertEqual(match_transcript_to_scenes(first, transcript), first)
        self.assertEqual(first[0]["transcript_text"], "New text")
        self.assertNotIn("transcript_words", first[0])

    def test_whole_sentence_uses_total_spoken_time_not_silence_or_word_count(self):
        transcript = {"segments": [{"segment_id": "t1", "start_time": 0, "end_time": 10,
                                    "text": "I am still here.", "words": [
                                        timed_word("w1", 1.0, 1.1, "I"),
                                        timed_word("w2", 1.1, 1.2, " am"),
                                        timed_word("w3", 1.2, 1.3, " still"),
                                        timed_word("w4", 6.0, 6.6, " here."),
                                    ]}]}
        result = match_transcript_to_scenes(self.scenes, transcript)
        self.assertEqual([s["transcript_text"] for s in result], ["", "I am still here."])

    def test_silent_scenes_have_empty_transcript(self):
        result = match_transcript_to_scenes(self.scenes, {"segments": []})
        self.assertEqual(result[0]["transcript_text"], "")
        self.assertEqual(result[1]["transcript_segment_ids"], [])

    def test_transcription_consumes_lazy_segments_and_preserves_timestamps(self):
        from types import SimpleNamespace

        consumed = []

        def segments():
            consumed.append(True)
            yield recognized_segment(1.5, 3.5, " Hello ")
            yield recognized_segment(4.0, 5.0, "   ")

        with patch("faster_whisper.WhisperModel") as model:
            model.return_value.transcribe.return_value = (
                segments(), SimpleNamespace(language="en", language_probability=0.9, duration=8.0),
            )
            result = transcribe_audio(Path("audio.wav"), model_name="tiny")
            self.assertTrue(model.return_value.transcribe.call_args.kwargs["word_timestamps"])
            self.assertEqual(model.return_value.transcribe.call_args.kwargs["vad_parameters"], {"threshold": .35})
            self.assertEqual(result["vad_parameters"], {"threshold": .35})
        self.assertEqual(consumed, [True])
        self.assertEqual(result["segments"], [{"segment_id": "transcript_0001",
                                              "start_time": 1.5, "end_time": 3.5, "text": "Hello",
                                              "words": [timed_word("transcript_0001_word_0001", 1.5, 3.5, " Hello ")]}])

    def test_model_timestamps_are_clamped_to_audio_duration(self):
        from types import SimpleNamespace

        segments = [
            recognized_segment(-1, 2, "Beginning"),
            recognized_segment(8, 15, "Ending"),
            recognized_segment(20, 25, "Outside"),
        ]
        with patch("faster_whisper.WhisperModel") as model:
            model.return_value.transcribe.return_value = (
                iter(segments), SimpleNamespace(language="en", language_probability=1.0, duration=10.0),
            )
            result = transcribe_audio(Path("audio.wav"), model_name="tiny")
        self.assertEqual([(s["start_time"], s["end_time"]) for s in result["segments"]], [(0, 2), (8, 10)])

    def test_custom_vad_threshold_and_disabled_filter_are_forwarded(self):
        from types import SimpleNamespace

        with patch("faster_whisper.WhisperModel") as model:
            model.return_value.transcribe.side_effect = lambda *args, **kwargs: (
                iter([]), SimpleNamespace(language="en", language_probability=1.0, duration=10.0),
            )
            transcribe_audio(Path("audio.wav"), vad_threshold=.25)
            self.assertEqual(model.return_value.transcribe.call_args.kwargs["vad_parameters"], {"threshold": .25})
            result = transcribe_audio(Path("audio.wav"), vad_filter=False)
            options = model.return_value.transcribe.call_args.kwargs
            self.assertFalse(options["vad_filter"])
            self.assertIsNone(options["vad_parameters"])
            self.assertIsNone(result["vad_parameters"])

    def test_invalid_vad_threshold_is_rejected_before_model_loading(self):
        with patch("faster_whisper.WhisperModel") as model:
            for threshold in (0, 1, -.1, float("nan"), float("inf"), True, "0.35"):
                with self.subTest(threshold=threshold), self.assertRaisesRegex(ValueError, "VAD threshold"):
                    transcribe_audio(Path("audio.wav"), vad_threshold=threshold)
            model.assert_not_called()

    @unittest.skipUnless(os.name == "nt", "Windows GPU library check")
    def test_missing_gpu_libraries_give_actionable_error(self):
        with patch("preprocessing.device.cuda_runtime_available", return_value=True), patch(
            "ctypes.WinDLL", side_effect=OSError("missing"),
        ):
            with self.assertRaisesRegex(RuntimeError, "INGESTION_DEVICE=cpu"):
                transcribe_audio(Path("audio.wav"), device="cuda")

    def test_whisper_model_load_retries_int8_after_cuda_failure(self):
        from types import SimpleNamespace

        segments = []
        with patch("preprocessing.transcription.resolve_ingestion_device", return_value=("cuda", False)), patch(
            "preprocessing.transcription.whisper_compute_type", return_value="float16"
        ), patch("faster_whisper.WhisperModel") as model:
            model.side_effect = [RuntimeError("float16 unsupported"), model.return_value]
            model.return_value.transcribe.return_value = (
                iter(segments), SimpleNamespace(language="en", language_probability=1.0, duration=1.0),
            )
            result = transcribe_audio(Path("audio.wav"), device="cuda", model_name="tiny")
        self.assertEqual(model.call_args_list[-1].kwargs["compute_type"], "int8")
        self.assertEqual(result["compute_type"], "int8")

    def test_transcription_records_requested_compute_type_when_load_succeeds(self):
        from types import SimpleNamespace

        with patch("preprocessing.transcription.resolve_ingestion_device", return_value=("cpu", False)), patch(
            "preprocessing.transcription.whisper_compute_type", return_value="int8"
        ), patch("faster_whisper.WhisperModel") as model:
            model.return_value.transcribe.return_value = (
                iter([]), SimpleNamespace(language="en", language_probability=1.0, duration=1.0),
            )
            result = transcribe_audio(Path("audio.wav"), model_name="tiny")
        self.assertEqual(result["compute_type"], "int8")


class PipelineTests(unittest.TestCase):
    """Exercise saved state and failures without expensive media/model work."""

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.source = self.root / "input.mp4"
        self.source.write_bytes(b"test video")
        self.output = self.root / "output"
        self.metadata = {"duration": 10, "frame_rate": 25, "width": 320,
                         "height": 240, "has_audio": True, "video_start_time": 0}
        self.transcript = {"status": "completed", "language": "en", "segments": [
            {"segment_id": "t1", "start_time": 1, "end_time": 3, "text": "Hello",
             "words": [timed_word("w1", 1, 3, "Hello")]},
        ]}
        targets = {
            "inspect_video": {"return_value": self.metadata},
            "detect_scenes": {"side_effect": lambda *args: [{
                "scene_id": "scene_0001", "start_time": 0, "end_time": 10,
                "start_frame": 0, "end_frame": 250, "frames": [],
            }]},
            "extract_scene_frames": {"side_effect": self.fake_frames},
            "process_faces": {"side_effect": self.fake_faces},
            "extract_audio": {"side_effect": lambda source, path, start: path.write_bytes(b"audio")},
            "transcribe_audio": {"side_effect": lambda *args: json.loads(json.dumps(self.transcript))},
        }
        self.mocks = {}
        for name, options in targets.items():
            patcher = patch("preprocessing.process_video." + name, **options)
            self.mocks[name] = patcher.start()
            self.addCleanup(patcher.stop)

    @staticmethod
    def fake_faces(scenes, folder, **options):
        result = {"status": "completed", "characters": [], "frames": [
            {"path": frame["path"], "faces": []} for scene in scenes for frame in scene["frames"]]}
        save_json(folder / "characters.json", result)
        return result

    @staticmethod
    def fake_frames(source, scenes, folder):
        path = folder / "frames" / "scene_0001.jpg"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(b"jpeg")
        scenes[0]["frames"] = [{"timestamp": 5.0, "path": "frames/scene_0001.jpg"}]
        return scenes

    def run_pipeline(self, **options):
        return process_video(self.source, self.output, **options)

    def test_complete_run_saves_linked_outputs_and_logs(self):
        with self.assertLogs("preprocessing", level="INFO") as captured:
            folder = self.run_pipeline()
        self.assertEqual(load_json(folder / "manifest.json")["status"], "completed")
        self.assertEqual(load_json(folder / "scenes.json")["scenes"][0]["transcript_text"], "Hello")
        self.assertTrue((folder / "processing.log").is_file())
        for step in range(1, 8):
            self.assertTrue(any(f"[{step}/7]" in line for line in captured.output))
        self.assertEqual(load_json(folder / "manifest.json")["stages"]["faces"]["status"], "completed")
        self.assertEqual(load_json(folder / "scenes.json")["scenes"][0]["frames"][0]["faces"], [])

    def test_web_upload_keeps_original_filename_when_preprocessing_its_stored_source(self):
        folder, source, _ = register_video(self.source, self.output)
        save_json(folder / "manifest.json", {"original_filename": "My uploaded film.mp4", "source_path": source.name, "uploaded": True})
        process_video(source, self.output)
        self.assertEqual(load_json(folder / "manifest.json")["original_filename"], "My uploaded film.mp4")

    def test_skip_faces_clears_previous_frame_mappings(self):
        folder = self.run_pipeline()
        document = load_json(folder / "scenes.json")
        document["scenes"][0]["frames"][0]["faces"] = [{"character_id": "character_001"}]
        save_json(folder / "scenes.json", document)
        self.run_pipeline(skip_faces=True)
        self.mocks["process_faces"].assert_called_once()
        self.assertEqual(load_json(folder / "scenes.json")["scenes"][0]["frames"][0]["faces"], [])
        self.assertEqual(load_json(folder / "manifest.json")["stages"]["faces"]["status"], "skipped")

    def test_pipeline_lock_prevents_concurrent_output_writes(self):
        from filelock import FileLock, Timeout

        folder = self.output / file_hash(self.source)
        folder.mkdir(parents=True)
        with FileLock(folder / ".preprocessing.lock"):
            with self.assertRaises(Timeout):
                self.run_pipeline()
        self.mocks["detect_scenes"].assert_not_called()

    def test_rerun_reuses_completed_expensive_stages(self):
        self.run_pipeline()
        self.run_pipeline()
        self.mocks["detect_scenes"].assert_called_once()
        self.mocks["extract_audio"].assert_called_once()
        self.mocks["transcribe_audio"].assert_called_once()

    def test_manual_stages_stop_between_scenes_transcription_and_faces(self):
        folder = self.run_pipeline(stage="scenes")
        self.mocks["detect_scenes"].assert_called_once()
        self.mocks["process_faces"].assert_not_called()
        self.mocks["extract_audio"].assert_not_called()
        self.mocks["transcribe_audio"].assert_not_called()
        self.run_pipeline(stage="transcription")
        self.mocks["detect_scenes"].assert_called_once()
        self.mocks["transcribe_audio"].assert_called_once()
        self.mocks["process_faces"].assert_not_called()
        self.assertEqual(load_json(folder / "scenes.json")["scenes"][0]["transcript_text"], "Hello")
        self.run_pipeline(stage="faces")
        self.mocks["process_faces"].assert_called_once()
        self.mocks["transcribe_audio"].assert_called_once()
        self.assertEqual(load_json(folder / "scenes.json")["scenes"][0]["transcript_text"], "Hello")
        self.assertEqual(load_json(folder / "manifest.json")["status"], "completed")

    def test_manual_faces_cannot_run_before_transcription(self):
        self.run_pipeline(stage="scenes")
        with self.assertRaisesRegex(ValueError, "transcription first"):
            self.run_pipeline(stage="faces")
        self.mocks["process_faces"].assert_not_called()

    def test_changed_threshold_rebuilds_scenes_but_reuses_transcript(self):
        self.run_pipeline()
        self.run_pipeline(threshold=20)
        self.assertEqual(self.mocks["detect_scenes"].call_count, 2)
        self.mocks["transcribe_audio"].assert_called_once()

    def test_changed_model_retranscribes_but_reuses_scenes(self):
        self.run_pipeline()
        self.run_pipeline(model_name="tiny")
        self.assertEqual(self.mocks["transcribe_audio"].call_count, 2)
        self.mocks["detect_scenes"].assert_called_once()

    def test_legacy_cache_regenerates_transcription_but_keeps_frames(self):
        folder = self.run_pipeline()
        manifest = load_json(folder / "manifest.json")
        settings = manifest["stages"]["transcription"]["settings"]
        settings.pop("version")
        settings.pop("word_timestamps")
        save_json(folder / "manifest.json", manifest)
        self.run_pipeline()
        self.assertEqual(self.mocks["transcribe_audio"].call_count, 2)
        self.mocks["extract_scene_frames"].assert_called_once()

    def test_changed_vad_setting_regenerates_transcription(self):
        self.run_pipeline()
        self.run_pipeline(vad_filter=False)
        self.assertEqual(self.mocks["transcribe_audio"].call_count, 2)
        self.assertFalse(self.mocks["transcribe_audio"].call_args.args[4])
        self.mocks["detect_scenes"].assert_called_once()

    def test_changed_vad_threshold_retranscribes_and_then_reuses_cache(self):
        self.run_pipeline()
        folder = self.run_pipeline(vad_threshold=.25)
        self.run_pipeline(vad_threshold=.25)
        self.assertEqual(self.mocks["transcribe_audio"].call_count, 2)
        self.assertEqual(self.mocks["transcribe_audio"].call_args.args[5], .25)
        settings = load_json(folder / "manifest.json")["stages"]["transcription"]["settings"]
        self.assertEqual(settings["vad_parameters"], {"threshold": .25})
        self.mocks["detect_scenes"].assert_called_once()
        self.mocks["extract_audio"].assert_called_once()

    def test_missing_frame_rebuilds_scene_outputs(self):
        folder = self.run_pipeline()
        (folder / "frames" / "scene_0001.jpg").unlink()
        self.run_pipeline()
        self.assertEqual(self.mocks["extract_scene_frames"].call_count, 2)

    def test_corrupt_scene_json_is_rebuilt(self):
        folder = self.run_pipeline()
        (folder / "scenes.json").write_text("invalid JSON", encoding="utf-8")
        self.run_pipeline()
        self.assertEqual(self.mocks["detect_scenes"].call_count, 2)

    def test_force_rebuilds_all_stages(self):
        self.run_pipeline()
        self.run_pipeline(force=True)
        self.assertEqual(self.mocks["detect_scenes"].call_count, 2)
        self.assertEqual(self.mocks["extract_audio"].call_count, 2)
        self.assertEqual(self.mocks["transcribe_audio"].call_count, 2)

    def test_transcription_failure_is_saved_and_can_resume(self):
        self.mocks["transcribe_audio"].side_effect = RuntimeError("model unavailable")
        with self.assertRaisesRegex(RuntimeError, "model unavailable"):
            self.run_pipeline()
        folder = self.output / file_hash(self.source)
        manifest = load_json(folder / "manifest.json")
        self.assertEqual(manifest["status"], "failed")
        self.assertEqual(manifest["stages"]["transcription"]["status"], "failed")
        self.mocks["transcribe_audio"].side_effect = lambda *args: self.transcript
        self.run_pipeline()
        self.mocks["detect_scenes"].assert_called_once()
        self.assertEqual(load_json(folder / "manifest.json")["status"], "completed")

    def test_no_audio_skips_transcription_and_finishes(self):
        self.metadata["has_audio"] = False
        folder = self.run_pipeline()
        self.mocks["extract_audio"].assert_not_called()
        self.mocks["transcribe_audio"].assert_not_called()
        self.assertEqual(load_json(folder / "transcript.json")["reason"], "no_audio")
        self.assertEqual(load_json(folder / "manifest.json")["status"], "completed")

    def test_explicit_skip_is_partial_and_later_run_transcribes(self):
        folder = self.run_pipeline(skip_transcription=True)
        self.assertEqual(load_json(folder / "manifest.json")["status"], "partial")
        self.mocks["transcribe_audio"].assert_not_called()
        self.run_pipeline()
        self.mocks["detect_scenes"].assert_called_once()
        self.mocks["transcribe_audio"].assert_called_once()

    def test_skip_after_completed_transcription_does_not_reuse_empty_result(self):
        self.run_pipeline()
        self.run_pipeline(skip_transcription=True)
        folder = self.run_pipeline()
        self.assertEqual(self.mocks["transcribe_audio"].call_count, 2)
        self.assertEqual(load_json(folder / "scenes.json")["scenes"][0]["transcript_text"], "Hello")

    def test_missing_input_fails_before_creating_output(self):
        with self.assertRaises(FileNotFoundError):
            process_video(self.root / "missing.mp4", self.output)
        self.assertFalse(self.output.exists())

    def test_invalid_settings_fail_before_creating_output(self):
        for options in ({"threshold": -1}, {"threshold": float("nan")},
                        {"min_scene_seconds": 0}, {"device": "unknown"}):
            with self.subTest(options=options), self.assertRaises(ValueError):
                self.run_pipeline(**options)
        self.assertFalse(self.output.exists())

    def test_empty_input_fails_before_creating_output(self):
        self.source.write_bytes(b"")
        with self.assertRaisesRegex(ValueError, "empty"):
            self.run_pipeline()
        self.assertFalse(self.output.exists())


class FaceTests(unittest.TestCase):
    """Exercise matching and persistence without downloading or running models."""

    def setUp(self):
        from unittest.mock import MagicMock

        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.folder = Path(self.temporary.name)
        self.settings = FaceSettings()
        # A deterministic textured image passes the sharpness gate.
        rng = np.random.default_rng(10)
        self.image = rng.integers(0, 256, (112, 112, 3), dtype=np.uint8)
        self.models = MagicMock()
        face = np.array([10, 10, 80, 80, 30, 30, 60, 30, 45, 45, 30, 60, 60, 60, .99], dtype=np.float32)
        self.models.detect.return_value = [face]
        self.models.align.return_value = self.image
        self.models.embed.return_value = np.array([1., 0., 0.], dtype=np.float32)
        self.characters = []

    def scenes(self):
        result = []
        for index in range(3):
            path = self.folder / f"frame_{index}.jpg"
            success, encoded = cv2.imencode(".jpg", self.image)
            self.assertTrue(success)
            encoded.tofile(str(path))
            result.append({"scene_id": f"scene_{index}", "frames": [{"path": path.name}]})
        return result

    def test_repeated_clear_face_reuses_one_character_and_one_crop(self):
        first = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        second = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(len(self.characters), 1)
        self.assertEqual(len(list((self.folder / "faces").glob("*.jpg"))), 1)
        self.assertEqual(first[0]["character_id"], second[0]["character_id"])
        self.assertEqual(second[0]["match_status"], "matched")
        self.assertEqual(first[0]["bbox"], [10, 10, 80, 80])

    def test_blurry_and_small_faces_never_enter_bank(self):
        self.models.align.return_value = np.zeros_like(self.image)
        blurry = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(blurry[0]["quality_reason"], "blurry")
        self.models.detect.return_value[0][2:4] = 20
        small = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(small[0]["quality_reason"], "too_small")
        self.models.embed.assert_not_called()
        self.assertEqual(self.characters, [])
        self.assertFalse((self.folder / "faces").exists())

    def test_new_matched_uncertain_and_competing_matches(self):
        bank = [{"character_id": "character_001", "embedding": [1., 0., 0.]}]
        self.assertEqual(match_character([0., 1., 0.], bank, self.settings)[1], "new")
        self.assertEqual(match_character([.8, .6, 0.], bank, self.settings)[:2], ("character_001", "matched"))
        self.assertEqual(match_character([.325, .946, 0.], bank, self.settings)[:2], (None, "uncertain"))
        bank.append({"character_id": "character_002", "embedding": [.99, .1, 0.]})
        self.assertEqual(match_character([1., 0., 0.], bank, self.settings)[:2], (None, "uncertain"))

    def test_lower_threshold_accepts_clear_matches_but_rejects_competitors(self):
        bank = [{"character_id": "character_001", "embedding": [1., 0., 0.]}]
        query = [.37, .929, 0.]
        self.assertEqual(match_character(query, bank, FaceSettings(match_similarity=.40))[:2],
                         (None, "uncertain"))
        self.assertEqual(match_character(query, bank, self.settings)[:2],
                         ("character_001", "matched"))
        # Passing the lower threshold still requires a clear lead over other IDs.
        bank.append({"character_id": "character_002", "embedding": [.99, 0., .141]})
        self.assertEqual(match_character(query, bank, self.settings)[:2], (None, "uncertain"))

    def test_two_detections_in_one_frame_cannot_silently_share_character(self):
        self.models.detect.return_value *= 2
        result = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(result[0]["character_id"], "character_001")
        self.assertIsNone(result[1]["character_id"])
        self.assertEqual(result[1]["match_status"], "uncertain")
        self.assertEqual(len(self.characters), 1)

    def test_interrupted_run_resumes_ids_and_completed_run_skips_models(self):
        scenes = self.scenes()
        self.models.embed.side_effect = [np.array([1., 0., 0.]), RuntimeError("interrupted")]
        with patch("preprocessing.faces.FaceModels", return_value=self.models):
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                process_faces(scenes, self.folder)
        state = load_json(self.folder / "characters.json")
        self.assertEqual((len(state["frames"]), len(state["characters"])), (1, 1))
        self.models.embed.side_effect = None
        with patch("preprocessing.faces.FaceModels", return_value=self.models):
            result = process_faces(scenes, self.folder)
        self.assertEqual(result["status"], "completed")
        self.assertEqual(len(result["characters"]), 1)
        self.assertEqual([frame["faces"][0]["character_id"] for frame in result["frames"]], ["character_001"] * 3)
        with patch("preprocessing.faces.FaceModels") as constructor:
            self.assertEqual(process_faces(scenes, self.folder), result)
        constructor.assert_not_called()

    def test_changed_frame_invalidates_face_cache(self):
        scenes = self.scenes()
        with patch("preprocessing.faces.FaceModels", return_value=self.models):
            first = process_faces(scenes, self.folder)
            success, encoded = cv2.imencode(".jpg", np.zeros_like(self.image))
            encoded.tofile(str(self.folder / "frame_1.jpg"))
            second = process_faces(scenes, self.folder)
        self.assertNotEqual(first["signature"], second["signature"])
        self.assertEqual(self.models.detect.call_count, 6)

    def test_missing_reference_and_corrupt_checkpoint_are_rebuilt(self):
        scenes = self.scenes()
        with patch("preprocessing.faces.FaceModels", return_value=self.models):
            process_faces(scenes, self.folder)
            (self.folder / "faces/character_001.jpg").unlink()
            rebuilt = process_faces(scenes, self.folder)
            self.assertEqual(len(rebuilt["characters"]), 1)
            (self.folder / "characters.json").write_text("invalid json", encoding="utf-8")
            self.assertEqual(process_faces(scenes, self.folder)["status"], "completed")
        self.assertEqual(self.models.detect.call_count, 9)

    def test_invalid_embedding_and_settings_are_rejected(self):
        for vector in ([], [0., 0.], [float("nan"), 1.]):
            with self.subTest(vector=vector), self.assertRaises(ValueError):
                normalize_embedding(vector)
        for settings in (FaceSettings(match_similarity=.2), FaceSettings(min_sharpness=float("nan")),
                         FaceSettings(min_face_size=0)):
            with self.assertRaises(ValueError):
                settings.validate()

    def test_model_download_is_atomic_verified_and_reused(self):
        content = b"verified model content"
        checksum = hashlib.sha256(content).hexdigest()
        model = {"test": ("test", "model.onnx", checksum)}
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr("test/model.onnx", content)
        package = buffer.getvalue()
        package_hash = hashlib.sha256(package).hexdigest()
        with patch("preprocessing.faces.MODELS", model), patch("preprocessing.faces.PACKAGE_SHA256", package_hash), \
                patch("urllib.request.urlopen", return_value=io.BytesIO(package)) as fetch:
            paths = download_models(self.folder / "models")
            self.assertEqual(paths["test"].read_bytes(), content)
            self.assertEqual(download_models(self.folder / "models"), paths)
            fetch.assert_called_once()
        paths["test"].write_bytes(b"damaged")
        (self.folder / "models/buffalo_m.zip").write_bytes(b"damaged archive")
        with patch("preprocessing.faces.MODELS", model), patch("urllib.request.urlopen", return_value=io.BytesIO(b"wrong")):
            with self.assertRaisesRegex(RuntimeError, "Cannot prepare"):
                download_models(self.folder / "models")
        self.assertEqual(paths["test"].read_bytes(), b"damaged")
        self.assertFalse(paths["test"].with_suffix(".download").exists())
        self.assertFalse((self.folder / "models/buffalo_m.download").exists())

    def test_matching_uses_multiple_views_without_creating_a_second_id(self):
        bank = [{"character_id": "character_001", "embedding": [1., 0., 0.],
                 "prototypes": [[1., 0., 0.], [.7, .714, 0.]]}]
        self.assertEqual(match_character([0., 1., 0.], bank, self.settings)[:2],
                         ("character_001", "matched"))

    def test_reference_bank_only_learns_from_confident_matches(self):
        analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.models.embed.return_value = np.array([.8, .6, 0.])
        analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(len(self.characters[0]["prototypes"]), 2)
        # This matches, but its weaker score must not become a new reference.
        self.models.embed.return_value = np.array([.5, 0., .866])
        result = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(result[0]["match_status"], "matched")
        self.assertEqual(len(self.characters[0]["prototypes"]), 2)

    def test_weaker_face_can_match_but_cannot_create_a_reference(self):
        self.models.detect.return_value[0][2:4] = 50
        result = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(result[0]["quality_reason"], "weak_reference")
        self.assertEqual(len(self.characters), 0)
        self.characters.append({"character_id": "character_001", "embedding": [1., 0., 0.]})
        result = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(result[0]["character_id"], "character_001")

    def test_strong_profile_cannot_seed_the_reference_bank(self):
        self.models.detect.return_value[0][8:10] = [65, 40]
        result = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(result[0]["quality_reason"], "profile_reference")
        self.assertEqual(self.characters, [])
        self.characters.append({"character_id": "character_001", "embedding": [1., 0., 0.]})
        result = analyze_faces(self.image, self.models, self.characters, self.folder, self.settings)
        self.assertEqual(result[0]["character_id"], "character_001")

    def test_second_pass_links_an_earlier_face_to_a_later_character(self):
        scenes = self.scenes()
        self.models.embed.side_effect = [np.array(vector) for vector in
                                       ([1., 0., 0.], [.325, .946, 0.], [0., 1., 0.])]
        with patch("preprocessing.faces.FaceModels", return_value=self.models):
            result = process_faces(scenes, self.folder)
        faces = [frame["faces"][0] for frame in result["frames"]]
        self.assertEqual([face["character_id"] for face in faces],
                         ["character_001", "character_002", "character_002"])
        self.assertTrue(faces[1]["matched_on_second_pass"])
        # Query embeddings stay in the local bank, not in scene face metadata.
        self.assertNotIn("embedding", faces[1])

    def test_second_pass_preserves_same_frame_identity_exclusion(self):
        self.models.detect.return_value *= 2
        with patch("preprocessing.faces.FaceModels", return_value=self.models):
            result = process_faces(self.scenes(), self.folder)
        for frame in result["frames"]:
            self.assertEqual(frame["faces"][0]["character_id"], "character_001")
            self.assertIsNone(frame["faces"][1]["character_id"])

    def test_second_pass_revokes_a_match_when_a_later_character_is_a_competitor(self):
        face = {"face_id": "face_01", "character_id": "character_001", "match_status": "matched"}
        state = {"characters": [
            {"character_id": "character_001", "embedding": [1., 0., 0.]},
            {"character_id": "character_002", "embedding": [0., 1., 0.]},
        ], "frames": [{"faces": [face], "queries": [{"face_id": "face_01", "embedding": [.7, .714, 0.]}]}]}
        reconcile_faces(state, self.settings)
        self.assertIsNone(face["character_id"])
        self.assertEqual(face["match_status"], "uncertain")


class MediaTests(unittest.TestCase):
    """Use real decoding, detection, JPEG encoding, and FFmpeg audio extraction."""

    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temporary.name)
        cls.video = cls.root / "two_scenes.mp4"
        command = [
            get_ffmpeg(), "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "color=c=red:s=160x120:r=25:d=1",
            "-f", "lavfi", "-i", "color=c=blue:s=160x120:r=25:d=1",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=2",
            "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
            "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-shortest", str(cls.video),
        ]
        subprocess.run(command, capture_output=True, check=True)

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def test_metadata_and_real_cut_detection(self):
        metadata = inspect_video(self.video)
        self.assertTrue(metadata["has_audio"])
        self.assertAlmostEqual(metadata["duration"], 2.0, places=1)
        scenes = detect_scenes(self.video)
        self.assertEqual(len(scenes), 2)
        self.assertAlmostEqual(scenes[0]["end_time"], 1.0, places=2)

    def test_saved_jpegs_match_scene_colors_and_timestamps(self):
        import cv2

        scenes = detect_scenes(self.video)
        folder = self.root / "frame_output"
        result = extract_scene_frames(self.video, scenes, folder)
        for scene in result:
            frame = scene["frames"][0]
            self.assertGreaterEqual(frame["timestamp"], scene["start_time"])
            self.assertLess(frame["timestamp"], scene["end_time"])
        red = cv2.imread(str(folder / result[0]["frames"][0]["path"]))
        blue = cv2.imread(str(folder / result[1]["frames"][0]["path"]))
        self.assertGreater(red[:, :, 2].mean(), 200)
        self.assertGreater(blue[:, :, 0].mean(), 200)

    def test_extracted_audio_is_mono_16khz(self):
        audio = self.root / "audio.wav"
        extract_audio(self.video, audio)
        with wave.open(str(audio)) as output:
            self.assertEqual(output.getnchannels(), 1)
            self.assertEqual(output.getframerate(), 16000)
            self.assertAlmostEqual(output.getnframes() / 16000, 2.0, delta=0.15)

    def test_uncut_video_is_one_scene_and_pipeline_handles_no_audio(self):
        silent = self.root / "silent.mp4"
        subprocess.run([
            get_ffmpeg(), "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "color=c=green:s=160x120:r=25:d=1",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", str(silent),
        ], capture_output=True, check=True)
        folder = process_video(silent, self.root / "silent_output", skip_faces=True)
        scenes = load_json(folder / "scenes.json")["scenes"]
        self.assertEqual(len(scenes), 1)
        self.assertEqual(scenes[0]["transcript_text"], "")
        self.assertFalse((folder / "audio.wav").exists())
        self.assertEqual(load_json(folder / "manifest.json")["status"], "completed")

    def test_delayed_audio_keeps_leading_silence(self):
        from array import array

        delayed = self.root / "delayed.mkv"
        subprocess.run([
            get_ffmpeg(), "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "color=c=green:s=160x120:r=25:d=2",
            "-itsoffset", "0.75", "-f", "lavfi", "-i",
            "sine=frequency=440:sample_rate=16000:duration=1",
            "-c:v", "libx264", "-c:a", "pcm_s16le", str(delayed),
        ], capture_output=True, check=True)
        metadata = inspect_video(delayed)
        audio = self.root / "delayed.wav"
        extract_audio(delayed, audio, metadata["video_start_time"])
        with wave.open(str(audio)) as output:
            samples = array("h", output.readframes(output.getnframes()))
        self.assertEqual(max(abs(value) for value in samples[:8000]), 0)
        self.assertGreater(max(abs(value) for value in samples[14000:16000]), 1000)


if __name__ == "__main__":
    unittest.main()
