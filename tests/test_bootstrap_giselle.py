from __future__ import annotations

import tarfile
import tempfile
import unittest
from pathlib import Path

from bootstrap_giselle import BootstrapError, _archive_bundle


class BootstrapArchiveTests(unittest.TestCase):
    def test_archives_only_files_under_bundle(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            bundle = root / "bundle"
            bundle.mkdir()
            (bundle / "README.md").write_text("safe bundle", encoding="utf-8")
            (bundle / "nested").mkdir()
            (bundle / "nested" / "Dockerfile").write_text("FROM ubuntu", encoding="utf-8")
            destination = root / "download" / "giselle.tar.gz"
            result = _archive_bundle(bundle, destination)
            self.assertEqual(result, destination)
            with tarfile.open(result, "r:gz") as archive:
                self.assertEqual(archive.getnames(), ["giselle-space/README.md", "giselle-space/nested/Dockerfile"])

    def test_rejects_archive_inside_bundle_and_symlink_entries(self) -> None:
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            bundle = root / "bundle"
            bundle.mkdir()
            (bundle / "safe.txt").write_text("safe", encoding="utf-8")
            with self.assertRaises(BootstrapError):
                _archive_bundle(bundle, bundle / "nested.tar.gz")
            (bundle / "outside.txt").symlink_to(root / "secret.txt")
            with self.assertRaises(BootstrapError):
                _archive_bundle(bundle, root / "bundle.tar.gz")


if __name__ == "__main__":
    unittest.main()
