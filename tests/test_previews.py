"""Viewer derivatives stay small, cache safely, and never modify pipeline images."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from PIL import Image
from postprocess.previews import ensure_preview, preview_relative


class PreviewTests(unittest.TestCase):
    def test_resizing_cache_invalidation_and_concurrent_reads(self):
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            source = folder / "frames" / "frame.jpg"
            source.parent.mkdir()
            Image.new("RGB", (1920, 800), "red").save(source)
            original = source.read_bytes()
            relative = preview_relative("frames/frame.jpg", "scene-128")
            with ThreadPoolExecutor(max_workers=4) as pool:
                targets = list(pool.map(lambda _: ensure_preview(folder, relative), range(8)))
            target = targets[0]
            with Image.open(target) as image:
                self.assertEqual(image.size, (128, 53))
            self.assertEqual(source.read_bytes(), original)
            with patch("postprocess.previews.Image.open", side_effect=AssertionError("Cached preview should not decode again")):
                self.assertEqual(ensure_preview(folder, relative), target)
            Image.new("RGB", (1920, 800), "blue").save(source)
            os.utime(source, ns=(source.stat().st_atime_ns, target.stat().st_mtime_ns + 1_000_000_000))
            ensure_preview(folder, relative)
            with Image.open(target) as image:
                self.assertGreater(image.getpixel((50, 25))[2], 240)

    def test_crop_is_bounded_and_uses_the_actual_face(self):
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            source = folder / "frames" / "frame.jpg"
            source.parent.mkdir()
            image = Image.new("RGB", (400, 200), "black")
            image.paste("red", (100, 50, 180, 130)); image.save(source)
            relative = preview_relative("frames/frame.jpg", "crop-112", [100, 50, 80, 80])
            with Image.open(ensure_preview(folder, relative)) as crop:
                self.assertLessEqual(max(crop.size), 112)
                self.assertGreater(crop.getpixel((crop.width // 2, crop.height // 2))[0], 240)
            for path in ["frames/.preview/v1/scene-999/frame.jpg", "frames/.preview/v1/scene-128/../../manifest.jpg", "faces/.preview/v1/avatar-112/.preview/source.jpg", "frames/.preview/v1/crop-112/0-0-999999-999999/frame.jpg"]:
                with self.assertRaises((ValueError, FileNotFoundError)):
                    ensure_preview(folder, path)


