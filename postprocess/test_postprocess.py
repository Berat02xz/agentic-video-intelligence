"""HTTP checks for video seeking and the viewer's restricted file access."""

import json
import threading
import unittest
from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from .serve import ViewerHandler


class ViewerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = TemporaryDirectory()
        cls.root = Path(cls.temporary.name).resolve()
        folder = cls.root / "example"
        (folder / "analysis").mkdir(parents=True)
        (folder / "analysis" / "scenes_analysis.json").write_text('{"frames": []}', encoding="utf-8")
        (folder / "manifest.json").write_text(json.dumps({
            "original_filename": "Trailer.mp4", "source_path": "source.mp4",
        }), encoding="utf-8")
        # Bytes are enough to verify HTTP transport; no video decoder is involved.
        cls.video = bytes(range(100))
        (folder / "source.mp4").write_bytes(cls.video)
        (cls.root / ".env").write_text("private fixture", encoding="utf-8")
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(ViewerHandler, data_dir=cls.root))
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.temporary.cleanup()

    def request(self, path="/data/example/source.mp4", *, method="GET", headers=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            connection.request(method, path, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_source_discovery(self):
        status, _, body = self.request("/api/videos")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["videos"][0]["source_path"], "source.mp4")

    def test_full_video_response(self):
        status, headers, body = self.request()
        self.assertEqual(status, 200)
        self.assertEqual(body, self.video)
        self.assertEqual(headers["Content-Type"], "video/mp4")
        self.assertEqual(headers["Accept-Ranges"], "bytes")

    def test_diagnostics_report_saved_measurements_without_exposing_records(self):
        with TemporaryDirectory(dir=self.root) as temporary:
            folder = Path(temporary)
            (folder / "analysis").mkdir()
            (folder / "manifest.json").write_text(json.dumps({"api_key": "private-value", "stages": {
                "scenes": {"status": "completed", "duration_seconds": 1.25},
                "faces": {"status": "completed", "duration_seconds": 2.75},
            }}), encoding="utf-8")
            (folder / "analysis" / "scenes_analysis.json").write_text(json.dumps({
                "summary": {"known_estimated_cost_usd": 0, "input_tokens": 123, "output_tokens": 45},
                "frames": [{"requested_model": "test-model", "response_id": "private-response", "attempts": [
                    {"mode": "immediate", "recorded_at": "2026-11-08T10:00:00+00:00"},
                    {"mode": "immediate", "recorded_at": "2026-11-08T10:00:10+00:00"},
                ]}],
            }), encoding="utf-8")
            status, _, body = self.request(f"/api/videos/{folder.name}/diagnostics")
            data = json.loads(body)
            self.assertEqual(status, 200)
            self.assertEqual(data["local_processing_seconds"], 4)
            self.assertEqual(data["analysis_recording_span_seconds"], 10)
            self.assertEqual(data["estimated_cost_usd"], 0)
            self.assertEqual(data["input_tokens"], 123)
            self.assertEqual(data["attempts"], 2)
            self.assertEqual(data["model"], "test-model")
            self.assertNotIn(b"private-", body)

    def test_missing_diagnostics_remain_unknown_instead_of_zero(self):
        status, _, body = self.request("/api/videos/example/diagnostics")
        data = json.loads(body)
        self.assertEqual(status, 200)
        self.assertIsNone(data["estimated_cost_usd"])
        self.assertIsNone(data["local_processing_seconds"])
        self.assertIsNone(data["analysis_recording_span_seconds"])

    def test_diagnostics_reject_traversal_and_missing_projects(self):
        for path in ["/api/videos/%2e%2e/diagnostics", "/api/videos/missing/diagnostics"]:
            self.assertEqual(self.request(path)[0], 404)

    def test_head_has_no_body(self):
        status, headers, body = self.request(method="HEAD")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Length"], "100")
        self.assertEqual(body, b"")

    def test_partial_ranges(self):
        for requested, start, end in [("bytes=10-19", 10, 19), ("bytes=90-", 90, 99),
                                      ("bytes=-8", 92, 99), ("bytes=95-999", 95, 99),
                                      ("bytes=-999", 0, 99)]:
            with self.subTest(range=requested):
                status, headers, body = self.request(headers={"Range": requested})
                self.assertEqual(status, 206)
                self.assertEqual(body, self.video[start:end + 1])
                self.assertEqual(headers["Content-Range"], f"bytes {start}-{end}/100")
                self.assertEqual(int(headers["Content-Length"]), len(body))

    def test_invalid_ranges(self):
        for requested in ["bytes=100-", "bytes=20-10", "bytes=-0", "bytes=-", "bytes=0-1,5-6"]:
            with self.subTest(range=requested):
                status, headers, body = self.request(headers={"Range": requested})
                self.assertEqual(status, 416)
                self.assertEqual(headers["Content-Range"], "bytes */100")
                self.assertEqual(body, b"")

    def test_private_and_unregistered_files_are_not_served(self):
        for path in ["/.env", "/data/example/manifest.json", "/data/example/../.env",
                     "/data/example/%2e%2e/.env", "/data/example/other.mp4"]:
            with self.subTest(path=path):
                self.assertEqual(self.request(path)[0], 404)

    def test_manifest_cannot_register_a_private_file(self):
        folder = self.root / "invalid"
        folder.mkdir()
        (folder / "manifest.json").write_text('{"source_path": "../.env"}', encoding="utf-8")
        self.assertEqual(self.request("/data/invalid/source.mp4")[0], 404)


    def test_compiled_ui_and_assets_are_served(self):
        with TemporaryDirectory() as temporary:
            bundle = Path(temporary).resolve()
            (bundle / "assets").mkdir()
            (bundle / "index.html").write_text('<div id="root"></div>', encoding="utf-8")
            (bundle / "assets" / "app.js").write_text("console.log('fixture')", encoding="utf-8")
            with patch("postprocess.serve.UI_DIR", bundle):
                status, headers, body = self.request("/")
                self.assertEqual(status, 200)
                self.assertIn("text/html", headers["Content-Type"])
                self.assertIn(b'id="root"', body)
                status, headers, _ = self.request("/assets/app.js")
                self.assertEqual(status, 200)
                self.assertIn("text/javascript", headers["Content-Type"])
                for path in ["/assets/../index.html", "/assets/%2e%2e/index.html",
                             "/assets/.env", "/src/App.tsx", "/node_modules/react/index.js",
                             "/assets/../../.env", "/assets/missing.js"]:
                    with self.subTest(path=path):
                        self.assertEqual(self.request(path)[0], 404)

    def test_missing_ui_bundle_explains_the_build_step(self):
        with TemporaryDirectory() as temporary, patch("postprocess.serve.UI_DIR", Path(temporary)):
            status, _, body = self.request("/")
            self.assertEqual(status, 503)
            self.assertIn(b"npm run build", body)
            self.assertEqual(self.request("/api/videos")[0], 200)


if __name__ == "__main__":
    unittest.main()
