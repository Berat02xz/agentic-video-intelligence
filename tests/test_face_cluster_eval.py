import json
import tempfile
import unittest
from unittest import mock
from pathlib import Path

import cv2
import numpy as np


class FaceClusterEvalTests(unittest.TestCase):
    def test_export_writes_csv_and_contact_sheet(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            image = np.zeros((120, 120, 3), dtype=np.uint8)
            image[30:90, 30:90] = (200, 180, 160)
            frame_path = folder / "frames" / "scene_0001.jpg"
            frame_path.parent.mkdir(parents=True)
            cv2.imencode(".jpg", image)[1].tofile(str(frame_path))
            (folder / "scenes.json").write_text(json.dumps({"scenes": [{
                "scene_id": "scene_0001", "start_time": 0, "end_time": 10,
                "frames": [{"path": "frames/scene_0001.jpg", "timestamp": 5.0}],
            }]}))
            (folder / "characters.json").write_text(json.dumps({
                "status": "completed",
                "characters": [{"character_id": "character_001"}],
                "frames": [{
                    "path": "frames/scene_0001.jpg",
                    "faces": [{
                        "face_id": "face_01",
                        "character_id": "character_001",
                        "bbox": [30, 30, 60, 60],
                        "match_status": "matched",
                    }],
                }],
            }))
            from eval.face_clusters_export import export_video

            out = folder / "eval" / "out"
            csv_path = export_video(folder, out, samples_per_cluster=4, columns=2)
            self.assertTrue(csv_path.is_file())
            self.assertTrue((out / "character_001_contact.png").is_file())


    def test_metrics_split_and_matrix_use_per_face_labels(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            (folder / "characters.json").write_text(json.dumps({
                "status": "completed",
                "frames": [
                    {
                        "path": "frames/a.jpg",
                        "faces": [
                            {"face_id": "f1", "character_id": "character_001"},
                            {"face_id": "f2", "character_id": "character_001"},
                        ],
                    },
                    {
                        "path": "frames/b.jpg",
                        "faces": [
                            {"face_id": "f1", "character_id": "character_002"},
                            {"face_id": "f2", "character_id": "character_002"},
                        ],
                    },
                ],
            }))
            out = folder / "export"
            out.mkdir()
            csv_path = out / "face_clusters_labels.csv"
            csv_path.write_text(
                "cluster_id,n_faces,sample_paths,true_identity,notes\n"
                "character_001,2,,Alice,\n"
                "character_002,2,,Bob,\n",
                encoding="utf-8",
            )
            per_face = {
                "frames/a.jpg:f1": "Alice",
                "frames/a.jpg:f2": "Bob",
                "frames/b.jpg:f1": "Alice",
                "frames/b.jpg:f2": "Bob",
            }
            per_face_path = out / "per_face.json"
            per_face_path.write_text(json.dumps(per_face), encoding="utf-8")
            from eval.face_clusters_metrics import compute_metrics, confusion_counts, identity_split_rate
            from eval.face_clusters_metrics import cluster_assignments

            face_to_cluster, cluster_sizes = cluster_assignments(folder)
            self.assertEqual(identity_split_rate(per_face, face_to_cluster), 1.0)
            identities, clusters, matrix = confusion_counts(per_face, face_to_cluster, {
                "character_001": "Alice",
                "character_002": "Bob",
            }, cluster_sizes)
            self.assertEqual(matrix, [[1, 1], [1, 1]])
            with mock.patch("matplotlib.pyplot.savefig"), mock.patch("matplotlib.pyplot.close"):
                metrics = compute_metrics(folder, csv_path, per_face_path, out)
            self.assertEqual(metrics["identity_split_rate"], 1.0)


if __name__ == "__main__":
    unittest.main()