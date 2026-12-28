"""CORS defaults for the local Capacitor WebView and explicit overrides."""
from __future__ import annotations

import os
import unittest
from unittest.mock import patch

from server_core import _cors_origins_from_env


class CorsConfigurationTests(unittest.TestCase):
    def test_capacitor_https_origin_is_allowed_by_default(self) -> None:
        with patch.dict(os.environ):
            os.environ.pop("CORS_ALLOW_ORIGINS", None)
            self.assertEqual(_cors_origins_from_env(), ("https://localhost",))

    def test_explicit_origin_list_is_respected(self) -> None:
        with patch.dict(os.environ, {"CORS_ALLOW_ORIGINS": "https://localhost, https://cockpit.example"}):
            self.assertEqual(
                _cors_origins_from_env(),
                ("https://localhost", "https://cockpit.example"),
            )

    def test_explicit_empty_value_does_not_silently_open_cors(self) -> None:
        with patch.dict(os.environ, {"CORS_ALLOW_ORIGINS": ""}):
            self.assertEqual(_cors_origins_from_env(), ())


if __name__ == "__main__":
    unittest.main()
