import tempfile
import unittest
from pathlib import Path

from space_builder import ROOT, SpaceBuildError, build_space


class SpaceBuilderTests(unittest.TestCase):
    def test_builds_docker_space_with_hf_metadata_and_excludes_local_state(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "generated"
            result = build_space(
                ROOT,
                output,
                title='Giselle "Mobile"',
                description="Cockpit e API em porta única.",
                license_name="mit",
            )
            self.assertEqual(result, output.resolve())
            readme = (output / "README.md").read_text(encoding="utf-8")
            self.assertTrue(readme.startswith("---\ntitle: "))
            self.assertIn('sdk: docker', readme)
            self.assertIn('app_port: 7860', readme)
            self.assertIn('license: "mit"', readme)
            self.assertNotIn("bootstrap.sh", readme)
            self.assertNotIn("tests/test_browser_policy", readme)
            for required in ("Dockerfile", "cockpit.html", "entrypoint.sh", "nginx.conf", "server_core.py", "frontend/package-lock.json", "frontend/public/manifest.webmanifest", "frontend/public/service-worker.js", "huawei_node.sh"):
                self.assertTrue((output / required).is_file(), required)
            self.assertFalse((output / "bootstrap.sh").exists())
            self.assertFalse((output / ".env.local").exists())
            self.assertFalse((output / "frontend/node_modules").exists())

    def test_excludes_native_android_project_from_docker_space(self):
        # A Docker Space never runs Gradle; bundling frontend/android/ would upload
        # the Gradle wrapper jar and launcher PNGs to the Hub on every deploy.
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "space"
            build_space(ROOT, output)
            self.assertFalse((output / "frontend/android").exists())
            self.assertFalse(list((output / "frontend").rglob("*.gradle")))
            self.assertFalse(list((output / "frontend").rglob("gradle-wrapper.jar")))
            # the web cockpit the image actually builds must remain
            for required in ("frontend/index.html", "frontend/vite.config.js", "frontend/src/App.jsx"):
                self.assertTrue((output / required).is_file(), required)

    def test_dockerignore_excludes_native_android_project(self):
        # The build context stays small even when someone builds from the source repo.
        rules = {
            line.strip()
            for line in (ROOT / ".dockerignore").read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.startswith("#")
        }
        self.assertIn("frontend/android", rules)

    def test_existing_output_requires_force_and_force_preserves_unmanaged_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "space"
            output.mkdir()
            marker = output / "keep.txt"
            marker.write_text("user file")
            with self.assertRaises(SpaceBuildError):
                build_space(ROOT, output)
            build_space(ROOT, output, force=True)
            self.assertEqual(marker.read_text(), "user file")

    def test_refuses_source_and_parent_destinations(self):
        with tempfile.TemporaryDirectory() as temporary:
            with self.assertRaises(SpaceBuildError):
                build_space(ROOT, ROOT)
            with self.assertRaises(SpaceBuildError):
                build_space(ROOT, ROOT.parent)

    def test_rejects_multiline_title(self):
        with tempfile.TemporaryDirectory() as temporary:
            with self.assertRaises(SpaceBuildError):
                build_space(ROOT, Path(temporary) / "space", title="Giselle\nInjected: true")


if __name__ == "__main__":
    unittest.main()
