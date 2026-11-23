"""Run frame analysis: python -m process.analyze_frames VIDEO_OR_OUTPUT_FOLDER."""

import argparse
import hashlib
import json
import logging
import math
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from filelock import FileLock, Timeout
from openai import APIStatusError, OpenAIError

from preprocessing.storage import file_hash, load_json, save_json

from .images import optimize_frame
from .openai_client import (
    Settings, TERMINAL_BATCH_STATES, api_error, create_client, create_response_resilient,
    estimate_cost, frame_concurrency, interpret_response, request_body, resource_unavailable,
    submit_batch, write_batch_files,
)
from .schema import PROMPT, PROMPT_VERSION, SCHEMA_VERSION, parse_analysis, response_format, validate_character_links

LOGGER = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[1]


def resolve_video_folder(source: Path, data_dir: Path) -> Path:
    """Accept either a preprocessed directory or the original video's path."""
    source = source.resolve()
    if source.is_dir():
        folder = source
    elif source.is_file():
        folder = data_dir.resolve() / file_hash(source)
    else:
        raise FileNotFoundError(f"Input does not exist: {source}")
    if not (folder / "scenes.json").is_file():
        raise ValueError("No scenes.json found. Run preprocessing.process_video first.")
    return folder


def validate_interval(record: dict, label: str) -> None:
    """Reject unusable timing metadata before making any paid requests."""
    start, end = record.get("start_time"), record.get("end_time")
    if any(isinstance(value, bool) or not isinstance(value, (int, float))
           or not math.isfinite(value) for value in (start, end)):
        raise ValueError(f"{label} has invalid timestamps.")
    if start < 0 or end < start:
        raise ValueError(f"{label} has an invalid time interval.")


def prepare_requests(folder: Path, settings: Settings, limit: int | None = None) -> list[dict]:
    """Join scene speech references and generate deterministic frame request IDs."""
    with FileLock(folder / ".preprocessing.lock", timeout=0):
        settings.validate()
        if limit is not None and limit <= 0:
            raise ValueError("Frame limit must be positive.")
        document = load_json(folder / "scenes.json")
        registry_path = folder / "characters.json"
        registry = load_json(registry_path) if registry_path.exists() else None
        known_characters = {entry["character_id"] for entry in registry["characters"]} if registry else set()
        face_frames = {entry["path"]: entry for entry in registry["frames"]} if registry else {}
        video_id = document.get("video_id")
        if not isinstance(video_id, str) or not video_id:
            raise ValueError("scenes.json must contain a video_id.")
        transcript_path = folder / "transcript.json"
        transcript = load_json(transcript_path) if transcript_path.exists() else {"segments": []}
        segments = {segment["segment_id"]: segment for segment in transcript["segments"]}
        if len(segments) != len(transcript["segments"]):
            raise ValueError("Transcript segment IDs must be unique.")
        items = []
        seen = set()
        request_ids = set()
        for scene in document["scenes"]:
            scene_id = scene["scene_id"]
            if not isinstance(scene_id, str) or not scene_id or scene_id in seen:
                raise ValueError("Scene IDs must be nonempty and unique.")
            seen.add(scene_id)
            validate_interval(scene, scene_id)
            context = []
            for identifier in scene.get("transcript_segment_ids", []):
                if identifier not in segments:
                    raise ValueError(f"Missing transcript {identifier}; rerun preprocessing.")
                segment = segments[identifier]
                validate_interval(segment, identifier)
                context.append({key: segment[key] for key in ("segment_id", "start_time", "end_time", "text")})
            if scene.get("transcript_text", "").strip() and not context:
                raise ValueError(f"{scene_id} has speech without transcript references; rerun preprocessing.")
            if not scene["frames"]:
                raise ValueError(f"{scene_id} has no extracted frames.")
            for frame in scene["frames"]:
                source_path = (folder / frame["path"]).resolve()
                if not source_path.is_relative_to(folder.resolve()):
                    raise ValueError("Frame paths must stay inside the video's output folder.")
                timestamp = frame["timestamp"]
                if (isinstance(timestamp, bool) or not isinstance(timestamp, (int, float))
                        or not math.isfinite(timestamp) or not scene["start_time"] <= timestamp < scene["end_time"]):
                    raise ValueError(f"{scene_id} has a frame outside its scene interval.")
                faces = frame.get("faces", [])
                if faces:
                    saved_frame = face_frames.get(frame["path"], {})
                    if (not registry or registry.get("status") != "completed"
                            or saved_frame.get("sha256") != file_hash(source_path)
                            or saved_frame.get("faces") != faces):
                        raise ValueError("Face mappings are incomplete or stale; rerun preprocessing before analysis.")
                    if any(face.get("character_id") is not None and face["character_id"] not in known_characters
                           for face in faces):
                        raise ValueError("Unknown character in scene metadata; rerun preprocessing.")
                image = optimize_frame(source_path, folder / "analysis" / "optimized_frames",
                                       settings.max_edge, settings.jpeg_quality, faces)
                image["path"] = image["path"].relative_to(folder).as_posix()
                source = {
                    "video_id": video_id, "scene_id": scene_id,
                    "scene_start_time": scene["start_time"], "scene_end_time": scene["end_time"],
                    "frame_timestamp": timestamp, "frame_path": frame["path"],
                    "dialogue_context": context,
                    "faces": faces,
                }
                fingerprint = {
                    "source": source, "image": image, "settings": asdict(settings),
                    "prompt": PROMPT, "prompt_version": PROMPT_VERSION,
                    "format": response_format(), "schema_version": SCHEMA_VERSION,
                }
                identifier = hashlib.sha256(json.dumps(
                    fingerprint, sort_keys=True, ensure_ascii=False, allow_nan=False,
                ).encode("utf-8")).hexdigest()
                if identifier in request_ids:
                    raise ValueError("Duplicate frame requests found in scenes.json.")
                request_ids.add(identifier)
                items.append({"custom_id": identifier, "source": source, "image": image})
                LOGGER.info("Prepared frame %d: %s at %.2fs, %dx%d, dialogue=%s", len(items),
                            scene_id, timestamp, image["width"], image["height"], bool(context))
                if limit is not None and len(items) >= limit:
                    return items
        if not items:
            raise ValueError("No scenes to analyze.")
        return items


def result_path(folder: Path, item: dict) -> Path:
    return folder / "analysis" / "results" / f"{item['custom_id']}.json"


def read_result(folder: Path, item: dict) -> dict | None:
    """Ignore a damaged cache entry so a later run can repair it."""
    path = result_path(folder, item)
    if not path.exists():
        return None
    try:
        record = load_json(path)
        if record["custom_id"] != item["custom_id"]:
            raise ValueError("Cache ID mismatch")
        if record["status"] not in {"completed", "refused", "failed"}:
            raise ValueError("Cache status mismatch")
        if record["status"] == "completed":
            analysis = parse_analysis(record["analysis"], record.get("schema_version", SCHEMA_VERSION))
            validate_character_links(analysis, item["source"].get("faces", []))
            record["analysis"] = analysis.model_dump()
        return record
    except (ValueError, KeyError, OSError):
        LOGGER.warning("Ignoring unreadable cached result for %s", item["source"]["scene_id"])
        return None


def save_result(
    folder: Path, item: dict, settings: Settings, mode: str, *,
    body: dict | None = None, error: str | None = None, attempt_id: str | None = None,
) -> None:
    """Save every completed attempt, including failed/refused responses and usage."""
    status, analysis = "failed", None
    # Requests saved before face support have no faces key and used schema/prompt v1.
    version = SCHEMA_VERSION if "faces" in item["source"] else 1
    if body is not None:
        status, analysis, error = interpret_response(
            body, bool(item["source"]["dialogue_context"]), item["source"].get("faces", []),
            schema_version=version,
        )
    previous = read_result(folder, item) or {}
    attempts = previous.get("attempts", [])
    identifier = attempt_id or (body or {}).get("id") or uuid.uuid4().hex
    if any(attempt["attempt_id"] == identifier for attempt in attempts):
        return  # Downloading the same Batch results twice must not double-count usage.
    usage = (body or {}).get("usage")
    cost = estimate_cost(usage, settings.model, mode) if usage is not None else None
    attempts.append({"attempt_id": identifier, "status": status, "usage": usage,
                     "estimated_cost_usd": cost, "mode": mode,
                     "recorded_at": datetime.now(timezone.utc).isoformat()})
    save_json(result_path(folder, item), {
        **item, "status": status, "analysis": analysis, "error": error,
        "requested_model": settings.model, "returned_model": (body or {}).get("model"),
        "response_id": (body or {}).get("id"), "settings": asdict(settings),
        "prompt_version": PROMPT_VERSION if version == SCHEMA_VERSION else 1, "schema_version": version,
        "usage": usage, "estimated_cost_usd": cost, "attempts": attempts,
    })
    LOGGER.info("%s: %s, input=%s, output=%s, estimated USD=%s", item["source"]["scene_id"],
                status, (usage or {}).get("input_tokens", "unknown"),
                (usage or {}).get("output_tokens", "unknown"), cost)
    if error:
        LOGGER.warning("%s: %s", item["source"]["scene_id"], error)


def publish_results(folder: Path, items: list[dict], pending_ids: set | None = None) -> dict:
    """Build a readable snapshot without presenting pending/failed frames as evidence."""
    records = []
    counts = dict.fromkeys(("completed", "refused", "failed", "pending"), 0)
    input_tokens = output_tokens = unknown_cost_attempts = 0
    cost = 0.0
    for item in items:
        record = read_result(folder, item) or {**item, "status": "pending", "analysis": None}
        if item["custom_id"] in (pending_ids or set()):
            record = {**record, "status": "pending", "analysis": None}
        counts[record["status"]] += 1
        record["retrieval_text"] = None
        if record["status"] == "completed":
            analysis = record["analysis"]
            lines = [f"Visual: {analysis['visual_summary']}"]
            for field in ("setting", "subjects", "objects", "visible_actions", "visible_text"):
                value = analysis[field]
                if value:
                    lines.append(f"{field}: " + (", ".join(value) if isinstance(value, list) else value))
            for character in analysis["characters"]:
                identifier = character["character_id"] or "Unidentified person"
                lines.append(f"{identifier}: {character['appearance']}")
                if character["facial_expression"]:
                    lines.append(f"{identifier} expression (observed): {character['facial_expression']}")
                if character["apparent_emotion"]:
                    lines.append(f"{identifier} emotion (interpretation): {character['apparent_emotion']}")
                if character["actions"]:
                    lines.append(f"{identifier} actions: " + "; ".join(character["actions"]))
            if analysis["limitations"]:
                lines.append("Limitations: " + "; ".join(analysis["limitations"]))
            if item["source"]["dialogue_context"]:
                lines.append("Dialogue: " + " ".join(segment["text"] for segment in item["source"]["dialogue_context"]))
            record["retrieval_text"] = "\n".join(lines)
        for attempt in record.get("attempts", []):
            usage = attempt.get("usage") or {}
            input_tokens += usage.get("input_tokens") or 0
            output_tokens += usage.get("output_tokens") or 0
            if attempt.get("estimated_cost_usd") is None:
                unknown_cost_attempts += 1
            else:
                cost += attempt["estimated_cost_usd"]
        records.append(record)
    status = "completed" if counts["completed"] == len(items) else "pending" if counts["pending"] else "partial"
    summary = {"status": status, "frames": len(items), **counts,
               "input_tokens": input_tokens, "output_tokens": output_tokens,
               "known_estimated_cost_usd": round(cost, 8), "unpriced_attempts": unknown_cost_attempts}
    save_json(folder / "analysis" / "scenes_analysis.json", {
        "video_id": items[0]["source"]["video_id"], "summary": summary,
        "updated_at": datetime.now(timezone.utc).isoformat(), "frames": records,
    })
    LOGGER.info("Analysis: %s | completed=%d, pending=%d, failed=%d, refused=%d | known estimate $%.6f",
                status, counts["completed"], counts["pending"], counts["failed"], counts["refused"], cost)
    return summary


def run_immediate(
    client, items: list[dict], folder: Path, settings: Settings, *,
    service_tier: str = "standard", concurrency: int | None = None,
) -> None:
    """Process frames with a bounded worker pool. Output order follows scenes.json."""
    mode = "flex" if service_tier == "flex" else "immediate"
    workers = frame_concurrency(concurrency)
    lock = threading.Lock()
    sent = received = 0
    estimated_cost = 0.0
    fatal_stop = threading.Event()
    fatal_error: list[str] = []

    def metrics():
        LOGGER.info("API_METRICS %s", json.dumps({"requests_sent": sent, "responses_received": received,
                    "estimated_cost_usd": round(estimated_cost, 8) if estimated_cost is not None else None,
                    "concurrency": workers}, allow_nan=False))

    def process(index: int, item: dict) -> None:
        nonlocal sent, received, estimated_cost
        if fatal_stop.is_set():
            return
        LOGGER.info("Analyzing frame %d/%d (%s): %s", index, len(items), mode, item["source"]["scene_id"])
        with lock:
            sent += 1
        metrics()
        if fatal_stop.is_set():
            return
        try:
            body = create_response_resilient(client, item, folder, settings, service_tier).model_dump(mode="json")
        except OpenAIError as exception:
            counted = isinstance(exception, APIStatusError)
            with lock:
                if counted:
                    received += 1
            metrics()
            error, fatal = api_error(exception)
            save_result(folder, item, settings, mode, error=error)
            if fatal:
                fatal_stop.set()
                with lock:
                    if not fatal_error:
                        fatal_error.append(error)
            return
        with lock:
            received += 1
            cost = estimate_cost(body["usage"], settings.model, mode) if isinstance(body.get("usage"), dict) else None
            if estimated_cost is not None and cost is not None:
                estimated_cost += cost
            elif cost is None:
                estimated_cost = None
        metrics()
        save_result(folder, item, settings, mode, body=body)

    metrics()
    LOGGER.info("Immediate analysis using %d parallel workers (%s tier)", workers, service_tier)
    pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="frame-analysis")
    futures = [pool.submit(process, index, item) for index, item in enumerate(items, start=1)]
    interrupted = False
    try:
        for future in as_completed(futures):
            future.result()
    except KeyboardInterrupt:
        interrupted = True
        fatal_stop.set()
        for future in futures:
            future.cancel()
        metrics()
        raise
    finally:
        pool.shutdown(wait=True, cancel_futures=interrupted)
    metrics()
    if fatal_error:
        raise RuntimeError(fatal_error[0])


def collect_batches(client, manifest: dict, folder: Path, persist) -> None:
    """Import successes from completed, expired, or cancelled jobs by custom_id."""
    for job in manifest["jobs"]:
        if job["imported"] or not job.get("batch_id"):
            continue
        batch = client.batches.retrieve(job["batch_id"])
        job["status"] = batch.status
        errors = getattr(batch, "errors", None)
        if errors is not None:
            job["provider_errors"] = errors.model_dump(mode="json")
        persist()
        LOGGER.info("Batch %s: %s | counts=%s", batch.id, batch.status, batch.request_counts)
        if batch.status not in TERMINAL_BATCH_STATES:
            continue
        expected = {item["custom_id"]: item for item in job["items"]}
        seen = set()
        settings = Settings(**job["settings"])
        for kind in ("output", "error"):
            file_id = getattr(batch, f"{kind}_file_id", None)
            if not file_id:
                continue
            path = folder / "analysis" / "batches" / f"{job['submission_id']}.{kind}.jsonl"
            if not path.exists():
                temporary = path.with_suffix(".tmp")
                try:
                    temporary.write_text(client.files.content(file_id).text, encoding="utf-8")
                    temporary.replace(path)
                finally:
                    temporary.unlink(missing_ok=True)
            with path.open(encoding="utf-8") as stream:
                for line in stream:
                    if not line.strip():
                        continue
                    result = json.loads(line)
                    identifier = result["custom_id"]
                    if identifier not in expected or identifier in seen:
                        raise ValueError("Batch output contains an unknown or duplicate custom_id.")
                    seen.add(identifier)
                    response = result.get("response") or {}
                    body = response.get("body") if 200 <= response.get("status_code", 0) < 300 else None
                    save_result(folder, expected[identifier], settings, "batch", body=body,
                                error="Batch request failed; retry with --mode batch.",
                                attempt_id=f"{batch.id}:{identifier}")
        for identifier in expected.keys() - seen:
            save_result(folder, expected[identifier], settings, "batch",
                        error=f"No response returned by {batch.status} Batch; retry with --mode batch.",
                        attempt_id=f"{batch.id}:{identifier}")
        job["imported"] = True
        persist()


def analyze_frames(
    source: Path, *, data_dir: Path = PROJECT_ROOT / "data", settings: Settings = Settings(),
    mode: str = "batch", limit: int | None = None, dry_run: bool = False, force: bool = False,
    service_tier: str = "standard", concurrency: int | None = None, client=None,
) -> dict:
    """Prepare, submit, or collect a video's analysis; never wait overnight in the CLI."""
    if mode not in {"batch", "immediate", "collect"}:
        raise ValueError("Mode must be batch, immediate, or collect.")
    if service_tier not in {"standard", "flex"}:
        raise ValueError("Service tier must be standard or flex.")
    if service_tier == "flex" and mode != "immediate":
        raise ValueError("Flex processing applies only to immediate analysis. Use --mode immediate --service-tier flex.")
    if mode == "collect" and (dry_run or force or limit is not None):
        raise ValueError("Collect uses the saved job settings; omit dry-run, force, and limit.")
    folder = resolve_video_folder(Path(source), Path(data_dir))
    output = folder / "analysis"
    output.mkdir(parents=True, exist_ok=True)
    handler = logging.FileHandler(output / "analysis.log", encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s | %(levelname)s | %(message)s"))
    package_logger = logging.getLogger("process")
    package_logger.addHandler(handler)
    owns_client = False
    try:
        with FileLock(output / ".process.lock", timeout=0):
            manifest_path = output / "manifest.json"
            manifest = load_json(manifest_path) if manifest_path.exists() else {"version": 1, "jobs": []}

            def persist():
                save_json(manifest_path, manifest)

            active = [job for job in manifest["jobs"] if not job["imported"]]
            LOGGER.info("[1/4] Loading video evidence from %s", folder)
            if mode == "collect":
                if not manifest.get("items"):
                    raise ValueError("No saved analysis run. Submit a Batch first.")
                items = manifest["items"]
                if active:
                    if any(not job.get("batch_id") for job in active):
                        raise ValueError("Saved Batch submission is unfinished. Rerun the original --mode batch command.")
                    if client is None:
                        client = create_client()
                        owns_client = True
                    collect_batches(client, manifest, folder, persist)
            else:
                LOGGER.info("[2/4] Preparing optimized frames and dialogue context")
                items = prepare_requests(folder, settings, limit)
                if dry_run:
                    save_json(output / "preview.json", {"settings": asdict(settings), "items": items,
                                                        "response_schema": response_format()})
                    LOGGER.info("Dry run: prepared %d frames; no API requests made", len(items))
                    return {"status": "prepared", "frames": len(items)}
                if active and (mode != "batch" or force or manifest.get("items") != items):
                    raise ValueError("An existing Batch is pending. Use --mode collect before changing settings or inputs.")
                manifest.update(items=items, settings=asdict(settings))
                persist()
                pending = []
                for item in items:
                    record = read_result(folder, item)
                    if not force and record and record["status"] in {"completed", "refused"}:
                        LOGGER.info("Reusing %s: %s", item["source"]["scene_id"], record["status"])
                    else:
                        pending.append(item)
                LOGGER.info("[3/4] %d frames need requests; %d cached", len(pending), len(items) - len(pending))
                if pending or active:
                    if client is None:
                        client = create_client()
                        owns_client = True
                    if mode == "immediate":
                        try:
                            run_immediate(client, pending, folder, settings,
                                          service_tier=service_tier, concurrency=concurrency)
                        finally:
                            publish_results(folder, items)
                    else:
                        if not active:
                            active = write_batch_files(pending, folder, settings)
                            manifest["jobs"].extend(active)
                            persist()  # Record all chunks before the first remote submission.
                        for job in active:
                            submit_batch(client, job, folder, persist)
                        collect_batches(client, manifest, folder, persist)
            LOGGER.info("[4/4] Saving analysis snapshot and usage")
            pending_ids = {item["custom_id"] for job in manifest["jobs"] if not job["imported"]
                           for item in job["items"]}
            summary = publish_results(folder, items, pending_ids)
            if summary["pending"]:
                LOGGER.info("Run again with --mode collect to check progress and import results.")
            return summary
    finally:
        if owns_client:
            client.close()
        package_logger.removeHandler(handler)
        handler.close()


def main() -> int:
    """Load root .env without overriding real environment variables."""
    load_dotenv(PROJECT_ROOT / ".env", override=False, interpolate=False)
    parser = argparse.ArgumentParser(description="Analyze extracted video frames with structured OpenAI outputs.")
    parser.add_argument("source", type=Path, help="Original video path or data/<video_id> directory")
    parser.add_argument("--data-dir", type=Path, default=PROJECT_ROOT / "data")
    parser.add_argument("--mode", choices=["batch", "immediate", "collect"], default="batch")
    parser.add_argument("--service-tier", choices=["standard", "flex"], default="standard",
                        help="Immediate Responses tier. Flex is half of Standard and slower. Batch ignores it and rejects flex.")
    parser.add_argument("--model", default=os.environ.get("OPENAI_MODEL", "gpt-6-luna"))
    parser.add_argument("--reasoning", choices=["none", "low", "medium", "high", "xhigh", "max"], default="none")
    parser.add_argument("--max-edge", type=int, default=768)
    parser.add_argument("--jpeg-quality", type=int, default=80)
    parser.add_argument("--detail", choices=["low", "high", "auto"], default="high")
    parser.add_argument("--max-output-tokens", type=int, default=1200)
    parser.add_argument("--limit", type=int, help="Analyze only the first N frames for a small pilot")
    parser.add_argument("--dry-run", action="store_true", help="Prepare locally without an API key or paid requests")
    parser.add_argument("--force", action="store_true", help="Request new results even for cached or refused frames")
    parser.add_argument("--concurrency", type=int, help="Immediate-mode worker count (default: OPENAI_FRAME_CONCURRENCY or 12)")
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.DEBUG if args.debug else logging.INFO,
                        format="%(asctime)s | %(levelname)s | %(message)s", datefmt="%H:%M:%S")
    # SDK debug logs can contain request bodies, images, and credentials.
    for name in ("openai", "httpx", "httpcore", "httpx2", "httpcore2", "PIL", "filelock"):
        logging.getLogger(name).setLevel(logging.WARNING)
    try:
        summary = analyze_frames(
            args.source, data_dir=args.data_dir,
            settings=Settings(model=args.model, reasoning=args.reasoning, max_edge=args.max_edge,
                              jpeg_quality=args.jpeg_quality, detail=args.detail,
                              max_output_tokens=args.max_output_tokens),
            mode=args.mode, limit=args.limit, dry_run=args.dry_run, force=args.force,
            service_tier=args.service_tier, concurrency=args.concurrency,
        )
    except KeyboardInterrupt:
        LOGGER.error("Interrupted. Rerun the same command to resume saved work.")
        return 130
    except Timeout:
        LOGGER.error("Another process is working on this video. Wait for it to finish.")
        return 1
    except OpenAIError as error:
        LOGGER.error("%s", api_error(error)[0])
        return 1
    except Exception as error:
        LOGGER.error("%s", error, exc_info=args.debug)
        return 1
    return 2 if summary.get("failed", 0) or summary.get("refused", 0) else 0


if __name__ == "__main__":
    raise SystemExit(main())
