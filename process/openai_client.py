"""OpenAI request construction, validation, usage, and durable Batch submission."""

import base64
import json
import logging
import os
import random
import time
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path

from openai import APIConnectionError, APIStatusError, OpenAI

from .schema import PROMPT, SCHEMA_VERSION, parse_analysis, response_format, validate_character_links

LOGGER = logging.getLogger(__name__)
TERMINAL_BATCH_STATES = {"completed", "failed", "expired", "cancelled"}
# Flex is slower than Standard. OpenAI's guide asks for a client timeout of 15 minutes.
# https://developers.openai.com/api/docs/guides/flex-processing
FLEX_TIMEOUT_SECONDS = 900.0
FLEX_ATTEMPTS = 5
IMMEDIATE_MAX_ATTEMPTS = 5
DEFAULT_FRAME_CONCURRENCY = 12
RETRYABLE_HTTP_STATUS = frozenset({429, 500, 502, 503, 504})


@dataclass(frozen=True)
class Settings:
    """Explicit settings make cached results and thesis comparisons reproducible."""

    model: str = "gpt-6-luna"
    reasoning: str = "none"
    max_edge: int = 768
    jpeg_quality: int = 80
    detail: str = "high"
    max_output_tokens: int = 1200

    def validate(self) -> None:
        if not self.model.strip():
            raise ValueError("Model name cannot be empty.")
        if self.reasoning not in {"none", "low", "medium", "high", "xhigh", "max"}:
            raise ValueError("Unsupported reasoning effort.")
        if not 64 <= self.max_edge <= 4096:
            raise ValueError("Image longest edge must be between 64 and 4096 pixels.")
        if not 1 <= self.jpeg_quality <= 95:
            raise ValueError("JPEG quality must be between 1 and 95.")
        if self.detail not in {"low", "high", "auto"}:
            raise ValueError("Unsupported image detail.")
        if self.max_output_tokens <= 0:
            raise ValueError("Maximum output tokens must be positive.")


def frame_concurrency(value: int | None = None) -> int:
    if value is not None:
        if value <= 0:
            raise ValueError("Frame analysis concurrency must be positive.")
        return min(value, 64)
    try:
        configured = int(os.environ.get("OPENAI_FRAME_CONCURRENCY", str(DEFAULT_FRAME_CONCURRENCY)))
    except ValueError:
        raise ValueError("OPENAI_FRAME_CONCURRENCY must be a positive integer.") from None
    if configured <= 0:
        raise ValueError("OPENAI_FRAME_CONCURRENCY must be a positive integer.")
    return min(configured, 64)


def should_retry_immediate(error: Exception) -> bool:
    if isinstance(error, APIConnectionError):
        return True
    if isinstance(error, APIStatusError):
        if resource_unavailable(error):
            return True
        return error.status_code in RETRYABLE_HTTP_STATUS
    return False


def backoff_seconds(attempt: int, error: Exception | None = None) -> float:
    if isinstance(error, APIStatusError):
        return retry_delay(attempt, error)
    return min(60.0, float(2 ** attempt)) * (0.5 + random.random() * 0.5)


def create_response_resilient(client, item: dict, folder: Path, settings: Settings, service_tier: str = "standard"):
    """Responses call with layered retries for immediate parallel analysis workers."""
    for attempt in range(IMMEDIATE_MAX_ATTEMPTS):
        try:
            return create_response(client, item, folder, settings, service_tier)
        except Exception as error:
            if not should_retry_immediate(error) or attempt + 1 == IMMEDIATE_MAX_ATTEMPTS:
                raise
            delay = backoff_seconds(attempt, error if isinstance(error, APIStatusError) else None)
            LOGGER.info("Retrying %s after %s in %.1fs (attempt %d of %d)",
                        item["source"]["scene_id"], type(error).__name__, delay, attempt + 2, IMMEDIATE_MAX_ATTEMPTS)
            time.sleep(delay)


def create_client() -> OpenAI:
    """Read the key without printing it; SDK retries are bounded."""
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key or key == "your_api_key_here":
        raise ValueError("Set OPENAI_API_KEY in the repository's .env file.")
    return OpenAI(api_key=key, timeout=90.0, max_retries=2)


def request_body(item: dict, folder: Path, settings: Settings, *, service_tier: str = "standard") -> dict:
    """Encode only the optimized image and the scene's timestamped context."""
    encoded = base64.b64encode((folder / item["image"]["path"]).read_bytes()).decode("ascii")
    source = item["source"]
    # Filesystem/video IDs stay local. Face IDs identify the labels drawn on the image.
    context = {
        "scene_interval": [source["scene_start_time"], source["scene_end_time"]],
        "frame_timestamp": source["frame_timestamp"],
        "dialogue_context": [{key: segment[key] for key in ("start_time", "end_time", "text")}
                             for segment in source["dialogue_context"]],
        "face_context": [{key: face[key] for key in ("face_id", "character_id")}
                         for face in source.get("faces", [])],
    }
    if service_tier not in {"standard", "flex"}:
        raise ValueError("Service tier must be standard or flex.")
    body = {
        "model": settings.model, "instructions": PROMPT,
        "reasoning": {"effort": settings.reasoning},
        "max_output_tokens": settings.max_output_tokens, "store": False,
        "text": {"format": response_format()},
        "input": [{"role": "user", "content": [
            {"type": "input_text", "text": json.dumps(context, ensure_ascii=False, separators=(",", ":"))},
            {"type": "input_image", "detail": settings.detail,
             "image_url": f"data:image/jpeg;base64,{encoded}"},
        ]}],
    }
    # Omit the field for Standard so the project default stays unchanged.
    if service_tier == "flex":
        body["service_tier"] = "flex"
    return body


def interpret_response(body: dict, has_dialogue: bool, faces: list[dict] | None = None,
                       *, schema_version: int = SCHEMA_VERSION) -> tuple[str, dict | None, str | None]:
    """Accept completed, schema-valid responses; preserve refusals as terminal results."""
    if body.get("status") != "completed" or body.get("error"):
        reason = body.get("incomplete_details", {}) or {}
        return "failed", None, f"Response did not complete ({reason.get('reason', 'provider_error')})."
    texts = []
    for message in body.get("output", []):
        if message.get("type") != "message":
            continue
        for content in message.get("content", []):
            if content.get("type") == "refusal":
                return "refused", None, "The model refused this frame."
            if content.get("type") == "output_text":
                texts.append(content["text"])
    try:
        analysis = parse_analysis("".join(texts), schema_version)
    except ValueError:
        return "failed", None, "Response failed the frame-analysis schema validation."
    try:
        validate_character_links(analysis, faces or [])
    except ValueError:
        return "failed", None, "Response used an unknown, repeated, or mismatched face/character ID."
    if not has_dialogue and analysis.dialogue_summary is not None:
        return "failed", None, "Response invented dialogue for a scene with no transcript."
    return "completed", analysis.model_dump(), None


def estimate_cost(usage: dict, model: str, mode: str) -> float | None:
    """Estimate USD for GPT-6 Luna. Other models stay unpriced.

    Standard rates match the pricing page checked on 2026-11-19. Batch and Flex
    are half of those rates, including the long-context factors.
    """
    if model != "gpt-6-luna":
        return None
    details = usage.get("input_tokens_details", {}) or {}
    total = usage.get("input_tokens") or 0
    cached = details.get("cached_tokens") or 0
    writes = details.get("cache_write_tokens") or 0
    input_factor = 2 if total > 272000 else 1
    output_factor = 1.5 if total > 272000 else 1
    cost = (
        (max(0, total - cached - writes) * 0.10 + cached * 0.01 + writes * 0.125) * input_factor
        + (usage.get("output_tokens") or 0) * 0.50 * output_factor
    ) / 1_000_000
    return round(cost * (0.5 if mode in {"batch", "flex"} else 1), 10)


def resource_unavailable(error: Exception) -> bool:
    """True for Flex capacity misses: HTTP 429 with code flex_unavailable or type resource_unavailable.

    The Responses guide calls this a 429 Resource Unavailable error. The request is not charged.
    Ordinary rate-limit 429s are left to the SDK's own retries.
    """
    if not isinstance(error, APIStatusError) or error.status_code != 429:
        return False
    codes = {str(getattr(error, "code", "") or ""), str(getattr(error, "type", "") or "")}
    messages = [str(getattr(error, "message", "") or "")]
    body = error.body if isinstance(error.body, dict) else {}
    nested = body.get("error") if isinstance(body.get("error"), dict) else {}
    for source in (body, nested):
        codes.add(str(source.get("code") or ""))
        codes.add(str(source.get("type") or ""))
        if source.get("message"):
            messages.append(str(source["message"]))
    if "flex_unavailable" in codes or "resource_unavailable" in codes:
        return True
    return any("resource unavailable" in message.lower() for message in messages)


def retry_delay(attempt: int, error: APIStatusError) -> float:
    """Honor Retry-After when it is a delay in seconds; otherwise exponential backoff with jitter."""
    raw = None
    headers = getattr(getattr(error, "response", None), "headers", None)
    if headers is not None and callable(getattr(headers, "get", None)):
        raw = headers.get("retry-after")
    try:
        hinted = float(raw)
    except (TypeError, ValueError):
        hinted = None
    if hinted is not None and hinted >= 0:
        return min(hinted, 60.0)
    return min(60.0, float(2 ** attempt)) * (0.5 + random.random() * 0.5)


def create_response(client, item: dict, folder: Path, settings: Settings, service_tier: str = "standard"):
    """Send one Responses request. Flex uses a 15-minute timeout and retries capacity misses."""
    payload = request_body(item, folder, settings, service_tier=service_tier)
    if service_tier != "flex":
        return client.responses.create(**payload)
    operation = client.with_options(timeout=FLEX_TIMEOUT_SECONDS).responses.create
    for attempt in range(FLEX_ATTEMPTS):
        try:
            return operation(**payload)
        except APIStatusError as error:
            if not resource_unavailable(error) or attempt + 1 == FLEX_ATTEMPTS:
                raise
            delay = retry_delay(attempt, error)
            LOGGER.info("Flex capacity unavailable for %s; retrying in %.1fs (attempt %d of %d)",
                        item["source"]["scene_id"], delay, attempt + 2, FLEX_ATTEMPTS)
            time.sleep(delay)


def api_error(error: Exception) -> tuple[str, bool]:
    """Avoid SDK exception text, which can contain credentials or request bodies."""
    if isinstance(error, APIStatusError) and resource_unavailable(error):
        return "Flex processing is temporarily unavailable. This attempt is not charged.", False
    if isinstance(error, APIStatusError):
        status = error.status_code
        body = error.body if isinstance(error.body, dict) else {}
        nested = body.get("error")
        code = body.get("code") or (nested.get("code") if isinstance(nested, dict) else None)
        fatal = status in {400, 401, 403, 404} or code == "insufficient_quota"
        if status == 401:
            reason = "has expired" if code == "expired_secret_key" else "was rejected"
            return f"OpenAI HTTP 401: the API key {reason}. Update OPENAI_API_KEY in the project .env file, then retry.", True
        message = f"OpenAI HTTP {status}; check API key, billing, model access, or request settings."
        return message, fatal
    if isinstance(error, APIConnectionError):
        return "OpenAI connection failed after bounded retries; check network connectivity.", False
    return f"Request failed ({type(error).__name__}).", False


def write_batch_files(
    items: list[dict], folder: Path, settings: Settings, *,
    max_bytes: int = 100_000_000, max_items: int = 1000,
) -> list[dict]:
    """Stream JSONL into conservative chunks below the provider's 200 MB limit."""
    output = folder / "analysis" / "batches"
    output.mkdir(parents=True, exist_ok=True)
    jobs = []
    stream = None
    size = 0
    try:
        for item in items:
            line = (json.dumps({"custom_id": item["custom_id"], "method": "POST",
                               "url": "/v1/responses", "body": request_body(item, folder, settings)},
                              ensure_ascii=False) + "\n").encode("utf-8")
            if len(line) > max_bytes:
                raise ValueError("A single request exceeds the Batch file-size budget.")
            if stream is None or size + len(line) > max_bytes or len(jobs[-1]["items"]) >= max_items:
                if stream is not None:
                    stream.close()
                identifier = uuid.uuid4().hex
                path = output / f"{identifier}.input.jsonl"
                stream = path.open("wb")
                size = 0
                jobs.append({"submission_id": identifier, "created_at": int(time.time()),
                             "input_path": path.relative_to(folder).as_posix(), "items": [],
                             "settings": asdict(settings), "status": "prepared", "imported": False})
            stream.write(line)
            size += len(line)
            jobs[-1]["items"].append(item)
    finally:
        if stream is not None:
            stream.close()
    return jobs


def submit_batch(client, job: dict, folder: Path, persist) -> None:
    """Persist every transition and never silently resubmit an ambiguous creation."""
    if job.get("batch_id"):
        return
    if job["status"] == "creating":
        # A crash can happen after the server accepted the job but before we saved its ID.
        for batch in client.batches.list(limit=100):
            if (batch.metadata or {}).get("submission_id") == job["submission_id"]:
                job.update(batch_id=batch.id, status=batch.status)
                persist()
                return
            if batch.created_at < job["created_at"] - 60:
                break
        raise RuntimeError(
            "Previous Batch submission is uncertain. Check the OpenAI Batch dashboard and "
            "analysis/manifest.json before retrying; automatic resubmission could charge twice."
        )
    if not job.get("input_file_id"):
        with (folder / job["input_path"]).open("rb") as source:
            uploaded = client.files.create(file=source, purpose="batch")
        job["input_file_id"] = uploaded.id
        persist()
    job["status"] = "creating"
    persist()
    # Disabling creation retries prevents duplicate jobs after a connection timeout.
    try:
        batch = client.with_options(max_retries=0).batches.create(
            input_file_id=job["input_file_id"], endpoint="/v1/responses", completion_window="24h",
            metadata={"submission_id": job["submission_id"]},
        )
    except APIStatusError as error:
        # Explicit client-error rejections can be retried after fixing configuration.
        # Timeouts and server errors remain ambiguous until reconciled with the server.
        if 400 <= error.status_code < 500 and error.status_code not in {408, 409}:
            job["status"] = "prepared"
            persist()
        raise
    job.update(batch_id=batch.id, status=batch.status)
    persist()
    LOGGER.info("Submitted Batch %s: %d frames", batch.id, len(job["items"]))
