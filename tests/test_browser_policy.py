"""Fast unit tests for browser URL policy and API input validation."""

import asyncio
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from browser_api import BrowserActionRequest, LocatorTarget
from fastapi.testclient import TestClient
import server_core
from browser_engine import (
    ApprovalRequiredError,
    BrowserEngineError,
    BrowserSettings,
    PlaywrightBrowserManager,
    _parse_aria_snapshot,
    _validate_web_url,
)


class BrowserURLPolicyTests(unittest.TestCase):
    def test_allows_public_http_urls(self) -> None:
        self.assertEqual(
            _validate_web_url("https://shop.example/product?q=book"),
            "https://shop.example/product?q=book",
        )

    def test_rejects_non_web_schemes_and_relative_urls(self) -> None:
        for url in ("file:///etc/passwd", "javascript:alert(1)", "/relative/path"):
            with self.subTest(url=url), self.assertRaises(BrowserEngineError):
                _validate_web_url(url)

    def test_rejects_local_and_private_destinations(self) -> None:
        for url in (
            "http://127.0.0.1/",
            "http://localhost/",
            "http://192.168.1.10/",
            "http://169.254.169.254/latest/meta-data/",
            "https://service.internal/",
        ):
            with self.subTest(url=url), self.assertRaises(BrowserEngineError):
                _validate_web_url(url)

    def test_rejects_embedded_credentials_and_invalid_port(self) -> None:
        for url in ("https://user:pass@example.com/", "https://example.com:bad/"):
            with self.subTest(url=url), self.assertRaises(BrowserEngineError):
                _validate_web_url(url)

    def test_sensitive_action_policy_covers_financial_and_irreversible_verbs(self) -> None:
        for label in ("Send email", "Delete account", "Transfer funds", "Enviar mensagem", "Finalizar compra", "Compartilhar arquivo privado"):
            with self.subTest(label=label):
                self.assertTrue(PlaywrightBrowserManager._is_dangerous(label))
        self.assertFalse(PlaywrightBrowserManager._is_dangerous("Search flights"))


class AccessibilityAndRequestTests(unittest.TestCase):
    def test_parses_indented_aria_snapshot_into_parented_nodes(self) -> None:
        nodes = _parse_aria_snapshot(
            'main:\n  heading "Results" [level=1]\n  button "Search"', 100
        )
        self.assertEqual([node["role"] for node in nodes], ["main", "heading", "button"])
        self.assertEqual(nodes[1]["parent_id"], "0")
        self.assertEqual(nodes[2]["parent_id"], "0")

    def test_role_selector_requires_accessible_name(self) -> None:
        with self.assertRaises(ValueError):
            LocatorTarget(role="button")
        self.assertEqual(LocatorTarget(role="button", name="Search").role, "button")

    def test_action_requires_exactly_one_target(self) -> None:
        with self.assertRaises(ValueError):
            BrowserActionRequest(action="click")
        with self.assertRaises(ValueError):
            BrowserActionRequest(
                action="click", target={"text": "Continue"}, mark_id=1
            )
        self.assertEqual(
            BrowserActionRequest(action="click", mark_id=3).mark_id,
            3,
        )

    def test_browser_api_token_minimum_length(self) -> None:
        with patch.dict(os.environ, {"BROWSER_API_TOKEN": "short"}):
            with self.assertRaises(ValueError):
                BrowserSettings.from_env()
        with patch.dict(os.environ, {"BROWSER_API_TOKEN": "a" * 32}):
            self.assertEqual(len(BrowserSettings.from_env().api_token or ""), 32)

    def test_browser_control_requires_bearer_token(self) -> None:
        token = "g" * 40
        with patch.dict(os.environ, {"BROWSER_API_TOKEN": token}):
            with TestClient(server_core.app) as client:
                self.assertEqual(client.get("/api/v1/browser/status").status_code, 401)
                response = client.get(
                    "/api/v1/browser/status",
                    headers={"Authorization": f"Bearer {token}"},
                )
                self.assertEqual(response.status_code, 200)
                self.assertFalse(response.json()["started"])
                blocked = client.post(
                    "/api/v1/browser/sessions",
                    headers={"Authorization": f"Bearer {token}"},
                    json={"initial_url": "http://127.0.0.1/"},
                )
                self.assertEqual(blocked.status_code, 403, blocked.text)
                manager = server_core.app.state.browser_manager

                async def require_approval(**_kwargs):
                    raise ApprovalRequiredError({"id": "approval-test", "summary": "Confirm booking"})

                manager.perform_action = require_approval
                approval_response = client.post(
                    "/api/v1/browser/sessions/session/actions",
                    headers={"Authorization": f"Bearer {token}"},
                    json={"action": "click", "mark_id": 1},
                )
                self.assertEqual(approval_response.status_code, 202)
                self.assertTrue(approval_response.json()["approval_required"])
                del manager.perform_action

                manager._sessions["test-session"] = SimpleNamespace(
                    page=SimpleNamespace(url="https://flights.example/results")
                )
                with self.assertRaises(ApprovalRequiredError):
                    manager._request_approval(
                        "test-session", "click", {"mark_id": 2}, "Book this flight", "ZmFrZS1pbWFnZQ=="
                    )
                queued = client.get(
                    "/api/v1/browser/approvals",
                    headers={"Authorization": f"Bearer {token}"},
                )
                approval = queued.json()["approvals"][0]
                self.assertEqual(approval["page_url"], "https://flights.example/results")
                self.assertTrue(approval["screenshot_available"])
                screenshot_path = f"/api/v1/browser/approvals/{approval['id']}/screenshot"
                self.assertEqual(client.get(screenshot_path).status_code, 401)
                image_response = client.get(
                    screenshot_path,
                    headers={"Authorization": f"Bearer {token}"},
                )
                self.assertEqual(image_response.json()["screenshot_base64"], "ZmFrZS1pbWFnZQ==")
                denied = client.post(
                    f"/api/v1/browser/approvals/{approval['id']}/decision",
                    headers={"Authorization": f"Bearer {token}"},
                    json={"approved": False},
                )
                self.assertFalse(denied.json()["executed"])
                manager._sessions.pop("test-session", None)

    def test_pending_approval_can_be_rejected_once(self) -> None:
        manager = PlaywrightBrowserManager(BrowserSettings())
        manager._sessions["session"] = SimpleNamespace(
            page=SimpleNamespace(url="https://flights.example/results")
        )
        with self.assertRaises(ApprovalRequiredError) as raised:
            manager._request_approval(
                "session", "click", {"mark_id": 4}, "Book this flight"
            )
        approval_id = raised.exception.approval["id"]
        self.assertEqual(manager.pending_approvals()[0]["summary"], "Book this flight")
        self.assertEqual(
            manager.pending_approvals()[0]["page_url"],
            "https://flights.example/results",
        )
        decision = asyncio.run(manager.resolve_approval(approval_id, approved=False))
        self.assertFalse(decision["executed"])
        self.assertEqual(manager.pending_approvals(), [])
        with self.assertRaises(BrowserEngineError):
            asyncio.run(manager.resolve_approval(approval_id, approved=True))


if __name__ == "__main__":
    unittest.main()
