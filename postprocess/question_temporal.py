"""Detect temporal relation cues in natural-language video questions."""

import re

TEMPORAL_MARKERS = frozenset({
    "before", "after", "then", "next", "earlier", "later", "first", "last",
    "previously", "prior", "following", "subsequently",
})
BEFORE_MARKERS = frozenset({"before", "earlier", "prior", "previously", "first"})
AFTER_MARKERS = frozenset({"after", "then", "next", "later", "last", "following", "subsequently"})


def question_tokens(question: str) -> list[str]:
    return re.findall(r"\w+", question.casefold())


def has_temporal_cue(question: str) -> bool:
    tokens = question_tokens(question)
    for index, token in enumerate(tokens):
        if token in TEMPORAL_MARKERS:
            return True
        if token == "right" and index + 1 < len(tokens) and tokens[index + 1] in {"before", "after"}:
            return True
    return False


def temporal_neighbor_direction(question: str) -> str:
    """Suggest get_segment_context direction: before, after, or both."""
    tokens = question_tokens(question)
    before = any(token in BEFORE_MARKERS for token in tokens)
    after = any(token in AFTER_MARKERS for token in tokens)
    for index, token in enumerate(tokens):
        if token == "right" and index + 1 < len(tokens):
            if tokens[index + 1] == "before":
                before = True
            elif tokens[index + 1] == "after":
                after = True
    if before and not after:
        return "before"
    if after and not before:
        return "after"
    return "both"