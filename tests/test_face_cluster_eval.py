import json
import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main()