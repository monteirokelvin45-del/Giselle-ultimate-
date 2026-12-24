from __future__ import annotations

import asyncio
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from server_core import (
    ChatCompletionRequest,
    HardwareCommandQueue,
    HardwareCommandRequest,
    HardwareCommandResult,
    Settings,
    TaskOrchestrator,
    require_hardware_node,
)


class FakeChatService:
    async def complete(self, request: ChatCompletionRequest) -> dict[str, object]:
        await asyncio.sleep(0)
        return {"model": request.model, "choices": [{"message": {"content": "done"}}]}


class ServerCoreTests(unittest.IsolatedAsyncioTestCase):
    def request(self) -> ChatCompletionRequest:
        return ChatCompletionRequest(
            model="llama", messages=[{"role": "user", "content": "hello"}]
        )

    async def test_task_orchestrator_runs_and_reports_bounded_task(self) -> None:
        orchestrator = TaskOrchestrator(FakeChatService(), max_queue=1, history_limit=2)
        orchestrator.start(worker_count=1)
        try:
            submitted = await orchestrator.submit(self.request())
            self.assertEqual(submitted["status"], "queued")
            for _ in range(20):
                result = orchestrator.get(submitted["task_id"])
                if result["status"] == "completed":
                    break
                await asyncio.sleep(0.005)
            self.assertEqual(result["status"], "completed")
            self.assertEqual(result["result"]["model"], "llama")
        finally:
            await orchestrator.close()

    async def test_hardware_queue_claims_completes_and_reports(self) -> None:
        queue = HardwareCommandQueue(max_queue=1, lease_seconds=1)
        queued = await queue.enqueue(HardwareCommandRequest(action="status"))
        self.assertEqual(queued["status"], "queued")
        claimed = await queue.claim(timeout_seconds=1)
        self.assertEqual(claimed["command_id"], queued["command_id"])
        self.assertEqual(claimed["status"], "running")
        completed = await queue.complete(
            queued["command_id"], HardwareCommandResult(success=True, detail="ready")
        )
        self.assertEqual(completed["status"], "completed")
        self.assertEqual(completed["result"], "ready")
        self.assertEqual((await queue.get(queued["command_id"]))["status"], "completed")

    async def test_hardware_queue_requeues_expired_lease(self) -> None:
        queue = HardwareCommandQueue(max_queue=1, lease_seconds=1)
        queued = await queue.enqueue(HardwareCommandRequest(action="wake_lock"))
        await queue.claim(timeout_seconds=1)
        queue._records[queued["command_id"]].lease_until = 0
        reclaimed = await queue.claim(timeout_seconds=1)
        self.assertEqual(reclaimed["command_id"], queued["command_id"])
        self.assertEqual(reclaimed["status"], "running")

    async def test_call_side_effects_are_not_requeued_after_an_expired_lease(self) -> None:
        queue = HardwareCommandQueue(max_queue=1, lease_seconds=1)
        queue._last_node_seen = time.time()
        command = HardwareCommandRequest(
            action="call", client_request_id="123e4567-e89b-42d3-a456-426614174000", number="+258841234567", sim="movitel", human_approved=True
        )
        queued = await queue.enqueue(command)
        await queue.claim(timeout_seconds=1)
        queue._records[queued["command_id"]].lease_until = 0
        observed = await queue.get(queued["command_id"])
        self.assertEqual(observed["status"], "expired")
        self.assertIn("outcome unknown", observed["result"])
        self.assertEqual(queue._queue.qsize(), 0)

    async def test_hardware_node_token_is_required_and_constant_time_checked(self) -> None:
        token = "x" * 40
        with patch.dict("os.environ", {"HARDWARE_NODE_TOKEN": token}):
            require_hardware_node(f"Bearer {token}")
            with self.assertRaises(HTTPException) as missing:
                require_hardware_node(None)
            self.assertEqual(missing.exception.status_code, 401)
        with patch.dict("os.environ", {"HARDWARE_NODE_TOKEN": "short"}):
            with self.assertRaises(HTTPException) as disabled:
                require_hardware_node("Bearer short")
            self.assertEqual(disabled.exception.status_code, 503)

    async def test_settings_default_to_keyless_pollinations_models(self) -> None:
        with patch.dict("os.environ", {}, clear=True):
            settings = Settings.from_env()
        self.assertEqual(settings.pollinations_base_url, "https://text.pollinations.ai/openai")
        self.assertEqual(settings.allowed_models, ("qwen-coder", "llama"))


if __name__ == "__main__":
    unittest.main()
