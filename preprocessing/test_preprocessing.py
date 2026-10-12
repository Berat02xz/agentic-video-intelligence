"""Run all tests with: python -m unittest preprocessing.test_preprocessing -v.

The media tests create tiny real videos. Pipeline tests replace speech recognition
with deterministic results, so the suite never downloads a model or uses a GPU.
"""

import json
import os
import subprocess
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from .process_video import process_video
from .scenes import detect_scenes, extract_scene_frames
from .storage import file_hash, load_json, register_video, save_json
from .transcription import match_transcript_to_scenes, transcribe_audio
from .video import extract_audio, get_ffmpeg, inspect_video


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

    @unittest.skipUnless(os.name == "nt", "Windows GPU library check")
    def test_missing_gpu_libraries_give_actionable_error(self):
        with patch("ctypes.WinDLL", side_effect=OSError("missing")):
            with self.assertRaisesRegex(RuntimeError, "--device cpu"):
                transcribe_audio(Path("audio.wav"), device="cuda")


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
            "extract_audio": {"side_effect": lambda source, path, start: path.write_bytes(b"audio")},
            "transcribe_audio": {"side_effect": lambda *args: json.loads(json.dumps(self.transcript))},
        }
        self.mocks = {}
        for name, options in targets.items():
            patcher = patch("preprocessing.process_video." + name, **options)
            self.mocks[name] = patcher.start()
            self.addCleanup(patcher.stop)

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
        for step in range(1, 7):
            self.assertTrue(any(f"[{step}/6]" in line for line in captured.output))

    def test_rerun_reuses_completed_expensive_stages(self):
        self.run_pipeline()
        self.run_pipeline()
        self.mocks["detect_scenes"].assert_called_once()
        self.mocks["extract_audio"].assert_called_once()
        self.mocks["transcribe_audio"].assert_called_once()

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
        self.assertFalse(self.mocks["transcribe_audio"].call_args.args[-1])
        self.mocks["detect_scenes"].assert_called_once()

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
        folder = process_video(silent, self.root / "silent_output")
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
