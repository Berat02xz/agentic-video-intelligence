"""Create small API images while preserving the original extracted frames."""

import hashlib
from pathlib import Path

from PIL import Image, ImageOps

from preprocessing.storage import file_hash


def optimize_frame(source: Path, output: Path, max_edge: int, quality: int) -> dict:
    """Preserve aspect ratio, avoid upscaling, and save a reusable RGB JPEG."""
    identifier = hashlib.sha256(
        f"{file_hash(source)}:{max_edge}:{quality}:jpeg-v1".encode()
    ).hexdigest()
    output.mkdir(parents=True, exist_ok=True)
    destination = output / f"{identifier}.jpg"
    if destination.exists():
        try:
            with Image.open(destination) as image:
                image.load()
                width, height = image.size
        except OSError:
            destination.unlink()
        else:
            return {"path": destination, "width": width, "height": height,
                    "sha256": file_hash(destination)}

    with Image.open(source) as original:
        image = ImageOps.exif_transpose(original).convert("RGB")
        image.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
        temporary = destination.with_suffix(".tmp")
        try:
            image.save(temporary, format="JPEG", quality=quality, optimize=True)
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)
        return {"path": destination, "width": image.width, "height": image.height,
                "sha256": file_hash(destination)}
