#!/usr/bin/env python3
"""Export face-cluster contact sheets and a labelling CSV for one analyzed video folder."""

from __future__ import annotations

import argparse
import csv
import json
import math
from pathlib import Path

import cv2
import numpy as np

from preprocessing.storage import load_json


def frame_timestamps(folder: Path) -> dict[str, float]:
    scenes = load_json(folder / "scenes.json").get("scenes", [])
    mapping: dict[str, float] = {}
    for scene in scenes:
        for frame in scene.get("frames") or []:
            path = frame.get("path")
            if isinstance(path, str) and "timestamp" in frame:
                mapping[path] = float(frame["timestamp"])
    return mapping


def crop_face(image: np.ndarray, bbox: list) -> np.ndarray | None:
    if len(bbox) != 4:
        return None
    left, top, width, height = [int(round(v)) for v in bbox]
    right, bottom = left + width, top + height
    left, top = max(0, left), max(0, top)
    right, bottom = min(image.shape[1], right), min(image.shape[0], bottom)
    if right <= left or bottom <= top:
        return None
    return image[top:bottom, left:right]


def read_image(path: Path) -> np.ndarray | None:
    data = np.fromfile(str(path), dtype=np.uint8)
    if not data.size:
        return None
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def contact_sheet(tiles: list[np.ndarray], columns: int = 5, tile_size: int = 112) -> np.ndarray:
    if not tiles:
        return np.zeros((tile_size, tile_size, 3), dtype=np.uint8)
    columns = max(1, min(columns, len(tiles)))
    rows = math.ceil(len(tiles) / columns)
    canvas = np.zeros((rows * tile_size, columns * tile_size, 3), dtype=np.uint8)
    for index, tile in enumerate(tiles):
        if tile is None or tile.size == 0:
            continue
        resized = cv2.resize(tile, (tile_size, tile_size), interpolation=cv2.INTER_AREA)
        row, col = divmod(index, columns)
        canvas[row * tile_size:(row + 1) * tile_size, col * tile_size:(col + 1) * tile_size] = resized
    return canvas


def collect_cluster_faces(state: dict, folder: Path, timestamps: dict[str, float]) -> dict[str, list[dict]]:
    clusters: dict[str, list[dict]] = {}
    crops_dir = folder / "eval" / "face_crops"
    crops_dir.mkdir(parents=True, exist_ok=True)
    for frame in state.get("frames") or []:
        path = frame.get("path")
        if not isinstance(path, str):
            continue
        image_path = folder / path
        image = read_image(image_path) if image_path.is_file() else None
        timestamp = timestamps.get(path)
        for face in frame.get("faces") or []:
            character_id = face.get("character_id")
            if not isinstance(character_id, str) or not character_id:
                continue
            record = {
                "face_id": face.get("face_id"),
                "bbox": face.get("bbox"),
                "timestamp": timestamp,
                "frame_path": path,
                "match_status": face.get("match_status"),
            }
            clusters.setdefault(character_id, []).append(record)
            if image is None:
                continue
            crop = crop_face(image, face.get("bbox") or [])
            if crop is None:
                continue
            face_key = f"{character_id}_{face.get('face_id', 'face')}_{path.replace('/', '_')}"
            crop_path = crops_dir / f"{face_key}.jpg"
            success, encoded = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 90])
            if success:
                encoded.tofile(str(crop_path))
                record["crop_path"] = str(crop_path.relative_to(folder))
    return clusters


def sample_faces(faces: list[dict], limit: int) -> list[dict]:
    if len(faces) <= limit:
        return faces
    step = len(faces) / limit
    picks = []
    for index in range(limit):
        picks.append(faces[int(index * step)])
    return picks


def export_video(folder: Path, output: Path, samples_per_cluster: int, columns: int) -> Path:
    folder = folder.resolve()
    state = load_json(folder / "characters.json")
    if state.get("status") != "completed":
        raise ValueError("characters.json must have status completed.")
    timestamps = frame_timestamps(folder)
    clusters = collect_cluster_faces(state, folder, timestamps)
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    csv_path = output / "face_clusters_labels.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["cluster_id", "n_faces", "sample_paths", "true_identity", "notes"])
        writer.writeheader()
        for cluster_id in sorted(clusters):
            faces = clusters[cluster_id]
            sampled = sample_faces(faces, samples_per_cluster)
            tiles = []
            sample_paths: list[str] = []
            for item in sampled:
                rel = item.get("crop_path")
                if rel:
                    sample_paths.append(rel)
                    crop = read_image(folder / rel)
                    if crop is not None:
                        tiles.append(crop)
                elif (folder / item["frame_path"]).is_file():
                    image = read_image(folder / item["frame_path"])
                    if image is not None:
                        crop = crop_face(image, item.get("bbox") or [])
                        if crop is not None:
                            tiles.append(crop)
            sheet_path = output / f"{cluster_id}_contact.png"
            sheet = contact_sheet(tiles, columns=columns)
            success, encoded = cv2.imencode(".png", sheet)
            if not success:
                raise RuntimeError(f"Could not write contact sheet for {cluster_id}")
            encoded.tofile(str(sheet_path))
            writer.writerow({
                "cluster_id": cluster_id,
                "n_faces": len(faces),
                "sample_paths": ";".join(sample_paths),
                "true_identity": "",
                "notes": "",
            })
    meta = {"video_folder": str(folder), "clusters": len(clusters), "csv": str(csv_path), "output_dir": str(output)}
    (output / "export_meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return csv_path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video_folder", type=Path, help="Processed video data folder (contains characters.json)")
    parser.add_argument("--output", type=Path, default=None, help="Export directory (default: <video_folder>/eval/face_export)")
    parser.add_argument("--samples", type=int, default=8, help="Max face crops per cluster on the contact sheet")
    parser.add_argument("--columns", type=int, default=4, help="Columns in each contact-sheet PNG")
    args = parser.parse_args()
    out = args.output or (args.video_folder / "eval" / "face_export")
    path = export_video(args.video_folder, out, args.samples, args.columns)
    print(f"Wrote {path}")


if __name__ == "__main__":
    main()