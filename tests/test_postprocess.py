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

from postprocess.serve import ViewerHandler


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

    def request(self, path="/data/example/source.mp4", *, method="GET", headers=None, body=None):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)
        try:
            connection.request(method, path, headers=headers or {}, body=body)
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

    def test_small_image_response_and_conditional_cache(self):
        from io import BytesIO
        from PIL import Image
        from postprocess.previews import preview_relative
        source = self.root / "example" / "frames" / "preview-test.jpg"
        source.parent.mkdir(exist_ok=True)
        Image.new("RGB", (1920, 800), "green").save(source)
        url = "/data/example/" + preview_relative("frames/preview-test.jpg", "scene-256")
        status, headers, body = self.request(url)
        self.assertEqual(status, 200)
        self.assertIn("max-age=3600", headers["Cache-Control"])
        self.assertEqual(headers["Content-Type"], "image/jpeg")
        with Image.open(BytesIO(body)) as image:
            self.assertEqual(image.width, 256)
        status, _, body = self.request(url, headers={"If-None-Match": headers["ETag"]})
        self.assertEqual((status, body), (304, b""))
        self.assertEqual(self.request(url, method="HEAD")[2], b"")
        self.assertEqual(self.request(url.replace("scene-256", "scene-999"))[0], 404)

    def test_local_frames_are_available_before_api_analysis(self):
        folder = self.root / "prepared"
        folder.mkdir(exist_ok=True)
        (folder / "source.mp4").write_bytes(self.video)
        (folder / "manifest.json").write_text(json.dumps({"source_path": "source.mp4", "stages": {"scenes": {"status": "completed"}}, "metadata": {"width": 320, "height": 180}}))
        (folder / "scenes.json").write_text(json.dumps({"scenes": [{"scene_id": "scene_0001", "start_time": 0, "end_time": 10, "frames": [{"timestamp": 5, "path": "frames/scene_0001.jpg"}]}]}))
        code, _, body = self.request("/api/videos/prepared/scenes")
        self.assertEqual(code, 200)
        scene = json.loads(body)["frames"][0]
        self.assertEqual(scene["status"], "prepared")
        self.assertEqual(scene["source"]["frame_path"], "frames/scene_0001.jpg")
        self.assertEqual(scene["source"]["faces"], [])
        self.assertEqual(scene["source"]["dialogue_context"], [])
        _, _, library = self.request("/api/videos")
        project = next(video for video in json.loads(library)["videos"] if video["video_id"] == "prepared")
        self.assertTrue(project["has_scenes"])
        self.assertFalse(project["has_analysis"])

    def test_upload_persists_a_playable_project_without_fabricating_analysis(self):
        status, _, body = self.request("/api/videos", method="POST", body=self.video,
                                       headers={"X-Filename": "My%20film.mp4", "Content-Type": "application/octet-stream"})
        self.assertEqual(status, 201)
        video = json.loads(body)["video"]
        self.assertEqual(video["title"], "My film.mp4")
        self.assertFalse(video["has_analysis"])
        self.assertFalse(video["has_characters"])
        status, _, source = self.request(f"/data/{video['video_id']}/source.mp4")
        self.assertEqual(status, 200)
        self.assertEqual(source, self.video)
        _, _, library = self.request("/api/videos")
        self.assertIn(video, json.loads(library)["videos"])

    def test_delete_removes_only_the_selected_project_and_rejects_busy_projects(self):
        from filelock import FileLock

        folder = self.root / "delete-fixture"
        folder.mkdir()
        (folder / "source.mp4").write_bytes(self.video)
        (folder / "manifest.json").write_text('{"source_path":"source.mp4"}', encoding="utf-8")
        (folder / "transcript.json").write_text("{}", encoding="utf-8")
        alias = self.root / "delete-alias"
        alias.symlink_to(folder, target_is_directory=True)
        try:
            self.assertEqual(self.request("/api/videos/delete-alias", method="DELETE")[0], 404)
            with FileLock(folder / ".ingestion.lock"):
                self.assertEqual(self.request("/api/videos/delete-fixture", method="DELETE")[0], 409)
            self.assertTrue((folder / "transcript.json").is_file())
            self.assertEqual(self.request("/api/videos/delete-fixture", method="DELETE")[0], 200)
            self.assertFalse(folder.exists())
            self.assertTrue((self.root / "example" / "source.mp4").is_file())
        finally:
            alias.unlink()

    def test_rename_survives_reload_and_preserves_pipeline_manifest(self):
        manifest = (self.root / "example" / "manifest.json").read_bytes()
        status, _, body = self.request("/api/videos/example", method="PATCH",
                                       body=json.dumps({"project_name": "  Desert study  "}))
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["project_name"], "Desert study")
        _, _, library = self.request("/api/videos")
        video = next(item for item in json.loads(library)["videos"] if item["video_id"] == "example")
        self.assertEqual(video["project_name"], "Desert study")
        self.assertEqual((self.root / "example" / "manifest.json").read_bytes(), manifest)

    def test_invalid_project_writes_are_rejected(self):
        for name in ["", "   ", "a" * 101, None, 42]:
            status, _, _ = self.request("/api/videos/example", method="PATCH", body=json.dumps({"project_name": name}))
            self.assertEqual(status, 400)
        self.assertEqual(self.request("/api/videos/%2e%2e", method="PATCH", body="{}")[0], 404)
        self.assertEqual(self.request("/api/videos/missing", method="PATCH", body="{}")[0], 404)
        self.assertEqual(self.request("/api/videos/example", method="PATCH", body="not-json")[0], 400)
        self.assertEqual(self.request("/api/videos", method="POST", body=b"abc", headers={"X-Filename": "script.py"})[0], 400)
        self.assertEqual(self.request("/api/videos", method="POST", body=b"", headers={"X-Filename": "empty.mp4"})[0], 413)
        self.assertEqual(self.request("/api/videos/example", method="PATCH", body="{}", headers={"Origin": "https://other-site.test"})[0], 403)

    def test_extracted_accent_and_rename_preserve_each_other(self):
        theme = {"color": "#80D897", "sample_count": 20, "source_key": "ct20-v1:frames:abc123"}
        manifest = (self.root / "example" / "manifest.json").read_bytes()
        status, _, body = self.request("/api/videos/example", method="PATCH", body=json.dumps({"accent_theme": theme}))
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["accent_theme"]["color"], "#80d897")
        self.assertEqual(self.request("/api/videos/example", method="PATCH", body='{"project_name":"Accent project"}')[0], 200)
        _, _, library = self.request("/api/videos")
        saved = next(item for item in json.loads(library)["videos"] if item["video_id"] == "example")
        self.assertEqual(saved["accent_theme"]["sample_count"], 20)
        self.assertEqual(saved["accent_theme"]["source_key"], theme["source_key"])
        self.assertEqual(saved["project_name"], "Accent project")
        self.assertEqual((self.root / "example" / "manifest.json").read_bytes(), manifest)

    def test_accent_rejects_invalid_colors_counts_and_cache_keys(self):
        theme = {"color": "#80d897", "sample_count": 20, "source_key": "ct20-v1:frames:abc"}
        for field, invalid in [("color", "red; background:url(x)"), ("color", None), ("sample_count", True),
                               ("sample_count", 21), ("sample_count", 0), ("source_key", "../private"),
                               ("source_key", "a" * 200)]:
            with self.subTest(field=field, invalid=invalid):
                status, _, _ = self.request("/api/videos/example", method="PATCH", body=json.dumps({"accent_theme": {**theme, field: invalid}}))
                self.assertEqual(status, 400)

    def test_concurrent_accent_and_rename_do_not_lose_metadata(self):
        from concurrent.futures import ThreadPoolExecutor
        theme = {"color": "#dab175", "sample_count": 20, "source_key": "ct20-v1:video:123"}
        with ThreadPoolExecutor(max_workers=2) as pool:
            requests = [pool.submit(self.request, "/api/videos/example", method="PATCH", body=json.dumps(payload))
                        for payload in [{"project_name": "Concurrent project"}, {"accent_theme": theme}]]
            for result in requests:
                self.assertEqual(result.result()[0], 200)
        saved = json.loads((self.root / "example" / "project.json").read_text(encoding="utf-8"))
        self.assertEqual(saved["project_name"], "Concurrent project")
        self.assertEqual(saved["accent_theme"], theme)

    def test_upload_waits_for_explicit_stage_and_status_publishes_progress(self):
        from postprocess.ingestion import ProcessingJobs
        from tests.test_ingestion import complete_stage, preprocess_stage_from_command
        finished = threading.Event()
        calls = []
        def runner(command, folder, progress):
            calls.append(command)
            complete_stage(folder, preprocess_stage_from_command(command))
            finished.set()
            return 0
        with TemporaryDirectory() as temporary:
            root = Path(temporary)
            manager = ProcessingJobs(root, runner)
            server = ThreadingHTTPServer(("127.0.0.1", 0), partial(ViewerHandler, data_dir=root, processing=manager))
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            def request(path, method="GET", body=None, headers=None):
                connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
                try:
                    connection.request(method, path, body=body, headers=headers or {})
                    response = connection.getresponse()
                    return response.status, json.loads(response.read())
                finally:
                    connection.close()
            try:
                code, uploaded = request("/api/videos", "POST", b"pipeline fixture", {"X-Filename": "Fresh.mp4"})
                self.assertEqual(code, 201)
                self.assertEqual(uploaded["video"]["processing"]["status"], "not_started")
                self.assertEqual(calls, [])
                endpoint = f"/api/videos/{uploaded['video']['video_id']}/process"
                code, _ = request(endpoint, "POST", json.dumps({"stage":"analysis"}), {"Content-Type":"application/json"})
                self.assertEqual(code, 409)
                self.assertEqual(calls, [])
                code, _ = request(endpoint, "POST", json.dumps({"stage":"scenes"}), {"Content-Type":"application/json"})
                self.assertEqual(code, 202)
                self.assertTrue(finished.wait(3))
                manager.close()
                code, data = request(f"/api/videos/{uploaded['video']['video_id']}/status")
                self.assertEqual(code, 200)
                self.assertEqual(data["processing"]["status"], "waiting")
                self.assertEqual(data["processing"]["next_stage"], "transcription")
                self.assertFalse(data["video"]["has_analysis"])
                self.assertEqual(len(calls), 1)
                self.assertNotIn("manifest", data)
            finally:
                manager.close(); server.shutdown(); server.server_close(); thread.join()

    def test_reupload_reuses_content_id_and_preserves_saved_analysis_and_name(self):
        import hashlib
        content = b"unique reupload fixture"
        video_id = hashlib.sha256(content).hexdigest()
        folder = self.root / video_id
        (folder / "analysis").mkdir(parents=True)
        snapshot = '{"frames": []}'
        (folder / "analysis" / "scenes_analysis.json").write_text(snapshot, encoding="utf-8")
        (folder / "source.mp4").write_bytes(content)
        (folder / "manifest.json").write_text(json.dumps({"source_path": "source.mp4", "original_filename": "Original.mp4"}), encoding="utf-8")
        (folder / "project.json").write_text('{"project_name": "My saved project"}', encoding="utf-8")
        status, _, body = self.request("/api/videos", method="POST", body=content, headers={"X-Filename": "Renamed.mp4"})
        video = json.loads(body)["video"]
        self.assertEqual(status, 201)
        self.assertEqual(video["video_id"], video_id)
        self.assertTrue(video["has_analysis"])
        self.assertEqual(video["project_name"], "My saved project")
        self.assertEqual((folder / "analysis" / "scenes_analysis.json").read_text(encoding="utf-8"), snapshot)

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
