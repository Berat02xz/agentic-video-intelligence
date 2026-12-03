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


def onnx_cuda_available() -> bool:
    try:
        import onnxruntime as ort

        return "CUDAExecutionProvider" in ort.get_available_providers()
    except ImportError:
        return False


def cuda_runtime_available() -> bool:
    return torch_cuda_available() or onnx_cuda_available()


def resolve_ingestion_device(preference: str) -> tuple[ResolvedDevice, bool]:
    """Return the runtime device and whether auto mode fell back from CUDA to CPU."""
    validate_device_preference(preference)
    if preference == "cpu":
        return "cpu", False
    if preference == "cuda":
        if not cuda_runtime_available():
            raise ValueError(
                "CUDA was requested but is not available. Install a CUDA-enabled PyTorch wheel "
                "and onnxruntime-gpu (see README), or use --device cpu / INGESTION_DEVICE=cpu."
            )
        return "cuda", False
    if cuda_runtime_available():
        return "cuda", False
    return "cpu", True


def log_cuda_fallback_once(preference: str) -> None:
    global _CUDA_FALLBACK_LOGGED
    if preference != "auto" or _CUDA_FALLBACK_LOGGED:
        return
    LOGGER.info(
        "CUDA is not available; using CPU for ingestion "
        "(set %s=cpu or --device cpu to silence this, or install GPU stacks from the README).",
        ENV_VAR,
    )
    _CUDA_FALLBACK_LOGGED = True


def whisper_compute_type(device: ResolvedDevice) -> str:
    return "float16" if device == "cuda" else "int8"


def onnx_execution_providers(device: ResolvedDevice) -> list[str]:
    if device == "cuda" and onnx_cuda_available():
        return ["CUDAExecutionProvider", "CPUExecutionProvider"]
    return ["CPUExecutionProvider"]


def insightface_ctx_id(device: ResolvedDevice) -> int:
    return 0 if device == "cuda" else -1