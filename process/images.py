"""Create small API images while preserving the original extracted frames."""

import hashlib
import json
import math
import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

from preprocessing.storage import file_hash


def validate_faces(faces: list[dict], width: int, height: int) -> None:
    """Reject malformed annotations before preparing a paid request."""
    if not isinstance(faces, list):
        raise ValueError("Frame faces must be a list.")
    seen = set()
    characters = set()
    for face in faces:
        if not isinstance(face, dict):
            raise ValueError("Each face must be an object.")
        identifier, character = face.get("face_id"), face.get("character_id")
        if not isinstance(identifier, str) or not re.fullmatch(r"face_\d+", identifier) or identifier in seen:
            raise ValueError("Face IDs must be valid and unique within a frame.")
        seen.add(identifier)
        if character is not None and (not isinstance(character, str) or not re.fullmatch(r"character_\d+", character)):
            raise ValueError("Invalid character ID.")
        if character is not None:
            if character in characters:
                raise ValueError("Separate face detections cannot silently share a character ID.")
            characters.add(character)
        box = face.get("bbox")
        if not isinstance(box, list) or len(box) != 4 or any(
            isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value)
            for value in box
        ):
            raise ValueError("Face boxes must contain four finite numbers.")
        x, y, box_width, box_height = box
        if x < 0 or y < 0 or box_width <= 0 or box_height <= 0 or x + box_width > width or y + box_height > height:
            raise ValueError("Face boxes must stay inside the original frame.")


def draw_face_labels(image: Image.Image, original_size: tuple[int, int], faces: list[dict]) -> None:
    """Scale source boxes and draw readable labels, keeping the face itself visible."""
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=12)
    scale_x, scale_y = image.width / original_size[0], image.height / original_size[1]
    for face in faces:
        x, y, width, height = face["bbox"]
        left, top = round(x * scale_x), round(y * scale_y)
        right, bottom = round((x + width) * scale_x), round((y + height) * scale_y)
        label = face["face_id"]
        if face["character_id"]:
            label += " / " + face["character_id"]
        color = "#28e0a0" if face["character_id"] else "#ffc857"
        draw.rectangle((left, top, right, bottom), outline=color, width=2)
        text_box = draw.textbbox((0, 0), label, font=font)
        text_width, text_height = text_box[2] + 6, text_box[3] - text_box[1] + 6
        label_x = max(0, min(left, image.width - text_width))
        label_y = top - text_height if top >= text_height else min(bottom + 2, image.height - text_height)
        label_y = max(0, label_y)
        draw.rectangle((label_x, label_y, label_x + text_width, label_y + text_height), fill="black")
        draw.text((label_x + 3, label_y + 3 - text_box[1]), label, fill=color, font=font)


def optimize_frame(source: Path, output: Path, max_edge: int, quality: int,
                   faces: list[dict] | None = None) -> dict:
    """Preserve aspect ratio, avoid upscaling, and save a reusable RGB JPEG."""
    faces = faces or []
    with Image.open(source) as original:
        size = original.size
    validate_faces(faces, *size)
    labels = [{key: face[key] for key in ("face_id", "character_id", "bbox")} for face in faces]
    identifier = hashlib.sha256(
        f"{file_hash(source)}:{max_edge}:{quality}:jpeg-labels-v2:{json.dumps(labels, sort_keys=True)}".encode()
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
        original_size = image.size
        image.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
        draw_face_labels(image, original_size, faces)
        temporary = destination.with_suffix(".tmp")
        try:
            image.save(temporary, format="JPEG", quality=quality, optimize=True)
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)
        return {"path": destination, "width": image.width, "height": image.height,
                "sha256": file_hash(destination)}
