"""Local speech recognition and association of transcript segments with scenes."""

import logging
import math
import os
from pathlib import Path

from .device import resolve_ingestion_device, whisper_compute_type

LOGGER = logging.getLogger(__name__)
TRANSCRIPTION_VERSION = 2
DEFAULT_VAD_THRESHOLD = 0.35


def _load_whisper_model(model_name: str, device: str, compute_type: str):
    from faster_whisper import WhisperModel

    try:
        return WhisperModel(model_name, device=device, compute_type=compute_type), compute_type
    except Exception as error:
        if device != "cuda" or compute_type == "int8":
            raise
        LOGGER.warning(
            "Whisper model load failed with compute_type=%s; retrying with int8. Error: %s",
            compute_type,
            error,
        )
        return WhisperModel(model_name, device=device, compute_type="int8"), "int8"


def validate_vad_threshold(value: float) -> None:
    """Reject unusable speech thresholds before loading a model or writing outputs."""
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or not 0 < value < 1):
        raise ValueError("VAD threshold must be a finite number between 0 and 1 (exclusive).")


def transcribe_audio(
    audio: Path, model_name: str = "small", device: str = "auto",
    language: str | None = None, vad_filter: bool = True,
    vad_threshold: float = DEFAULT_VAD_THRESHOLD,
) -> dict:
    """Transcribe the full audio and retain estimated timing for each word."""
    validate_vad_threshold(vad_threshold)
    from faster_whisper import WhisperModel

    resolved, _fallback = resolve_ingestion_device(device, backend="whisper")
    compute_type = whisper_compute_type(resolved)
    vad_parameters = {"threshold": vad_threshold} if vad_filter else None
    LOGGER.info("Loading Whisper model '%s' on %s (%s)", model_name, resolved, compute_type)
    LOGGER.info("Word timestamps enabled; speech filtering (VAD)=%s, parameters=%s", vad_filter, vad_parameters)
    LOGGER.info("The first run downloads the model; later runs use its local cache")
    try:
        if resolved == "cuda" and os.name == "nt":
            import ctypes

            # Check before inference: missing native libraries can abort the process.
            for library in ("cublas64_12.dll", "cudnn64_9.dll"):
                try:
                    ctypes.WinDLL(library)
                except OSError as error:
                    raise RuntimeError(f"Required GPU library is unavailable: {library}") from error
        model, compute_type = _load_whisper_model(model_name, resolved, compute_type)
        segments, info = model.transcribe(
            str(audio), language=language, beam_size=5,
            vad_filter=vad_filter, vad_parameters=vad_parameters, word_timestamps=True,
        )
        result = []
        # Faster-Whisper returns a lazy iterator: recognition happens in this loop.
        for segment in segments:
            text = segment.text.strip()
            if not text:
                continue
            if not segment.words:
                raise RuntimeError("Speech recognition returned text without word timestamps.")
            segment_id = f"transcript_{len(result) + 1:04d}"
            words = []
            for word in segment.words:
                if not word.word.strip():
                    continue
                start = float(word.start)
                end = float(word.end)
                if not math.isfinite(start) or not math.isfinite(end) or end < start:
                    raise ValueError("Speech recognition returned an invalid word timestamp.")
                if end < 0 or start >= info.duration:
                    LOGGER.warning("Ignoring a word outside the audio timeline")
                    continue
                # Keep zero-duration words: assign these using their time point.
                start = max(0.0, start)
                end = min(end, info.duration)
                if start != word.start or end != word.end:
                    LOGGER.warning("Clamped word boundaries to the audio duration")
                if end - start > 2.0:
                    LOGGER.warning("Unusually long word timing at %.2f-%.2fs: %s", start, end, word.word.strip())
                words.append({
                    "word_id": f"{segment_id}_word_{len(words) + 1:04d}",
                    "start_time": start, "end_time": end,
                    # Preserve leading spaces so punctuation and contractions join correctly.
                    "text": word.word, "probability": float(word.probability),
                })
            if not words:
                LOGGER.warning("Ignoring a transcript segment with no in-range words")
                continue
            result.append({
                "segment_id": segment_id,
                "start_time": min(word["start_time"] for word in words),
                "end_time": max(word["end_time"] for word in words),
                "text": "".join(word["text"] for word in words).strip(),
                "words": words,
            })
            LOGGER.info("Transcribed through %.1f seconds (%d segments)", result[-1]["end_time"], len(result))
            LOGGER.debug("Transcript: %s", text)
        return {
            "transcription_version": TRANSCRIPTION_VERSION,
            "status": "completed", "language": info.language,
            "language_probability": float(info.language_probability),
            "audio_duration": float(info.duration),
            "vad_filter": vad_filter, "vad_parameters": vad_parameters,
            "compute_type": compute_type,
            "segments": result,
        }
    except RuntimeError as error:
        if resolved == "cuda":
            raise RuntimeError(
                "GPU transcription failed. Check CUDA/cuDNN and available VRAM, "
                "or rerun with --device cpu / INGESTION_DEVICE=cpu. Original error: " + str(error)
            ) from error
        raise


def match_transcript_to_scenes(scenes: list[dict], transcript: dict) -> list[dict]:
    """Keep each complete utterance in the scene containing most of its speech."""
    # Clear old assignments and remove the earlier word-by-word scene output.
    matched = [{**{key: value for key, value in scene.items() if key != "transcript_words"},
                "transcript_segment_ids": [], "transcript_text": ""} for scene in scenes]
    for segment in transcript["segments"]:
        words = segment.get("words")
        if not words:
            raise ValueError("Transcript has no word timestamps. Rerun preprocessing to regenerate it.")
        best_scene = None
        best_overlap = 0.0
        for scene in matched:
            # Score actual spoken intervals, excluding gaps between words.
            overlap = sum(max(0.0, min(word["end_time"], scene["end_time"])
                              - max(word["start_time"], scene["start_time"]))
                          for word in words)
            if overlap > best_overlap:
                best_scene, best_overlap = scene, overlap
        if best_scene is None:
            # Some recognized words have zero-duration timestamps.
            best_points = 0
            for scene in matched:
                points = sum(word["start_time"] == word["end_time"]
                             and scene["start_time"] <= word["start_time"] < scene["end_time"]
                             for word in words)
                if points > best_points:
                    best_scene, best_points = scene, points
        if best_scene is None:
            LOGGER.warning("Transcript %s is outside all scenes", segment["segment_id"])
            continue
        # Keep the original complete text; timing detail stays in transcript.json.
        text = segment.get("text", "".join(word["text"] for word in words)).strip()
        best_scene["transcript_segment_ids"].append(segment["segment_id"])
        best_scene["transcript_text"] = (best_scene["transcript_text"] + " " + text).strip()
        LOGGER.debug("Assigned complete transcript %s to %s", segment["segment_id"], best_scene["scene_id"])
    return matched
