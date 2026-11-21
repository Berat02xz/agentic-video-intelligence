"""Small per-request measurements; no provider payloads or credentials are saved."""

import json
import logging
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

LOGGER = logging.getLogger(__name__)
PRICING_DATE = "2026-11-15"


def _nonnegative_int(value) -> int | None:
    if type(value) is bool:
        return None
    if type(value) is int:
        return value if value >= 0 else None
    if type(value) is float and value >= 0 and value.is_integer():
        return int(value)
    return None


def report_cached_input_tokens(usage: dict | None) -> int | None:
    if not isinstance(usage, dict):
        return None
    incoming = _nonnegative_int(usage.get("input_tokens"))
    if incoming is None:
        return None
    details = usage.get("input_tokens_details")
    cached = _nonnegative_int(details.get("cached_tokens")) if isinstance(details, dict) else 0
    return min(incoming, cached or 0)


def estimate_cost(usage: dict | None, model: str) -> float | None:
    """Standard Luna USD rates per million tokens, cache-aware and per model round."""
    if not usage or model != "gpt-6-luna":
        return None
    incoming, outgoing = usage.get("input_tokens"), usage.get("output_tokens")
    if any(type(n) is not int or n < 0 for n in (incoming, outgoing)):
        return None
    details = usage.get("input_tokens_details") if isinstance(usage.get("input_tokens_details"), dict) else {}
    cached = min(incoming, _nonnegative_int(details.get("cached_tokens")) or 0)
    writes = min(incoming - cached, _nonnegative_int(details.get("cache_write_tokens")) or 0)
    long_context = incoming > 272000
    amount = ((incoming - cached - writes) * .10 + cached * .01 + writes * .125) * (2 if long_context else 1)
    return round((amount + outgoing * .50 * (1.5 if long_context else 1)) / 1_000_000, 10)


class SearchMetrics:
    def __init__(self, question: str):
        stamp = datetime.now(timezone.utc)
        self.request_id = stamp.strftime("%Y%m%dT%H%M%S%fZ_") + uuid.uuid4().hex
        self.created_at = stamp.isoformat()
        self.question = question[:2000]
        self.started = time.monotonic()
        self.model_calls = []
        self.tools = []
        self.scenes_read = set()
        self.finished = False

    def start_model(self, model: str) -> dict:
        item = {"round": len(self.model_calls) + 1, "model": model, "status": "pending", "seconds": 0,
                "input_tokens": None, "output_tokens": None, "cached_input_tokens": None, "estimated_cost_usd": None}
        self.model_calls.append(item)
        return item

    def model_response(self, item: dict, body: dict, seconds: float):
        usage = body.get("usage") or {}
        item.update(status=body.get("status", "failed"), seconds=round(seconds, 3),
                    input_tokens=usage.get("input_tokens"), output_tokens=usage.get("output_tokens"),
                    cached_input_tokens=report_cached_input_tokens(usage),
                    estimated_cost_usd=estimate_cost(usage, item["model"]))

    def save(self, folder: Path, status: str, result: dict | None = None):
        if self.finished:
            return
        self.finished = True
        result = result or {}
        known_cost = sum(item["estimated_cost_usd"] or 0 for item in self.model_calls)
        unpriced = sum(item["estimated_cost_usd"] is None for item in self.model_calls)
        input_total = sum(item["input_tokens"] or 0 for item in self.model_calls)
        output_total = sum(item["output_tokens"] or 0 for item in self.model_calls)
        cached_total = sum(item.get("cached_input_tokens") or 0 for item in self.model_calls)
        value = {"request_id": self.request_id, "created_at": self.created_at, "question": self.question,
                 "status": status, "seconds": round(time.monotonic() - self.started, 3), "tool_calls": len(self.tools),
                 "scenes_read": len(self.scenes_read), "scenes_returned": len(result.get("scene_ids", [])),
                 "total_input_tokens": input_total, "total_output_tokens": output_total,
                 "total_cached_input_tokens": cached_total,
                 "estimated_cost_usd": round(known_cost, 10) if not unpriced else None,
                 "known_cost_usd": round(known_cost, 10), "unpriced_calls": unpriced, "pricing_date": PRICING_DATE,
                 "model_calls": self.model_calls, "tools": self.tools}
        root = folder.resolve()
        destination = root / "agent_requests"
        try:
            if not destination.resolve().is_relative_to(root):
                raise ValueError("Request history must stay in the project.")
            destination.mkdir(exist_ok=True)
            target = destination / f"{self.request_id}.json"
            temporary = target.with_suffix(".tmp")
            temporary.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False), encoding="utf-8")
            temporary.replace(target)
        except (OSError, ValueError, TypeError):
            LOGGER.warning("Could not save agent request measurements")


def request_history(folder: Path, offset=0, limit=50) -> dict:
    root = folder.resolve()
    directory = root / "agent_requests"
    if not directory.resolve().is_relative_to(root):
        raise ValueError("Request history must stay in the project.")
    paths = sorted(directory.glob("*.json"), reverse=True) if directory.is_dir() else []
    rows = []
    for path in paths[offset:offset + limit]:
        try:
            if not path.resolve().is_relative_to(root):
                continue
            value = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(value, dict) and isinstance(value.get("request_id"), str):
                rows.append(value)
        except (OSError, ValueError):
            continue
    return {"requests": rows, "total": len(paths), "next_offset": offset + limit if offset + limit < len(paths) else None}
