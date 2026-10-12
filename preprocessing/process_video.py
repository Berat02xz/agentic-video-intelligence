"""Run preprocessing: python -m preprocessing.process_video VIDEO_PATH."""

import argparse
import logging
import math
import time
from datetime import datetime, timezone
from pathlib import Path

from .scenes import detect_scenes, extract_scene_frames
from .storage import load_json, register_video, save_json
from .transcription import TRANSCRIPTION_VERSION, match_transcript_to_scenes, transcribe_audio
from .video import extract_audio, inspect_video

LOGGER = logging.getLogger(__name__)
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / "data"
PIPELINE_VERSION = 1


def process_video(
    source: Path, output_root: Path = DEFAULT_OUTPUT, *,
    threshold: float = 27.0, min_scene_seconds: float = 0.6,
    model_name: str = "small", device: str = "cpu", language: str | None = None,
    skip_transcription: bool = False, force: bool = False, vad_filter: bool = True,
) -> Path:
    """Process a local file and return its output directory, resuming saved stages."""
    source = Path(source).resolve()
    if not source.is_file():
        raise FileNotFoundError(f"Video does not exist: {source}")
    if source.stat().st_size == 0:
        raise ValueError("The input video is empty.")
    if not math.isfinite(threshold) or threshold <= 0:
        raise ValueError("Scene threshold must be a positive finite number.")
    if not math.isfinite(min_scene_seconds) or min_scene_seconds <= 0:
        raise ValueError("Minimum scene duration must be a positive finite number.")
    if device not in {"cpu", "cuda"}:
        raise ValueError("Device must be 'cpu' or 'cuda'.")

    LOGGER.info("[1/6] Registering video")
    folder, stored_source, video_id = register_video(source, Path(output_root).resolve())
    # Both CLI users and future workers get a log file per video.
    file_handler = logging.FileHandler(folder / "processing.log", encoding="utf-8")
    file_handler.setFormatter(logging.Formatter("%(asctime)s | %(levelname)s | %(message)s"))
    package_logger = logging.getLogger("preprocessing")
    package_logger.addHandler(file_handler)
    manifest_path = folder / "manifest.json"
    try:
        if manifest_path.exists():
            manifest = load_json(manifest_path)
        else:
            manifest = {"pipeline_version": PIPELINE_VERSION, "stages": {}}
        if manifest.get("pipeline_version") != PIPELINE_VERSION:
            manifest = {"pipeline_version": PIPELINE_VERSION, "stages": {}}
        manifest.update({
            "video_id": video_id, "original_filename": source.name,
            "source_path": stored_source.name, "status": "processing", "error": None,
            "current_stage": "inspection",
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        save_json(manifest_path, manifest)

        def run_stage(name: str, settings: dict, operation):
            """Reuse a completed stage only when settings and its files still match."""
            previous = manifest["stages"].get(name, {})
            artifacts = previous.get("artifacts", [])
            if (
                not force and previous.get("status") == "completed"
                and previous.get("settings") == settings and artifacts
                and all((folder / path).is_file() and (folder / path).stat().st_size > 0
                        for path in artifacts)
            ):
                try:
                    result = load_json(folder / previous["result_path"]) if previous.get("result_path") else None
                except (ValueError, OSError):
                    LOGGER.warning("Saved %s result is unreadable; rebuilding it", name)
                else:
                    LOGGER.info("Reusing completed %s stage", name)
                    return result
            manifest["current_stage"] = name
            manifest["stages"][name] = {"status": "running", "settings": settings}
            save_json(manifest_path, manifest)
            started = time.monotonic()
            result, artifacts, result_path = operation()
            manifest["stages"][name].update({
                "status": "completed", "artifacts": artifacts, "result_path": result_path,
                "duration_seconds": round(time.monotonic() - started, 3),
            })
            save_json(manifest_path, manifest)
            LOGGER.info("Completed %s in %.1f seconds", name, time.monotonic() - started)
            return result

        LOGGER.info("[2/6] Inspecting video")
        metadata = inspect_video(stored_source)
        manifest["metadata"] = metadata
        save_json(manifest_path, manifest)
        LOGGER.info("Video: %.1fs, %dx%d, %.3f fps, audio=%s", metadata["duration"],
                    metadata["width"], metadata["height"], metadata["frame_rate"], metadata["has_audio"])

        LOGGER.info("[3/6] Detecting scenes and saving representative frames")

        def prepare_scenes():
            scenes = detect_scenes(stored_source, threshold, min_scene_seconds)
            scenes = extract_scene_frames(stored_source, scenes, folder)
            result = {"video_id": video_id, "scenes": scenes}
            save_json(folder / "scenes.json", result)
            artifacts = ["scenes.json"] + [frame["path"] for scene in scenes for frame in scene["frames"]]
            return result, artifacts, "scenes.json"

        scene_result = run_stage("scenes", {
            "threshold": threshold, "min_scene_seconds": min_scene_seconds,
        }, prepare_scenes)

        LOGGER.info("[4/6] Extracting audio")
        if metadata["has_audio"]:
            def prepare_audio():
                extract_audio(stored_source, folder / "audio.wav", metadata["video_start_time"])
                return None, ["audio.wav"], None

            run_stage("audio", {"sample_rate": 16000, "channels": 1}, prepare_audio)
        else:
            LOGGER.info("No audio track; skipping audio extraction")
            manifest["stages"]["audio"] = {"status": "skipped", "reason": "no_audio"}

        LOGGER.info("[5/6] Transcribing speech")
        if not metadata["has_audio"] or skip_transcription:
            reason = "no_audio" if not metadata["has_audio"] else "requested_by_user"
            transcript = {"status": "skipped", "reason": reason, "language": None, "segments": []}
            save_json(folder / "transcript.json", transcript)
            # A skipped stage must not retain an earlier completed cache entry.
            manifest["stages"]["transcription"] = {"status": "skipped", "reason": reason}
            LOGGER.info("Skipping transcription: %s", reason)
        else:
            def prepare_transcript():
                result = transcribe_audio(folder / "audio.wav", model_name, device, language, vad_filter)
                save_json(folder / "transcript.json", result)
                return result, ["transcript.json"], "transcript.json"

            transcript = run_stage("transcription", {
                "model": model_name, "device": device, "language": language,
                "compute_type": "int8", "vad_filter": vad_filter, "beam_size": 5,
                "word_timestamps": True, "version": TRANSCRIPTION_VERSION,
            }, prepare_transcript)

        LOGGER.info("[6/6] Matching transcript segments to scenes")
        scene_result["scenes"] = match_transcript_to_scenes(scene_result["scenes"], transcript)
        save_json(folder / "scenes.json", scene_result)
        manifest.update({
            "status": "partial" if metadata["has_audio"] and skip_transcription else "completed",
            "current_stage": None, "updated_at": datetime.now(timezone.utc).isoformat(),
        })
        save_json(manifest_path, manifest)
        LOGGER.info("Finished: %d scenes, %d transcript segments", len(scene_result["scenes"]), len(transcript["segments"]))
        LOGGER.info("Results saved to %s", folder)
        return folder
    except (Exception, KeyboardInterrupt) as error:
        # Save the failure so the next run can reuse earlier successful stages.
        if "manifest" in locals():
            stage = manifest.get("current_stage")
            if stage and manifest["stages"].get(stage, {}).get("status") == "running":
                manifest["stages"][stage]["status"] = "failed"
            manifest.update({"status": "failed", "error": str(error) or "Interrupted by user"})
            save_json(manifest_path, manifest)
        LOGGER.error("Processing failed: %s", str(error) or "Interrupted by user")
        raise
    finally:
        package_logger.removeHandler(file_handler)
        file_handler.close()


def main() -> int:
    """Parse CLI options and report failures with a nonzero exit status."""
    parser = argparse.ArgumentParser(description="Save video scenes, frames, and timestamped speech.")
    parser.add_argument("video", type=Path, help="Path to a local video file")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--threshold", type=float, default=27.0, help="Lower values detect more cuts")
    parser.add_argument("--min-scene-seconds", type=float, default=0.6)
    parser.add_argument("--model", default="small", help="Whisper model name or local model directory")
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    parser.add_argument("--language", help="Language code, e.g. en or mk; omit to detect automatically")
    parser.add_argument("--skip-transcription", action="store_true")
    parser.add_argument("--no-vad", action="store_true", help="Disable speech filtering to investigate missed speech")
    parser.add_argument("--force", action="store_true", help="Rebuild all stages")
    parser.add_argument("--debug", action="store_true", help="Include diagnostic details and tracebacks")
    args = parser.parse_args()
    logging.basicConfig(
        level=logging.DEBUG if args.debug else logging.INFO,
        format="%(asctime)s | %(levelname)s | %(message)s", datefmt="%H:%M:%S",
    )
    # Keep third-party debug output from overwhelming our step-by-step logs.
    for name in ("httpx", "httpcore", "httpx2", "httpcore2", "huggingface_hub", "faster_whisper", "pyscenedetect"):
        logging.getLogger(name).setLevel(logging.WARNING)
    try:
        process_video(
            args.video, args.output_dir, threshold=args.threshold,
            min_scene_seconds=args.min_scene_seconds, model_name=args.model,
            device=args.device, language=args.language,
            skip_transcription=args.skip_transcription, force=args.force, vad_filter=not args.no_vad,
        )
    except KeyboardInterrupt:
        LOGGER.error("Interrupted. Run the same command to resume.")
        return 130
    except Exception:
        LOGGER.error("Could not finish preprocessing. Use --debug for details.", exc_info=args.debug)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
