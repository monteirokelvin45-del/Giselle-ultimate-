from __future__ import annotations

import asyncio
import json
import os
import stat
import tempfile
import time
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError

from server_core import (
    ScheduleRequest,
    ScheduleStore,
    TaskScheduler,
    _default_schedule_state_path,
    app,
)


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



class SchedulePersistenceTests(unittest.IsolatedAsyncioTestCase):
    """The agenda has to survive a Space restart, without turning a restart into
    a burst of backlogged runs."""

    async def asyncSetUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = os.path.join(self.tmp.name, "schedules.json")

    def build(self, **kwargs) -> tuple[RecordingOrchestrator, TaskScheduler]:
        orchestrator = RecordingOrchestrator()
        scheduler = TaskScheduler(
            orchestrator, default_model="llama", store=ScheduleStore(self.path), **kwargs
        )
        return orchestrator, scheduler

    async def test_schedules_survive_a_restart(self) -> None:
        _, first = self.build(tick_seconds=3600)
        first.start()
        created = await first.create(schedule_request(interval_seconds=900))
        first.set_status(created["schedule_id"], "paused")
        await first.close()
        self.assertTrue(os.path.exists(self.path))

        _, second = self.build(tick_seconds=3600)
        restored = second.restore()
        self.assertEqual(restored, 1)
        state = second.get(created["schedule_id"])
        self.assertEqual(state["prompt"], "resuma as noticias de maputo")
        self.assertEqual(state["interval_seconds"], 900)
        self.assertEqual(state["status"], "paused")
        self.assertEqual(state["model"], "llama")
        await second.close()

    async def test_deleting_persists_the_removal(self) -> None:
        _, first = self.build()
        created = await first.create(schedule_request())
        first.delete(created["schedule_id"])
        _, second = self.build()
        self.assertEqual(second.restore(), 0)
        await first.close()
        await second.close()

    async def test_overdue_run_is_pushed_one_interval_ahead(self) -> None:
        _, first = self.build()
        created = await first.create(schedule_request(interval_seconds=60))
        # Pretend the process was offline for an hour with six runs pending.
        record = first._schedules[created["schedule_id"]]
        record.next_run_at = time.time() - 3600
        first._persist()
        _, second = self.build(tick_seconds=0.01)
        second.start()
        state = second.get(created["schedule_id"])
        self.assertGreaterEqual(state["next_run_at"], time.time() + 55)
        await asyncio.sleep(0.05)
        self.assertEqual(second.get(created["schedule_id"])["runs"], 0)
        await first.close()
        await second.close()

    async def test_corrupt_file_starts_empty_instead_of_crashing(self) -> None:
        with open(self.path, "w", encoding="utf-8") as handle:
            handle.write("{ this is not json")
        _, scheduler = self.build()
        with self.assertLogs("giselle", level="WARNING"):
            self.assertEqual(scheduler.restore(), 0)
        await scheduler.close()

    async def test_truncated_write_leaves_the_previous_snapshot_usable(self) -> None:
        _, scheduler = self.build()
        created = await scheduler.create(schedule_request(interval_seconds=900))
        with open(self.path, encoding="utf-8") as handle:
            intact = handle.read()
        # A crash mid-write must not have touched the committed file.
        self.assertFalse(os.path.exists(self.path + ".tmp"))
        with open(self.path, "w", encoding="utf-8") as handle:
            handle.write(intact[: len(intact) // 2])
        _, reloaded = self.build()
        with self.assertLogs("giselle", level="WARNING"):
            self.assertEqual(reloaded.restore(), 0)
        # Rewriting from the live table restores a well-formed snapshot. saved_at
        # changes on every write, so only the agenda itself is compared.
        scheduler._persist()
        with open(self.path, encoding="utf-8") as handle:
            rewritten = json.load(handle)
        self.assertEqual(
            rewritten["schedules"], json.loads(intact)["schedules"]
        )
        self.assertEqual(rewritten["schedules"][0]["id"], created["schedule_id"])
        await scheduler.close()
        await reloaded.close()

    async def test_invalid_entries_are_skipped_not_fatal(self) -> None:
        junk = {
            "version": 1,
            "schedules": [
                {"id": "ok", "prompt": "prompt valido de verdade", "interval_seconds": 600},
                {"id": "short", "prompt": "abc", "interval_seconds": 600},
                {"id": "fast", "prompt": "intervalo impossivel aqui", "interval_seconds": 5},
                {"id": "notdict"},
                "garbage",
                {"id": "weird", "prompt": "estado desconhecido aqui", "interval_seconds": 600, "status": "zombie"},
            ],
        }
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path, "w", encoding="utf-8") as handle:
            json.dump(junk, handle)
        _, scheduler = self.build()
        # "short" and "fast" break the payload bounds, "notdict"/"garbage" are
        # not entries at all; "weird" survives with its status corrected.
        self.assertEqual(scheduler.restore(), 2)
        statuses = {item["schedule_id"]: item["status"] for item in scheduler.list()}
        self.assertEqual(statuses["weird"], "paused")
        self.assertNotIn("short", statuses)
        self.assertNotIn("fast", statuses)
        await scheduler.close()

    async def test_snapshot_is_not_world_readable(self) -> None:
        _, scheduler = self.build()
        await scheduler.create(schedule_request())
        mode = stat.S_IMODE(os.stat(self.path).st_mode)
        self.assertEqual(mode, 0o600)
        await scheduler.close()

    async def test_disk_failure_does_not_break_the_agenda(self) -> None:
        _, scheduler = self.build()
        with patch.object(ScheduleStore, "save", side_effect=OSError("No space left on device")):
            with self.assertLogs("giselle", level="ERROR"):
                created = await scheduler.create(schedule_request())
        self.assertEqual(created["status"], "active")
        self.assertEqual(len(scheduler.list()), 1)
        await scheduler.close()

    async def test_restored_schedules_fire_when_they_come_due(self) -> None:
        """A restore deliberately does NOT fire at once (anti-burst), so the
        schedule is waited out to its deadline instead of being trusted to run
        on boot."""
        first = TaskScheduler(RecordingOrchestrator(), default_model="llama", store=ScheduleStore(self.path))
        created = await first.create(schedule_request(interval_seconds=60))
        second_orchestrator = RecordingOrchestrator()
        second = TaskScheduler(
            second_orchestrator,
            default_model="llama",
            store=ScheduleStore(self.path),
            tick_seconds=0.01,
        )
        second.start()
        self.assertEqual(second_orchestrator.submissions, [])
        # Reach the deadline the way time would, then expect exactly one run.
        second._schedules[created["schedule_id"]].next_run_at = time.time() - 1
        for _ in range(50):
            if second_orchestrator.submissions:
                break
            await asyncio.sleep(0.01)
        self.assertEqual(len(second_orchestrator.submissions), 1)
        prompt = second_orchestrator.submissions[0].messages[0].content
        self.assertEqual(prompt, "resuma as noticias de maputo")
        await first.close()
        await second.close()


class ScheduleStatePathTests(unittest.TestCase):
    def test_env_var_wins(self) -> None:
        with patch.dict(os.environ, {"GISELLE_STATE_DIR": "/var/lib/giselle"}):
            self.assertEqual(_default_schedule_state_path(), "/var/lib/giselle/schedules.json")

    def test_blank_env_var_is_ignored(self) -> None:
        with patch.dict(os.environ, {"GISELLE_STATE_DIR": "   "}, clear=False):
            with patch("server_core.os.path.isdir", return_value=False):
                self.assertIsNone(_default_schedule_state_path())

    def test_memory_only_when_no_persistent_volume(self) -> None:
        with patch.dict(os.environ, {"GISELLE_STATE_DIR": ""}, clear=False):
            with patch("server_core.os.path.isdir", return_value=False):
                self.assertIsNone(_default_schedule_state_path())

    def test_data_volume_is_used_on_hugging_face_spaces(self) -> None:
        with patch.dict(os.environ, {"GISELLE_STATE_DIR": ""}, clear=False):
            with patch("server_core.os.path.isdir", return_value=True), patch(
                "server_core.os.access", return_value=True
            ):
                self.assertEqual(_default_schedule_state_path(), "/data/schedules.json")

    def test_unwritable_data_volume_is_skipped(self) -> None:
        with patch.dict(os.environ, {"GISELLE_STATE_DIR": ""}, clear=False):
            with patch("server_core.os.path.isdir", return_value=True), patch(
                "server_core.os.access", return_value=False
            ):
                self.assertIsNone(_default_schedule_state_path())


if __name__ == "__main__":
    unittest.main()
