"""Detect clear faces locally and reuse anonymous character IDs across frames."""

import hashlib
import json
import logging
import math
import os
import shutil
import urllib.request
import zipfile
from dataclasses import asdict, dataclass
from pathlib import Path

import cv2
import numpy as np
from filelock import FileLock

from .device import (
    insightface_ctx_id,
    onnx_execution_providers,
    resolve_ingestion_device,
)
from .storage import file_hash, load_json, save_json

LOGGER = logging.getLogger(__name__)
FACE_VERSION = 2
MODEL_DIR = Path(__file__).resolve().parents[1] / "models" / "faces"
PACKAGE_URL = "https://github.com/deepinsight/insightface/releases/download/model-zoo/buffalo_m.zip"
PACKAGE_SHA256 = "d98264bd8f2dc75cbc2ddce2a14e636e02bb857b3051c234b737bf3b614edca9"
MODEL_REVISION = f"insightface-2.1/buffalo_m/{PACKAGE_SHA256}"
# SHA-256 fingerprints from the verified official release archive. Only load
# detection and recognition: no age, gender, or additional landmark models.
MODELS = {
    "detector": ("buffalo_m", "det_2.5g.onnx",
                 "041f73f47371333d1d17a6fee6c8ab4e6aecabefe398ff32cca4e2d5eaee0af9"),
    "recognizer": ("buffalo_m", "w600k_r50.onnx",
                   "4c06341c33c2ca1f86781dab0e829f88ad5b64be9fba56e56bc9ebdefc619e43"),
}
MAX_PROTOTYPES = 3


@dataclass(frozen=True)
class FaceSettings:
    """Conservative starting thresholds; evaluate them on your own footage."""

    detection_score: float = 0.6
    detection_edge: int = 640
    min_face_size: int = 40
    min_sharpness: float = 20.0
    reference_min_size: int = 60
    reference_min_sharpness: float = 60.0
    reference_max_pose: float = 0.30
    # Cosine similarity is an embedding score, not a confidence percentage.
    match_similarity: float = 0.35
    new_similarity: float = 0.30
    match_margin: float = 0.08

    def validate(self) -> None:
        values = asdict(self)
        if any(isinstance(value, bool) or not isinstance(value, (int, float))
               or not math.isfinite(value) for value in values.values()):
            raise ValueError("Face settings must be finite numbers.")
        if (not 0 < self.detection_score <= 1 or self.min_face_size < 1 or self.min_sharpness < 0
                or self.reference_min_size < self.min_face_size
                or self.reference_min_sharpness < self.min_sharpness
                or not 0 < self.reference_max_pose <= 1
                or not 160 <= self.detection_edge <= 2048 or self.detection_edge % 32):
            raise ValueError("Invalid face detection or quality settings.")
        if not -1 <= self.new_similarity < self.match_similarity <= 1 or not 0 < self.match_margin <= 2:
            raise ValueError("Face similarity thresholds must leave an uncertainty interval.")


def download_models(directory: Path = MODEL_DIR) -> dict[str, Path]:
    """Download once, verify checksums, and never expose a partial model file."""
    directory.mkdir(parents=True, exist_ok=True)
    paths = {name: directory / filename for name, (_, filename, _) in MODELS.items()}
    with FileLock(directory / ".download.lock", timeout=60):
        missing = [name for name, (_, _, checksum) in MODELS.items()
                   if not paths[name].is_file() or file_hash(paths[name]) != checksum]
        if not missing:
            return paths
        archive = directory / "buffalo_m.zip"
        temporary = archive.with_suffix(".download")
        try:
            if not archive.is_file() or file_hash(archive) != PACKAGE_SHA256:
                LOGGER.info("Downloading InsightFace buffalo_m (276 MB, first use only)")
                with urllib.request.urlopen(PACKAGE_URL, timeout=60) as response, temporary.open("wb") as output:
                    shutil.copyfileobj(response, output)
                if file_hash(temporary) != PACKAGE_SHA256:
                    raise ValueError("Model package checksum mismatch")
                temporary.replace(archive)
            with zipfile.ZipFile(archive) as package:
                for name in missing:
                    subfolder, filename, checksum = MODELS[name]
                    destination = paths[name]
                    extracted = destination.with_suffix(".download")
                    try:
                        # Explicit members avoid extracting unrelated models or arbitrary paths.
                        with package.open(f"{subfolder}/{filename}") as source, extracted.open("wb") as output:
                            shutil.copyfileobj(source, output)
                        if file_hash(extracted) != checksum:
                            raise ValueError(f"Checksum mismatch for {filename}")
                        extracted.replace(destination)
                    finally:
                        extracted.unlink(missing_ok=True)
        except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
            raise RuntimeError(
                f"Cannot prepare InsightFace models in {directory}. Check connectivity or place "
                "the verified models there. Use --skip-faces to continue without face matching."
            ) from error
        finally:
            temporary.unlink(missing_ok=True)
    return paths


class FaceModels:
    """SCRFD detection and ArcFace recognition on CUDA when available."""

    def __init__(self, settings: FaceSettings, device: str = "auto"):
        # Import lazily so tests and --skip-faces never initialize inference runtimes.
        from insightface.model_zoo import get_model
        from insightface.utils import face_align
        import onnxruntime as ort

        self.device_preference = device
        self.device, _fallback = resolve_ingestion_device(device, backend="faces")
        providers = onnx_execution_providers(self.device)
        paths = download_models()
        options = ort.SessionOptions()
        options.intra_op_num_threads = min(4, os.cpu_count() or 1)
        options.log_severity_level = 3
        self.detector = get_model(str(paths["detector"]), providers=providers, sess_options=options)
        self.recognizer = get_model(str(paths["recognizer"]), providers=providers, sess_options=options)
        ctx_id = insightface_ctx_id(self.device)
        self.detector.prepare(ctx_id=ctx_id, det_thresh=settings.detection_score,
                              input_size=(settings.detection_edge, settings.detection_edge))
        self.recognizer.prepare(ctx_id=ctx_id)
        self.face_align = face_align
        active = providers[0].replace("ExecutionProvider", "")
        LOGGER.info("Face models ready: buffalo_m / SCRFD + ArcFace on %s (%s)", self.device, active)

    def detect(self, image: np.ndarray) -> list:
        """Return source-pixel boxes and five landmarks in a stable left-to-right order."""
        boxes, landmarks = self.detector.detect(image)
        if not len(boxes):
            return []
        faces = []
        for box, points in zip(boxes, landmarks):
            x1, y1, x2, y2, score = box
            faces.append(np.concatenate(([x1, y1, x2 - x1, y2 - y1], points.reshape(-1), [score])))
        return sorted(faces, key=lambda face: (float(face[0]), float(face[1])))

    def align(self, image: np.ndarray, face: np.ndarray) -> np.ndarray:
        return self.face_align.norm_crop(image, landmark=face[4:14].reshape(5, 2), image_size=112)

    def embed(self, aligned: np.ndarray) -> np.ndarray:
        return normalize_embedding(self.recognizer.get_feat(aligned))


def normalize_embedding(value) -> np.ndarray:
    """Unit vectors make a dot product equivalent to cosine similarity."""
    vector = np.asarray(value, dtype=np.float32).reshape(-1)
    length = float(np.linalg.norm(vector))
    if not vector.size or not np.isfinite(vector).all() or not math.isfinite(length) or length <= 0:
        raise ValueError("The face model produced an invalid embedding.")
    return vector / length


def match_character(embedding, characters: list[dict], settings: FaceSettings) -> tuple[str | None, str, float | None]:
    """Return a known ID, a clearly new face, or an uncertain match; never force one."""
    if not characters:
        return None, "new", None
    vector = normalize_embedding(embedding)
    scores = sorted(
        [(max(float(np.clip(np.dot(vector, normalize_embedding(reference)), -1, 1))
              for reference in character.get("prototypes", [character["embedding"]])),
          character["character_id"]) for character in characters], reverse=True,
    )
    best, identifier = scores[0]
    if best >= settings.match_similarity:
        if len(scores) == 1 or best - scores[1][0] >= settings.match_margin:
            return identifier, "matched", round(best, 4)
        return None, "uncertain", round(best, 4)
    if best <= settings.new_similarity:
        return None, "new", round(best, 4)
    return None, "uncertain", round(best, 4)


def analyze_faces(image: np.ndarray, models, characters: list[dict], folder: Path,
                  settings: FaceSettings, *, queries: list[dict] | None = None) -> list[dict]:
    """Keep one public crop per ID, with up to three reliable embeddings in the bank."""
    observations = []
    assigned = set()
    for index, face in enumerate(models.detect(image), start=1):
        x, y, width, height = [float(value) for value in face[:4]]
        left, top = max(0, int(x)), max(0, int(y))
        right, bottom = min(image.shape[1], math.ceil(x + width)), min(image.shape[0], math.ceil(y + height))
        if right <= left or bottom <= top:
            continue
        record = {"face_id": f"face_{index:02d}", "character_id": None,
                  "bbox": [left, top, right - left, bottom - top],
                  "match_status": "low_quality", "similarity": None,
                  "detection_score": round(float(face[14]), 4)}
        if min(right - left, bottom - top) < settings.min_face_size:
            record["quality_reason"] = "too_small"
        else:
            aligned = models.align(image, face)
            # Evaluate the same aligned resolution regardless of the source face size.
            gray = cv2.cvtColor(aligned, cv2.COLOR_BGR2GRAY)
            sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
            record["sharpness"] = round(sharpness, 2)
            if sharpness < settings.min_sharpness:
                record["quality_reason"] = "blurry"
            else:
                embedding = models.embed(aligned)
                eyes = face[4:8].reshape(2, 2)
                nose = face[8:10]
                eye_distance = float(np.linalg.norm(eyes[1] - eyes[0]))
                # Landmark asymmetry is a pose heuristic, not a measured yaw angle.
                pose = abs(float(np.linalg.norm(nose - eyes[0]) - np.linalg.norm(nose - eyes[1]))) / max(eye_distance, 1e-6)
                frontal = pose <= settings.reference_max_pose and eye_distance >= width * .15
                record["pose_asymmetry"] = round(pose, 3)
                clear_reference = (min(right - left, bottom - top) >= settings.reference_min_size
                                   and sharpness >= settings.reference_min_sharpness and frontal)
                if queries is not None:
                    queries.append({"face_id": record["face_id"], "embedding": embedding.tolist()})
                identifier, status, similarity = match_character(embedding, characters, settings)
                # Two separate detections in one frame must not silently share an identity.
                if identifier in assigned:
                    identifier, status = None, "uncertain"
                if status == "new" and not clear_reference:
                    identifier, status = None, "low_quality"
                    record["quality_reason"] = "profile_reference" if not frontal else "weak_reference"
                if status == "new":
                    identifier = f"character_{len(characters) + 1:03d}"
                    relative = f"faces/{identifier}.jpg"
                    destination = folder / relative
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    success, encoded = cv2.imencode(".jpg", aligned, [cv2.IMWRITE_JPEG_QUALITY, 95])
                    if not success:
                        raise RuntimeError("Could not encode a character reference.")
                    temporary = destination.with_suffix(".tmp")
                    try:
                        encoded.tofile(str(temporary))
                        temporary.replace(destination)
                    finally:
                        temporary.unlink(missing_ok=True)
                    characters.append({"character_id": identifier, "reference_path": relative,
                                       "reference_sha256": file_hash(destination),
                                       "embedding": embedding.tolist(), "prototypes": [embedding.tolist()]})
                    LOGGER.info("Saved new character: %s", identifier)
                elif status == "matched" and clear_reference:
                    character = next(item for item in characters if item["character_id"] == identifier)
                    prototypes = character.setdefault("prototypes", [character["embedding"]])
                    anchor_score = float(np.dot(embedding, normalize_embedding(character["embedding"])))
                    # Confident, different views help; near-duplicates do not. Keep the
                    # original anchor as a guard against a chain of drifting identities.
                    if (len(prototypes) < MAX_PROTOTYPES and similarity >= max(.60, settings.match_similarity)
                            and similarity < .95 and anchor_score >= settings.match_similarity):
                        prototypes.append(embedding.tolist())
                record.update(character_id=identifier, match_status=status, similarity=similarity)
                if identifier:
                    assigned.add(identifier)
        observations.append(record)
        LOGGER.debug("%s: character=%s, status=%s, similarity=%s, sharpness=%s, reason=%s",
                     record["face_id"], record["character_id"], record["match_status"], record["similarity"],
                     record.get("sharpness"), record.get("quality_reason"))
    return observations


def reconcile_faces(state: dict, settings: FaceSettings) -> int:
    """Resolve against the final bank, including competitors discovered later."""
    matched = 0
    for frame in state["frames"]:
        queries = {query["face_id"]: query["embedding"] for query in frame.get("queries", [])}
        # New reference faces define their IDs; all other assignments must still
        # be unambiguous after the entire bank has been built.
        assigned = {face["character_id"] for face in frame["faces"] if face["match_status"] == "new"}
        for face in frame["faces"]:
            if face["match_status"] == "new" or face["face_id"] not in queries:
                continue
            previous_id = face["character_id"]
            identifier, status, similarity = match_character(queries[face["face_id"]], state["characters"], settings)
            if status == "matched" and identifier not in assigned:
                face.update(character_id=identifier, match_status="matched", similarity=similarity)
                face.pop("quality_reason", None)
                assigned.add(identifier)
                if previous_id is None:
                    face["matched_on_second_pass"] = True
                    matched += 1
            elif previous_id is not None:
                face.update(character_id=None, match_status="uncertain", similarity=similarity)
    return matched


def process_faces(scenes: list[dict], folder: Path, *, settings: FaceSettings | None = None,
                  force: bool = False, device: str = "auto") -> dict:
    """Checkpoint after each frame, keeping IDs stable across interrupted runs."""
    settings = settings or FaceSettings()
    settings.validate()
    plan = []
    for scene in scenes:
        for frame in scene["frames"]:
            path = (folder / frame["path"]).resolve()
            if not path.is_relative_to(folder.resolve()):
                raise ValueError("Face input paths must stay inside the video output folder.")
            plan.append({"path": frame["path"], "sha256": file_hash(path)})
    if len({entry["path"] for entry in plan}) != len(plan):
        raise ValueError("Face input paths must be unique.")
    signature = hashlib.sha256(json.dumps(
        {"version": FACE_VERSION, "models": MODELS, "settings": asdict(settings), "frames": plan},
        sort_keys=True, allow_nan=False,
    ).encode()).hexdigest()
    checkpoint = folder / "characters.json"
    with FileLock(folder / ".faces.lock", timeout=0):
        state = None
        if checkpoint.exists() and not force:
            try:
                candidate = load_json(checkpoint)
                if candidate["signature"] == signature:
                    characters = candidate["characters"]
                    dimensions = set()
                    for index, character in enumerate(characters, start=1):
                        if character["character_id"] != f"character_{index:03d}":
                            raise ValueError("Invalid character IDs")
                        dimensions.add(len(normalize_embedding(character["embedding"])))
                        prototypes = character["prototypes"]
                        if not 1 <= len(prototypes) <= MAX_PROTOTYPES:
                            raise ValueError("Invalid prototype bank")
                        for prototype in prototypes:
                            dimensions.add(len(normalize_embedding(prototype)))
                        reference = (folder / character["reference_path"]).resolve()
                        if not reference.is_relative_to(folder.resolve()) or not reference.is_file():
                            raise ValueError("Missing character reference")
                        if reference.stat().st_size == 0 or (character.get("reference_sha256")
                                and file_hash(reference) != character["reference_sha256"]):
                            raise ValueError("Damaged character reference")
                    if len(dimensions) > 1:
                        raise ValueError("Inconsistent face embeddings")
                    if len(candidate["frames"]) > len(plan):
                        raise ValueError("Invalid face checkpoint")
                    identifiers = {character["character_id"] for character in characters}
                    for entry, previous in zip(plan, candidate["frames"]):
                        if any(entry[key] != previous[key] for key in ("path", "sha256")):
                            raise ValueError("Invalid frame order")
                        if any(face["character_id"] is not None and face["character_id"] not in identifiers
                               for face in previous["faces"]):
                            raise ValueError("Unknown character in checkpoint")
                        face_ids = {face["face_id"] for face in previous["faces"]}
                        for query in previous["queries"]:
                            if query["face_id"] not in face_ids:
                                raise ValueError("Unknown face embedding in checkpoint")
                            dimensions.add(len(normalize_embedding(query["embedding"])))
                    if len(dimensions) > 1:
                        raise ValueError("Inconsistent query embeddings")
                    state = candidate
            except (ValueError, KeyError, TypeError, OSError):
                LOGGER.warning("Face checkpoint is unreadable or incomplete; rebuilding character IDs")
        if state is None:
            if checkpoint.exists():
                LOGGER.info("Face inputs/settings changed or rebuild requested; restarting character bank")
            state = {"version": FACE_VERSION, "signature": signature, "settings": asdict(settings),
                     "model_revision": MODEL_REVISION, "status": "processing", "characters": [], "frames": []}
            save_json(checkpoint, state)
        models = None
        for index, entry in enumerate(plan[len(state["frames"]):], start=len(state["frames"]) + 1):
            if models is None:
                models = FaceModels(settings, device=device)
            image = cv2.imdecode(np.fromfile(str(folder / entry["path"]), dtype=np.uint8), cv2.IMREAD_COLOR)
            if image is None:
                raise ValueError(f"Cannot decode face input: {entry['path']}")
            queries = []
            observations = analyze_faces(image, models, state["characters"], folder, settings, queries=queries)
            state["frames"].append({"path": entry["path"], "sha256": entry["sha256"],
                                    "faces": observations, "queries": queries})
            save_json(checkpoint, state)
            LOGGER.info("Faces %d/%d: %d detected, %d assigned, %d characters in bank", index, len(plan),
                        len(observations), sum(face["character_id"] is not None for face in observations),
                        len(state["characters"]))
        if state["status"] != "completed":
            LOGGER.info("Second face matching pass: %d earlier faces linked", reconcile_faces(state, settings))
        state["status"] = "completed"
        save_json(checkpoint, state)
        total = sum(len(frame["faces"]) for frame in state["frames"])
        assigned = sum(bool(face["character_id"]) for frame in state["frames"] for face in frame["faces"])
        LOGGER.info("Character bank ready: %d characters, %d detected faces, %d assigned across %d frames",
                    len(state["characters"]), total, assigned, len(plan))
        return state


def attach_faces(scenes: list[dict], state: dict | None) -> None:
    """Keep frame-level mappings next to the original frame path and timestamp."""
    mappings = {frame["path"]: frame["faces"] for frame in state["frames"]} if state else {}
    for scene in scenes:
        for frame in scene["frames"]:
            frame["faces"] = mappings[frame["path"]] if state else []
