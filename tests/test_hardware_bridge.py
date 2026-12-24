from __future__ import annotations

import os
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError
from fastapi.testclient import TestClient

from server_core import HardwareCommandQueue, HardwareCommandRequest, app

REQUEST_ID = "123e4567-e89b-42d3-a456-426614174000"


class HardwareCommandValidationTests(unittest.TestCase):
    def test_call_requires_human_approval_and_valid_phone_details(self) -> None:
        with self.assertRaises(ValidationError):
            HardwareCommandRequest(action="call", client_request_id=REQUEST_ID, number="+258841234567", sim="movitel")
        request = HardwareCommandRequest(
            action="call", client_request_id=REQUEST_ID, number="+258841234567", sim="movitel", human_approved=True
        )
        self.assertEqual(request.number, "+258841234567")
        self.assertTrue(request.human_approved)
        with self.assertRaises(ValidationError):
            HardwareCommandRequest(action="call", number="+258841234567", sim="movitel", human_approved=True)

    def test_rejects_invalid_number_or_sim_for_call(self) -> None:
        for values in (
            {"number": "abc", "sim": "movitel"},
            {"number": "+258841234567", "sim": "unknown"},
        ):
            with self.subTest(values=values), self.assertRaises(ValidationError):
                HardwareCommandRequest(action="call", human_approved=True, **values)

    def test_tap_requires_approval_and_bounded_coordinates(self) -> None:
        with self.assertRaises(ValidationError):
            HardwareCommandRequest(action="tap", x=40, y=50)
        with self.assertRaises(ValidationError):
            HardwareCommandRequest(action="tap", x=5000, y=50, human_approved=True)
        request = HardwareCommandRequest(action="tap", client_request_id=REQUEST_ID, x=40, y=50, human_approved=True)
        self.assertEqual((request.x, request.y), (40, 50))

    def test_speech_is_bounded_and_rejects_empty_text(self) -> None:
        with self.assertRaises(ValidationError):
            HardwareCommandRequest(action="speak", text="  ")
        with self.assertRaises(ValidationError):
            HardwareCommandRequest(action="speak", text="a" * 1001, human_approved=True)


class HardwareCommandQueueTests(unittest.IsolatedAsyncioTestCase):
    async def test_command_parameters_reach_device_claim(self) -> None:
        queue = HardwareCommandQueue(max_queue=1, lease_seconds=5)
        queue._last_node_seen = time.time()
        command = HardwareCommandRequest(
            action="call", client_request_id=REQUEST_ID, number="+258841234567", sim="movitel", human_approved=True
        )
        queued = await queue.enqueue(command)
        repeated = await queue.enqueue(command)
        self.assertEqual(repeated["command_id"], queued["command_id"])
        self.assertEqual(queue._queue.qsize(), 1)
        changed = HardwareCommandRequest(
            action="call", client_request_id=REQUEST_ID, number="+258821234567", sim="movitel", human_approved=True
        )
        with self.assertRaises(HTTPException) as conflict:
            await queue.enqueue(changed)
        self.assertEqual(conflict.exception.status_code, 409)
        claimed = await queue.claim(timeout_seconds=1)
        self.assertEqual(claimed["command_id"], queued["command_id"])
        self.assertEqual(claimed["action"], "call")
        self.assertEqual(claimed["parameters"], {"number": "+258841234567", "sim": "movitel"})


class HardwareRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.env = patch.dict(os.environ, {
            "BROWSER_API_TOKEN": "b" * 40,
            "HARDWARE_NODE_TOKEN": "h" * 40,
        })
        self.env.start()
        self.client = TestClient(app)
        self.client.__enter__()

    def tearDown(self) -> None:
        self.client.__exit__(None, None, None)
        self.env.stop()

    def test_cloud_call_requires_explicit_approval(self) -> None:
        response = self.client.post(
            "/api/v1/hardware/commands",
            headers={"Authorization": f"Bearer {'b' * 40}"},
            json={"action": "call", "number": "+258841234567", "sim": "movitel"},
        )
        self.assertEqual(response.status_code, 422)

    def test_hardware_status_reports_authenticated_node_heartbeat(self) -> None:
        headers = {"Authorization": f"Bearer {'b' * 40}"}
        before = self.client.get("/api/v1/hardware/status", headers=headers)
        self.assertEqual(before.status_code, 200)
        self.assertFalse(before.json()["online"])
        poll = self.client.get(
            "/api/v1/hardware/commands/next?timeout_seconds=1",
            headers={"Authorization": f"Bearer {'h' * 40}"},
        )
        self.assertEqual(poll.status_code, 204)
        after = self.client.get("/api/v1/hardware/status", headers=headers)
        self.assertTrue(after.json()["online"])

    def test_sensitive_commands_are_not_queued_for_an_offline_node(self) -> None:
        response = self.client.post(
            "/api/v1/hardware/commands",
            headers={"Authorization": f"Bearer {'b' * 40}"},
            json={"action": "tap", "client_request_id": REQUEST_ID, "x": 10, "y": 20, "human_approved": True},
        )
        self.assertEqual(response.status_code, 503)
        self.assertIn("not queued", response.json()["detail"])

    def test_approved_hardware_command_round_trips(self) -> None:
        heartbeat = self.client.get(
            "/api/v1/hardware/commands/next?timeout_seconds=1",
            headers={"Authorization": f"Bearer {'h' * 40}"},
        )
        self.assertEqual(heartbeat.status_code, 204)
        response = self.client.post(
            "/api/v1/hardware/commands",
            headers={"Authorization": f"Bearer {'b' * 40}"},
            json={"action": "tap", "client_request_id": REQUEST_ID, "x": 130, "y": 420, "human_approved": True},
        )
        self.assertEqual(response.status_code, 202)
        command_id = response.json()["command_id"]
        retry = self.client.post(
            "/api/v1/hardware/commands",
            headers={"Authorization": f"Bearer {'b' * 40}"},
            json={"action": "tap", "client_request_id": REQUEST_ID, "x": 130, "y": 420, "human_approved": True},
        )
        self.assertEqual(retry.status_code, 202)
        self.assertEqual(retry.json()["command_id"], command_id)
        claimed = self.client.get(
            "/api/v1/hardware/commands/next?timeout_seconds=1",
            headers={"Authorization": f"Bearer {'h' * 40}"},
        )
        self.assertEqual(claimed.status_code, 200)
        self.assertEqual(claimed.json()["parameters"], {"x": 130, "y": 420})
        completed = self.client.post(
            f"/api/v1/hardware/commands/{command_id}/result",
            headers={"Authorization": f"Bearer {'h' * 40}"},
            json={"success": True, "detail": "tap submitted; device action not independently verified"},
        )
        self.assertEqual(completed.status_code, 200)


if __name__ == "__main__":
    unittest.main()
