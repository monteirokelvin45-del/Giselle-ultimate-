"""Giselle's asynchronous, keyless AI gateway and HTTP API.

The public interface is OpenAI-compatible for chat completions. Provider
transport, application policy, and HTTP routing are kept in separate layers so
that another provider can be added without coupling it to the API handlers.
"""

from __future__ import annotations

import asyncio
import json
import logging
import hmac
import os
import re
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any, AsyncIterator, Literal, Protocol, cast
from urllib.parse import urlsplit

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from browser_api import agent_router, browser_exception_handler, require_browser_token, router as browser_router
from browser_engine import AgentBrowserWorker, BrowserEngineError, BrowserSettings, PlaywrightBrowserManager


logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("giselle")


@dataclass(frozen=True, slots=True)
class Settings:
    """Validated runtime configuration, sourced from environment variables."""

    pollinations_base_url: str = "https://text.pollinations.ai/openai"
    allowed_models: tuple[str, ...] = ("qwen-coder", "llama")
    timeout_seconds: float = 120.0
    max_retries: int = 2
    max_concurrency: int = 8

    @classmethod
    def from_env(cls) -> "Settings":
        base_url = os.getenv(
            "POLLINATIONS_BASE_URL", "https://text.pollinations.ai/openai"
        ).strip().rstrip("/")
        parsed = urlsplit(base_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("POLLINATIONS_BASE_URL must be an absolute HTTP(S) URL")

        models = _csv_env("POLLINATIONS_ALLOWED_MODELS", "qwen-coder,llama")
        if not models:
            raise ValueError("POLLINATIONS_ALLOWED_MODELS must contain at least one model")

        timeout = _bounded_float("POLLINATIONS_TIMEOUT_SECONDS", 120.0, 1.0, 600.0)
        retries = _bounded_int("POLLINATIONS_MAX_RETRIES", 2, 0, 5)
        concurrency = _bounded_int("POLLINATIONS_MAX_CONCURRENCY", 8, 1, 64)
        return cls(
            pollinations_base_url=base_url,
            allowed_models=models,
            timeout_seconds=timeout,
            max_retries=retries,
            max_concurrency=concurrency,
        )


def _csv_env(name: str, default: str) -> tuple[str, ...]:
    return tuple(part.strip() for part in os.getenv(name, default).split(",") if part.strip())


def _bounded_int(name: str, default: int, minimum: int, maximum: int) -> int:
    raw = os.getenv(name)
    try:
        value = default if raw is None else int(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be an integer") from exc
    if not minimum <= value <= maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")
    return value


def _bounded_float(name: str, default: float, minimum: float, maximum: float) -> float:
    raw = os.getenv(name)
    try:
        value = default if raw is None else float(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be a number") from exc
    if not minimum <= value <= maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")
    return value


class ChatMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role: Literal["system", "user", "assistant"]
    content: str = Field(min_length=1, max_length=8000)


class ChatCompletionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    model: str = Field(min_length=1, max_length=80)
    messages: list[ChatMessage] = Field(min_length=1, max_length=40)
    temperature: float | None = Field(default=None, ge=0, le=2)
    max_tokens: int | None = Field(default=None, ge=1, le=4096)
    top_p: float | None = Field(default=None, gt=0, le=1)
    stream: bool = False

    @field_validator("messages")
    @classmethod
    def enforce_total_prompt_size(cls, messages: list[ChatMessage]) -> list[ChatMessage]:
        if sum(len(message.content) for message in messages) > 24_000:
            raise ValueError("Combined message content must not exceed 24000 characters")
        return messages

    @field_validator("stream")
    @classmethod
    def reject_streaming_until_supported(cls, value: bool) -> bool:
        if value:
            raise ValueError("Streaming is not available in this release; set stream to false")
        return value


class MiniAppRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(min_length=8, max_length=700)

    @field_validator("prompt")
    @classmethod
    def trim_prompt(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 8:
            raise ValueError("Describe the mini-app in at least 8 characters")
        return value


class MiniAppInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[a-z][a-z0-9_]{0,31}$")
    label: str = Field(min_length=1, max_length=80)
    initial_value: float = Field(default=0, ge=-1_000_000_000, le=1_000_000_000)


class MiniAppFormula(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operation: Literal["sum", "multiply", "divide", "per_person", "currency_convert"]
    input_ids: list[str] = Field(min_length=2, max_length=8)

    @field_validator("input_ids")
    @classmethod
    def unique_inputs(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("Formula inputs must be unique")
        return value


class MiniAppSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=80)
    description: str = Field(min_length=1, max_length=240)
    inputs: list[MiniAppInput] = Field(min_length=2, max_length=8)
    formula: MiniAppFormula
    result_label: str = Field(min_length=1, max_length=80)

    @model_validator(mode="after")
    def validate_formula(self) -> "MiniAppSpec":
        ids = [item.id for item in self.inputs]
        if len(set(ids)) != len(ids):
            raise ValueError("Mini-app input identifiers must be unique")
        if set(self.formula.input_ids) - set(ids):
            raise ValueError("Formula references an unknown input")
        if self.formula.operation in {"divide", "per_person", "currency_convert"} and len(self.formula.input_ids) != 2:
            raise ValueError("This operation requires exactly two inputs")
        for value in (self.title, self.description, self.result_label):
            if "\n" in value or "\r" in value:
                raise ValueError("Mini-app text fields must be single-line")
        return self


class HardwareCommandRequest(BaseModel):
    """Typed command envelope for an authenticated, locally controlled Termux node."""

    model_config = ConfigDict(extra="forbid")

    action: Literal["status", "wake_lock", "wake_unlock", "call", "tap", "speak"]
    client_request_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
    human_approved: bool = False
    number: str | None = Field(default=None, min_length=3, max_length=24)
    sim: Literal["movitel", "tmcel"] | None = None
    x: int | None = Field(default=None, ge=0, le=4095)
    y: int | None = Field(default=None, ge=0, le=4095)
    text: str | None = Field(default=None, min_length=1, max_length=1000)

    @field_validator("number")
    @classmethod
    def validate_phone_number(cls, value: str | None) -> str | None:
        if value is not None:
            compact = "".join(value.split()).replace("-", "").replace("(", "").replace(")", "")
            if not re.fullmatch(r"\+?[0-9]{3,20}", compact):
                raise ValueError("number must contain 3–20 digits, optionally prefixed by +")
            return compact
        return value

    @model_validator(mode="after")
    def validate_action_payload(self) -> "HardwareCommandRequest":
        if self.action in {"call", "tap", "speak"} and not self.human_approved:
            raise ValueError("call, tap and speak commands require explicit human_approved=true")
        if self.action in {"call", "tap", "speak"} and not self.client_request_id:
            raise ValueError("sensitive commands require a client_request_id so retries cannot duplicate an action")
        required: dict[str, set[str]] = {
            "call": {"number", "sim"},
            "tap": {"x", "y"},
            "speak": {"text"},
        }
        allowed = required.get(self.action, set())
        for field_name in ("number", "sim", "x", "y", "text"):
            value = getattr(self, field_name)
            if field_name in allowed and value is None:
                raise ValueError(f"{self.action} requires {field_name}")
            if field_name not in allowed and value is not None:
                raise ValueError(f"{field_name} is not valid for {self.action}")
        if self.action == "speak" and not self.text.strip():
            raise ValueError("speak text must not be blank")
        return self


class HardwareCommandResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    success: bool
    detail: str = Field(default="", max_length=500)


class ProviderError(Exception):
    """Safe provider failure carrying only the public HTTP status and message."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


class ChatProvider(Protocol):
    async def create_completion(self, payload: dict[str, Any]) -> dict[str, Any]: ...


class PollinationsGateway:
    """Async HTTP adapter for Pollinations' OpenAI-compatible API."""

    RETRYABLE_STATUS_CODES = {408, 425, 429, 500, 502, 503, 504}

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        timeout = httpx.Timeout(
            connect=min(settings.timeout_seconds, 15.0),
            read=settings.timeout_seconds,
            write=30.0,
            pool=10.0,
        )
        self._client = httpx.AsyncClient(
            base_url=f"{settings.pollinations_base_url}/",
            timeout=timeout,
            limits=httpx.Limits(max_connections=settings.max_concurrency * 2,
                                max_keepalive_connections=settings.max_concurrency),
            headers={
                "Accept": "application/json",
                "Content-Type": "application/json",
                "User-Agent": "Giselle/1.0 (keyless-assistant)",
            },
            follow_redirects=False,
        )
        self._semaphore = asyncio.Semaphore(settings.max_concurrency)

    async def aclose(self) -> None:
        await self._client.aclose()

    async def create_completion(self, payload: dict[str, Any]) -> dict[str, Any]:
        last_error: ProviderError | None = None
        for attempt in range(self._settings.max_retries + 1):
            try:
                async with self._semaphore:
                    response = await self._client.post("chat/completions", json=payload)
                if response.status_code in self.RETRYABLE_STATUS_CODES:
                    if attempt < self._settings.max_retries:
                        await asyncio.sleep(min(0.5 * (2**attempt), 4.0))
                        continue
                    last_error = ProviderError(
                        f"AI provider is temporarily unavailable (HTTP {response.status_code})",
                        503 if response.status_code == 429 else 502,
                    )
                    break
                if response.is_error:
                    logger.warning("Pollinations rejected request with HTTP %s", response.status_code)
                    raise ProviderError(
                        f"AI provider rejected the request (HTTP {response.status_code})", 502
                    )
                try:
                    data = response.json()
                except ValueError:
                    text = response.text.strip()
                    if not text:
                        raise ProviderError("AI provider returned an empty response")
                    return _plain_text_as_completion(text, payload["model"])
                if not isinstance(data, dict) or not isinstance(data.get("choices"), list):
                    raise ProviderError("AI provider returned an invalid completion response")
                return data
            except (httpx.TimeoutException, httpx.NetworkError) as exc:
                logger.warning("Pollinations transport attempt %d failed: %s", attempt + 1, type(exc).__name__)
                if attempt < self._settings.max_retries:
                    await asyncio.sleep(min(0.5 * (2**attempt), 4.0))
                    continue
                last_error = ProviderError("AI provider could not be reached", 504 if isinstance(exc, httpx.TimeoutException) else 502)
                break
        if last_error is None:
            last_error = ProviderError("AI provider request failed")
        raise last_error


def _plain_text_as_completion(text: str, model: str) -> dict[str, Any]:
    """Normalize the provider's legacy plain-text response to chat-completion shape."""
    return {
        "id": f"chatcmpl-{uuid.uuid4().hex}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model,
        "choices": [{
            "index": 0,
            "message": {"role": "assistant", "content": text},
            "finish_reason": "stop",
        }],
    }


class ChatCompletionService:
    def __init__(self, provider: ChatProvider, settings: Settings) -> None:
        self._provider = provider
        self._settings = settings

    async def complete(self, request: ChatCompletionRequest) -> dict[str, Any]:
        if request.model not in self._settings.allowed_models:
            raise HTTPException(
                status_code=400,
                detail={
                    "error": "unsupported_model",
                    "message": f"Model not allowed. Choose from: {', '.join(self._settings.allowed_models)}",
                },
            )
        payload: dict[str, Any] = {
            "model": request.model,
            "messages": [message.model_dump() for message in request.messages],
            "stream": False,
        }
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        if request.max_tokens is not None:
            payload["max_tokens"] = request.max_tokens
        if request.top_p is not None:
            payload["top_p"] = request.top_p
        return await self._provider.create_completion(payload)

    async def generate_mini_app(self, prompt: str) -> dict[str, Any]:
        system_prompt = (
            "You design small numeric utility apps for the user's personal cockpit. "
            "Return exactly one JSON object, no Markdown, no code or HTML. Schema: "
            '{"title":"...","description":"...","inputs":[{"id":"lower_snake_case","label":"...",'
            '"initial_value":0}],"formula":{"operation":"sum|multiply|divide|per_person|currency_convert",'
            '"input_ids":["id1","id2"]},"result_label":"..."}. '
            "Create 2 to 8 numeric inputs with unique IDs. Use only the listed safe operations; "
            "use per_person for splitting a bill and currency_convert for amount times exchange rate. "
            "Do not create code, network features, credentials, or payment actions. All visible text must be one line."
        )
        try:
            response = await self._provider.create_completion({
                "model": "qwen-coder",
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.2,
                "max_tokens": 900,
                "stream": False,
            })
            content = response.get("choices", [{}])[0].get("message", {}).get("content", "")
            if not isinstance(content, str):
                raise ValueError("Model returned non-text content")
            candidate = content.strip()
            if candidate.startswith("```"):
                candidate = candidate.split("\n", 1)[-1]
                if candidate.endswith("```"):
                    candidate = candidate[:-3].strip()
            start = candidate.find("{")
            if start < 0:
                raise ValueError("Model did not return a JSON object")
            parsed, _ = json.JSONDecoder().raw_decode(candidate[start:])
            app = MiniAppSpec.model_validate(parsed)
        except ProviderError:
            raise
        except (IndexError, KeyError, TypeError, ValueError) as exc:
            logger.warning("Rejected generated mini-app schema: %s", type(exc).__name__)
            raise ProviderError("The generated mini-app did not pass schema validation; refine the description and retry", 502) from exc
        return {"space_id": uuid.uuid4().hex, "app": app.model_dump()}


@dataclass(slots=True)
class TaskRecord:
    id: str
    status: Literal["queued", "running", "completed", "failed"]
    created_at: float
    updated_at: float
    result: dict[str, Any] | None = None
    error: str | None = None

    def public(self) -> dict[str, Any]:
        return {
            "task_id": self.id,
            "status": self.status,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "result": self.result,
            "error": self.error,
        }


class TaskOrchestrator:
    """Bounded async worker queue for longer AI jobs; task prompts are not retained."""

    def __init__(self, service: ChatCompletionService, max_queue: int = 64, history_limit: int = 256) -> None:
        self._service = service
        self._queue: asyncio.Queue[tuple[str, ChatCompletionRequest]] = asyncio.Queue(maxsize=max_queue)
        self._records: dict[str, TaskRecord] = {}
        self._history_limit = history_limit
        self._workers: list[asyncio.Task[None]] = []
        self._closed = False

    def start(self, worker_count: int = 2) -> None:
        if self._workers:
            return
        self._workers = [asyncio.create_task(self._worker(), name=f"giselle-task-worker-{index}") for index in range(worker_count)]

    async def close(self) -> None:
        self._closed = True
        for worker in self._workers:
            worker.cancel()
        if self._workers:
            await asyncio.gather(*self._workers, return_exceptions=True)
        self._workers.clear()

    async def submit(self, request: ChatCompletionRequest) -> dict[str, Any]:
        if self._closed:
            raise HTTPException(status_code=503, detail="Task orchestrator is shutting down")
        if self._queue.full():
            raise HTTPException(status_code=429, detail="Task queue is full; retry later")
        now = time.time()
        task_id = uuid.uuid4().hex
        record = TaskRecord(task_id, "queued", now, now)
        self._records[task_id] = record
        self._queue.put_nowait((task_id, request))
        self._trim_history()
        return record.public()

    def get(self, task_id: str) -> dict[str, Any]:
        record = self._records.get(task_id)
        if record is None:
            raise HTTPException(status_code=404, detail="Task not found or expired")
        return record.public()

    def _trim_history(self) -> None:
        overflow = len(self._records) - self._history_limit
        if overflow <= 0:
            return
        for task_id, record in list(self._records.items()):
            if overflow <= 0:
                break
            if record.status in {"completed", "failed"}:
                self._records.pop(task_id, None)
                overflow -= 1

    async def _worker(self) -> None:
        while True:
            task_id, request = await self._queue.get()
            record = self._records.get(task_id)
            if record is None:
                self._queue.task_done()
                continue
            record.status = "running"
            record.updated_at = time.time()
            try:
                record.result = await self._service.complete(request)
                record.status = "completed"
            except HTTPException as exc:
                record.error = str(exc.detail)[:500]
                record.status = "failed"
            except asyncio.CancelledError:
                record.error = "Task interrupted during service shutdown"
                record.status = "failed"
                raise
            except Exception as exc:
                logger.exception("Background task %s failed", task_id)
                record.error = f"Task failed ({type(exc).__name__})"
                record.status = "failed"
            finally:
                record.updated_at = time.time()
                self._queue.task_done()


class ScheduleRequest(BaseModel):
    """A recurring chat completion.

    Unlike one-shot tasks, a schedule keeps its prompt for as long as it is
    registered: it has to be replayable. Delete the schedule to forget it.
    """

    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(min_length=8, max_length=2000)
    model: str = Field(default="", max_length=80)
    interval_seconds: int = Field(default=900, ge=60, le=86_400)

    @field_validator("prompt")
    @classmethod
    def normalize_prompt(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 8:
            raise ValueError("Prompt must keep at least 8 characters after trimming")
        return value


@dataclass(slots=True)
class ScheduleRecord:
    id: str
    prompt: str
    model: str
    interval_seconds: int
    status: Literal["active", "paused", "cancelled"]
    created_at: float
    next_run_at: float
    last_run_at: float | None = None
    last_task_id: str | None = None
    last_status: str | None = None
    runs: int = 0
    failures: int = 0
    consecutive_failures: int = 0

    def public(self) -> dict[str, Any]:
        return {
            "schedule_id": self.id,
            "status": self.status,
            "model": self.model,
            "interval_seconds": self.interval_seconds,
            "created_at": self.created_at,
            "next_run_at": self.next_run_at,
            "last_run_at": self.last_run_at,
            "last_task_id": self.last_task_id,
            "last_status": self.last_status,
            "runs": self.runs,
            "failures": self.failures,
            "consecutive_failures": self.consecutive_failures,
            # The prompt is returned so the cockpit can show what is scheduled
            # without a second endpoint; schedules are operator-created only.
            "prompt": self.prompt,
        }


class TaskScheduler:
    """Recurring submissions through the bounded TaskOrchestrator.

    A single asyncio task ticks over the schedule table. Safety rules, in the
    spirit of the rest of this module: the number of schedules is capped so the
    worker queue cannot be starved, a rejected submission backs off
    exponentially instead of hammering the keyless gateway, and paused or
    cancelled schedules never fire.
    """

    MAX_SCHEDULES = 16
    MAX_BACKOFF_SECONDS = 3600
    DEFAULT_TICK_SECONDS = 1.0

    def __init__(
        self,
        orchestrator: TaskOrchestrator,
        default_model: str,
        *,
        tick_seconds: float = DEFAULT_TICK_SECONDS,
        max_backoff_seconds: int = MAX_BACKOFF_SECONDS,
        store: ScheduleStore | None = None,
    ) -> None:
        self._orchestrator = orchestrator
        self._default_model = default_model
        self._tick_seconds = tick_seconds
        self._max_backoff_seconds = max_backoff_seconds
        self._store = store
        self._schedules: dict[str, ScheduleRecord] = {}
        self._worker: asyncio.Task[None] | None = None
        self._closed = False

    def start(self) -> None:
        if self._worker is not None:
            return
        self.restore()
        self._worker = asyncio.create_task(self._loop(), name="giselle-task-scheduler")

    def restore(self) -> int:
        """Reload the persisted agenda; a bad file leaves the scheduler empty."""
        if self._store is None:
            return 0
        try:
            records = self._store.load()
        except OSError:
            logger.exception("Could not read the schedule file; starting with no schedules")
            return 0
        self._schedules = {
            record.id: record for record in records[: self.MAX_SCHEDULES]
        }
        if self._schedules:
            logger.info("Restored %d schedule(s) from disk", len(self._schedules))
        return len(self._schedules)

    def _persist(self) -> None:
        if self._store is None:
            return
        try:
            self._store.save(list(self._schedules.values()))
        except OSError:
            # Losing the snapshot must not stop the agenda from running.
            logger.exception("Could not persist schedules")

    async def close(self) -> None:
        self._closed = True
        if self._worker is not None:
            self._worker.cancel()
            await asyncio.gather(self._worker, return_exceptions=True)
            self._worker = None

    async def create(self, request: ScheduleRequest) -> dict[str, Any]:
        if self._closed:
            raise HTTPException(status_code=503, detail="Task scheduler is shutting down")
        live = sum(1 for record in self._schedules.values() if record.status != "cancelled")
        if live >= self.MAX_SCHEDULES:
            raise HTTPException(
                status_code=429,
                detail=f"At most {self.MAX_SCHEDULES} schedules are allowed; delete one first",
            )
        now = time.time()
        record = ScheduleRecord(
            id=uuid.uuid4().hex,
            prompt=request.prompt,
            model=request.model or self._default_model,
            interval_seconds=request.interval_seconds,
            status="active",
            created_at=now,
            # The first run is due immediately so the operator sees a real
            # result, then the interval takes over.
            next_run_at=now,
        )
        self._schedules[record.id] = record
        self._persist()
        return record.public()

    def list(self) -> list[dict[str, Any]]:
        return [record.public() for record in self._schedules.values() if record.status != "cancelled"]

    def get(self, schedule_id: str) -> dict[str, Any]:
        return self._require(schedule_id).public()

    def set_status(self, schedule_id: str, target: Literal["active", "paused"]) -> dict[str, Any]:
        record = self._require(schedule_id)
        if record.status == "cancelled":
            raise HTTPException(status_code=410, detail="Schedule is cancelled")
        record.status = target
        # Resuming must not release a burst of accumulated missed runs.
        if target == "active":
            record.next_run_at = time.time() + record.interval_seconds
        self._persist()
        return record.public()

    async def run_now(self, schedule_id: str) -> dict[str, Any]:
        record = self._require(schedule_id)
        if record.status == "cancelled":
            raise HTTPException(status_code=410, detail="Schedule is cancelled")
        await self._fire(record)
        return record.public()

    def delete(self, schedule_id: str) -> dict[str, Any]:
        record = self._require(schedule_id)
        record.status = "cancelled"
        self._schedules.pop(schedule_id, None)
        self._persist()
        return {"schedule_id": record.id, "status": "cancelled"}

    def _require(self, schedule_id: str) -> ScheduleRecord:
        record = self._schedules.get(schedule_id)
        if record is None:
            raise HTTPException(status_code=404, detail="Schedule not found")
        return record

    def _next_delay(self, record: ScheduleRecord) -> int:
        if record.consecutive_failures <= 0:
            return record.interval_seconds
        return min(
            record.interval_seconds * (2 ** record.consecutive_failures),
            self._max_backoff_seconds,
        )

    async def _fire(self, record: ScheduleRecord) -> None:
        record.last_run_at = time.time()
        record.runs += 1
        try:
            submitted = await self._orchestrator.submit(
                ChatCompletionRequest(
                    model=record.model,
                    messages=[ChatMessage(role="user", content=record.prompt)],
                )
            )
            record.last_task_id = submitted["task_id"]
            record.last_status = submitted["status"]
            record.consecutive_failures = 0
        except HTTPException as exc:
            record.failures += 1
            record.consecutive_failures += 1
            record.last_status = "rejected"
            logger.warning("Schedule %s rejected: %s", record.id, exc.detail)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - a schedule must never kill the loop
            logger.exception("Schedule %s failed unexpectedly", record.id)
            record.failures += 1
            record.consecutive_failures += 1
            record.last_status = "failed"
        record.next_run_at = record.last_run_at + self._next_delay(record)
        self._persist()

    async def _loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(self._tick_seconds)
                now = time.time()
                for record in list(self._schedules.values()):
                    if record.status != "active" or record.next_run_at > now:
                        continue
                    await self._fire(record)
            except asyncio.CancelledError:
                raise


class ScheduleStore:
    """JSON snapshot of the schedule table, so a restart keeps the agenda.

    A Hugging Face Space restarts on redeploy and on idle timeout; without this
    an operator's schedules would silently disappear. Only the schedule table is
    persisted - never task history, prompts of one-shot tasks, or credentials.
    """

    VERSION = 1

    def __init__(self, path: str) -> None:
        self._path = path

    def load(self) -> list[ScheduleRecord]:
        try:
            with open(self._path, encoding="utf-8") as handle:
                payload = json.load(handle)
        except FileNotFoundError:
            return []
        except (OSError, ValueError) as exc:
            # A corrupt snapshot must not keep the whole API from starting.
            logger.warning("Ignoring unreadable schedule file (%s)", type(exc).__name__)
            return []
        entries = payload.get("schedules") if isinstance(payload, dict) else None
        if not isinstance(entries, list):
            logger.warning("Schedule file has no schedule list; starting empty")
            return []
        now = time.time()
        records: list[ScheduleRecord] = []
        for entry in entries:
            record = _schedule_from_snapshot(entry)
            if record is None:
                continue
            # Restarts must not release a burst of runs missed while offline.
            if record.next_run_at <= now:
                record.next_run_at = now + record.interval_seconds
            records.append(record)
        return records

    def save(self, records: list[ScheduleRecord]) -> None:
        payload = {
            "version": self.VERSION,
            "saved_at": time.time(),
            "schedules": [_schedule_to_snapshot(record) for record in records],
        }
        directory = os.path.dirname(self._path)
        if directory:
            os.makedirs(directory, exist_ok=True)
        # Write to a sibling file first: a crash mid-write leaves the old
        # snapshot intact instead of a truncated one.
        tmp_path = f"{self._path}.tmp"
        # 0600 because prompts stored here may name accounts or prices.
        fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(payload, handle, ensure_ascii=False)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, self._path)
        except OSError:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise


def _schedule_to_snapshot(record: ScheduleRecord) -> dict[str, Any]:
    return {
        "id": record.id,
        "prompt": record.prompt,
        "model": record.model,
        "interval_seconds": record.interval_seconds,
        "status": record.status,
        "created_at": record.created_at,
        "next_run_at": record.next_run_at,
        "last_run_at": record.last_run_at,
        "last_task_id": record.last_task_id,
        "last_status": record.last_status,
        "runs": record.runs,
        "failures": record.failures,
        "consecutive_failures": record.consecutive_failures,
    }


def _schedule_from_snapshot(entry: Any) -> ScheduleRecord | None:
    if not isinstance(entry, dict):
        return None
    try:
        prompt = ScheduleRequest(prompt=str(entry["prompt"])).prompt
        interval = ScheduleRequest(prompt="placeholder value", interval_seconds=int(entry["interval_seconds"])).interval_seconds
        status_value = entry.get("status", "active")
        if status_value not in {"active", "paused"}:
            status_value = "paused"
        return ScheduleRecord(
            id=str(entry["id"]),
            prompt=prompt,
            model=str(entry.get("model") or "")[:80],
            interval_seconds=interval,
            status=cast(Any, status_value),
            created_at=float(entry.get("created_at", time.time())),
            next_run_at=float(entry.get("next_run_at", time.time())),
            last_run_at=float(entry["last_run_at"]) if entry.get("last_run_at") else None,
            last_task_id=str(entry["last_task_id"]) if entry.get("last_task_id") else None,
            last_status=str(entry["last_status"]) if entry.get("last_status") else None,
            runs=int(entry.get("runs", 0)),
            failures=int(entry.get("failures", 0)),
            consecutive_failures=int(entry.get("consecutive_failures", 0)),
        )
    except (KeyError, TypeError, ValueError) as exc:
        logger.warning("Skipping invalid schedule entry (%s)", type(exc).__name__)
        return None


def _default_schedule_state_path() -> str | None:
    """Resolve where schedules are persisted.

    GISELLE_STATE_DIR is authoritative. Otherwise a Hugging Face Space exposes a
    persistent writable volume at /data, so use it when it exists. Returning
    None means "memory only", which is the behaviour everywhere else.
    """
    configured = os.getenv("GISELLE_STATE_DIR", "").strip()
    if configured:
        return os.path.join(configured, "schedules.json")
    if os.path.isdir("/data") and os.access("/data", os.W_OK | os.X_OK):
        return "/data/schedules.json"
    return None


@dataclass(slots=True)
class HardwareCommandRecord:
    id: str
    client_request_id: str
    action: str
    parameters: dict[str, Any]
    human_approved: bool
    status: Literal["queued", "running", "completed", "failed", "expired"]
    created_at: float
    updated_at: float
    lease_until: float = 0.0
    result: str | None = None

    def public(self) -> dict[str, Any]:
        return {
            "command_id": self.id,
            "client_request_id": self.client_request_id,
            "action": self.action,
            "parameters": self.parameters,
            "human_approved": self.human_approved,
            "status": self.status,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "result": self.result,
        }


class HardwareCommandQueue:
    """Bounded command broker for a token-authenticated Termux device poller.

    Call, tap and speech payloads enter the queue only after the API caller
    explicitly marks human_approved=true. The mobile node applies an additional
    local opt-in for actions that can incur a charge or control the screen.
    """

    def __init__(self, max_queue: int = 100, lease_seconds: int = 45) -> None:
        self._queue: asyncio.Queue[str] = asyncio.Queue(maxsize=max_queue)
        self._records: dict[str, HardwareCommandRecord] = {}
        self._client_index: dict[str, str] = {}
        self._lock = asyncio.Lock()
        self._lease_seconds = lease_seconds
        self._last_node_seen: float | None = None

    def _prune(self) -> None:
        now = time.time()
        for command_id, record in list(self._records.items()):
            if record.status == "running" and record.lease_until <= now:
                record.updated_at = now
                if record.action in {"call", "tap"}:
                    # A phone call or screen tap may already have happened even
                    # if its ACK was lost. Never reissue these side effects.
                    record.status = "expired"
                    record.result = "device lease expired; outcome unknown; not retried to prevent duplicate side effects"
                    self._queue.task_done()
                else:
                    record.status = "queued"
                    try:
                        self._queue.put_nowait(command_id)
                        self._queue.task_done()
                    except asyncio.QueueFull:
                        record.status = "expired"
                        self._queue.task_done()
            elif record.status == "queued":
                queue_ttl = 30 if record.action in {"call", "tap", "speak"} else 300
                if record.created_at + queue_ttl <= now:
                    record.status = "expired"
                    record.updated_at = now
                    if record.action in {"call", "tap", "speak"}:
                        record.result = "approval expired before device pickup; action not executed"
            elif record.status in {"completed", "failed", "expired"} and record.updated_at + 900 <= now:
                removed = self._records.pop(command_id, None)
                if removed is not None:
                    self._client_index.pop(removed.client_request_id, None)

    async def enqueue(self, command: HardwareCommandRequest) -> dict[str, Any]:
        async with self._lock:
            self._prune()
            parameters = command.model_dump(
                exclude={"action", "human_approved", "client_request_id"}, exclude_none=True
            )
            request_id = command.client_request_id or str(uuid.uuid4())
            existing_id = self._client_index.get(request_id)
            if existing_id:
                existing = self._records.get(existing_id)
                if existing is None:
                    self._client_index.pop(request_id, None)
                elif existing.action == command.action and existing.parameters == parameters and existing.human_approved == command.human_approved:
                    return existing.public()
                else:
                    raise HTTPException(status_code=409, detail="client_request_id was already used for a different hardware action")

            if command.action in {"call", "tap", "speak"}:
                node_online = self._last_node_seen is not None and time.time() - self._last_node_seen <= 15
                if not node_online:
                    raise HTTPException(status_code=503, detail="Hardware node is offline; sensitive commands are not queued for later execution")
            if self._queue.full():
                raise HTTPException(status_code=429, detail="Hardware command queue is full")
            now = time.time()
            record = HardwareCommandRecord(
                uuid.uuid4().hex, request_id, command.action, parameters,
                command.human_approved, "queued", now, now
            )
            self._records[record.id] = record
            self._client_index[request_id] = record.id
            self._queue.put_nowait(record.id)
            return record.public()

    async def claim(self, timeout_seconds: int = 15) -> dict[str, Any] | None:
        deadline = time.monotonic() + timeout_seconds
        while True:
            async with self._lock:
                self._last_node_seen = time.time()
                self._prune()
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return None
            try:
                command_id = await asyncio.wait_for(self._queue.get(), timeout=remaining)
            except asyncio.TimeoutError:
                return None
            async with self._lock:
                record = self._records.get(command_id)
                if record is None or record.status != "queued":
                    self._queue.task_done()
                    continue
                now = time.time()
                record.status = "running"
                record.updated_at = now
                record.lease_until = now + self._lease_seconds
                return record.public()

    async def complete(self, command_id: str, result: HardwareCommandResult) -> dict[str, Any]:
        async with self._lock:
            self._prune()
            record = self._records.get(command_id)
            if record is None or record.status != "running":
                raise HTTPException(status_code=404, detail="Hardware command is not active")
            record.status = "completed" if result.success else "failed"
            record.result = result.detail.strip()[:500] or ("ok" if result.success else "failed")
            record.updated_at = time.time()
            self._queue.task_done()
            return record.public()

    async def get(self, command_id: str) -> dict[str, Any]:
        async with self._lock:
            self._prune()
            record = self._records.get(command_id)
            if record is None:
                raise HTTPException(status_code=404, detail="Hardware command not found or expired")
            return record.public()

    async def status(self) -> dict[str, Any]:
        async with self._lock:
            self._prune()
            now = time.time()
            online = self._last_node_seen is not None and now - self._last_node_seen <= 15
            return {
                "online": online,
                "last_seen": self._last_node_seen,
                "queued": sum(record.status == "queued" for record in self._records.values()),
                "active": sum(record.status == "running" for record in self._records.values()),
            }


def require_hardware_node(authorization: str | None = Header(default=None)) -> None:
    expected = os.getenv("HARDWARE_NODE_TOKEN", "")
    if len(expected) < 32:
        raise HTTPException(status_code=503, detail="Hardware node bridge is disabled; configure HARDWARE_NODE_TOKEN")
    scheme, separator, supplied = (authorization or "").partition(" ")
    if not separator or scheme.lower() != "bearer" or not hmac.compare_digest(supplied, expected):
        raise HTTPException(status_code=401, detail="Valid hardware-node Bearer token required", headers={"WWW-Authenticate": "Bearer"})


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = Settings.from_env()
    gateway = PollinationsGateway(settings)
    browser_settings = BrowserSettings.from_env()
    browser_manager = PlaywrightBrowserManager(browser_settings)
    chat_service = ChatCompletionService(gateway, settings)
    task_orchestrator = TaskOrchestrator(chat_service)
    task_orchestrator.start(worker_count=2)
    state_path = _default_schedule_state_path()
    task_scheduler = TaskScheduler(
        task_orchestrator,
        default_model=settings.allowed_models[0],
        store=ScheduleStore(state_path) if state_path else None,
    )
    task_scheduler.start()
    browser_agent = AgentBrowserWorker(browser_manager, planner=gateway)
    browser_agent.start()
    app.state.settings = settings
    app.state.chat_service = chat_service
    app.state.task_orchestrator = task_orchestrator
    app.state.task_scheduler = task_scheduler
    app.state.browser_agent = browser_agent
    app.state.hardware_command_queue = HardwareCommandQueue(max_queue=100)
    app.state.browser_manager = browser_manager
    logger.info("Giselle API starting; enabled models: %s", ", ".join(settings.allowed_models))
    logger.info(
        "Browser engine configured (headless=%s, max_sessions=%s, api_auth=%s)",
        browser_settings.headless,
        browser_settings.max_sessions,
        "enabled" if browser_settings.api_token else "disabled",
    )
    try:
        yield
    finally:
        await browser_agent.close()
        # Stop scheduling before the orchestrator, so no submission races shutdown.
        await task_scheduler.close()
        await task_orchestrator.close()
        await browser_manager.close_all()
        await gateway.aclose()
        logger.info("Giselle API stopped")


app = FastAPI(
    title="Giselle API",
    description=(
        "Keyless AI gateway and authenticated Playwright browser-control API for Giselle."
    ),
    version="1.0.0",
    lifespan=lifespan,
)
app.include_router(browser_router)
app.include_router(agent_router)
app.add_exception_handler(BrowserEngineError, browser_exception_handler)

# CORS is opt-in: the browser cockpit is expected to use the same-origin Nginx proxy.
_cors_origins = _csv_env("CORS_ALLOW_ORIGINS", "")
if _cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(_cors_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )


@app.get("/", tags=["system"])
async def index() -> dict[str, Any]:
    return {
        "service": "Giselle API",
        "version": app.version,
        "status": "online",
        "docs": "/docs",
        "health": "/healthz",
        "chat_completions": "/api/v1/chat/completions",
        "browser_control": "/api/v1/browser",
        "agent_browser": "/api/v1/agent-browser",
        "schedules": "/api/v1/schedules",
    }


@app.get("/healthz", tags=["system"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/readyz", tags=["system"])
async def readiness(request: Request) -> dict[str, str]:
    required = (
        "chat_service",
        "browser_agent",
        "task_orchestrator",
        # The schedule routes read this state; without it they would raise 500
        # instead of reporting that the service is still starting.
        "task_scheduler",
    )
    if not all(hasattr(request.app.state, name) for name in required):
        raise HTTPException(status_code=503, detail="Service is starting")
    return {"status": "ready"}


@app.post("/api/v1/tasks", status_code=status.HTTP_202_ACCEPTED, tags=["tasks"], dependencies=[Depends(require_browser_token)])
async def submit_task(body: ChatCompletionRequest, request: Request) -> dict[str, Any]:
    return await request.app.state.task_orchestrator.submit(body)


@app.get("/api/v1/tasks/{task_id}", tags=["tasks"], dependencies=[Depends(require_browser_token)])
async def task_status(task_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.task_orchestrator.get(task_id)


@app.post("/api/v1/schedules", status_code=status.HTTP_201_CREATED, tags=["schedules"], dependencies=[Depends(require_browser_token)])
async def create_schedule(body: ScheduleRequest, request: Request) -> dict[str, Any]:
    return await request.app.state.task_scheduler.create(body)


@app.get("/api/v1/schedules", tags=["schedules"], dependencies=[Depends(require_browser_token)])
async def list_schedules(request: Request) -> dict[str, Any]:
    return {"schedules": request.app.state.task_scheduler.list()}


@app.get("/api/v1/schedules/{schedule_id}", tags=["schedules"], dependencies=[Depends(require_browser_token)])
async def schedule_status(schedule_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.task_scheduler.get(schedule_id)


@app.post("/api/v1/schedules/{schedule_id}/pause", tags=["schedules"], dependencies=[Depends(require_browser_token)])
async def pause_schedule(schedule_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.task_scheduler.set_status(schedule_id, "paused")


@app.post("/api/v1/schedules/{schedule_id}/resume", tags=["schedules"], dependencies=[Depends(require_browser_token)])
async def resume_schedule(schedule_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.task_scheduler.set_status(schedule_id, "active")


@app.post("/api/v1/schedules/{schedule_id}/run-now", tags=["schedules"], dependencies=[Depends(require_browser_token)])
async def run_schedule_now(schedule_id: str, request: Request) -> dict[str, Any]:
    return await request.app.state.task_scheduler.run_now(schedule_id)


@app.delete("/api/v1/schedules/{schedule_id}", tags=["schedules"], dependencies=[Depends(require_browser_token)])
async def delete_schedule(schedule_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.task_scheduler.delete(schedule_id)


@app.get("/api/v1/hardware/status", tags=["hardware"], dependencies=[Depends(require_browser_token)])
async def hardware_node_status(request: Request) -> dict[str, Any]:
    return await request.app.state.hardware_command_queue.status()


@app.post("/api/v1/hardware/commands", status_code=status.HTTP_202_ACCEPTED, tags=["hardware"], dependencies=[Depends(require_browser_token)])
async def enqueue_hardware_command(body: HardwareCommandRequest, request: Request) -> dict[str, Any]:
    return await request.app.state.hardware_command_queue.enqueue(body)


@app.get("/api/v1/hardware/commands/next", tags=["hardware"], dependencies=[Depends(require_hardware_node)])
async def claim_hardware_command(
    request: Request,
    timeout_seconds: int = Query(default=15, ge=1, le=20),
) -> Any:
    command = await request.app.state.hardware_command_queue.claim(timeout_seconds)
    if command is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    return command


@app.post("/api/v1/hardware/commands/{command_id}/result", tags=["hardware"], dependencies=[Depends(require_hardware_node)])
async def complete_hardware_command(
    command_id: str, body: HardwareCommandResult, request: Request
) -> dict[str, Any]:
    return await request.app.state.hardware_command_queue.complete(command_id, body)


@app.get("/api/v1/hardware/commands/{command_id}", tags=["hardware"], dependencies=[Depends(require_browser_token)])
async def hardware_command_status(command_id: str, request: Request) -> dict[str, Any]:
    return await request.app.state.hardware_command_queue.get(command_id)


@app.get("/api/v1/models", tags=["chat"])
async def models(request: Request) -> dict[str, Any]:
    settings: Settings = request.app.state.settings
    return {
        "object": "list",
        "data": [
            {"id": model, "object": "model", "owned_by": "pollinations"}
            for model in settings.allowed_models
        ],
    }


@app.post("/api/v1/spaces/generate", tags=["spaces"], dependencies=[Depends(require_browser_token)])
async def generate_space(body: MiniAppRequest, request: Request) -> dict[str, Any]:
    service: ChatCompletionService = request.app.state.chat_service
    try:
        return await service.generate_mini_app(body.prompt)
    except ProviderError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"error": "mini_app_generation_failed", "message": str(exc)},
        ) from exc


@app.post("/api/v1/chat/completions", tags=["chat"])
async def chat_completions(
    body: ChatCompletionRequest, request: Request
) -> dict[str, Any]:
    service: ChatCompletionService = request.app.state.chat_service
    try:
        return await service.complete(body)
    except ProviderError as exc:
        logger.error("AI completion failed: %s", exc)
        raise HTTPException(
            status_code=exc.status_code,
            detail={"error": "upstream_error", "message": str(exc)},
        ) from exc
