"""Server-side checks on strict JSON answers before returning them to the client."""

import json
import re

from .retrieval import STOP_WORDS, canonical_stem, content_tokens, searchable_parts, stem_sequence

ANSWER_KEYS = frozenset({"kind", "text", "scene_ids", "found", "premise_supported"})
PREMISE_COVERAGE_MIN = 0.5
QUESTION_STOP_WORDS = frozenset({
    "clip", "clips", "describe", "did", "does", "explain", "film", "find", "give", "happen", "happens",
    "happened", "list", "me", "moment", "moments", "movie", "part", "parts", "scene", "scenes", "show",
    "summarize", "tell", "video", "videos", "what", "when", "where", "which", "who", "why",
})


def parse_answer_payload(text: str) -> dict:
    return json.loads(text)


def grounding_issue(value: dict, evidence, seen: set[str]) -> str | None:
    if set(value) != ANSWER_KEYS:
        return "Answer JSON must contain only kind, text, scene_ids, found, and premise_supported."
    if value["kind"] not in {"scenes", "answer"}:
        return "kind must be scenes or answer."
    if not isinstance(value["text"], str) or not isinstance(value["scene_ids"], list):
        return "text must be a string and scene_ids must be an array."
    if not isinstance(value["found"], bool):
        return "found must be a boolean."
    if not isinstance(value["premise_supported"], bool):
        return "premise_supported must be a boolean."
    if value["found"] != value["premise_supported"]:
        return "found and premise_supported must match: both true when evidence supports the question premise, both false when it does not."
    refs = set(re.findall(r"\bscene_[A-Za-z0-9_-]+\b", value.get("text", "")))
    if not value["found"]:
        if value["scene_ids"] or refs:
            return "When found is false, do not cite scene IDs; say clearly that saved evidence does not support the premise or event."
        return None
    for scene_id in value["scene_ids"]:
        if not isinstance(scene_id, str) or scene_id not in evidence.by_id or scene_id not in seen:
            return f"Scene {scene_id} was cited but was not returned by your tool calls in this session."
    if refs - seen:
        bad = ", ".join(sorted(refs - seen))
        return f"Answer text references {bad}, which was not returned by your tool calls."
    return None


def question_stems(question: str) -> set[str]:
    skip = STOP_WORDS | QUESTION_STOP_WORDS
    words = [word for word in re.findall(r"\w+", question.casefold()) if word not in skip and len(word) > 2]
    return {canonical_stem(word) for word in words}


def scene_evidence_stems(evidence, scene_id: str) -> set[str]:
    scene = evidence.by_id[scene_id]
    parts = searchable_parts(scene.get("analysis"), scene.get("dialogue") or [], True)
    return set(stem_sequence(content_tokens(parts)))


def premise_issue(value: dict, question: str, evidence) -> str | None:
    if not value.get("found"):
        return None
    scene_ids = value.get("scene_ids") or []
    refs = set(re.findall(r"\bscene_[A-Za-z0-9_-]+\b", value.get("text", "")))
    cited = list(dict.fromkeys([*scene_ids, *refs]))
    if not cited:
        if value.get("kind") == "scenes":
            return "When found is true, cite scene IDs that support the answer."
        return None
    content_stems = question_stems(question)
    film_stems: set[str] = set()
    for scene in evidence.scenes:
        film_stems |= scene_evidence_stems(evidence, scene["scene_id"])
    anchored = content_stems & film_stems
    if len(anchored) < 2:
        return None
    union: set[str] = set()
    for scene_id in cited:
        if scene_id in evidence.by_id:
            union |= scene_evidence_stems(evidence, scene_id)
    if not union:
        return None
    coverage = len(anchored & union) / len(anchored)
    if coverage < PREMISE_COVERAGE_MIN:
        return (
            "Retrieved scenes do not support the question's premise with enough overlapping evidence. "
            "Search again, adjust the question, or answer with found=false and no scene citations."
        )
    return None


def validation_failure(value: dict, question: str, evidence, seen: set[str]) -> str | None:
    # premise_issue is advisory only: lexical overlap cannot see character names, so it
    # rejected correct answers (e.g. 'Where does Cypher meet Agent Smith?').
    return grounding_issue(value, evidence, seen)