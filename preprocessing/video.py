"""Inspect a video and extract audio aligned to the video timeline."""

import logging
import shutil
import subprocess
from pathlib import Path

LOGGER = logging.getLogger(__name__)


def inspect_video(path: Path) -> dict:
    """Read metadata with PyAV; no separate ffprobe installation is needed."""
    import av

    with av.open(str(path)) as container:
        if not container.streams.video:
            raise ValueError("The input does not contain a video stream.")
        stream = container.streams.video[0]
        frame_rate = float(stream.average_rate or 0)
        duration = (
            float(stream.duration * stream.time_base)
            if stream.duration is not None
            else float(container.duration or 0) / av.time_base
        )
        if frame_rate <= 0 or duration <= 0:
            raise ValueError("The video has no readable duration or frame rate.")
        return {
            "duration": duration,
            "frame_rate": frame_rate,
            "width": stream.width,
            "height": stream.height,
            "has_audio": bool(container.streams.audio),
            "video_start_time": float((stream.start_time or 0) * stream.time_base),
        }


def get_ffmpeg() -> str:
    """Prefer installed FFmpeg; otherwise use imageio-ffmpeg's executable."""
    executable = shutil.which("ffmpeg")
    if executable:
        return executable
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def extract_audio(source: Path, destination: Path, video_start_time: float = 0) -> None:
    """Save mono 16 kHz WAV, retaining audio delays relative to video start."""
    temporary = destination.with_name("audio.tmp.wav")
    # Shift source timestamps to video time zero, padding delayed audio with silence.
    audio_filter = (
        f"asetpts=PTS-({video_start_time})/TB,"
        "aresample=16000:async=1:first_pts=0"
    )
    command = [
        get_ffmpeg(), "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-copyts", "-i", str(source), "-map", "0:a:0", "-vn",
        "-af", audio_filter, "-ac", "1", "-ar", "16000",
        "-c:a", "pcm_s16le", str(temporary),
    ]
    LOGGER.debug("FFmpeg command: %s", subprocess.list2cmdline(command))
    try:
        result = subprocess.run(command, capture_output=True, text=True, check=False)
        if result.returncode:
            raise RuntimeError(f"Audio extraction failed: {result.stderr.strip()}")
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)
