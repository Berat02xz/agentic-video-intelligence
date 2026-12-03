#!/usr/bin/env python3
"""Compute face-cluster purity / split / merge metrics from a filled labels CSV."""

from __future__ import annotations

import argparse
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

try:
    import matplotlib.pyplot as plt
except ImportError as error:
    raise SystemExit("Install matplotlib to render the confusion matrix: pip install matplotlib") from error

from preprocessing.storage import load_json


def load_labels(csv_path: Path) -> dict[str, str]:
    labels: dict[str, str] = {}
    with csv_path.open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            cluster_id = (row.get("cluster_id") or "").strip()
            identity = (row.get("true_identity") or "").strip()
            if cluster_id and identity:
                labels[cluster_id] = identity
    return labels


def load_per_face_labels(path: Path) -> dict[str, str]:
    if not path.is_file():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError("Per-face labels file must be a JSON object {face_key: identity}.")
    return {str(key): str(value).strip() for key, value in data.items() if str(value).strip()}


def cluster_assignments(folder: Path) -> tuple[dict[str, str], dict[str, int]]:
    """Map face keys and cluster sizes from characters.json."""
    state = load_json(folder / "characters.json")
    face_to_cluster: dict[str, str] = {}
    cluster_sizes: dict[str, int] = Counter()
    for frame in state.get("frames") or []:
        path = frame.get("path", "")
        for face in frame.get("faces") or []:
            character_id = face.get("character_id")
            if not isinstance(character_id, str) or not character_id:
                continue
            key = f"{path}:{face.get('face_id', '')}"
            face_to_cluster[key] = character_id
            cluster_sizes[character_id] += 1
    return face_to_cluster, dict(cluster_sizes)


def identity_split_rate(per_face: dict[str, str], face_to_cluster: dict[str, str]) -> float | None:
    """Fraction of identities that appear in more than one cluster (from per-face ground truth)."""
    identity_to_clusters: dict[str, set[str]] = defaultdict(set)
    for key, identity in per_face.items():
        cluster_id = face_to_cluster.get(key)
        if cluster_id:
            identity_to_clusters[identity].add(cluster_id)
    if not identity_to_clusters:
        return None
    fragmented = sum(1 for clusters in identity_to_clusters.values() if len(clusters) > 1)
    return fragmented / len(identity_to_clusters)


def confusion_counts(
    per_face: dict[str, str],
    face_to_cluster: dict[str, str],
    cluster_labels: dict[str, str],
    cluster_sizes: dict[str, int],
) -> tuple[list[str], list[str], list[list[int]]]:
    """Return identity list, cluster list, and count matrix (rows=true identity, cols=predicted cluster)."""
    if per_face:
        identities = sorted(set(per_face.values()))
        clusters = sorted({face_to_cluster[key] for key in per_face if key in face_to_cluster})
        matrix = [[0 for _ in clusters] for _ in identities]
        row_index = {identity: index for index, identity in enumerate(identities)}
        col_index = {cluster_id: index for index, cluster_id in enumerate(clusters)}
        for key, identity in per_face.items():
            cluster_id = face_to_cluster.get(key)
            if cluster_id in col_index and identity in row_index:
                matrix[row_index[identity]][col_index[cluster_id]] += 1
        return identities, clusters, matrix
    identities = sorted(set(cluster_labels.values()))
    clusters = sorted(cluster_labels)
    matrix = [[0 for _ in clusters] for _ in identities]
    for row_index, identity in enumerate(identities):
        for col_index, cluster_id in enumerate(clusters):
            if cluster_labels.get(cluster_id) == identity:
                matrix[row_index][col_index] = cluster_sizes.get(cluster_id, 0)
    return identities, clusters, matrix


def purity(cluster_id: str, identity: str, face_to_cluster: dict[str, str], per_face: dict[str, str]) -> float | None:
    keys = [key for key, cid in face_to_cluster.items() if cid == cluster_id]
    if not keys:
        return None
    labeled = [per_face[key] for key in keys if key in per_face]
    if not labeled:
        return None
    return sum(1 for value in labeled if value == identity) / len(labeled)


def compute_metrics(folder: Path, csv_path: Path, per_face_path: Path | None, output: Path) -> dict:
    cluster_labels = load_labels(csv_path)
    per_face = load_per_face_labels(per_face_path) if per_face_path else {}
    face_to_cluster, cluster_sizes = cluster_assignments(folder)

    clusters = sorted(cluster_labels)
    purities: list[float] = []
    for cluster_id, identity in cluster_labels.items():
        p = purity(cluster_id, identity, face_to_cluster, per_face)
        if p is not None:
            purities.append(p)

    per_face_split = identity_split_rate(per_face, face_to_cluster)
    if per_face_split is not None:
        split_rate = per_face_split
    else:
        identity_to_clusters: dict[str, list[str]] = defaultdict(list)
        for cluster_id, identity in cluster_labels.items():
            identity_to_clusters[identity].append(cluster_id)
        identities_csv = sorted(set(cluster_labels.values()))
        split_rate = (
            sum(1 for cid_list in identity_to_clusters.values() if len(cid_list) > 1) / max(len(identities_csv), 1)
        )

    merged_clusters = 0
    for cluster_id in clusters:
        keys = [key for key, cid in face_to_cluster.items() if cid == cluster_id]
        idents = {per_face[key] for key in keys if key in per_face}
        if len(idents) > 1:
            merged_clusters += 1
    merge_rate = merged_clusters / max(len(clusters), 1)

    identities, clusters, matrix = confusion_counts(per_face, face_to_cluster, cluster_labels, cluster_sizes)
    n_identities = len(identities)

    output.mkdir(parents=True, exist_ok=True)
    fig, axis = plt.subplots(figsize=(max(4, len(clusters) * 0.6), max(3, len(identities) * 0.5)))
    image = axis.imshow(matrix, aspect="auto", cmap="Blues")
    axis.set_xticks(range(len(clusters)), clusters, rotation=45, ha="right")
    axis.set_yticks(range(len(identities)), identities)
    axis.set_xlabel("Cluster ID")
    axis.set_ylabel("True identity" + (" (per-face)" if per_face else " (CSV)"))
    axis.set_title("Cluster assignment counts")
    fig.colorbar(image, ax=axis, label="Face count")
    fig.tight_layout()
    confusion_path = output / "cluster_confusion.png"
    fig.savefig(confusion_path, dpi=120)
    plt.close(fig)

    metrics = {
        "clusters_labeled": len(clusters),
        "identities": n_identities,
        "mean_cluster_purity": round(sum(purities) / len(purities), 4) if purities else None,
        "identity_split_rate": round(split_rate, 4),
        "cluster_merge_rate": round(merge_rate, 4),
        "per_cluster_purity": {
            cluster_id: round(purity(cluster_id, cluster_labels[cluster_id], face_to_cluster, per_face) or 0, 4)
            for cluster_id in clusters
            if purity(cluster_id, cluster_labels[cluster_id], face_to_cluster, per_face) is not None
        },
        "confusion_matrix_png": str(confusion_path),
    }
    metrics_path = output / "face_cluster_metrics.json"
    metrics_path.write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    return metrics


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video_folder", type=Path, help="Processed video data folder")
    parser.add_argument("labels_csv", type=Path, help="Filled face_clusters_labels.csv from export")
    parser.add_argument("--per-face-labels", type=Path, default=None,
                        help="Optional JSON map of frame_path:face_id to true identity for per-face purity")
    parser.add_argument("--output", type=Path, default=None, help="Metrics output dir (default: sibling of CSV)")
    args = parser.parse_args()
    out = args.output or args.labels_csv.parent
    metrics = compute_metrics(args.video_folder.resolve(), args.labels_csv.resolve(), args.per_face_labels, out.resolve())
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()