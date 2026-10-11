"""Find visual cuts and save one representative JPEG per scene."""

import logging
from pathlib import Path

LOGGER = logging.getLogger(__name__)


def detect_scenes(source: Path, threshold: float = 27.0, min_scene_seconds: float = 0.6) -> list[dict]:
    """Detect hard cuts, including the whole video when no cut is found."""
    from scenedetect import ContentDetector, detect

    boundaries = detect(
        str(source),
        ContentDetector(threshold=threshold, min_scene_len=f"{min_scene_seconds}s"),
        start_in_scene=True,
        show_progress=True,
    )
    scenes = []
    for index, (start, end) in enumerate(boundaries, start=1):
        scenes.append({
            "scene_id": f"scene_{index:04d}",
            "start_time": start.seconds,
            "end_time": end.seconds,
            "start_frame": start.frame_num,
            "end_frame": end.frame_num,
            "frames": [],
        })
    if not scenes:
        raise ValueError("No video frames could be decoded.")
    LOGGER.info("Detected %d scenes", len(scenes))
    return scenes


def extract_scene_frames(source: Path, scenes: list[dict], folder: Path) -> list[dict]:
    """Read midpoint frames by index so samples stay inside their scenes."""
    import cv2

    frames_folder = folder / "frames"
    frames_folder.mkdir(parents=True, exist_ok=True)
    video = cv2.VideoCapture(str(source))
    try:
        if not video.isOpened():
            raise ValueError(f"Cannot open video for frame extraction: {source}")
        frame_rate = video.get(cv2.CAP_PROP_FPS)
        if frame_rate <= 0:
            raise ValueError("Cannot read the video's frame rate.")
        for index, scene in enumerate(scenes, start=1):
            # End frame is exclusive. This also handles a one-frame scene.
            frame_number = (scene["start_frame"] + scene["end_frame"] - 1) // 2
            video.set(cv2.CAP_PROP_POS_FRAMES, frame_number)
            success, image = video.read()
            if not success:
                raise RuntimeError(f"Could not decode frame for {scene['scene_id']}.")
            relative_path = f"frames/{scene['scene_id']}.jpg"
            # imencode + tofile supports Windows paths containing Unicode characters.
            success, encoded = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 90])
            if not success:
                raise RuntimeError(f"Could not encode frame for {scene['scene_id']}.")
            encoded.tofile(str(folder / relative_path))
            scene["frames"] = [{
                "timestamp": frame_number / frame_rate,
                "frame_number": frame_number,
                "path": relative_path,
            }]
            LOGGER.info("Saved frame %d/%d: %s", index, len(scenes), relative_path)
    finally:
        video.release()
    return scenes
