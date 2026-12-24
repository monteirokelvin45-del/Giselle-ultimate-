from __future__ import annotations

import asyncio
import os
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from server_core import ScheduleRequest, TaskScheduler, app


class RecordingOrchestrator:
    """Stands in for TaskOrchestrator so no HTTP call is ever attempted."""

    def __init__(self, *, reject: bool = False) -> None:
        self.submissions: list[object] = []
        self.reject = reject

    async def submit(self, request) -> dict[str, object]:
        self.submissions.append(request)
        if self.reject:
            raise HTTPException(status_code=429, detail="Task queue is full; retry later")
        return {"task_id": f"task-{len(self.submissions)}", "status": "queued"}


def schedule_request(**overrides) -> ScheduleRequest:
    values = {"prompt": "resuma as noticias de maputo", "interval_seconds": 60}
    values.update(overrides)
    return ScheduleRequest(**values)


class ScheduleValidationTests(unittest.TestCase):
    def test_interval_is_bounded_to_a_minute_and_a_day(self) -> None:
        for seconds in (59, 86_401):
            with self.subTest(seconds=seconds), self.assertRaises(ValidationError):
                schedule_request(interval_seconds=seconds)

    def test_rejects_short_or_blank_prompt(self) -> None:
        for prompt in ("abc", "     ", ""):
            with self.subTest(prompt=prompt), self.assertRaises(ValidationError):
                schedule_request(prompt=prompt)

    def test_trims_prompt_and_rejects_unknown_fields(self) -> None:
        self.assertEqual(schedule_request(prompt="  ver preços  ").prompt, "ver preços")
        with self.assertRaises(ValidationError):
            ScheduleRequest(prompt="um prompt valido", url="https://evil")

    def test_empty_model_is_allowed_so_the_default_applies(self) -> None:
        self.assertEqual(schedule_request(model="").model, "")


class SchedulerLogicTests(unittest.IsolatedAsyncioTestCase):
    async def test_due_schedule_fires_and_uses_the_default_model(self) -> None:
        orchestrator = RecordingOrchestrator()
        scheduler = TaskScheduler(orchestrator, default_model="llama", tick_seconds=0.01)
        scheduler.start()
        try:
            created = await scheduler.create(schedule_request())
            for _ in range(50):
                if orchestrator.submissions:
                    break
                await asyncio.sleep(0.01)
            self.assertEqual(len(orchestrator.submissions), 1)
            submitted = orchestrator.submissions[0]
            self.assertEqual(submitted.model, "llama")
            self.assertEqual(submitted.messages[0].content, "resuma as noticias de maputo")
            state = scheduler.get(created["schedule_id"])
            self.assertEqual(state["last_status"], "queued")
            self.assertEqual(state["runs"], 1)
        finally:
            await scheduler.close()

    async def test_paused_schedule_does_not_fire(self) -> None:
        orchestrator = RecordingOrchestrator()
        scheduler = TaskScheduler(orchestrator, default_model="llama", tick_seconds=0.01)
        scheduler.start()
        try:
            created = await scheduler.create(schedule_request())
            scheduler.set_status(created["schedule_id"], "paused")
            await asyncio.sleep(0.08)
            self.assertEqual(orchestrator.submissions, [])
            self.assertEqual(scheduler.get(created["schedule_id"])["status"], "paused")
        finally:
            await scheduler.close()

    async def test_resume_does_not_release_a_burst_of_missed_runs(self) -> None:
        orchestrator = RecordingOrchestrator()
        scheduler = TaskScheduler(orchestrator, default_model="llama")
        created = await scheduler.create(schedule_request(interval_seconds=900))
        scheduler.set_status(created["schedule_id"], "paused")
        resumed = scheduler.set_status(created["schedule_id"], "active")
        # next run must land a full interval ahead, not in the past.
        self.assertGreater(resumed["next_run_at"], time.time() + 800)

    async def test_rejected_submission_backs_off_exponentially_and_caps(self) -> None:
        orchestrator = RecordingOrchestrator(reject=True)
        scheduler = TaskScheduler(
            orchestrator, default_model="llama", tick_seconds=0.01, max_backoff_seconds=300
        )
        created = await scheduler.create(schedule_request(interval_seconds=60))
        record = scheduler._schedules[created["schedule_id"]]

        delays: list[float] = []
        for _ in range(4):
            before = record.last_run_at or 0.0
            await scheduler._fire(record)
            delays.append(record.next_run_at - record.last_run_at)
            self.assertGreater(record.last_run_at, before - 1)

        self.assertEqual(delays[0], 120)   # 60 * 2
        self.assertEqual(delays[1], 240)   # 60 * 4
        self.assertEqual(delays[2], 300)   # capped
        self.assertEqual(delays[3], 300)
        state = scheduler.get(created["schedule_id"])
        self.assertEqual((state["runs"], state["failures"]), (4, 4))
        self.assertEqual(state["last_status"], "rejected")
        await scheduler.close()

    async def test_success_resets_the_backoff(self) -> None:
        orchestrator = RecordingOrchestrator(reject=True)
        scheduler = TaskScheduler(orchestrator, default_model="llama", max_backoff_seconds=300)
        created = await scheduler.create(schedule_request(interval_seconds=60))
        record = scheduler._schedules[created["schedule_id"]]
        await scheduler._fire(record)
        self.assertEqual(record.consecutive_failures, 1)
        orchestrator.reject = False
        await scheduler._fire(record)
        self.assertEqual(record.consecutive_failures, 0)
        self.assertEqual(record.next_run_at - record.last_run_at, 60)
        await scheduler.close()

    async def test_schedule_count_is_capped(self) -> None:
        scheduler = TaskScheduler(RecordingOrchestrator(), default_model="llama")
        for _ in range(scheduler.MAX_SCHEDULES):
            await scheduler.create(schedule_request())
        with self.assertRaises(HTTPException) as ctx:
            await scheduler.create(schedule_request())
        self.assertEqual(ctx.exception.status_code, 429)
        await scheduler.close()

    async def test_delete_removes_and_late_calls_fail_closed(self) -> None:
        scheduler = TaskScheduler(RecordingOrchestrator(), default_model="llama")
        created = await scheduler.create(schedule_request())
        self.assertEqual(len(scheduler.list()), 1)
        scheduler.delete(created["schedule_id"])
        self.assertEqual(scheduler.list(), [])
        for call in (
            lambda: scheduler.get(created["schedule_id"]),
            lambda: scheduler.set_status(created["schedule_id"], "active"),
            lambda: scheduler.delete(created["schedule_id"]),
        ):
            with self.subTest(call=call), self.assertRaises(HTTPException) as ctx:
                call()
            self.assertEqual(ctx.exception.status_code, 404)
        await scheduler.close()

    async def test_closed_scheduler_refuses_new_schedules(self) -> None:
        scheduler = TaskScheduler(RecordingOrchestrator(), default_model="llama")
        await scheduler.close()
        with self.assertRaises(HTTPException) as ctx:
            await scheduler.create(schedule_request())
        self.assertEqual(ctx.exception.status_code, 503)


class SchedulerRouteTests(unittest.TestCase):
    """Routes are exercised against a stand-in scheduler: the real one would
    reach the keyless gateway, which tests must not depend on."""

    def setUp(self) -> None:
        self.env = patch.dict(os.environ, {"BROWSER_API_TOKEN": "b" * 40})
        self.env.start()
        self.orchestrator = RecordingOrchestrator()
        self.scheduler = TaskScheduler(self.orchestrator, default_model="llama", tick_seconds=3600)
        # Entering the client runs the lifespan, which is what populates
        # app.state for the authentication dependency.
        self.client = TestClient(app)
        self.client.__enter__()
        self.headers = {"Authorization": "Bearer " + "b" * 40}

    def tearDown(self) -> None:
        self.client.__exit__(None, None, None)
        self.env.stop()

    def test_routes_require_authentication(self) -> None:
        # GET/DELETE take no body; passing json= to them raises TypeError.
        cases = (
            ("get", "/api/v1/schedules", {}),
            ("post", "/api/v1/schedules", {"json": {"prompt": "um prompt valido"}}),
            ("delete", "/api/v1/schedules/abc", {}),
        )
        for method, path, extra in cases:
            with self.subTest(method=method, path=path):
                response = getattr(self.client, method)(path, headers={}, **extra)
                self.assertEqual(response.status_code, 401)

    def test_create_list_pause_run_now_and_delete_round_trip(self) -> None:
        app.state.task_scheduler = self.scheduler
        created = self.client.post(
            "/api/v1/schedules",
            json={"prompt": "verificar disponibilidade de passagem", "interval_seconds": 3600},
            headers=self.headers,
        )
        self.assertEqual(created.status_code, 201, created.text)
        body = created.json()
        self.assertEqual(body["model"], "llama")
        self.assertEqual(body["status"], "active")

        listed = self.client.get("/api/v1/schedules", headers=self.headers).json()["schedules"]
        self.assertEqual([item["schedule_id"] for item in listed], [body["schedule_id"]])

        paused = self.client.post(f"/api/v1/schedules/{body['schedule_id']}/pause", headers=self.headers)
        self.assertEqual(paused.json()["status"], "paused")

        ran = self.client.post(f"/api/v1/schedules/{body['schedule_id']}/run-now", headers=self.headers)
        self.assertEqual(ran.json()["runs"], 1)
        self.assertEqual(len(self.orchestrator.submissions), 1)

        status = self.client.get(f"/api/v1/schedules/{body['schedule_id']}", headers=self.headers).json()
        self.assertEqual(status["last_task_id"], "task-1")

        deleted = self.client.delete(f"/api/v1/schedules/{body['schedule_id']}", headers=self.headers)
        self.assertEqual(deleted.json()["status"], "cancelled")
        self.assertEqual(
            self.client.get(f"/api/v1/schedules/{body['schedule_id']}", headers=self.headers).status_code,
            404,
        )

    def test_invalid_interval_is_rejected_before_touching_the_scheduler(self) -> None:
        app.state.task_scheduler = self.scheduler
        response = self.client.post(
            "/api/v1/schedules",
            json={"prompt": "um prompt valido", "interval_seconds": 5},
            headers=self.headers,
        )
        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.orchestrator.submissions, [])


if __name__ == "__main__":
    unittest.main()
