"""Serve the compiled shadcn viewer: python -m postprocess.serve."""

import argparse
import json
import logging
import os
import re
import shutil
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
from .diagnostics import project_diagnostics

LOGGER = logging.getLogger(__name__)
VIEWER_DIR = Path(__file__).resolve().parent
DEFAULT_DATA = VIEWER_DIR.parent / "data"
UI_DIR = VIEWER_DIR / "ui" / "dist"
ASSET_TYPES = {".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2",
               ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg"}
VIDEO_TYPES = {".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm",
               ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
               ".ogv": "video/ogg", ".ogg": "video/ogg"}


def stored_video(folder: Path) -> Path | None:
    """Only expose the registered source, never an arbitrary manifest file path."""
    manifest = folder / "manifest.json"
    if not manifest.is_file() or not manifest.resolve().is_relative_to(folder):
        return None
    try:
        name = json.loads(manifest.read_text(encoding="utf-8")).get("source_path")
        if not isinstance(name, str) or name not in {f"source{suffix}" for suffix in VIDEO_TYPES}:
            return None
        source = (folder / name).resolve()
        return source if source.is_relative_to(folder) and source.is_file() else None
    except (OSError, ValueError, AttributeError):
        return None


def byte_range(header: str, size: int) -> tuple[int, int]:
    """Parse a single inclusive byte range, including open-ended and suffix ranges."""
    match = re.fullmatch(r"bytes=(\d*)-(\d*)", header.strip())
    if not match or not any(match.groups()) or size <= 0:
        raise ValueError("Invalid byte range")
    first, last = match.groups()
    if not first:
        length = int(last)
        if length <= 0:
            raise ValueError("Invalid suffix range")
        return max(0, size - length), size - 1
    start, end = int(first), min(int(last), size - 1) if last else size - 1
    if start >= size or end < start:
        raise ValueError("Unsatisfiable byte range")
    return start, end


class ViewerHandler(BaseHTTPRequestHandler):
    """Expose viewer assets and selected video outputs, rather than the repository."""

    def __init__(self, *args, data_dir: Path, **kwargs):
        self.data_dir = data_dir.resolve()
        super().__init__(*args, **kwargs)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        try:
            if path in {"/", "/index.html"} or path.startswith("/assets/"):
                self.send_ui_file(path)
            elif path == "/api/videos":
                self.send_json({"videos": self.list_videos()})
            elif match := re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/diagnostics", path):
                folder = (self.data_dir / match[1]).resolve()
                if not folder.is_relative_to(self.data_dir) or not folder.is_dir():
                    self.send_error(404)
                    return
                self.send_json(project_diagnostics(folder))
            elif path.startswith("/data/"):
                self.send_video_file(path)
            else:
                self.send_error(404, "File not available in the debug viewer")
        except ConnectionError:
            pass  # Seeking/reloading can cancel media requests, including WinError 10053.
        except (OSError, ValueError, KeyError, TypeError):
            LOGGER.exception("Could not serve %s", path)
            self.send_error(500, "Could not read saved video data")

    def do_HEAD(self):
        self.do_GET()  # Same headers as GET, without streaming the response body.

    def send_ui_file(self, path: str):
        """Expose compiled assets only, never frontend sources or node_modules."""
        root = UI_DIR.resolve()
        if path in {"/", "/index.html"}:
            if not (root / "index.html").is_file():
                self.send_error(503, "Build the viewer first: cd postprocess/ui then npm ci then npm run build")
                return
            target, content_type = root / "index.html", "text/html"
        else:
            parts = path.lstrip("/").split("/")
            target = root.joinpath(*parts).resolve()
            content_type = ASSET_TYPES.get(target.suffix.lower())
            if (any(part in {"", ".", ".."} or "\\" in part or ":" in part for part in parts)
                    or not target.is_relative_to(root / "assets") or not content_type):
                self.send_error(404)
                return
        self.send_file(target, content_type)

    def list_videos(self) -> list[dict]:
        """List snapshots automatically, so no video hash needs to be copied by hand."""
        videos = []
        if not self.data_dir.is_dir():
            return videos
        for folder in sorted(self.data_dir.iterdir()):
            if (not folder.is_dir() or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", folder.name)
                    or not folder.resolve().is_relative_to(self.data_dir)
                    or not (folder / "analysis" / "scenes_analysis.json").is_file()):
                continue
            title = folder.name
            manifest = folder / "manifest.json"
            if manifest.is_file() and manifest.resolve().is_relative_to(folder.resolve()):
                try:
                    title = json.loads(manifest.read_text(encoding="utf-8")).get("original_filename") or title
                except (OSError, ValueError, AttributeError):
                    LOGGER.warning("Cannot read title from %s; using the video ID", manifest)
            source = stored_video(folder.resolve())
            videos.append({"video_id": folder.name, "title": str(title),
                           "source_path": source.name if source else None,
                           "has_characters": (folder / "characters.json").is_file()})
        return videos

    def send_video_file(self, path: str):
        parts = path.split("/")
        if len(parts) < 4 or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", parts[2]):
            self.send_error(404)
            return
        relative = "/".join(parts[3:])
        allowed_json = relative in {"analysis/scenes_analysis.json", "characters.json"}
        allowed_image = (relative.lower().endswith(".jpg") and
                         relative.startswith(("frames/", "faces/", "analysis/optimized_frames/")))
        folder = (self.data_dir / parts[2]).resolve()
        if not folder.is_relative_to(self.data_dir):
            self.send_error(404)
            return
        target = (folder / relative).resolve()
        allowed_video = target == stored_video(folder) and relative in {f"source{suffix}" for suffix in VIDEO_TYPES}
        if (any(part in {"", ".", ".."} or "\\" in part for part in parts[3:])
                or not folder.is_relative_to(self.data_dir) or not target.is_relative_to(folder)
                or not (allowed_json or allowed_image or allowed_video)):
            self.send_error(404)
            return
        content_type = VIDEO_TYPES[target.suffix] if allowed_video else "application/json" if allowed_json else "image/jpeg"
        self.send_file(target, content_type, ranges=allowed_video)

    def send_file(self, path: Path, content_type: str, *, ranges: bool = False):
        if not path.is_file():
            self.send_error(404, "Saved file not found")
            return
        with path.open("rb") as stream:
            size = os.fstat(stream.fileno()).st_size
            start, end = 0, size - 1
            requested_range = self.headers.get("Range") if ranges and self.command == "GET" else None
            if requested_range:
                try:
                    start, end = byte_range(requested_range, size)
                except ValueError:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
            self.send_response(206 if requested_range else 200)
            textual = content_type.startswith("text/") or content_type == "application/json"
            self.send_header("Content-Type", content_type + ("; charset=utf-8" if textual else ""))
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Cache-Control", "private, max-age=3600" if ranges else "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            if ranges:
                self.send_header("Accept-Ranges", "bytes")
            if requested_range:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            if self.command == "HEAD":
                return
            if not requested_range:
                shutil.copyfileobj(stream, self.wfile)
                return
            # Seeking downloads only the requested bytes, not the entire video.
            stream.seek(start)
            remaining = end - start + 1
            while remaining:
                chunk = stream.read(min(64 * 1024, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def send_json(self, data: dict):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def log_message(self, format, *args):
        LOGGER.debug(format, *args)


def main() -> int:
    parser = argparse.ArgumentParser(description="Browse saved video analysis locally.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA)
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("Port must be between 1 and 65535.")
    logging.basicConfig(level=logging.DEBUG if args.debug else logging.INFO, format="%(message)s")
    try:
        handler = partial(ViewerHandler, data_dir=args.data_dir)
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            LOGGER.info("Debug viewer: http://127.0.0.1:%d", args.port)
            LOGGER.info("Reading %s | Ctrl+C to stop", args.data_dir.resolve())
            server.serve_forever()
    except KeyboardInterrupt:
        LOGGER.info("Viewer stopped")
    except OSError as error:
        LOGGER.error("Cannot start viewer: %s. Try another --port.", error)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
