from __future__ import annotations

import asyncio
import json
import os
import time
import unittest
from unittest.mock import patch
from urllib.parse import quote

from fastapi.testclient import TestClient

from browser_api import AgentGoalRequest, AgentScrapeRequest, PurchaseWorkflowRequest
from browser_engine import AgentBrowserWorker, ApprovalRequiredError, BrowserEngineError, PlaywrightBrowserManager
from server_core import app


class FakePage:
    def __init__(self, data: dict[str, object]) -> None:
        self.data = data
        self.url = str(data.get("url", ""))

    def is_closed(self) -> bool:
        return False

    async def evaluate(self, script: str) -> dict[str, object]:
        return self.data


class FakeLocator:
    def __init__(self, sensitive: bool) -> None:
        self.sensitive = sensitive

    async def evaluate(self, script: str) -> bool:
        return self.sensitive


class FakeBrowserManager:
    def __init__(self) -> None:
        self.visited: list[str] = []
        self.actions: list[dict[str, object]] = []
        self._approval_id = "approval-123"

    async def create_session(self, initial_url: str | None = None) -> dict[str, object]:
        if initial_url:
            self.visited.append(initial_url)
        return {"session_id": "session-1"}

    async def navigate(self, session_id: str, url: str) -> dict[str, object]:
        self.visited.append(url)
        return {"ok": True, "url": url}

    async def snapshot(self, session_id: str, include_screenshot: bool = False) -> dict[str, object]:
        return {
            "url": "https://store.example/search",
            "title": "Search",
            "accessibility_tree": {"nodes": [{"role": "button", "name": "Search"}]},
            "set_of_marks": [],
        }

    async def scrape_products(self, session_id: str, query: str, limit: int) -> dict[str, object]:
        return {
            "title": "Search results",
            "products": [{"title": f"{query} product", "url": "https://store.example/product", "price": "10", "currency": "USD"}][:limit],
        }

    async def perform_action(self, session_id: str, **kwargs: object) -> dict[str, object]:
        self.actions.append(kwargs)
        if kwargs.get("_require_approval"):
            raise ApprovalRequiredError({
                "id": self._approval_id,
                "session_id": session_id,
                "summary": "Place order",
                "action": str(kwargs["action"]),
                "page_url": "https://store.example/checkout",
                "created_at": time.time(),
                "expires_at": time.time() + 60,
                "screenshot_available": False,
            })
        return {"ok": True}

    async def resolve_approval(self, approval_id: str, approved: bool) -> dict[str, object]:
        if approval_id != self._approval_id:
            raise BrowserEngineError("Approval not found", 404)
        return {"approval_id": approval_id, "approved": approved, "executed": approved}


class FakePlanner:
    def __init__(self, plans: list[dict[str, object]]) -> None:
        self.plans = list(plans)

    async def create_completion(self, payload: dict[str, object]) -> dict[str, object]:
        plan = self.plans.pop(0)
        return {"choices": [{"message": {"content": json.dumps(plan)}}]}


async def wait_for_status(worker: AgentBrowserWorker, task_id: str, expected: str) -> dict[str, object]:
    for _ in range(100):
        result = await worker.get(task_id)
        if result["status"] == expected:
            return result
        await asyncio.sleep(0.005)
    raise AssertionError(f"task did not reach status {expected}")


class AgentBrowserWorkerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        self.manager = FakeBrowserManager()
        self.worker = AgentBrowserWorker(self.manager)
        self.worker.start()

    async def asyncTearDown(self) -> None:
        await self.worker.close()

    async def test_scrape_runs_across_multiple_stores_with_encoded_query(self) -> None:
        queued = await self.worker.submit_scrape(
            "blue shoes",
            [
                {"name": "Store A", "search_url": "https://store-a.example/search?q={query}"},
                {"name": "Store B", "search_url": "https://store-b.example/find"},
            ],
            max_results=3,
        )
        result = await wait_for_status(self.worker, queued["task_id"], "completed")
        self.assertEqual(len(result["result"]["stores"]), 2)
        self.assertEqual(self.manager.visited[0], f"https://store-a.example/search?q={quote('blue shoes', safe='')}")
        self.assertEqual(self.manager.visited[1], "https://store-b.example/find")

    async def test_purchase_pauses_for_approval_then_resumes(self) -> None:
        queued = await self.worker.submit_purchase(
            "https://store.example/product",
            [{"action": "click", "target": {"role": "button", "name": "Place order"}}],
        )
        waiting = await wait_for_status(self.worker, queued["task_id"], "waiting_approval")
        approval_id = waiting["approval"]["id"]
        decision = await self.worker.decide_approval_by_id(approval_id, True)
        self.assertTrue(decision["executed"])
        with self.assertRaises(BrowserEngineError):
            await self.worker.decide_approval_by_id(approval_id, True)
        completed = await wait_for_status(self.worker, queued["task_id"], "completed")
        self.assertEqual(completed["result"]["steps_completed"], 1)
        self.assertTrue(self.manager.actions[0]["_require_approval"])

    async def test_declining_purchase_approval_stops_remaining_steps(self) -> None:
        queued = await self.worker.submit_purchase(
            "https://store.example/product",
            [
                {"action": "click", "target": {"role": "button", "name": "Buy now"}},
                {"action": "click", "target": {"role": "button", "name": "Confirm"}},
            ],
        )
        waiting = await wait_for_status(self.worker, queued["task_id"], "waiting_approval")
        await self.worker.decide_approval(queued["task_id"], waiting["approval"]["id"], False)
        cancelled = await wait_for_status(self.worker, queued["task_id"], "cancelled")
        self.assertEqual(len(self.manager.actions), 1)
        self.assertIn("declined", cancelled["error"])

    async def test_goal_agent_uses_bounded_semantic_actions(self) -> None:
        manager = FakeBrowserManager()
        planner = FakePlanner([
            {"action": "click", "target": {"role": "button", "name": "Search"}},
            {"action": "done", "summary": "Found the listing"},
        ])
        worker = AgentBrowserWorker(manager, planner=planner)
        worker.start()
        try:
            queued = await worker.submit_goal("Find an item", "https://store.example/search")
            result = await wait_for_status(worker, queued["task_id"], "completed")
            self.assertEqual(result["result"]["summary"], "Found the listing")
            self.assertEqual(len(manager.actions), 1)
            self.assertFalse(manager.actions[0]["_require_approval"])
        finally:
            await worker.close()

    async def test_goal_purchase_mode_waits_for_approval_and_never_claims_order(self) -> None:
        manager = FakeBrowserManager()
        planner = FakePlanner([
            {"action": "click", "target": {"role": "button", "name": "Place order"}},
            {"action": "done", "summary": "Workflow ended"},
        ])
        worker = AgentBrowserWorker(manager, planner=planner)
        worker.start()
        try:
            queued = await worker.submit_goal(
                "Buy this item", "https://store.example/item", purchase_mode=True
            )
            waiting = await wait_for_status(worker, queued["task_id"], "waiting_approval")
            await worker.decide_approval_by_id(waiting["approval"]["id"], True)
            completed = await wait_for_status(worker, queued["task_id"], "completed")
            self.assertEqual(completed["result"]["transaction_status"], "not_verified")
            self.assertTrue(manager.actions[0]["_require_approval"])
        finally:
            await worker.close()

    async def test_scrape_rejects_local_destinations(self) -> None:
        with self.assertRaises(BrowserEngineError):
            await self.worker.submit_scrape(
                "laptop", [{"name": "Local", "search_url": "http://127.0.0.1/search?q={query}"}]
            )

    async def test_agent_browser_endpoints_are_registered_and_bounded(self) -> None:
        paths = app.openapi()["paths"]
        self.assertIn("/api/v1/agent-browser/goals", paths)
        self.assertIn("/api/v1/agent-browser/scrapes", paths)
        self.assertIn("/api/v1/agent-browser/purchases", paths)
        self.assertIn("/api/v1/agent-browser/tasks/{task_id}", paths)
        self.assertIn("/api/v1/agent-browser/tasks/{task_id}/approvals/{approval_id}", paths)
        request = AgentScrapeRequest(
            query="headphones",
            stores=[{"name": "Shop", "search_url": "https://shop.example/search?q={query}"}],
        )
        self.assertEqual(request.max_results_per_store, 5)
        goal = AgentGoalRequest(goal="find price and stock", initial_url="https://shop.example/search")
        self.assertFalse(goal.purchase_mode)
        workflow = PurchaseWorkflowRequest(
            initial_url="https://shop.example/item",
            steps=[{"action": "click", "target": {"role": "button", "name": "Buy now"}}],
        )
        self.assertEqual(workflow.steps[0].action, "click")
        with patch.dict(os.environ, {"BROWSER_API_TOKEN": "b" * 40}):
            with TestClient(app) as client:
                response = client.post(
                    "/api/v1/agent-browser/scrapes",
                    json={"query": "headphones", "stores": [{"name": "Shop", "search_url": "https://shop.example/search?q={query}"}]},
                )
                self.assertEqual(response.status_code, 401)
                self.assertEqual(client.get("/api/v1/agent-browser/tasks/not-a-task").status_code, 401)

    async def test_product_scraper_filters_and_bounds_normalized_items(self) -> None:
        manager = PlaywrightBrowserManager()
        manager._sessions["session"] = type("Session", (), {
            "lock": asyncio.Lock(),
            "last_used_at": time.monotonic(),
            "page": FakePage({
                "url": "https://shop.example/search",
                "title": "Headphone results",
                "products": [
                    {"title": "Wireless headphones", "url": "https://shop.example/a", "price": "25", "currency": "USD"},
                    {"title": "Garden chair", "url": "https://shop.example/b", "price": "40", "currency": "USD"},
                ],
            }),
        })()
        result = await manager.scrape_products("session", "headphones", limit=1)
        self.assertEqual(len(result["products"]), 1)
        self.assertEqual(result["products"][0]["title"], "Wireless headphones")

    async def test_payment_field_classifier_defaults_to_block_on_unknown(self) -> None:
        manager = PlaywrightBrowserManager()
        self.assertTrue(await manager._is_payment_credential_field(FakeLocator(True)))
        self.assertFalse(await manager._is_payment_credential_field(FakeLocator(False)))


if __name__ == "__main__":

    unittest.main()
