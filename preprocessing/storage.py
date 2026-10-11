"""Small helpers for persistent JSON results and source registration."""

import hashlib
import json
import logging
import shutil
from pathlib import Path

LOGGER = logging.getLogger(__name__)


def file_hash(path: Path) -> str:
    """Identify a video by its contents, even if it is renamed."""
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def save_json(path: Path, contents: dict) -> None:
    """Replace a result only after the new JSON has been written successfully."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    try:
        with temporary.open("w", encoding="utf-8") as output:
            json.dump(contents, output, ensure_ascii=False, indent=2, allow_nan=False)
            output.write("\n")
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def load_json(path: Path) -> dict:
    """Read a saved result with its Unicode text intact."""
    with path.open(encoding="utf-8") as source:
        return json.load(source)


def register_video(source: Path, output_root: Path) -> tuple[Path, Path, str]:
    """Copy the input to its own content-addressed output folder."""
    LOGGER.info("Calculating video ID for %s", source.name)
    video_id = file_hash(source)
    folder = output_root / video_id
    folder.mkdir(parents=True, exist_ok=True)

    # Keep the actual extension: an MKV must not be relabeled as an MP4.
    stored_source = folder / ("source" + source.suffix.lower())
    if not stored_source.exists() or file_hash(stored_source) != video_id:
        LOGGER.info("Copying source video to %s", stored_source)
        temporary = stored_source.with_suffix(stored_source.suffix + ".tmp")
        shutil.copyfile(source, temporary)
        temporary.replace(stored_source)
    else:
        LOGGER.info("Source video is already registered")
    return folder, stored_source, video_id
