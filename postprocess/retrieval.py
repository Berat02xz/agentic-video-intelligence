"""Read-only, project-scoped retrieval shared by MCP and the Responses bridge."""

import json
import re
from pathlib import Path

STOP_WORDS = frozenset({
    "a", "an", "and", "are", "at", "clip", "clips", "for", "in", "is", "it",
    "moment", "moments", "of", "on", "or", "part", "scene", "scenes", "the",
    "time", "to", "video", "videos", "where", "when", "with",
})


def word_variants(word: str) -> tuple[str, ...]:
    """Return compatible whole-word forms for suffix stems and silent-e verbs."""
    forms = {word}
    length = len(word)
    if length < 3:
        return (word,)

    def add_stem(stem: str):
        if len(stem) >= 3:
            forms.add(stem)
            if not stem.endswith("e"):
                forms.add(stem + "e")

    if word.endswith("ing") and length >= 5:
        add_stem(word[:-3])
    elif word.endswith("ed") and length >= 4:
        add_stem(word[:-2])
    elif word.endswith("ies") and length >= 5:
        forms.add(word[:-3] + "y")
    elif word.endswith("es") and length >= 4:
        forms.add(word[:-1])
        add_stem(word[:-2])
    elif word.endswith("s") and not word.endswith("ss") and length >= 4:
        forms.add(word[:-1])

    for base in tuple(forms):
        if base.endswith("e") and len(base) >= 4:
            root = base[:-1]
            forms.add(root)
            forms.update({root + "ing", root + "ed", base + "s", root + "es"})
        elif len(base) >= 3 and base not in STOP_WORDS:
            forms.update({base + "s", base + "ing", base + "ed"})
            if not base.endswith("e"):
                forms.update({base + "e", base + "es", base + "e" + "s"})

    return tuple(forms)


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
        for key in ("objects", "subjects", "visible_actions", "character_actions"):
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


def tokenized_search_text(parts: list[str]) -> str:
    return " ".join(re.findall(r"\w+", " ".join(parts).casefold()))


def lexical_forms(word: str) -> frozenset[str]:
    return frozenset(word_variants(word))


def token_matches_variants(token: str, variants: tuple[str, ...]) -> bool:
    evidence = lexical_forms(token)
    query = set()
    for variant in variants:
        query.update(lexical_forms(variant))
    return bool(evidence & query)


def any_variant_matches_text(search_text: str, variants: tuple[str, ...]) -> bool:
    return any(token_matches_variants(token, variants) for token in search_text.split())


def phrase_present(text: str, phrase: str) -> bool:
    phrase_tokens = phrase.split()
    text_tokens = text.split()
    if not phrase_tokens or len(text_tokens) < len(phrase_tokens):
        return False
    width = len(phrase_tokens)
    return any(
        all(token_matches_variants(text_tokens[index + offset], word_variants(phrase_tokens[offset])) for offset in range(width))
        for index in range(len(text_tokens) - width + 1)
    )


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
            self.scenes.append({"scene_id": scene_id, "start_time": scene["start_time"], "end_time": scene["end_time"],
                                "analysis": visual_evidence(analysis), "dialogue": [{k: s.get(k) for k in ("start_time", "end_time", "text")} for s in dialogue]})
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
        dialogue = {"type": "boolean", "description": "Include original dialogue and timestamps only when speech matters to the question. Otherwise false."}
        return [
            tool("list_videos", "Read metadata, duration and evidence coverage of the selected video only.", {}),
            tool("search_video_segments", "Find top ranked scene matches by words (OR matching). Use short synonyms, not a question. Start with limit 10; more pages are optional. No embeddings are used.",
                 {"query": {"type": "string", "maxLength": 500}, "offset": integer, "limit": {"type": "integer", "minimum": 1, "maximum": 10}, "include_dialogue": dialogue}),
            tool("get_video_scenes", "Browse chronological scene summaries, including the ending. Use this for broad semantic coverage, or when keyword search misses synonyms. Paginate using next_offset.",
                 {"offset": integer, "limit": {"type": "integer", "minimum": 1, "maximum": 10}, "include_dialogue": dialogue}),
            tool("get_segment_context", "Read allowed visual evidence for a scene and up to six neighbors each side: summary, setting, objects, subjects, visible actions and character actions without identity data. Dialogue is opt-in. Use neighbors=6 when a hit lands in an action sequence to find the exact peak moment.",
                 {"scene_id": {"type": "string"}, "neighbors": {"type": "integer", "minimum": 0, "maximum": 6}, "include_dialogue": dialogue}),
        ]

    def call(self, name: str, arguments: dict):
        definition = next((t for t in self.tools() if t["name"] == name), None)
        # Existing local MCP callers may omit the new opt-in flag.
        if definition and isinstance(arguments, dict) and "include_dialogue" in definition["inputSchema"]["properties"]:
            arguments = {"include_dialogue": False, **arguments}
        if not definition or not isinstance(arguments, dict) or set(arguments) != set(definition["inputSchema"]["properties"]):
            raise ValueError("Unknown tool or invalid arguments.")
        for key, schema in definition["inputSchema"]["properties"].items():
            value = arguments[key]
            if schema["type"] == "integer":
                if type(value) is not int or not schema.get("minimum", 0) <= value <= schema.get("maximum", 1000000):
                    raise ValueError("Invalid pagination or neighbor count.")
            elif schema["type"] == "boolean":
                if type(value) is not bool:
                    raise ValueError("Invalid dialogue option.")
            elif not isinstance(value, str) or len(value) > schema.get("maxLength", 500):
                raise ValueError("Invalid tool text.")
        if name == "list_videos":
            return {"videos": [self.overview()]}
        if name == "get_segment_context":
            if arguments["scene_id"] not in self.by_id:
                raise ValueError("Unknown scene ID.")
            index = self.scenes.index(self.by_id[arguments["scene_id"]])
            n = arguments["neighbors"]
            return {"scenes": [self.project(scene, arguments["include_dialogue"]) for scene in self.scenes[max(0, index - n):index + n + 1]]}
        scenes = self.scenes
        if name == "search_video_segments":
            raw_words = set(re.findall(r"\w+", arguments["query"].casefold()))
            content_words = raw_words - STOP_WORDS
            words = content_words or raw_words
            variants = {word: word_variants(word) for word in words}
            phrase = " ".join(re.findall(r"\w+", arguments["query"].casefold()))
            texts = []
            for scene in scenes:
                analysis = scene["analysis"] or {}
                include_dialogue = arguments["include_dialogue"]
                full_text = tokenized_search_text(searchable_parts(analysis, scene["dialogue"], include_dialogue))
                action_only = tokenized_search_text(searchable_parts(
                    {"visual_summary": analysis.get("visual_summary", ""), "visible_actions": analysis.get("visible_actions", [])},
                    [], False))
                texts.append((scene, full_text, action_only))
            df = {word: sum(any_variant_matches_text(full, variants[word]) for _, full, _ in texts) for word in words}
            ranked = []
            for scene, full, action_text in texts:
                matched = [word for word in words if any_variant_matches_text(full, variants[word])]
                if matched:
                    idf_score = sum(1.0 / (1.0 + df[word]) for word in matched)
                    action_bonus = sum(0.5 for word in matched if any_variant_matches_text(action_text, variants[word]))
                    phrase_bonus = 2.0 if len(words) > 1 and phrase_present(full, phrase) else 0.0
                    ranked.append((len(matched) * 10.0 + idf_score + action_bonus + phrase_bonus, scene))
            scenes = [s for _, s in sorted(ranked, key=lambda item: (-item[0], item[1]["start_time"]))]
        offset, limit = arguments["offset"], arguments["limit"]
        page = scenes[offset:offset + limit]
        summaries = [self.project(scene, arguments["include_dialogue"]) for scene in page]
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
