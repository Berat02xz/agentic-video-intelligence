"""Resolve ingestion compute device (CUDA vs CPU) for local ML stages."""

from __future__ import annotations

import logging
import os
from typing import Literal

LOGGER = logging.getLogger(__name__)

DEVICE_CHOICES = frozenset({"auto", "cuda", "cpu"})
ResolvedDevice = Literal["cuda", "cpu"]
ENV_VAR = "INGESTION_DEVICE"

_CUDA_FALLBACK_LOGGED = False

_WHISPER_CUDA_COMPUTE_PREFERENCE = ("float16", "int8_float16", "int8_float32", "int8")


def validate_device_preference(preference: str) -> None:
    if preference not in DEVICE_CHOICES:
        raise ValueError("Device must be 'auto', 'cuda', or 'cpu'.")


def default_device_preference() -> str:
    value = os.environ.get(ENV_VAR, "auto").strip().lower()
    return value if value in DEVICE_CHOICES else "auto"


def torch_cuda_available() -> bool:
    try:
        import torch

        return bool(torch.cuda.is_available())
    except ImportError:
        return False


def onnx_cuda_provider_listed() -> bool:
    try:
        import onnxruntime as ort

        return "CUDAExecutionProvider" in ort.get_available_providers()
    except ImportError:
        return False


def ctranslate_cuda_device_count() -> int:
    try:
        import ctranslate2

        return int(ctranslate2.get_cuda_device_count())
    except (ImportError, AttributeError, OSError, TypeError, RuntimeError):
        return 0


def onnx_cuda_usable() -> bool:
    """True when ONNX Runtime can use CUDA, not merely when the provider is installed."""
    if not onnx_cuda_provider_listed():
        return False
    if ctranslate_cuda_device_count() > 0:
        return True
    return False


def cuda_runtime_available() -> bool:
    if ctranslate_cuda_device_count() > 0:
        return True
    return onnx_cuda_usable()


def resolve_ingestion_device(preference: str, backend: str | None = None) -> tuple[ResolvedDevice, bool]:
    """Return the runtime device and whether auto mode fell back from CUDA to CPU."""
    validate_device_preference(preference)
    if preference == "cpu":
        return "cpu", False
    if backend == "whisper":
        available = ctranslate_cuda_device_count() > 0 and bool(whisper_supported_cuda_compute_types())
    elif backend == "faces":
        available = onnx_cuda_usable()
    else:
        available = cuda_runtime_available()
    if preference == "cuda":
        if not available:
            raise ValueError(
                "CUDA was requested but no usable GPU was detected. Install a CUDA-enabled PyTorch wheel "
                "and onnxruntime-gpu (see README), or use --device cpu / INGESTION_DEVICE=cpu."
            )
        return "cuda", False
    if available:
        return "cuda", False
    return "cpu", True


def log_cuda_fallback_once(preference: str) -> None:
    global _CUDA_FALLBACK_LOGGED
    if preference != "auto" or _CUDA_FALLBACK_LOGGED:
        return
    LOGGER.info(
        "No usable CUDA GPU detected; using CPU for ingestion "
        "(set %s=cpu or --device cpu to silence this, or install GPU stacks from the README).",
        ENV_VAR,
    )
    _CUDA_FALLBACK_LOGGED = True


def whisper_supported_cuda_compute_types() -> set[str]:
    try:
        import ctranslate2

        return set(ctranslate2.get_supported_compute_types("cuda"))
    except (ImportError, AttributeError, OSError, TypeError, RuntimeError):
        return set()


def whisper_compute_type(device: ResolvedDevice) -> str:
    if device == "cpu":
        return "int8"
    supported = whisper_supported_cuda_compute_types()
    for choice in _WHISPER_CUDA_COMPUTE_PREFERENCE:
        if choice in supported:
            return choice
    if "int8" in supported:
        return "int8"
    raise RuntimeError(
        "CUDA was selected but CTranslate2 reports no supported GPU compute types. "
        "Use --device cpu / INGESTION_DEVICE=cpu."
    )


def onnx_execution_providers(device: ResolvedDevice) -> list[str]:
    if device == "cuda" and onnx_cuda_usable():
        return ["CUDAExecutionProvider", "CPUExecutionProvider"]
    return ["CPUExecutionProvider"]


def insightface_ctx_id(device: ResolvedDevice) -> int:
    return 0 if device == "cuda" else -1