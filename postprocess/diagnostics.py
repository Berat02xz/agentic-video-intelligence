"""Read saved processing measurements without exposing manifests or provider records."""

import json
import math
from datetime import datetime
from pathlib import Path


def read_record(path: Path, root: Path) -> dict:
    try:
        if not path.resolve().is_relative_to(root) or not path.is_file():
            return {}
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def number(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value >= 0 else None


def project_diagnostics(folder: Path) -> dict:
    root = folder.resolve()
    manifest = read_record(root / "manifest.json", root)
    snapshot = read_record(root / "analysis" / "scenes_analysis.json", root)
    summary = snapshot.get("summary") or {}
    stages = []
    labels = {"scenes": "Scene extraction", "faces": "Face matching", "audio": "Audio extraction", "transcription": "Transcription"}
    for key, value in (manifest.get("stages") or {}).items():
        if isinstance(value, dict):
            stages.append({"id": key, "label": labels.get(key, key), "status": value.get("status"),
                           "duration_seconds": number(value.get("duration_seconds"))})
    stamps, modes, attempts = [], set(), 0
    models = set()
    for result in snapshot.get("frames") or []:
        if not isinstance(result, dict):
            continue
        if isinstance(result.get("requested_model"), str):
            models.add(result["requested_model"])
        for attempt in result.get("attempts") or []:
            if not isinstance(attempt, dict):
                continue
            attempts += 1
            if isinstance(attempt.get("mode"), str):
                modes.add(attempt["mode"])
            try:
                stamps.append(datetime.fromisoformat(attempt["recorded_at"].replace("Z", "+00:00")).timestamp())
            except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
                pass
    durations = [stage["duration_seconds"] for stage in stages if stage["duration_seconds"] is not None]
    return {"video_id": root.name, "stages": stages,
            "local_processing_seconds": round(sum(durations), 3) if durations else None,
            "analysis_recording_span_seconds": round(max(stamps) - min(stamps), 3) if len(stamps) > 1 else None,
            "attempts": attempts, "modes": sorted(modes), "model": ", ".join(sorted(models)) or None,
            "estimated_cost_usd": number(summary.get("known_estimated_cost_usd")),
            "unpriced_attempts": number(summary.get("unpriced_attempts")),
            "input_tokens": number(summary.get("input_tokens")), "output_tokens": number(summary.get("output_tokens"))}
