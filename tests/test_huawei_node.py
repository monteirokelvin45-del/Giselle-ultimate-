import json
import os
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "huawei_node.sh"


class HuaweiNodeTest(unittest.TestCase):
    def run_driver(self, home, *args, extra_env=None, path=None):
        env = os.environ.copy()
        env.update({"HOME": str(home), "GISELLE_ALLOW_NON_TERMUX": "1"})
        if extra_env:
            env.update(extra_env)
        if path:
            env["PATH"] = f"{path}:{env['PATH']}"
        return subprocess.run(
            ["bash", str(SCRIPT), *args], env=env, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False,
        )

    def test_safe_defaults_and_config_permissions(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            result = self.run_driver(home, "config")
            self.assertEqual(result.returncode, 0, result.stderr)
            config = home / ".config/giselle/huawei-node.env"
            self.assertEqual(config.stat().st_mode & 0o777, 0o600)
            contents = config.read_text()
            self.assertIn('GISELLE_CALL_MODE="chooser"', contents)
            self.assertIn("GISELLE_ALLOW_DIRECT_CALL=0", contents)

    def test_chooser_passes_oem_sim_hint_but_requires_confirmation(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            bindir = home / "bin"
            bindir.mkdir()
            capture = home / "am.txt"
            stub = bindir / "am"
            stub.write_text('#!/bin/sh\nprintf \'%s\\n\' "$*" > "$GISELLE_AM_CAPTURE"\n')
            stub.chmod(0o755)
            env = {"GISELLE_AM_CAPTURE": str(capture)}
            missing = self.run_driver(home, "dial", "--sim", "tmcel", "--number", "+258 82-123-4567", extra_env=env, path=bindir)
            self.assertEqual(missing.returncode, 3)
            self.assertFalse(capture.exists())
            result = self.run_driver(home, "dial", "--sim", "tmcel", "--number", "+258 82-123-4567", "--confirm", extra_env=env, path=bindir)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("android.intent.action.DIAL", capture.read_text())
            self.assertIn("com.android.phone.extra.slot 1", capture.read_text())
            self.assertIn("Confirme visualmente", result.stdout)

    def test_rejects_bad_sim_number_and_configuration(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            for args in (
                ("dial", "--sim", "other", "--number", "123", "--confirm"),
                ("dial", "--sim", "movitel", "--number", "letters", "--confirm"),
                ("dial", "--sim", "movitel", "--number", "*123#", "--confirm"),
            ):
                self.assertNotEqual(self.run_driver(home, *args).returncode, 0)
            env = {"GISELLE_SIM_MOVITEL_SLOT": "5"}
            bad_config = self.run_driver(home, "status", "--json", extra_env=env)
            self.assertEqual(bad_config.returncode, 64)

    def test_direct_call_is_disabled_by_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = self.run_driver(
                pathlib.Path(tmp), "dial", "--sim", "movitel", "--number", "+258841234567",
                "--confirm", "--mode", "call",
            )
            self.assertEqual(result.returncode, 3)
            self.assertIn("Modo call está desativado", result.stderr)

    def test_install_service_and_boot_hook(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp) / "home"
            home.mkdir()
            prefix = pathlib.Path(tmp) / "data/data/com.termux/files/usr"
            bindir = pathlib.Path(tmp) / "bin"
            bindir.mkdir()
            (prefix / "var/service").mkdir(parents=True)
            enable = bindir / "sv-enable"
            enable.write_text('#!/bin/sh\nexit 0\n')
            enable.chmod(0o755)
            env = {"PREFIX": str(prefix)}
            installed = self.run_driver(home, "install-service", extra_env=env, path=bindir)
            self.assertEqual(installed.returncode, 0, installed.stderr)
            service_run = prefix / "var/service/giselle-node/run"
            self.assertTrue(service_run.is_file())
            self.assertIn("_daemon", service_run.read_text())
            boot = self.run_driver(home, "install-boot", extra_env=env, path=bindir)
            self.assertEqual(boot.returncode, 0, boot.stderr)
            boot_hook = home / ".termux/boot/start-giselle-node.sh"
            self.assertTrue(boot_hook.is_file())
            self.assertIn("termux-wake-lock", boot_hook.read_text())

    def test_json_status_without_jq(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = pathlib.Path(tmp)
            result = self.run_driver(home, "status", "--json")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout)["service"], "stopped")


if __name__ == "__main__":
    unittest.main()
