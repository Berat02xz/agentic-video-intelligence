"""Small, disposable viewer images. Pipeline frames and face references stay untouched."""

import argparse
import json
import math
import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock, Semaphore

from PIL import Image

PREVIEW = re.compile(r"^(frames|faces|analysis/optimized_frames)/\.preview/v1/(scene-128|scene-256|avatar-112|crop-112)(?:/(\d{1,6}-\d{1,6}-\d{1,6}-\d{1,6}))?/(.+\.jpg)$")
LOCKS = [Lock() for _ in range(16)]
ENCODERS = Semaphore(2)


def preview_relative(relative: str, kind: str, bbox=None) -> str:
    prefix = next(prefix for prefix in ("analysis/optimized_frames", "frames", "faces") if relative.startswith(prefix + "/"))
    crop = "/" + "-".join(str(max(0, math.floor(value + .5))) for value in bbox) if bbox is not None else ""
    return f"{prefix}/.preview/v1/{kind}{crop}/{relative[len(prefix) + 1:]}"


def ensure_preview(folder: Path, relative: str) -> Path:
    """Only fixed sizes and supported source images can enter the on-disk cache."""
    match = PREVIEW.fullmatch(relative)
    if not match or any(part in {"", ".", ".."} or "\\" in part or ":" in part for part in relative.split("/")):
        raise ValueError("Invalid preview")
    prefix, kind, coordinates, name = match.groups()
    if ".preview" in name.split("/") or (kind == "crop-112") != bool(coordinates):
        raise ValueError("Invalid preview source")
    folder = folder.resolve()
    source, target = (folder / prefix / name).resolve(), (folder / relative).resolve()
    if not source.is_relative_to(folder) or not target.is_relative_to(folder) or not source.is_file():
        raise FileNotFoundError("Preview source unavailable")
    with LOCKS[hash(str(target)) % len(LOCKS)]:
        source_stat = source.stat()
        if target.is_file() and target.stat().st_mtime_ns == source_stat.st_mtime_ns:
            return target
        with ENCODERS, Image.open(source) as original:
            limit = 256 if kind == "scene-256" else 128 if kind == "scene-128" else 112
            if coordinates:
                x, y, width, height = map(int, coordinates.split("-"))
                if not width or not height or width > original.width or height > original.height or x >= original.width or y >= original.height:
                    raise ValueError("Invalid face crop")
                side = max(width, height) * 1.35
                left, top = x - (side - width) / 2, y - (side - height) / 2
                image = original.crop((round(left), round(top), round(left + side), round(top + side))).convert("RGB")
            else:
                # Resize before converting so Pillow can downsample JPEGs in the decoder.
                original.thumbnail((limit, limit), Image.Resampling.LANCZOS, reducing_gap=2)
                image = original.convert("RGB")
            image.thumbnail((limit, limit), Image.Resampling.LANCZOS, reducing_gap=2)
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary = None
            try:
                with NamedTemporaryFile(dir=target.parent, suffix=".tmp", delete=False) as stream:
                    temporary = Path(stream.name)
                    image.save(stream, "JPEG", quality=62, subsampling=2)
                os.utime(temporary, ns=(source_stat.st_atime_ns, source_stat.st_mtime_ns))
                # Atomic publication keeps concurrent HTTP readers away from partial files.
                os.replace(temporary, target)
            finally:
                if temporary and temporary.exists():
                    temporary.unlink()
    return target


def warm_previews(data_dir: Path):
    """Warm existing projects without restarting the server that owns active processing."""
    count, original_bytes, preview_bytes = 0, 0, 0
    for folder in data_dir.iterdir():
        if not folder.is_dir() or folder.name.startswith("."):
            continue
        for prefix in ("frames", "faces", "analysis/optimized_frames"):
            for source in (folder / prefix).glob("*.jpg"):
                relative = source.relative_to(folder).as_posix()
                for kind in (("avatar-112",) if prefix == "faces" else ("scene-128", "scene-256")):
                    target = ensure_preview(folder, preview_relative(relative, kind))
                    count += 1; original_bytes += source.stat().st_size; preview_bytes += target.stat().st_size
        scenes_file = folder / "scenes.json"
        if scenes_file.is_file():
            for scene in json.loads(scenes_file.read_text(encoding="utf-8")).get("scenes", []):
                for frame in scene.get("frames", []):
                    for face in frame.get("faces", []):
                        if face.get("character_id") is None and face.get("bbox"):
                            ensure_preview(folder, preview_relative(frame["path"], "crop-112", face["bbox"]))
    return {"images": count, "source_bytes": original_bytes, "preview_bytes": preview_bytes}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).resolve().parent.parent / "data")
    print(json.dumps(warm_previews(parser.parse_args().data_dir)))
