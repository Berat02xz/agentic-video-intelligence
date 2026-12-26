"""Unit tests for ingestion device resolution (no GPU required)."""

import unittest
from unittest.mock import patch

from preprocessing.device import (
    ENV_VAR,
    cuda_runtime_available,
    default_device_preference,
    onnx_cuda_usable,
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

    def test_auto_ignores_onnx_provider_without_usable_gpu(self):
        with patch("preprocessing.device.ctranslate_cuda_device_count", return_value=0), patch(
            "preprocessing.device.onnx_cuda_usable", return_value=False
        ):
            device, fallback = resolve_ingestion_device("auto")
        self.assertEqual((device, fallback), ("cpu", True))

    def test_backends_resolve_independently(self):
        with patch("preprocessing.device.ctranslate_cuda_device_count", return_value=0), patch(
            "preprocessing.device.onnx_cuda_usable", return_value=True
        ):
            self.assertEqual(resolve_ingestion_device("auto", backend="whisper"), ("cpu", True))
            self.assertEqual(resolve_ingestion_device("auto", backend="faces"), ("cuda", False))

    def test_whisper_falls_back_if_no_supported_cuda_compute_type(self):
        with patch("preprocessing.device.ctranslate_cuda_device_count", return_value=1), patch(
            "preprocessing.device.whisper_supported_cuda_compute_types", return_value=set()
        ):
            self.assertEqual(resolve_ingestion_device("auto", backend="whisper"), ("cpu", True))
            with self.assertRaisesRegex(ValueError, "usable GPU"):
                resolve_ingestion_device("cuda", backend="whisper")

    def test_forced_cpu_never_falls_back(self):
        with patch("preprocessing.device.cuda_runtime_available", return_value=True):
            device, fallback = resolve_ingestion_device("cpu")
        self.assertEqual((device, fallback), ("cpu", False))

    def test_forced_cuda_requires_runtime(self):
        with patch("preprocessing.device.cuda_runtime_available", return_value=False):
            with self.assertRaisesRegex(ValueError, "usable GPU"):
                resolve_ingestion_device("cuda")

    def test_whisper_compute_type_cpu_is_int8(self):
        self.assertEqual(whisper_compute_type("cpu"), "int8")

    def test_whisper_compute_type_prefers_float16_on_cuda(self):
        with patch(
            "preprocessing.device.whisper_supported_cuda_compute_types",
            return_value={"float16", "int8"},
        ):
            self.assertEqual(whisper_compute_type("cuda"), "float16")

    def test_whisper_compute_type_falls_back_for_pascal_gpus(self):
        with patch(
            "preprocessing.device.whisper_supported_cuda_compute_types",
            return_value={"int8_float16", "int8"},
        ):
            self.assertEqual(whisper_compute_type("cuda"), "int8_float16")

    def test_whisper_compute_type_uses_int8_when_only_quantized_cuda_types_exist(self):
        with patch(
            "preprocessing.device.whisper_supported_cuda_compute_types",
            return_value={"int8_float32", "int8"},
        ):
            self.assertEqual(whisper_compute_type("cuda"), "int8_float32")

    def test_onnx_providers_prefer_cuda_when_usable(self):
        with patch("preprocessing.device.onnx_cuda_usable", return_value=True):
            self.assertEqual(
                onnx_execution_providers("cuda"),
                ["CUDAExecutionProvider", "CPUExecutionProvider"],
            )

    def test_onnx_providers_cpu_only_when_cuda_not_usable(self):
        with patch("preprocessing.device.onnx_cuda_usable", return_value=True):
            self.assertEqual(onnx_execution_providers("cpu"), ["CPUExecutionProvider"])

    @patch.dict("os.environ", {}, clear=True)
    def test_default_preference_is_auto(self):
        self.assertEqual(default_device_preference(), "auto")

    @patch.dict("os.environ", {ENV_VAR: "cpu"}, clear=True)
    def test_env_var_overrides_default(self):
        self.assertEqual(default_device_preference(), "cpu")

    def test_cuda_runtime_uses_ctranslate_device_count(self):
        with patch("preprocessing.device.ctranslate_cuda_device_count", return_value=1):
            self.assertTrue(cuda_runtime_available())
        with patch("preprocessing.device.ctranslate_cuda_device_count", return_value=0), patch(
            "preprocessing.device.onnx_cuda_usable", return_value=False
        ):
            self.assertFalse(cuda_runtime_available())

    def test_onnx_usable_when_ctranslate_sees_devices(self):
        with patch("preprocessing.device.onnx_cuda_provider_listed", return_value=True), patch(
            "preprocessing.device.ctranslate_cuda_device_count", return_value=1
        ):
            self.assertTrue(onnx_cuda_usable())

if __name__ == "__main__":
    unittest.main()