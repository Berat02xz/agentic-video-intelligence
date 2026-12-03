"""Read-only, project-scoped retrieval shared by MCP and the Responses bridge."""

import json
import re
from functools import lru_cache
from pathlib import Path

import snowballstemmer

STOP_WORDS = frozenset({
    "a", "an", "and", "are", "at", "after", "before", "between", "clip", "clips", "during", "first", "for",
    "happens", "in", "is", "it", "last", "moment", "moments", "of", "on", "or", "part", "right", "scene",
    "scenes", "that", "the", "their", "them", "these", "they", "this", "those", "time", "to",
    "video", "videos", "what", "where", "when", "which", "with",
})

TIME_UNBOUNDED = 10_000_000.0
WEAK_VISUAL_COVERAGE = 0.6


_STEMMER = snowballstemmer.stemmer("english")


@lru_cache(maxsize=8192)
def canonical_stem(word: str) -> str:
    """Map one whole token to a Snowball English stem. Query and evidence use the same stem."""
    return _STEMMER.stemWord(word)


def searchable_parts(analysis, dialogue, include_dialogue: bool) -> list[str]:
    """Collect allowed retrieval text values; JSON keys and withheld fields stay out of search."""
    parts: list[str] = []
    if analysis:
        summary = analysis.get("visual_summary")
        if isinstance(summary, str) and summary:
            parts.append(summary)
        setting = analysis.get("setting")
        if isinstance(setting, str) and setting:
            parts.append(setting)
        for key in ("objects", "subjects", "visible_actions", "character_actions", "visible_text"):
            for item in analysis.get(key) or []:
                if isinstance(item, str) and item:
                    parts.append(item)
    if include_dialogue:
        for segment in dialogue or []:
            if isinstance(segment, dict):
                text = segment.get("text")
                if isinstance(text, str) and text:
                    parts.append(text)
    return parts


def content_tokens(parts: list[str]) -> tuple[str, ...]:
    if not parts:
        return ()
    return tuple(re.findall(r"\w+", " ".join(parts).casefold()))


def stem_sequence(tokens: tuple[str, ...]) -> tuple[str, ...]:
    return tuple(canonical_stem(token) for token in tokens)


def search_index(analysis, dialogue) -> dict:
    """Stem allowed content once per scene. Dialogue stays separate so the default search can skip it."""
    visual = stem_sequence(content_tokens(searchable_parts(analysis, [], False)))
    spoken = stem_sequence(content_tokens(searchable_parts(None, dialogue, True)))
    action = stem_sequence(content_tokens(searchable_parts(
        {"visual_summary": (analysis or {}).get("visual_summary", ""),
         "visible_actions": (analysis or {}).get("visible_actions", [])} if analysis else None,
        [], False)))
    return {"visual": visual, "visual_stems": frozenset(visual), "dialogue": spoken,
            "dialogue_stems": frozenset(spoken), "action_stems": frozenset(action)}


def indexed_stems(index: dict, include_dialogue: bool) -> frozenset[str]:
    if include_dialogue:
        return index["visual_stems"] | index["dialogue_stems"]
    return index["visual_stems"]


def indexed_sequence(index: dict, include_dialogue: bool) -> tuple[str, ...]:
    if include_dialogue:
        return index["visual"] + index["dialogue"]
    return index["visual"]


def phrase_in_sequence(sequence: tuple[str, ...], phrase: tuple[str, ...]) -> bool:
    width = len(phrase)
    if width < 2 or len(sequence) < width:
        return False
    return any(sequence[start:start + width] == phrase for start in range(len(sequence) - width + 1))


def query_content_words(query: str) -> list[str]:
    raw_words = set(re.findall(r"\w+", query.casefold()))
    content_words = raw_words - STOP_WORDS
    return sorted(content_words or raw_words)


def top_visual_matched_count(query: str, visual_ranked: list[tuple[float, dict]]) -> int:
    words = query_content_words(query)
    if not words or not visual_ranked:
        return 0
    stems = visual_ranked[0][1]["search_index"]["visual_stems"]
    return sum(1 for word in words if canonical_stem(word) in stems)


def weak_visual_ranking(query: str, visual_ranked: list[tuple[float, dict]]) -> bool:
    words = query_content_words(query)
    if not visual_ranked:
        return True
    if not words:
        return False
    if len(words) == 1:
        return False
    matched = top_visual_matched_count(query, visual_ranked)
    if matched < len(words):
        return True
    return matched / len(words) < WEAK_VISUAL_COVERAGE


def scenes_in_time_window(scenes, time_min: float, time_max: float):
    if time_min <= 0 and time_max >= TIME_UNBOUNDED:
        return scenes
    return [scene for scene in scenes if time_min <= scene["start_time"] <= time_max]


def rank_query(scenes, query: str, *, include_dialogue: bool, dialogue_only: bool) -> list[tuple[float, dict]]:
    words = query_content_words(query)
    if not words:
        return []
    query_stems = {word: canonical_stem(word) for word in words}
    phrase = tuple(canonical_stem(token) for token in re.findall(r"\w+", query.casefold()))
    prepared = []
    for scene in scenes:
        index = scene["search_index"]
        if dialogue_only:
            stems, sequence, action_stems = index["dialogue_stems"], index["dialogue"], frozenset()
        elif include_dialogue:
            stems = index["visual_stems"] | index["dialogue_stems"]
            sequence = index["visual"] + index["dialogue"]
            action_stems = index["action_stems"]
        else:
            stems, sequence, action_stems = index["visual_stems"], index["visual"], index["action_stems"]
        prepared.append((scene, stems, action_stems, sequence))
    df = {word: sum(query_stems[word] in stems for _, stems, _, _ in prepared) for word in words}
    ranked = []
    for scene, stems, action_stems, sequence in prepared:
        matched = [word for word in words if query_stems[word] in stems]
        if matched:
            idf_score = sum(1.0 / (1.0 + df[word]) for word in matched)
            action_bonus = sum(0.5 for word in matched if query_stems[word] in action_stems)
            phrase_bonus = 2.0 if len(words) > 1 and phrase_in_sequence(sequence, phrase) else 0.0
            ranked.append((len(matched) * 10.0 + idf_score + action_bonus + phrase_bonus, scene))
    return sorted(ranked, key=lambda item: (-item[0], item[1]["start_time"]))


def ranked_scenes(ranked: list[tuple[float, dict]]) -> list[dict]:
    return [scene for _, scene in ranked]


def merge_ranked(primary: list[tuple[float, dict]], secondary: list[tuple[float, dict]]) -> list[dict]:
    seen = {scene["scene_id"] for _, scene in primary}
    merged = ranked_scenes(primary)
    for _, scene in secondary:
        if scene["scene_id"] not in seen:
            merged.append(scene)
            seen.add(scene["scene_id"])
    return merged


def visual_evidence(analysis):
    """Project saved analysis onto the fields authorized for agent retrieval."""
    if not isinstance(analysis, dict):
        return None
    def strings(value):
        return [item for item in value if isinstance(item, str)] if isinstance(value, list) else []
    return {
        "visual_summary": analysis.get("visual_summary") if isinstance(analysis.get("visual_summary"), str) else "",
        "setting": analysis.get("setting") if isinstance(analysis.get("setting"), str) else None,
        "objects": strings(analysis.get("objects")),
        "subjects": strings(analysis.get("subjects")),
        "visible_actions": strings(analysis.get("visible_actions")),
        "visible_text": strings(analysis.get("visible_text")),
        "character_actions": [action for character in analysis.get("characters", []) if isinstance(character, dict)
                              for action in strings(character.get("actions"))],
    }


def record(folder: Path, name: str) -> dict:
    path = (folder / name).resolve()
    if not path.is_relative_to(folder.resolve()):
        raise ValueError("Evidence must stay inside the project.")
    if not path.is_file():
        return {}
    value = json.loads(path.read_text(encoding="utf-8"))
    return value if isinstance(value, dict) else {}


class VideoEvidence:
    def __init__(self, folder: Path):
        self.folder = folder.resolve()
        self.manifest = record(folder, "manifest.json")
        raw = record(folder, "scenes.json").get("scenes", [])
        analyzed = record(folder, "analysis/scenes_analysis.json").get("frames", [])
        transcript = {s["segment_id"]: s for s in record(folder, "transcript.json").get("segments", [])}
        by_id = {}
        for frame in analyzed:
            source = frame.get("source", {})
            scene_id = source.get("scene_id")
            if not isinstance(scene_id, str):
                continue
            # Prefer a usable analysis when multiple frames represent one scene.
            if scene_id not in by_id or frame.get("status") == "completed":
                by_id[scene_id] = frame
        self.scenes = []
        for scene in raw or [{"scene_id": key, "start_time": frame["source"]["scene_start_time"],
                              "end_time": frame["source"]["scene_end_time"]} for key, frame in by_id.items()]:
            scene_id = scene["scene_id"]
            frame = by_id.get(scene_id, {})
            source = frame.get("source", {})
            analysis = frame.get("analysis") if frame.get("status") == "completed" else None
            dialogue = source.get("dialogue_context") or [transcript[key] for key in scene.get("transcript_segment_ids", []) if key in transcript]
            projected = visual_evidence(analysis)
            spoken = [{k: s.get(k) for k in ("start_time", "end_time", "text")} for s in dialogue]
            self.scenes.append({"scene_id": scene_id, "start_time": scene["start_time"], "end_time": scene["end_time"],
                                "analysis": projected, "dialogue": spoken, "search_index": search_index(projected, spoken)})
        self.scenes.sort(key=lambda s: (s["start_time"], s["scene_id"]))
        self.by_id = {s["scene_id"]: s for s in self.scenes}

    def overview(self):
        return {"video_id": self.folder.name, "title": self.manifest.get("original_filename", self.folder.name),
                "duration_seconds": self.manifest.get("metadata", {}).get("duration") or max((s["end_time"] for s in self.scenes), default=0),
                "scene_count": len(self.scenes), "analyzed_scenes": sum(bool(s["analysis"]) for s in self.scenes)}

    def tools(self):
        def tool(name, description, properties):
            return {"name": name, "description": description, "inputSchema": {"type": "object", "properties": properties,
                    "required": list(properties), "additionalProperties": False}, "annotations": {"readOnlyHint": True, "destructiveHint": False}}
        integer = {"type": "integer", "minimum": 0}
        time_min = {"type": "number", "minimum": 0, "description": "Only scenes starting at or after this source-time in seconds. Use 0 when unrestricted."}
        time_max = {"type": "number", "minimum": 0, "description": "Only scenes starting at or before this source-time in seconds. Use a large value past the video duration when unrestricted."}
        dialogue = {"type": "boolean", "description": "Include original dialogue and timestamps only when speech matters to the question. Otherwise false."}
        paging = {"offset": integer, "limit": {"type": "integer", "minimum": 1, "maximum": 10}, "time_min_seconds": time_min, "time_max_seconds": time_max}
        return [
            tool("list_videos", "Read metadata, duration and evidence coverage of the selected video only.", {}),
            tool("search_video_segments", "Find top ranked scene matches by words (OR matching). Use short synonyms, not a question. Start with limit 10; more pages are optional. Weak visual matches also search transcript text automatically. Constrain time_min_seconds and time_max_seconds for windows such as the first 10 minutes or between two timestamps.",
                 {"query": {"type": "string", "maxLength": 500}, "include_dialogue": dialogue, **paging}),
            tool("search_dialogue", "Search transcript text only for quotes, lines, or what was said. Returns dialogue with timestamps. Use for dialogue questions or when visual keyword search misses.",
                 {"query": {"type": "string", "maxLength": 500}, **paging}),
            tool("get_video_scenes", "Browse chronological scene summaries, including the ending. Use this for broad semantic coverage, or when keyword search misses synonyms. Paginate using next_offset. Constrain time_min_seconds and time_max_seconds when a question names a time window.",
                 {"include_dialogue": dialogue, **paging}),
            tool("get_segment_context", "Read allowed visual evidence for a scene and neighboring scenes in timeline order. Default direction=both returns up to neighbors scenes on each side. Use direction=before or after for right before/after questions after locating the anchor scene. Dialogue is opt-in. Prefer neighbors=6 in action sequences; ordered scenes answer temporal before/after questions.",
                 {"scene_id": {"type": "string"}, "neighbors": {"type": "integer", "minimum": 0, "maximum": 6},
                  "direction": {"type": "string", "enum": ["both", "before", "after"],
                                "description": "Which neighboring scenes to include relative to scene_id. both (default) is symmetric; before/after return timeline-ordered windows for temporal questions."},
                  "include_dialogue": dialogue}),
        ]

    @staticmethod
    def complete_arguments(properties: dict, arguments: dict | None) -> dict:
        provided = arguments or {}
        complete = {}
        for key, schema in properties.items():
            if key in provided:
                complete[key] = provided[key]
            elif schema["type"] == "boolean":
                complete[key] = False
            elif schema["type"] == "number":
                if key == "time_min_seconds":
                    complete[key] = 0.0
                elif key == "time_max_seconds":
                    complete[key] = TIME_UNBOUNDED
                else:
                    complete[key] = 0.0
            elif schema["type"] == "integer":
                complete[key] = 0
            elif schema["type"] == "string" and "enum" in schema:
                complete[key] = "both" if "both" in schema["enum"] else schema["enum"][0]
            else:
                raise ValueError("Unknown tool or invalid arguments.")
        return complete

    def call(self, name: str, arguments: dict):
        definition = next((t for t in self.tools() if t["name"] == name), None)
        if not definition or not isinstance(arguments, dict):
            raise ValueError("Unknown tool or invalid arguments.")
        properties = definition["inputSchema"]["properties"]
        if set(arguments) - set(properties):
            raise ValueError("Unknown tool or invalid arguments.")
        arguments = self.complete_arguments(properties, arguments)
        if set(arguments) != set(properties):
            raise ValueError("Unknown tool or invalid arguments.")
        for key, schema in properties.items():
            value = arguments[key]
            if schema["type"] == "integer":
                if type(value) is not int or not schema.get("minimum", 0) <= value <= schema.get("maximum", 1000000):
                    raise ValueError("Invalid pagination or neighbor count.")
            elif schema["type"] == "number":
                if not isinstance(value, (int, float)) or value < schema.get("minimum", 0):
                    raise ValueError("Invalid time window.")
            elif schema["type"] == "boolean":
                if type(value) is not bool:
                    raise ValueError("Invalid dialogue option.")
            elif schema.get("enum"):
                if not isinstance(value, str) or value not in schema["enum"]:
                    raise ValueError("Invalid neighbor direction.")
            elif not isinstance(value, str) or len(value) > schema.get("maxLength", 500):
                raise ValueError("Invalid tool text.")
        if name == "list_videos":
            return {"videos": [self.overview()]}
        if name == "get_segment_context":
            if arguments["scene_id"] not in self.by_id:
                raise ValueError("Unknown scene ID.")
            index = self.scenes.index(self.by_id[arguments["scene_id"]])
            n = arguments["neighbors"]
            direction = arguments["direction"]
            if direction == "before":
                window = self.scenes[max(0, index - n):index + 1]
            elif direction == "after":
                window = self.scenes[index:index + n + 1]
            else:
                window = self.scenes[max(0, index - n):index + n + 1]
            return {"scenes": [self.project(scene, arguments["include_dialogue"]) for scene in window]}
        windowed = scenes_in_time_window(self.scenes, arguments["time_min_seconds"], arguments["time_max_seconds"])
        include_dialogue = arguments.get("include_dialogue", False)
        if name == "search_video_segments":
            if include_dialogue:
                scenes = ranked_scenes(rank_query(windowed, arguments["query"], include_dialogue=True, dialogue_only=False))
            else:
                visual = rank_query(windowed, arguments["query"], include_dialogue=False, dialogue_only=False)
                weak = weak_visual_ranking(arguments["query"], visual)
                if weak:
                    dialogue_hits = rank_query(windowed, arguments["query"], include_dialogue=True, dialogue_only=True)
                    scenes = merge_ranked(visual, dialogue_hits) if dialogue_hits else ranked_scenes(visual)
                    include_dialogue = bool(dialogue_hits)
                else:
                    scenes = ranked_scenes(visual)
        elif name == "search_dialogue":
            scenes = ranked_scenes(rank_query(windowed, arguments["query"], include_dialogue=True, dialogue_only=True))
            include_dialogue = True
        elif name == "get_video_scenes":
            scenes = windowed
        else:
            raise ValueError("Unknown tool or invalid arguments.")
        offset, limit = arguments["offset"], arguments["limit"]
        page = scenes[offset:offset + limit]
        summaries = [self.project(scene, include_dialogue) for scene in page]
        return {"scenes": summaries, "total": len(scenes), "next_offset": offset + limit if offset + limit < len(scenes) else None}

    @staticmethod
    def project(scene, include_dialogue=False):
        result = {key: scene[key] for key in ("scene_id", "start_time", "end_time")}
        result.update(has_visual_evidence=scene["analysis"] is not None, has_dialogue_evidence=bool(scene["dialogue"]))
        if scene["analysis"] is not None:
            result.update(scene["analysis"])
        if include_dialogue:
            result["dialogue"] = scene["dialogue"]
        return result

    def rpc(self, message):
        """Stateless MCP JSON-RPC, usable over Streamable HTTP or in-process."""
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
        method, params = message.get("method"), message.get("params") or {}
        if method == "notifications/initialized" and "id" not in message:
            return None
        response = {"jsonrpc": "2.0", "id": message.get("id")}
        try:
            if not isinstance(params, dict):
                raise ValueError("Invalid parameters.")
            if method == "initialize":
                result = {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
                          "serverInfo": {"name": "video-evidence", "version": "1.0.0"}}
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": self.tools()}
            elif method == "tools/call":
                try:
                    value = self.call(params.get("name"), params.get("arguments", {}))
                    result = {"content": [{"type": "text", "text": json.dumps(value, ensure_ascii=False)}], "isError": False}
                except ValueError as error:
                    result = {"content": [{"type": "text", "text": str(error)}], "isError": True}
            else:
                return response | {"error": {"code": -32601, "message": "Method not found"}}
            return response | {"result": result}
        except (ValueError, TypeError):
            return response | {"error": {"code": -32602, "message": "Invalid parameters"}}
