from __future__ import annotations

import time
import unittest
from types import SimpleNamespace

from browser_engine import (
    ApprovalRequiredError,
    BrowserEngineError,
    BrowserSettings,
    PlaywrightBrowserManager,
)

SUMMARY = "Book this flight"


def manager_with_session(session_id: str = "session") -> PlaywrightBrowserManager:
    manager = PlaywrightBrowserManager(BrowserSettings())
    manager._sessions[session_id] = SimpleNamespace(
        page=SimpleNamespace(url="https://flights.example/results")
    )
    return manager


class ApprovalLifecycleTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.manager = manager_with_session()

    def request(self, **kwargs) -> str:
        holder: dict = {}
        try:
            self.manager._request_approval("session", kwargs.get("action", "click"), kwargs.get("payload", {"mark_id": 4}), kwargs.get("summary", SUMMARY), kwargs.get("screenshot"))
        except ApprovalRequiredError as exc:
            holder["id"] = exc.approval["id"]
        return holder["id"]

    # --- expiry -----------------------------------------------------------

    def test_expired_approval_is_purged_from_the_table(self) -> None:
        approval_id = self.request()
        # White-box: rewind the deadline instead of sleeping five minutes.
        self.manager._pending_approvals[approval_id].expires_at = time.time() - 1
        self.assertEqual(self.manager.pending_approvals(), [])
        self.assertNotIn(approval_id, self.manager._pending_approvals)

    async def test_expired_approval_is_not_executed(self) -> None:
        approval_id = self.request()
        executed = []
        self.manager.perform_action = lambda *a, **k: executed.append(k)  # type: ignore[assignment]
        self.manager._pending_approvals[approval_id].expires_at = time.time() - 1
        with self.assertRaises(BrowserEngineError) as ctx:
            await self.manager.resolve_approval(approval_id, True)
        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(executed, [])

    def test_deadline_is_five_minutes(self) -> None:
        approval_id = self.request()
        item = self.manager._pending_approvals[approval_id]
        self.assertAlmostEqual(item.expires_at - item.created_at, 300, delta=1)

    # --- session coupling -------------------------------------------------

    def test_closing_the_session_invalidates_its_approval(self) -> None:
        approval_id = self.request()
        self.manager._sessions.pop("session")
        self.assertEqual(self.manager.pending_approvals(), [])
        self.assertNotIn(approval_id, self.manager._pending_approvals)

    def test_closing_one_session_leaves_other_sessions_untouched(self) -> None:
        self.manager._sessions["other"] = SimpleNamespace(
            page=SimpleNamespace(url="https://other.example/checkout")
        )
        mine = self.request()
        try:
            self.manager._request_approval("other", "click", {"mark_id": 9}, "Other booking")
        except ApprovalRequiredError as exc:
            theirs = exc.approval["id"]
        self.manager._sessions.pop("session")
        remaining = [item["id"] for item in self.manager.pending_approvals()]
        self.assertNotIn(mine, remaining)
        self.assertIn(theirs, remaining)

    # --- single use -------------------------------------------------------

    async def test_approved_action_executes_once_and_cannot_be_replayed(self) -> None:
        approval_id = self.request()
        calls: list[dict] = []

        async def fake_perform(session_id, **kwargs):
            calls.append({"session_id": session_id, **kwargs})
            return {"ok": True}

        self.manager.perform_action = fake_perform  # type: ignore[assignment]
        first = await self.manager.resolve_approval(approval_id, True)
        self.assertTrue(first["executed"])
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0]["_approved"])
        self.assertEqual(calls[0]["session_id"], "session")
        self.assertEqual(calls[0]["mark_id"], 4)
        with self.assertRaises(BrowserEngineError) as ctx:
            await self.manager.resolve_approval(approval_id, True)
        self.assertEqual(ctx.exception.status_code, 404)
        self.assertEqual(len(calls), 1)

    async def test_declined_approval_is_consumed_too(self) -> None:
        approval_id = self.request()
        calls: list[dict] = []
        self.manager.perform_action = lambda *a, **k: calls.append(k)  # type: ignore[assignment]
        result = await self.manager.resolve_approval(approval_id, False)
        self.assertEqual(result, {"approval_id": approval_id, "approved": False, "executed": False})
        self.assertEqual(calls, [])
        self.assertEqual(self.manager.pending_approvals(), [])
        with self.assertRaises(BrowserEngineError):
            await self.manager.resolve_approval(approval_id, False)

    # --- click_relative branch (previously uncovered) ---------------------

    async def test_click_relative_approval_resolves_through_click_relative(self) -> None:
        try:
            self.manager._request_approval(
                "session", "click_relative", {"x": 120, "y": 640}, "Tap the pay button"
            )
        except ApprovalRequiredError as exc:
            approval_id = exc.approval["id"]
        seen: list[tuple] = []

        async def fake_click_relative(session_id, x, y, **kwargs):
            seen.append((session_id, x, y, kwargs))
            return {"clicked": True}

        async def unexpected_perform(*args, **kwargs):  # must never run
            raise AssertionError("click_relative must not use perform_action")

        self.manager.click_relative = fake_click_relative  # type: ignore[assignment]
        self.manager.perform_action = unexpected_perform  # type: ignore[assignment]
        result = await self.manager.resolve_approval(approval_id, True)
        self.assertTrue(result["executed"])
        self.assertEqual(len(seen), 1)
        self.assertEqual(seen[0][0], "session")
        self.assertEqual(seen[0][1], 120)
        self.assertEqual(seen[0][2], 640)
        self.assertTrue(seen[0][3]["_approved"])

    async def test_declining_click_relative_does_not_tap(self) -> None:
        try:
            self.manager._request_approval("session", "click_relative", {"x": 1, "y": 2}, "Tap")
        except ApprovalRequiredError as exc:
            approval_id = exc.approval["id"]

        async def fake_click_relative(*args, **kwargs):
            raise AssertionError("a declined approval must not tap")

        self.manager.click_relative = fake_click_relative  # type: ignore[assignment]
        result = await self.manager.resolve_approval(approval_id, False)
        self.assertFalse(result["executed"])

    # --- bounds and fields ------------------------------------------------

    def test_pending_approvals_table_is_bounded(self) -> None:
        for index in range(110):
            try:
                self.manager._request_approval("session", "click", {"mark_id": index}, f"Action {index}")
            except ApprovalRequiredError:
                pass
        self.assertLessEqual(len(self.manager._pending_approvals), 100)
        self.assertEqual(len(self.manager.pending_approvals()), len(self.manager._pending_approvals))

    def test_summary_is_trimmed_and_falls_back_when_blank(self) -> None:
        long_id = self.request(summary="  " + "x" * 400 + "  ")
        self.assertEqual(len(self.manager._pending_approvals[long_id].summary), 300)
        blank_id = self.request(summary="   ")
        self.assertEqual(
            self.manager._pending_approvals[blank_id].summary,
            "Potentially consequential browser action",
        )

    def available_flag(self, approval_id: str) -> bool:
        # pending_approvals() returns insertion order, so look the id up.
        listed = {item["id"]: item for item in self.manager.pending_approvals()}
        return listed[approval_id]["screenshot_available"]

    def test_screenshot_flag_and_missing_screenshot(self) -> None:
        without = self.request()
        self.assertFalse(self.available_flag(without))
        with self.assertRaises(BrowserEngineError) as ctx:
            self.manager.approval_screenshot(without)
        self.assertEqual(ctx.exception.status_code, 404)
        with_shot = self.request(screenshot="ZmFrZQ==")
        self.assertTrue(self.available_flag(with_shot))
        self.assertEqual(self.manager.approval_screenshot(with_shot)["screenshot_base64"], "ZmFrZQ==")

    def test_recorded_page_url_is_captured_at_request_time(self) -> None:
        approval_id = self.request()
        listed = {item["id"]: item for item in self.manager.pending_approvals()}
        self.assertEqual(listed[approval_id]["page_url"], "https://flights.example/results")
        # The approval keeps the URL it was raised on, not the session's later one.
        self.manager._sessions["session"].page.url = "https://evil.example/other"
        self.assertEqual(listed[approval_id]["page_url"], "https://flights.example/results")


if __name__ == "__main__":
    unittest.main()
