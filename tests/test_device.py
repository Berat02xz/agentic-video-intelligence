"""Unit tests for ingestion device resolution (no GPU required)."""

import unittest
from unittest.mock import patch

from preprocessing.device import (
    ENV_VAR,
    cuda_runtime_available,
    default_device_preference,
    onnx_execution_providers,
    resolve_ingestion_device,
    validate_device_preference,
    whisper_compute_type,
)


class DeviceResolutionTests(unittest.TestCase):
    def test_validate_rejects_unknown_values(self):
        with self.assertRaisesRegex(ValueError, "auto"):
            validate_device_preference("unknown")

    def test_auto_uses_cuda_when_runtime_available(self):
        with patch("preprocessing.device.cuda_runtime_available", return_value=True):
            device, fallback = resolve_ingestion_device("auto")
        self.assertEqual((device, fallback), ("cuda", False))

    def test_auto_falls_back_to_cpu(self):
        with patch("preprocessing.device.cuda_runtime_available", return_value=False):
            device, fallback = resolve_ingestion_device("auto")
        self.assertEqual((device, fallback), ("cpu", True))

    def test_forced_cpu_never_falls_back(self):
        with patch("preprocessing.device.cuda_runtime_available", return_value=True):
            device, fallback = resolve_ingestion_device("cpu")
        self.assertEqual((device, fallback), ("cpu", False))

    def test_forced_cuda_requires_runtime(self):
        with patch("preprocessing.device.cuda_runtime_available", return_value=False):
            with self.assertRaisesRegex(ValueError, "CUDA was requested"):
                resolve_ingestion_device("cuda")

    def test_whisper_compute_type_by_device(self):
        self.assertEqual(whisper_compute_type("cuda"), "float16")
        self.assertEqual(whisper_compute_type("cpu"), "int8")

    def test_onnx_providers_prefer_cuda_when_available(self):
        with patch("preprocessing.device.onnx_cuda_available", return_value=True):
            self.assertEqual(
                onnx_execution_providers("cuda"),
                ["CUDAExecutionProvider", "CPUExecutionProvider"],
            )

    def test_onnx_providers_cpu_only_when_requested(self):
        with patch("preprocessing.device.onnx_cuda_available", return_value=True):
            self.assertEqual(onnx_execution_providers("cpu"), ["CPUExecutionProvider"])

    @patch.dict("os.environ", {}, clear=True)
    def test_default_preference_is_auto(self):
        self.assertEqual(default_device_preference(), "auto")

    @patch.dict("os.environ", {ENV_VAR: "cpu"}, clear=True)
    def test_env_var_overrides_default(self):
        self.assertEqual(default_device_preference(), "cpu")

    def test_cuda_runtime_or_torch_or_onnx(self):
        with patch("preprocessing.device.torch_cuda_available", return_value=False), patch(
            "preprocessing.device.onnx_cuda_available", return_value=True
        ):
            self.assertTrue(cuda_runtime_available())
        with patch("preprocessing.device.torch_cuda_available", return_value=True), patch(
            "preprocessing.device.onnx_cuda_available", return_value=False
        ):
            self.assertTrue(cuda_runtime_available())
        with patch("preprocessing.device.torch_cuda_available", return_value=False), patch(
            "preprocessing.device.onnx_cuda_available", return_value=False
        ):
            self.assertFalse(cuda_runtime_available())


if __name__ == "__main__":
    unittest.main()