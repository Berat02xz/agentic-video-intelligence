"""Run preprocessing: python -m preprocessing.process_video VIDEO_PATH."""

import argparse
import logging
import math
import os
import time
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

from filelock import FileLock, Timeout

from .device import (
    default_device_preference,
    log_cuda_fallback_once,
    resolve_ingestion_device,
    validate_device_preference,
    whisper_compute_type,
)
from .faces import FaceSettings, attach_faces, process_faces
from .scenes import detect_scenes, extract_scene_frames
from .storage import file_hash, load_json, register_video, save_json
from .transcription import (
    DEFAULT_VAD_THRESHOLD, TRANSCRIPTION_VERSION, match_transcript_to_scenes,
    transcribe_audio, validate_vad_threshold,
)
from .video import extract_audio, inspect_video

LOGGER = logging.getLogger(__name__)
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / "data"
PIPELINE_VERSION = 1


def process_video(
    source: Path, output_root: Path = DEFAULT_OUTPUT, *,
    threshold: float = 27.0, min_scene_seconds: float = 0.6,
    model_name: str = "small", device: str | None = None, language: str | None = None,
    skip_transcription: bool = False, force: bool = False, vad_filter: bool = True,
    vad_threshold: float = DEFAULT_VAD_THRESHOLD,
    skip_faces: bool = False, face_settings: FaceSettings | None = None,
    stage: str = "all",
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
    device = default_device_preference() if device is None else device
    validate_device_preference(device)
    validate_vad_threshold(vad_threshold)
    if stage not in {"all", "scenes", "transcription", "faces"}:
        raise ValueError("Unknown preprocessing stage.")
    face_settings = face_settings or FaceSettings()
    face_settings.validate()

    LOGGER.info("[1/7] Registering video")
    # Lock before registration so simultaneous CLI/worker runs cannot overwrite files.
    folder = Path(output_root).resolve() / file_hash(source)
    folder.mkdir(parents=True, exist_ok=True)
    with FileLock(folder / ".preprocessing.lock", timeout=0):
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
            original_filename = manifest.get("original_filename", source.name)
            if manifest.get("pipeline_version") != PIPELINE_VERSION:
                manifest = {"pipeline_version": PIPELINE_VERSION, "stages": {}}
            manifest.update({
                "video_id": video_id, "original_filename": original_filename if source == stored_source else source.name,
                "source_path": stored_source.name, "status": "processing", "error": None,
                "current_stage": "inspection",
                "updated_at": datetime.now(timezone.utc).isoformat(),
            })
            save_json(manifest_path, manifest)

            def run_stage(name: str, settings: dict, operation, *, runtime_device: str | None = None):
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
                stage_record = {
                    "status": "completed", "artifacts": artifacts, "result_path": result_path,
                    "duration_seconds": round(time.monotonic() - started, 3),
                }
                if runtime_device is not None:
                    stage_record["device"] = runtime_device
                manifest["stages"][name].update(stage_record)
                save_json(manifest_path, manifest)
                LOGGER.info(
                    "Completed %s in %.1f seconds%s",
                    name,
                    time.monotonic() - started,
                    f" on {runtime_device}" if runtime_device else "",
                )
                return result

            LOGGER.info("[2/7] Inspecting video")
            metadata = inspect_video(stored_source)
            manifest["metadata"] = metadata
            save_json(manifest_path, manifest)
            LOGGER.info("Video: %.1fs, %dx%d, %.3f fps, audio=%s", metadata["duration"],
                        metadata["width"], metadata["height"], metadata["frame_rate"], metadata["has_audio"])

            def prepare_scenes():
                scenes = detect_scenes(stored_source, threshold, min_scene_seconds)
                scenes = extract_scene_frames(stored_source, scenes, folder)
                result = {"video_id": video_id, "scenes": scenes}
                save_json(folder / "scenes.json", result)
                artifacts = ["scenes.json"] + [frame["path"] for scene in scenes for frame in scene["frames"]]
                return result, artifacts, "scenes.json"

            if stage in {"all", "scenes"}:
                LOGGER.info("[3/7] Detecting scenes and saving representative frames")
                scene_result = run_stage("scenes", {
                    "threshold": threshold, "min_scene_seconds": min_scene_seconds,
                }, prepare_scenes)
            else:
                LOGGER.info("Loading saved scenes")
                if manifest["stages"].get("scenes", {}).get("status") != "completed":
                    raise ValueError("Complete scene detection first.")
                scene_result = load_json(folder / "scenes.json")

            def finish_stage():
                stages = manifest["stages"]
                complete = stages.get("faces", {}).get("status") == "completed" and stages.get("transcription", {}).get("status") in {"completed", "skipped"}
                manifest.update(status="completed" if complete else "partial", current_stage=None,
                                updated_at=datetime.now(timezone.utc).isoformat())
                save_json(manifest_path, manifest)
                LOGGER.info("Stage complete: %s. Waiting for the next explicit action.", stage)
                return folder

            if stage == "scenes":
                return finish_stage()

            if stage in {"all", "faces"}:
                if stage == "faces" and manifest["stages"].get("transcription", {}).get("status") not in {"completed", "skipped"}:
                    raise ValueError("Complete transcription first.")
                LOGGER.info("[4/7] Detecting faces and matching anonymous characters")
                # Face processing has its own per-frame checkpoint; interrupted runs reuse it.
                manifest["current_stage"] = "faces"
                face_device = None
                if not skip_faces:
                    face_device, fallback = resolve_ingestion_device(device, backend="faces")
                    if fallback:
                        log_cuda_fallback_once(device)
                face_stage_settings = {
                    **asdict(face_settings),
                    "device_preference": device,
                    "device": face_device,
                }
                manifest["stages"]["faces"] = {"status": "running", "settings": face_stage_settings}
                save_json(manifest_path, manifest)
                if skip_faces:
                    face_result = None
                    manifest["stages"]["faces"]["status"] = "skipped"
                    LOGGER.info("Skipping face matching: requested_by_user")
                else:
                    started = time.monotonic()
                    face_result = process_faces(
                        scene_result["scenes"], folder, settings=face_settings, force=force, device=device,
                    )
                    manifest["stages"]["faces"].update(
                        status="completed", result_path="characters.json",
                        duration_seconds=round(time.monotonic() - started, 3),
                        device=face_device,
                    )
                    LOGGER.info("Completed faces in %.1f seconds on %s", time.monotonic() - started, face_device)
                attach_faces(scene_result["scenes"], face_result)
                save_json(folder / "scenes.json", scene_result)
                save_json(manifest_path, manifest)

            if stage == "faces":
                return finish_stage()

            LOGGER.info("[5/7] Extracting audio")
            if metadata["has_audio"]:
                def prepare_audio():
                    extract_audio(stored_source, folder / "audio.wav", metadata["video_start_time"])
                    return None, ["audio.wav"], None

                run_stage("audio", {"sample_rate": 16000, "channels": 1}, prepare_audio)
            else:
                LOGGER.info("No audio track; skipping audio extraction")
                manifest["stages"]["audio"] = {"status": "skipped", "reason": "no_audio"}

            LOGGER.info("[6/7] Transcribing speech")
            if not metadata["has_audio"] or skip_transcription:
                reason = "no_audio" if not metadata["has_audio"] else "requested_by_user"
                transcript = {"status": "skipped", "reason": reason, "language": None, "segments": []}
                save_json(folder / "transcript.json", transcript)
                # A skipped stage must not retain an earlier completed cache entry.
                manifest["stages"]["transcription"] = {"status": "skipped", "reason": reason}
                LOGGER.info("Skipping transcription: %s", reason)
            else:
                resolved_device, fallback = resolve_ingestion_device(device, backend="whisper")
                if fallback:
                    log_cuda_fallback_once(device)
                def prepare_transcript():
                    result = transcribe_audio(folder / "audio.wav", model_name, device, language,
                                              vad_filter, vad_threshold)
                    save_json(folder / "transcript.json", result)
                    return result, ["transcript.json"], "transcript.json"

                transcription_settings = {
                    "model": model_name,
                    "device_preference": device,
                    "device": resolved_device,
                    "language": language,
                    "compute_type": whisper_compute_type(resolved_device),
                    "vad_filter": vad_filter,
                    "beam_size": 5,
                    "vad_parameters": {"threshold": vad_threshold} if vad_filter else None,
                    "word_timestamps": True,
                    "version": TRANSCRIPTION_VERSION,
                }
                transcript = run_stage(
                    "transcription",
                    transcription_settings,
                    prepare_transcript,
                    runtime_device=resolved_device,
                )
                actual_compute_type = transcript.get("compute_type")
                if actual_compute_type and actual_compute_type != transcription_settings["compute_type"]:
                    transcription_settings["compute_type"] = actual_compute_type
                    manifest["stages"]["transcription"]["settings"]["compute_type"] = actual_compute_type
                    save_json(manifest_path, manifest)

            LOGGER.info("[7/7] Matching transcript segments to scenes")
            scene_result["scenes"] = match_transcript_to_scenes(scene_result["scenes"], transcript)
            save_json(folder / "scenes.json", scene_result)
            manifest.update({
                "status": "partial" if (metadata["has_audio"] and skip_transcription) or (stage == "transcription" and manifest["stages"].get("faces", {}).get("status") != "completed") else "completed",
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
    parser = argparse.ArgumentParser(description="Save video scenes, anonymous characters, frames, and timestamped speech.")
    parser.add_argument("video", type=Path, help="Path to a local video file")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--threshold", type=float, default=27.0, help="Lower values detect more cuts")
    parser.add_argument("--min-scene-seconds", type=float, default=0.6)
    parser.add_argument("--model", default="small", help="Whisper model name or local model directory")
    parser.add_argument(
        "--device",
        choices=["auto", "cuda", "cpu"],
        default=os.environ.get("INGESTION_DEVICE", "auto"),
        help="Compute device for transcription and faces (default: auto). "
        "Override with INGESTION_DEVICE. Use cpu to force CPU-only.",
    )
    parser.add_argument("--language", help="Language code, e.g. en or mk; omit to detect automatically")
    parser.add_argument("--stage", choices=["all", "scenes", "transcription", "faces"], default="all", help="Run only one stage and stop; default runs the full CLI pipeline")
    parser.add_argument("--skip-transcription", action="store_true")
    parser.add_argument("--skip-faces", action="store_true", help="Skip local character matching")
    parser.add_argument("--face-detection-score", type=float, default=0.6, help="SCRFD detection confidence threshold")
    parser.add_argument("--face-min-size", type=int, default=40, help="Minimum face side in source pixels for matching")
    parser.add_argument("--face-min-sharpness", type=float, default=20.0, help="Aligned face sharpness for matching")
    parser.add_argument("--face-match-similarity", type=float, default=0.35, help="Cosine similarity for an accepted match (not a confidence percentage)")
    parser.add_argument("--face-new-similarity", type=float, default=0.30, help="Maximum similarity for creating a new character")
    parser.add_argument("--no-vad", action="store_true", help="Disable speech filtering to investigate missed speech")
    parser.add_argument("--vad-threshold", type=float, default=DEFAULT_VAD_THRESHOLD,
                        help="Speech detection threshold between 0 and 1; lower retains more audio (default: 0.35)")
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
            stage=args.stage, skip_transcription=args.skip_transcription, force=args.force, vad_filter=not args.no_vad,
            vad_threshold=args.vad_threshold,
            skip_faces=args.skip_faces, face_settings=FaceSettings(
                detection_score=args.face_detection_score,
                min_face_size=args.face_min_size, min_sharpness=args.face_min_sharpness,
                match_similarity=args.face_match_similarity, new_similarity=args.face_new_similarity,
            ),
        )
    except KeyboardInterrupt:
        LOGGER.error("Interrupted. Run the same command to resume.")
        return 130
    except Timeout:
        LOGGER.error("Another process is preprocessing this video. Wait for it to finish.")
        return 1
    except Exception:
        LOGGER.error("Could not finish preprocessing. Use --debug for details.", exc_info=args.debug)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
