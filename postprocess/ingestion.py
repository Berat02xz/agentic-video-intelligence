"""Run the existing CLIs in a bounded background queue and expose safe progress."""

import json
import logging
import math
import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock

from preprocessing.device import ENV_VAR

LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[1]
STATUS_FILE = "ingestion.json"
STATUS_IO_LOCK = RLock()
ACTIVE = {"queued", "running"}
STAGES = ("scenes", "transcription", "faces", "analysis")
ACTIONS = {"scenes": "Detect scenes", "transcription": "Transcribe audio", "faces": "Build face bank", "analysis": "Send to API"}
FINISHED = {"scenes": "Scenes ready", "transcription": "Transcript ready", "faces": "Face bank ready", "analysis": "Ready"}
PHASES = {"queued", "inspection", "scenes", "frames", "faces", "audio", "transcription", "analysis", "saving", "ready"}
LABELS = {"queued": "Waiting to start", "inspection": "Inspecting video", "scenes": "Finding scenes",
          "frames": "Extracting frames", "faces": "Matching characters", "audio": "Preparing audio",
          "transcription": "Transcribing speech", "analysis": "Analyzing scenes", "saving": "Saving context", "ready": "Ready"}
FACE_PREVIEW_LIMIT = 24


def project_env_values() -> dict:
    from dotenv import dotenv_values

    return dotenv_values(PROJECT_ROOT / ".env", interpolate=False) or {}


def analysis_environment() -> dict:
    """Workspace actions use their own project's settings instead of unrelated parent keys."""
    environment = os.environ.copy()
    values = project_env_values()
    for name in ("OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_BASE_URL"):
        if values.get(name) is not None:
            environment[name] = values[name]
    return environment


def ingestion_device_preference() -> str:
    """Resolve preprocessing device from the project .env, then the process environment."""
    value = (project_env_values().get(ENV_VAR) or os.environ.get(ENV_VAR, "auto")).strip().lower()
    return value if value in {"auto", "cuda", "cpu"} else "auto"


def preprocessing_environment() -> dict:
    """Child preprocessing CLIs inherit project ingestion settings from .env."""
    environment = os.environ.copy()
    preference = ingestion_device_preference()
    environment[ENV_VAR] = preference
    return environment


def face_previews(folder: Path, characters: list) -> list[dict]:
    """Expose only saved public crops; embeddings and frame queries stay private."""
    result = {}
    for item in characters[-FACE_PREVIEW_LIMIT:]:
        if not isinstance(item, dict):
            continue
        identifier = item.get("character_id")
        if not isinstance(identifier, str) or not re.fullmatch(r"character_\d{3,9}", identifier):
            continue
        relative = f"faces/{identifier}.jpg"
        path = folder / relative
        if item.get("reference_path") == relative and path.is_file() and path.resolve().is_relative_to(folder.resolve()):
            result[identifier] = {"character_id": identifier, "reference_path": relative}
    return list(result.values())


def read_record(folder: Path, name: str) -> dict:
    path = folder / name
    try:
        with STATUS_IO_LOCK:
            if path.is_file() and path.resolve().is_relative_to(folder.resolve()):
                value = json.loads(path.read_text(encoding="utf-8"))
                return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        pass
    return {}


def write_status(folder: Path, state: dict):
    state["updated_at"] = datetime.now(timezone.utc).isoformat()
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=folder, suffix=".tmp", delete=False) as output:
        temporary = Path(output.name)
        json.dump(state, output, allow_nan=False)
    try:
        with STATUS_IO_LOCK:
            # Windows readers can briefly prevent replacement, including another
            # local server. Keep the last complete record available while retrying.
            for attempt in range(6):
                try:
                    temporary.replace(folder / STATUS_FILE)
                    break
                except PermissionError:
                    if attempt == 5:
                        raise
                    time.sleep(.01 * (attempt + 1))
    finally:
        temporary.unlink(missing_ok=True)


def next_stage(folder: Path) -> str | None:
    """Derive the next action from saved outputs, never from a previous click."""
    summary = read_record(folder, "analysis/scenes_analysis.json").get("summary") or {}
    if summary.get("status") == "completed":
        return None
    manifest = read_record(folder, "manifest.json")
    stages = manifest.get("stages") or {}
    scenes = read_record(folder, "scenes.json").get("scenes") or []
    if stages.get("scenes", {}).get("status") != "completed" or not scenes:
        return "scenes"
    transcript = read_record(folder, "transcript.json")
    if stages.get("transcription", {}).get("status") not in {"completed", "skipped"} or transcript.get("status") not in {"completed", "skipped"}:
        return "transcription"
    if transcript.get("status") == "skipped" and transcript.get("reason") != "no_audio":
        return "transcription"
    if stages.get("faces", {}).get("status") != "completed" or read_record(folder, "characters.json").get("status") != "completed":
        return "faces"
    return "analysis"


def public_status(folder: Path) -> dict | None:
    state = read_record(folder, STATUS_FILE)
    if state.get("status") not in ACTIVE | {"waiting", "completed", "partial", "failed", "interrupted"}:
        if next_stage(folder) is None:
            return None
        if not read_record(folder, "manifest.json"):
            return None
        state = {"status": "not_started", "phase": "queued"}
    if state["status"] in ACTIVE:
        try:
            from filelock import FileLock, Timeout
            probe = FileLock(folder / ".ingestion.lock", timeout=0)
            try:
                with probe:
                    # The worker may have finished between our read and probe.
                    state = read_record(folder, STATUS_FILE) or state
                    if state.get("status") in ACTIVE:
                        state.update(status="interrupted", message="Processing stopped. Resume to continue saved work.")
            except Timeout:
                pass
        except ImportError:
            state.update(status="interrupted", message="Processing setup is incomplete.")
    phase = state.get("phase") if state.get("phase") in PHASES else "queued"
    upcoming = next_stage(folder)
    result = {"status": state["status"], "phase": phase, "label": LABELS[phase],
              "message": state.get("message", ""), "updated_at": state.get("updated_at"),
              "completed_phases": [item for item in state.get("completed_phases", []) if item in PHASES],
              "done": None, "total": None, "progress": None}
    if state.get("error_code") in {"api_key_expired", "api_key_rejected", "api_key_missing"}:
        result["error_code"] = state["error_code"]
    result.update(stage=state.get("stage"), next_stage=upcoming,
                  action_label=ACTIONS.get(upcoming),
                  label=FINISHED.get(state.get("stage"), LABELS[phase]) if state["status"] == "waiting" else LABELS[phase])
    if state["status"] == "not_started":
        result["label"] = "Ready to process"
    done, total = state.get("done"), state.get("total")
    if (type(done) in {int, float} and type(total) in {int, float} and math.isfinite(done) and math.isfinite(total) and 0 <= done <= total and total > 0):
        result.update(done=done, total=total, progress=round(done / total, 4))
    for key in ("scene_count", "transcript_count"):
        count = state.get(key)
        if type(count) is int and count >= 0:
            result[key] = count
    if phase == "faces":
        previews = state.get("face_previews")
        result["face_previews"] = face_previews(folder, previews) if isinstance(previews, list) else []
        count = state.get("character_count")
        if type(count) is int and count >= 0:
            result["character_count"] = count
    if state.get("stage") == "analysis" or phase == "analysis":
        for key in ("requests_sent", "responses_received"):
            value = state.get(key)
            if type(value) is int and value >= 0:
                result[key] = value
        cost = state.get("estimated_cost_usd")
        if cost is None or (type(cost) in {int, float} and math.isfinite(cost) and cost >= 0):
            result["estimated_cost_usd"] = cost
    return result


class Progress:
    def __init__(self, folder: Path, state: dict):
        self.folder, self.state = folder, state
        self.duration, self.cached = 0.0, 0
        self.last_write = 0.0
        if state.get("stage") == "faces":
            characters = read_record(folder, "characters.json").get("characters")
            if isinstance(characters, list):
                state.update(face_previews=face_previews(folder, characters), character_count=len(characters))
        elif state.get("stage") == "analysis":
            state.update(requests_sent=0, responses_received=0, estimated_cost_usd=0.0)

    def phase(self, phase: str):
        previous = self.state.get("phase")
        if previous != phase:
            if previous not in {"queued", "inspection", "ready"}:
                self.state["completed_phases"] = list(dict.fromkeys([*self.state.get("completed_phases", []), previous]))
            self.state.update(phase=phase, done=None, total=None)
            if phase == "scenes":
                self.state.setdefault("scene_count", 1)
            elif phase == "transcription":
                self.state.setdefault("transcript_count", 0)

    def consume(self, line: str):
        before = dict(self.state)
        new_character = False
        api_metrics = False
        if "API_METRICS " in line:
            try:
                metrics = json.loads(line.split("API_METRICS ", 1)[1])
                sent, received, cost = metrics["requests_sent"], metrics["responses_received"], metrics["estimated_cost_usd"]
                if (type(sent) is int and type(received) is int and 0 <= received <= sent
                        and (cost is None or (type(cost) in {int, float} and math.isfinite(cost) and cost >= 0))):
                    self.state.update(requests_sent=sent, responses_received=received, estimated_cost_usd=cost)
                    if self.state.get("phase") == "analysis" and self.state.get("total") is not None:
                        self.state["done"] = min(self.state["total"], self.cached + received)
                    api_metrics = True
            except (ValueError, KeyError, TypeError):
                pass
        if match := re.search(r"Saved new character: (character_\d{3,9})\b", line):
            self.phase("faces")
            identifier = match[1]
            preview = face_previews(self.folder, [{"character_id": identifier, "reference_path": f"faces/{identifier}.jpg"}])
            if preview:
                previous = self.state.get("face_previews", [])
                self.state["face_previews"] = [item for item in previous if item["character_id"] != identifier][-FACE_PREVIEW_LIMIT + 1:] + preview
                self.state["character_count"] = max(self.state.get("character_count", 0), int(identifier.removeprefix("character_")))
                new_character = True
        if match := re.search(r"Video: ([\d.]+)s", line):
            self.duration = float(match[1])
        if match := re.search(r"Detected:\s*(\d+)", line):
            self.state["scene_count"] = int(match[1]) + 1  # Detected cuts split the initial scene.
        if match := re.search(r"Transcribed through [\d.]+ seconds \((\d+) segments\)", line):
            self.state["transcript_count"] = int(match[1])
        steps = {"[1/7]": "inspection", "[2/7]": "inspection", "[3/7]": "scenes", "[4/7]": "faces",
                 "[5/7]": "audio", "[6/7]": "transcription", "[7/7]": "saving"}
        for token, phase in steps.items():
            if token in line:
                self.phase(phase)
        if match := re.search(r"Saved frame (\d+)/(\d+)", line):
            self.phase("frames"); self.state.update(done=int(match[1]), total=int(match[2]))
            self.state["scene_count"] = int(match[2])
        elif match := re.search(r"Faces (\d+)/(\d+)", line):
            self.phase("faces"); self.state.update(done=int(match[1]), total=int(match[2]))
            if count := re.search(r"(\d+) characters in bank", line):
                self.state["character_count"] = int(count[1])
        elif match := re.search(r"Transcribed through ([\d.]+) seconds", line):
            self.phase("transcription")
            if self.duration > 0:
                self.state.update(done=min(float(match[1]), self.duration), total=self.duration)
        elif self.state["phase"] == "scenes" and (match := re.search(r"Progress:.*?\|.*?\|\s*(\d+)/(\d+)", line)):
            self.state.update(done=int(match[1]), total=int(match[2]))
        elif self.state["phase"] == "scenes" and (match := re.search(r"(\d{1,3})%\|", line)):
            self.state.update(done=min(int(match[1]), 100), total=100)
        elif "frames need requests;" in line and (match := re.search(r"(\d+) frames need requests; (\d+) cached", line)):
            self.phase("analysis"); self.cached = int(match[2])
            self.state.update(done=self.cached, total=self.cached + int(match[1]))
        elif match := re.search(r"Analyzing frame (\d+)/(\d+)", line):
            self.phase("analysis")
            if self.cached + int(match[2]) != self.state.get("total"):
                self.state.update(total=self.cached + int(match[2]))
        elif (re.search(r"scene_\d+: (completed|failed|refused), input=", line)
              and self.state.get("total") and self.state.get("requests_sent") is None):
            self.state["done"] = min(self.state["total"], (self.state.get("done") or 0) + 1)
        if "No audio track" in line or "Skipping transcription:" in line:
            self.state["message"] = "No speech track" if "no_audio" in line or "No audio track" in line else "Speech step skipped"
        if before != self.state and (api_metrics or new_character or before.get("phase") != self.state["phase"] or time.monotonic() - self.last_write >= .2):
            write_status(self.folder, self.state)
            self.last_write = time.monotonic()


class ProcessingJobs:
    def __init__(self, data_dir: Path, runner=None):
        self.data_dir = data_dir.resolve()
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="video-ingestion")
        self.runner = runner or self.run_command

    def start(self, folder: Path, source: Path, stage: str, service_tier: str = "standard") -> dict:
        if stage not in STAGES:
            raise ValueError("Choose a valid processing stage.")
        if service_tier not in {"standard", "flex"}:
            raise ValueError("Choose Standard or Flex processing.")
        if stage != "analysis" and service_tier != "standard":
            raise ValueError("Flex applies only to API analysis.")
        try:
            from filelock import FileLock, Timeout
        except ImportError:
            state = {"status": "failed", "phase": "inspection", "message": "Processing setup is incomplete. Install the processing dependencies."}
            write_status(folder, state)
            return public_status(folder)
        lock = FileLock(folder / ".ingestion.lock", timeout=0, thread_local=False)
        try:
            lock.acquire()
        except Timeout:
            return public_status(folder) or {"status": "queued", "phase": "queued", "label": LABELS["queued"], "progress": None}
        try:
            upcoming = next_stage(folder)
            if stage != upcoming:
                if upcoming is None or STAGES.index(stage) < STAGES.index(upcoming):
                    result = public_status(folder) or {"status": "completed", "phase": "ready", "label": "Ready", "progress": 1, "next_stage": None}
                    lock.release()
                    return result
                raise ValueError("Finish the earlier stage before starting this one.")
        except Exception:
            lock.release()
            raise
        state = {"status": "queued", "phase": "queued", "stage": stage, "service_tier": service_tier,
                 "completed_phases": [], "message": "", "done": None, "total": None}
        try:
            write_status(folder, state)
            self.executor.submit(self.process, folder, source, state, lock)
        except Exception:
            lock.release()
            raise
        return public_status(folder)

    @staticmethod
    def run_command(command: list[str], folder: Path, progress: Progress) -> int:
        # Arguments are fixed server-side and passed without a shell. Raw logs stay local.
        with (folder / "ingestion.log").open("a", encoding="utf-8") as log:
            environment = None
            if "preprocessing.process_video" in command:
                environment = preprocessing_environment()
            if "process.analyze_frames" in command:
                from openai import OpenAI, APIStatusError, APIConnectionError
                from process.openai_client import api_error
                environment = analysis_environment()
                key = environment.get("OPENAI_API_KEY", "").strip()
                failure = ""
                if not key or key == "your_api_key_here":
                    failure = "Set OPENAI_API_KEY in the project .env file before retrying."
                else:
                    # Reject bad credentials before resizing an entire movie. This metadata
                    # request generates no analysis; restricted model-read scopes may proceed.
                    try:
                        with OpenAI(api_key=key, base_url=environment.get("OPENAI_BASE_URL") or None, timeout=10, max_retries=0) as client:
                            client.models.retrieve(environment.get("OPENAI_MODEL") or "gpt-6-luna")
                    except APIStatusError as error:
                        if error.status_code == 401:
                            failure = api_error(error)[0]
                    except APIConnectionError:
                        pass  # The analysis CLI retains its normal bounded network retries.
                if failure:
                    log.write(failure + "\n"); log.flush()
                    if "expired" in failure:
                        progress.state["error_code"] = "api_key_expired"
                    else:
                        progress.state["error_code"] = "api_key_rejected" if key else "api_key_missing"
                    progress.state["message"] = failure
                    return 1
            with subprocess.Popen(command, cwd=PROJECT_ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  text=True, encoding="utf-8", errors="replace", bufsize=1,
                                  env=environment,
                                  creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0) as child:
                for line in child.stdout:
                    log.write(line); log.flush(); progress.consume(line)
                    if "OpenAI HTTP 401" in line:
                        expired = "expired" in line.lower()
                        progress.state["error_code"] = "api_key_expired" if expired else "api_key_rejected"
                        progress.state["message"] = "The OpenAI API key has expired. Update the project .env file, then retry." if expired else "OpenAI rejected the API key. Update the project .env file, then retry."
                    elif "OPENAI_API_KEY" in line:
                        progress.state["message"] = "Analysis needs OPENAI_API_KEY configured in the project .env file."
                        progress.state["error_code"] = "api_key_missing"
                    elif "ModuleNotFoundError" in line:
                        progress.state["message"] = "Processing setup is incomplete. Install the processing dependencies."
                return child.wait()

    def process(self, folder: Path, source: Path, state: dict, lock):
        progress = Progress(folder, state)
        stage = state["stage"]
        try:
            state.update(status="running")
            progress.phase("analysis" if stage == "analysis" else "inspection")
            write_status(folder, state)
            if stage == "analysis":
                tier = state.get("service_tier") if state.get("service_tier") in {"standard", "flex"} else "standard"
                command = [sys.executable, "-u", "-m", "process.analyze_frames", str(folder),
                           "--data-dir", str(self.data_dir), "--mode", "immediate", "--service-tier", tier]
            else:
                ingestion_device = ingestion_device_preference()
                command = [
                    sys.executable, "-u", "-m", "preprocessing.process_video", str(source),
                    "--output-dir", str(self.data_dir), "--stage", stage,
                    "--device", ingestion_device,
                ]
            code = self.runner(command, folder, progress)
            if code not in ({0, 2} if stage == "analysis" else {0}):
                raise RuntimeError("The selected stage could not finish.")
            upcoming = next_stage(folder)
            if stage != "analysis":
                if upcoming == stage or (upcoming and STAGES.index(upcoming) < STAGES.index(stage)):
                    raise RuntimeError("The stage did not produce complete outputs.")
                progress.phase(stage)
                if stage == "scenes":
                    state["scene_count"] = len(read_record(folder, "scenes.json").get("scenes") or [])
                elif stage == "transcription":
                    state["transcript_count"] = len(read_record(folder, "transcript.json").get("segments") or [])
                state.update(status="waiting", done=1, total=1, message="")
            else:
                snapshot = read_record(folder, "analysis/scenes_analysis.json").get("summary") or {}
                if snapshot.get("status") not in {"completed", "partial"}:
                    raise RuntimeError("The analysis result is incomplete.")
                progress.phase("ready")
                state.update(status="completed" if snapshot["status"] == "completed" else "partial", done=1, total=1,
                             message="" if snapshot["status"] == "completed" else "Some frames need attention.")
        except Exception:
            LOGGER.exception("Video stage stopped for %s", folder.name)
            state.update(status="failed", message=state.get("message") or f"{ACTIONS[stage]} could not finish. Retry to continue saved work.")
        finally:
            try:
                write_status(folder, state)
            finally:
                lock.release()

    def close(self):
        self.executor.shutdown(wait=True)
