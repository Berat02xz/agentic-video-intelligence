"""Serve the compiled shadcn viewer: python -m postprocess.serve."""

import argparse
import hashlib
import json
import logging
import math
import os
import re
import shutil
from contextlib import ExitStack
from tempfile import TemporaryDirectory
from threading import Lock
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
from .diagnostics import project_diagnostics
from .ingestion import ProcessingJobs, public_status, read_record
from .previews import ensure_preview

LOGGER = logging.getLogger(__name__)
VIEWER_DIR = Path(__file__).resolve().parent
DEFAULT_DATA = VIEWER_DIR.parent / "data"
UI_DIR = VIEWER_DIR / "ui" / "dist"
PROJECT_LOCK = Lock()
ASSET_TYPES = {".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".otf": "font/otf",
               ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg"}
VIDEO_TYPES = {".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm",
               ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
               ".ogv": "video/ogg", ".ogg": "video/ogg"}


def valid_accent(value) -> bool:
    return (isinstance(value, dict)
            and isinstance(value.get("color"), str)
            and re.fullmatch(r"#[0-9a-fA-F]{6}", value["color"]) is not None
            and type(value.get("sample_count")) is int and 1 <= value["sample_count"] <= 20
            and isinstance(value.get("source_key"), str)
            and re.fullmatch(r"ct20-v1:[a-z0-9:_-]{1,100}", value["source_key"]) is not None)


def project_metadata(folder: Path) -> dict:
    """Read only supported project fields; never expose arbitrary metadata."""
    path = folder / "project.json"
    result = {}
    if not path.is_file() or not path.resolve().is_relative_to(folder.resolve()):
        return result
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        name = saved.get("project_name")
        if isinstance(name, str) and name.strip():
            result["project_name"] = name.strip()[:100]
        accent = saved.get("accent_theme")
        if valid_accent(accent):
            result["accent_theme"] = {"color": accent["color"].lower(),
                                      "sample_count": accent["sample_count"], "source_key": accent["source_key"]}
    except (OSError, ValueError, AttributeError):
        LOGGER.warning("Cannot read project metadata from %s", path)
    return result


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


def preview_snapshot(folder: Path) -> dict:
    """Present extracted frames in the viewer's scene format before API analysis."""
    transcript = read_record(folder, "transcript.json").get("segments") or []
    segments = {item["segment_id"]: item for item in transcript if isinstance(item, dict) and "segment_id" in item}
    metadata = read_record(folder, "manifest.json").get("metadata") or {}
    frames = []
    for scene in read_record(folder, "scenes.json").get("scenes") or []:
        frame = next(iter(scene.get("frames") or []), None)
        if not frame:
            continue
        dialogue = [segments[key] for key in scene.get("transcript_segment_ids", []) if key in segments]
        frames.append({"status": "prepared", "source": {
            "scene_id": scene["scene_id"], "scene_start_time": scene["start_time"], "scene_end_time": scene["end_time"],
            "frame_timestamp": frame["timestamp"], "frame_path": frame["path"], "faces": frame.get("faces") or [],
            "dialogue_context": [{key: segment.get(key) for key in ("segment_id", "start_time", "end_time", "text")} for segment in dialogue],
        }, "image": {"path": frame["path"], "width": metadata.get("width"), "height": metadata.get("height")}})
    return {"frames": frames}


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

    def __init__(self, *args, data_dir: Path, processing: ProcessingJobs | None = None, **kwargs):
        self.data_dir = data_dir.resolve()
        self.processing = processing
        super().__init__(*args, **kwargs)

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        try:
            if path in {"/", "/index.html"} or path.startswith("/assets/"):
                self.send_ui_file(path)
            elif path == "/api/videos":
                self.send_json({"videos": self.list_videos()})
            elif re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/mcp", path):
                self.send_response(405)
                self.send_header("Allow", "POST")
                self.send_header("Content-Length", "0")
                self.end_headers()
            elif match := re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/scenes", path):
                folder = (self.data_dir / match[1]).resolve()
                if not folder.is_relative_to(self.data_dir) or not stored_video(folder):
                    self.send_error(404)
                    return
                self.send_json(preview_snapshot(folder))
            elif match := re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/status", path):
                folder = (self.data_dir / match[1]).resolve()
                if not folder.is_relative_to(self.data_dir) or not folder.is_dir() or not stored_video(folder):
                    self.send_error(404)
                    return
                video = next((item for item in self.list_videos() if item["video_id"] == match[1]), None)
                self.send_json({"processing": public_status(folder), "video": video})
            elif match := re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/diagnostics", path):
                folder = (self.data_dir / match[1]).resolve()
                if not folder.is_relative_to(self.data_dir) or not folder.is_dir():
                    self.send_error(404)
                    return
                self.send_json(project_diagnostics(folder))
            elif match := re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/search-history", path):
                from .search_history import request_history
                folder = (self.data_dir / match[1]).resolve()
                if not folder.is_relative_to(self.data_dir) or not stored_video(folder):
                    self.send_error(404)
                    return
                try:
                    query = parse_qs(urlsplit(self.path).query)
                    offset = int(query.get("offset", ["0"])[0])
                    limit = int(query.get("limit", ["50"])[0])
                    if offset < 0 or not 1 <= limit <= 100:
                        raise ValueError()
                except ValueError:
                    self.send_json({"error": "Invalid history page."}, status=400)
                    return
                self.send_json(request_history(folder, offset, limit))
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

    def allow_write(self) -> bool:
        """Reject browser writes from other sites; allow the local Vite dev server."""
        origin = self.headers.get("Origin")
        if origin and origin not in {f"http://{self.headers.get('Host')}", "http://127.0.0.1:5173", "http://localhost:5173"}:
            self.send_json({"error": "Project changes must come from the local workspace."}, status=403)
            return False
        return True

    def do_POST(self):
        if not self.allow_write():
            return
        if match := re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/(search|mcp)", urlsplit(self.path).path):
            self.agent_request(match[1], match[2])
            return
        if match := re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})/process", urlsplit(self.path).path):
            folder = (self.data_dir / match[1]).resolve()
            source = stored_video(folder) if folder.is_relative_to(self.data_dir) else None
            if not source:
                self.send_error(404)
            elif not self.processing:
                self.send_json({"error": "Processing is unavailable on this server."}, status=503)
            else:
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    if not 0 < length <= 512:
                        raise ValueError("Choose the stage to start.")
                    payload = json.loads(self.rfile.read(length))
                    stage = payload.get("stage") if isinstance(payload, dict) else None
                    if not isinstance(stage, str):
                        raise ValueError("Choose the stage to start.")
                    service_tier = payload.get("service_tier", "standard") if isinstance(payload, dict) else "standard"
                    if not isinstance(service_tier, str):
                        raise ValueError("Choose Standard or Flex processing.")
                    with PROJECT_LOCK:
                        if not stored_video(folder):
                            self.send_json({"error": "Video not found."}, status=404)
                            return
                        processing = self.processing.start(folder, source, stage, service_tier)
                    self.send_json({"processing": processing}, status=202)
                except json.JSONDecodeError:
                    self.send_json({"error": "This stage cannot start yet. Refresh the project and complete the earlier stage first."}, status=409)
                except ValueError as error:
                    self.send_json({"error": str(error)}, status=409)
                except TypeError:
                    self.send_json({"error": "This stage cannot start yet. Refresh the project and complete the earlier stage first."}, status=409)
            return
        if urlsplit(self.path).path != "/api/videos":
            self.send_error(404)
            return
        try:
            name = unquote(self.headers.get("X-Filename", "")).replace("\\", "/").rsplit("/", 1)[-1]
            suffix = Path(name).suffix.lower()
            length = int(self.headers.get("Content-Length", "0"))
            if suffix not in VIDEO_TYPES:
                self.send_json({"error": "Choose a video file: MP4, WebM, MOV, MKV, AVI, or OGV."}, status=400)
                return
            if length <= 0 or length > 4 * 1024 ** 3:
                self.send_json({"error": "Choose a non-empty video smaller than 4 GB."}, status=413)
                return
            self.data_dir.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(prefix=".upload-", dir=self.data_dir) as temporary:
                folder = Path(temporary)
                digest = hashlib.sha256()
                with (folder / f"source{suffix}").open("wb") as stream:
                    remaining = length
                    while remaining:
                        chunk = self.rfile.read(min(1024 * 1024, remaining))
                        if not chunk:
                            raise ValueError("The upload was interrupted. Please try again.")
                        stream.write(chunk)
                        digest.update(chunk)
                        remaining -= len(chunk)
                (folder / "manifest.json").write_text(json.dumps({
                    "original_filename": name, "source_path": f"source{suffix}", "uploaded": True,
                }, ensure_ascii=False), encoding="utf-8")
                # Use the pipeline's content ID so reuploads keep existing analysis.
                video_id = digest.hexdigest()
                destination = self.data_dir / video_id
                if not destination.exists():
                    try:
                        folder.rename(destination)
                    except FileExistsError:
                        pass  # Another identical upload may have just completed.
                if not stored_video(destination):
                    raise ValueError("The video is being registered by another process.")
            video = next(item for item in self.list_videos() if item["video_id"] == video_id)
            self.send_json({"video": video}, status=201)
        except (OSError, ValueError):
            LOGGER.exception("Could not upload video")
            self.send_json({"error": "Could not save the video. Check available disk space and try again."}, status=500)

    def agent_request(self, video_id: str, operation: str):
        """Keep keys and tool execution server-side; only Send invokes the provider."""
        from .agent_search import SLOTS, search
        from .retrieval import VideoEvidence
        folder = (self.data_dir / video_id).resolve()
        if not folder.is_relative_to(self.data_dir) or not stored_video(folder):
            self.send_json({"error": "Video not found."}, status=404)
            return
        if urlsplit(f"http://{self.headers.get('Host', '')}").hostname not in {"127.0.0.1", "localhost", "::1"}:
            self.send_json({"error": "Use the local workspace address."}, status=403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 16384:
                raise ValueError("Request is empty or too large.")
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("Expected a JSON object.")
            if operation == "mcp":
                version = self.headers.get("MCP-Protocol-Version")
                if version and version != "2025-06-18":
                    raise ValueError("Unsupported MCP protocol version.")
                result = VideoEvidence(folder).rpc(payload)
                if result is None:
                    self.send_response(202); self.send_header("Content-Length", "0"); self.end_headers()
                else:
                    self.send_json(result)
                return
            question = payload.get("question")
            current = payload.get("current_scene_id")
            playback = payload.get("playback_time", 0)
            if not isinstance(question, str) or not 1 <= len(question.strip()) <= 2000:
                raise ValueError("Enter a question of up to 2,000 characters.")
            if current is not None and (not isinstance(current, str) or len(current) > 128):
                raise ValueError("Invalid current scene.")
            if type(playback) not in {int, float} or not math.isfinite(playback) or playback < 0:
                raise ValueError("Invalid playback time.")
        except (ValueError, TypeError, OSError):
            self.send_json({"error": "Enter a valid question and scene context (up to 2,000 characters)."}, status=400)
            return
        if not SLOTS.acquire(blocking=False):
            self.send_json({"error": "Two searches are already running. Please try again shortly."}, status=429)
            return
        streaming = "application/x-ndjson" in self.headers.get("Accept", "")
        from .search_history import SearchMetrics
        metrics = SearchMetrics(question.strip())
        run_status, run_result = "failed", None
        def stream_event(kind, value):
            self.wfile.write((json.dumps({"type": kind, "data": value}, ensure_ascii=False) + "\n").encode("utf-8"))
            self.wfile.flush()
        def fail(message, status):
            metrics.save(folder, run_status, run_result)
            if streaming:
                try:
                    stream_event("error", {"error": message})
                except ConnectionError:
                    pass
            else:
                self.send_json({"error": message}, status=status)
        try:
            if streaming:
                self.send_response(200)
                self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Accel-Buffering", "no")
                self.send_header("Connection", "close")
                self.end_headers()
                self.close_connection = True
            result = search(folder, question.strip(), current, playback,
                            on_event=(lambda event: stream_event("activity", event)) if streaming else None, metrics=metrics)
            run_status, run_result = "completed", result
            metrics.save(folder, run_status, result)
            if streaming:
                stream_event("result", result)
            else:
                self.send_json(result)
        except ConnectionError:
            run_status = "disconnected"
            pass  # A cleared request stops the loop on its next progress write.
        except ValueError as error:
            fail(str(error), 422)
        except ImportError:
            fail("Install the processing requirements to enable agentic search.", 503)
        except Exception as error:
            # Provider errors may contain credentials or submitted evidence; never echo them.
            status = getattr(error, "status_code", None)
            message = {401: "OpenAI rejected the API key. Update OPENAI_API_KEY in the server environment or repository .env file, then restart the server.",
                       403: "The API key does not have access to this model or project.",
                       429: "OpenAI quota or rate limit reached. Check billing or try again shortly."}.get(status,
                       "OpenAI search failed. Check model access or the server connection and try again.")
            fail(message, 502)
        finally:
            metrics.save(folder, run_status, run_result)
            SLOTS.release()

    def do_DELETE(self):
        if not self.allow_write():
            return
        match = re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})", urlsplit(self.path).path)
        if not match:
            self.send_error(404)
            return
        from filelock import FileLock, Timeout

        folder = self.data_dir / match[1]
        try:
            with TemporaryDirectory(prefix=".delete-", dir=self.data_dir) as staging:
                with PROJECT_LOCK, ExitStack() as locks:
                    if (folder.resolve() != folder or not folder.is_dir()
                            or not ((folder / "analysis" / "scenes_analysis.json").is_file() or stored_video(folder))):
                        self.send_json({"error": "Video not found."}, status=404)
                        return
                    lock_paths = [folder / ".ingestion.lock", folder / ".preprocessing.lock"]
                    analysis = folder / "analysis"
                    if analysis.is_dir() and analysis.resolve() == analysis:
                        lock_paths.append(analysis / ".process.lock")
                    for path in lock_paths:
                        if path.is_symlink():
                            self.send_json({"error": "The project has an invalid processing lock."}, status=409)
                            return
                        locks.enter_context(FileLock(path, timeout=0))
                    folder.rename(Path(staging) / folder.name)
            self.send_json({"deleted": True})
        except Timeout:
            self.send_json({"error": "Wait for processing to finish before deleting this project."}, status=409)
        except FileNotFoundError:
            self.send_json({"error": "Video not found."}, status=404)
        except OSError:
            LOGGER.exception("Could not delete project")
            self.send_json({"error": "Could not remove all project files."}, status=500)

    def do_PATCH(self):
        if not self.allow_write():
            return
        match = re.fullmatch(r"/api/videos/([A-Za-z0-9_-]{1,128})", urlsplit(self.path).path)
        if not match:
            self.send_error(404)
            return
        folder = (self.data_dir / match[1]).resolve()
        if (not folder.is_relative_to(self.data_dir) or not folder.is_dir()
                or not ((folder / "analysis" / "scenes_analysis.json").is_file() or stored_video(folder))):
            self.send_error(404)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                self.send_json({"error": "Provide valid project metadata."}, status=400)
                return
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict) or not {"project_name", "accent_theme"}.intersection(payload):
                self.send_json({"error": "Provide a project name or extracted accent."}, status=400)
                return
            updates = {}
            if "project_name" in payload:
                name = payload["project_name"]
                if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
                    self.send_json({"error": "Provide a project name of 1 to 100 characters."}, status=400)
                    return
                updates["project_name"] = name.strip()
            if "accent_theme" in payload:
                accent = payload["accent_theme"]
                if not valid_accent(accent):
                    self.send_json({"error": "Invalid extracted project accent."}, status=400)
                    return
                updates["accent_theme"] = {"color": accent["color"].lower(),
                                           "sample_count": accent["sample_count"], "source_key": accent["source_key"]}
            # Project metadata is separate from the pipeline-owned manifest.
            with PROJECT_LOCK:
                metadata = {**project_metadata(folder), **updates}
                with TemporaryDirectory(prefix=".project-", dir=folder) as temporary:
                    staging = Path(temporary) / "project.json"
                    staging.write_text(json.dumps(metadata, ensure_ascii=False), encoding="utf-8")
                    staging.replace(folder / "project.json")
            self.send_json(metadata)
        except (ValueError, UnicodeError):
            self.send_json({"error": "Invalid project metadata."}, status=400)
        except OSError:
            LOGGER.exception("Could not update project")
            self.send_json({"error": "Could not save project changes."}, status=500)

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
                    or folder.name.startswith(".")
                    or not ((folder / "analysis" / "scenes_analysis.json").is_file() or stored_video(folder.resolve()))):
                continue
            title = folder.name
            manifest = folder / "manifest.json"
            if manifest.is_file() and manifest.resolve().is_relative_to(folder.resolve()):
                try:
                    title = json.loads(manifest.read_text(encoding="utf-8")).get("original_filename") or title
                except (OSError, ValueError, AttributeError):
                    LOGGER.warning("Cannot read title from %s; using the video ID", manifest)
            source = stored_video(folder.resolve())
            metadata = project_metadata(folder)
            prepared = read_record(folder, "scenes.json").get("scenes") or []
            stages = read_record(folder, "manifest.json").get("stages") or {}
            has_scenes = bool(prepared) and stages.get("scenes", {}).get("status") == "completed"
            videos.append({"video_id": folder.name, "title": str(title),
                           "source_path": source.name if source else None,
                           "has_characters": (folder / "characters.json").is_file(),
                           "has_analysis": (folder / "analysis" / "scenes_analysis.json").is_file(),
                           "has_scenes": has_scenes, "scene_count": len(prepared) if has_scenes else 0,
                           "project_name": metadata.get("project_name"),
                           "accent_theme": metadata.get("accent_theme"),
                           "processing": public_status(folder)})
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
        if allowed_image and "/.preview/" in relative:
            try:
                with PROJECT_LOCK:
                    target = ensure_preview(folder, relative)
            except (ValueError, FileNotFoundError):
                self.send_error(404, "Preview source unavailable")
                return
        self.send_file(target, content_type, ranges=allowed_video)

    def send_file(self, path: Path, content_type: str, *, ranges: bool = False):
        if not path.is_file():
            self.send_error(404, "Saved file not found")
            return
        with path.open("rb") as stream:
            stat = os.fstat(stream.fileno())
            size = stat.st_size
            image = content_type.startswith("image/")
            etag = f'"{stat.st_mtime_ns:x}-{size:x}"'
            cache_control = "private, max-age=3600" if ranges or image else "public, max-age=31536000, immutable" if path.parent.name == "assets" else "no-cache" if content_type == "text/html" else "no-store"
            if image and self.headers.get("If-None-Match") == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache_control)
                self.end_headers()
                return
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
            self.send_header("Cache-Control", cache_control)
            if image:
                self.send_header("ETag", etag)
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

    def send_json(self, data: dict, *, status: int = 200):
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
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
        processing = ProcessingJobs(args.data_dir)
        handler = partial(ViewerHandler, data_dir=args.data_dir, processing=processing)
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
