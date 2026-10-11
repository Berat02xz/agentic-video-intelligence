"""Local speech recognition and association of transcript segments with scenes."""

import logging
import math
import os
from pathlib import Path

LOGGER = logging.getLogger(__name__)


def transcribe_audio(
    audio: Path, model_name: str = "small", device: str = "cpu",
    language: str | None = None,
) -> dict:
    """Transcribe once on the full timeline using Faster-Whisper INT8 inference."""
    from faster_whisper import WhisperModel

    LOGGER.info("Loading Whisper model '%s' on %s (INT8)", model_name, device)
    LOGGER.info("The first run downloads the model; later runs use its local cache")
    try:
        if device == "cuda" and os.name == "nt":
            import ctypes

            # Check before inference: missing native libraries can abort the process.
            for library in ("cublas64_12.dll", "cudnn64_9.dll"):
                try:
                    ctypes.WinDLL(library)
                except OSError as error:
                    raise RuntimeError(f"Required GPU library is unavailable: {library}") from error
        model = WhisperModel(model_name, device=device, compute_type="int8")
        segments, info = model.transcribe(
            str(audio), language=language, beam_size=5, vad_filter=True,
        )
        result = []
        # Faster-Whisper returns a lazy iterator: recognition happens in this loop.
        for segment in segments:
            text = segment.text.strip()
            if not text:
                continue
            start = float(segment.start)
            end = float(segment.end)
            if not math.isfinite(start) or not math.isfinite(end):
                raise ValueError("Speech recognition returned a non-finite timestamp.")
            # Model-estimated boundaries can extend past the actual audio.
            start = max(0.0, min(start, info.duration))
            end = max(0.0, min(end, info.duration))
            if end <= start:
                LOGGER.warning("Ignoring a transcript segment outside the audio timeline")
                continue
            if start != segment.start or end != segment.end:
                LOGGER.warning("Clamped transcript boundaries to the audio duration")
            result.append({
                "segment_id": f"transcript_{len(result) + 1:04d}",
                "start_time": start,
                "end_time": end,
                "text": text,
            })
            LOGGER.info("Transcribed through %.1f seconds (%d segments)", end, len(result))
            LOGGER.debug("Transcript: %s", text)
        return {
            "status": "completed", "language": info.language,
            "language_probability": float(info.language_probability),
            "audio_duration": float(info.duration),
            "segments": result,
        }
    except RuntimeError as error:
        if device == "cuda":
            raise RuntimeError(
                "GPU transcription failed. Check CUDA/cuDNN and available VRAM, "
                "or rerun with --device cpu. Original error: " + str(error)
            ) from error
        raise


def match_transcript_to_scenes(scenes: list[dict], transcript: dict) -> list[dict]:
    """Attach overlapping speech; boundary-only contact is not an overlap."""
    matched = []
    for scene in scenes:
        overlapping = [
            segment for segment in transcript["segments"]
            if segment["start_time"] < scene["end_time"]
            and segment["end_time"] > scene["start_time"]
        ]
        matched.append({
            **scene,
            "transcript_segment_ids": [segment["segment_id"] for segment in overlapping],
            "transcript_text": " ".join(segment["text"] for segment in overlapping),
        })
    return matched
