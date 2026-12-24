"""HTTP endpoints for remote browser sessions and interaction primitives."""

from __future__ import annotations

import hmac
from typing import Any, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field, model_validator

from browser_engine import ApprovalRequiredError, BrowserEngineError, PlaywrightBrowserManager


router = APIRouter(prefix="/api/v1/browser", tags=["browser"])
agent_router = APIRouter(prefix="/api/v1/agent-browser", tags=["agent-browser"])


class CreateBrowserSession(BaseModel):
    model_config = ConfigDict(extra="forbid")

    initial_url: str | None = Field(default=None, max_length=2048)


class NavigateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(min_length=1, max_length=2048)


class LocatorTarget(BaseModel):
    """One or more semantic selectors tried in a stable fallback order."""

    model_config = ConfigDict(extra="forbid")

    role: str | None = Field(default=None, max_length=40)
    name: str | None = Field(default=None, max_length=300)
    label: str | None = Field(default=None, max_length=300)
    placeholder: str | None = Field(default=None, max_length=300)
    text: str | None = Field(default=None, max_length=300)
    alt_text: str | None = Field(default=None, max_length=300)
    test_id: str | None = Field(default=None, max_length=200)
    css: str | None = Field(default=None, max_length=500)
    exact: bool = True

    @model_validator(mode="after")
    def require_selector(self) -> "LocatorTarget":
        if not any((self.role, self.label, self.placeholder, self.text, self.alt_text, self.test_id, self.css)):
            raise ValueError("At least one selector field is required")
        if self.role and not self.name:
            raise ValueError("A role selector must include an accessible name")
        return self


class BrowserActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["click", "fill", "press", "check", "uncheck", "select_option"]
    target: LocatorTarget | None = None
    mark_id: int | None = Field(default=None, ge=1, le=500)
    value: str | None = Field(default=None, max_length=8000)
    key: str | None = Field(default=None, max_length=40)
    timeout_ms: int | None = Field(default=None, ge=500, le=30000)

    @model_validator(mode="after")
    def validate_action_inputs(self) -> "BrowserActionRequest":
        if bool(self.target) == bool(self.mark_id):
            raise ValueError("Provide exactly one of target or mark_id")
        if self.action in {"fill", "select_option"} and self.value is None:
            raise ValueError(f"Action '{self.action}' requires value")
        if self.action == "press" and not self.key:
            raise ValueError("Action 'press' requires key")
        return self


class RelativeClickRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


class ApprovalDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approved: bool


class StoreSearch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    search_url: str = Field(min_length=8, max_length=2048)


class AgentScrapeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str = Field(min_length=1, max_length=200)
    stores: list[StoreSearch] = Field(min_length=1, max_length=8)
    max_results_per_store: int = Field(default=5, ge=1, le=10)


class PurchaseWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    initial_url: str = Field(min_length=8, max_length=2048)
    steps: list[BrowserActionRequest] = Field(min_length=1, max_length=20)


class AgentGoalRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goal: str = Field(min_length=1, max_length=800)
    initial_url: str = Field(min_length=8, max_length=2048)
    purchase_mode: bool = False


async def require_browser_token(
    request: Request,
    authorization: str | None = Header(default=None),
) -> None:
    manager: PlaywrightBrowserManager = request.app.state.browser_manager
    expected = manager.settings.api_token
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Browser control is disabled. Configure BROWSER_API_TOKEN (32+ characters).",
        )
    scheme, separator, supplied = (authorization or "").partition(" ")
    if not separator or scheme.lower() != "bearer" or not hmac.compare_digest(supplied, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Valid Bearer token required for browser control",
            headers={"WWW-Authenticate": "Bearer"},
        )


def _manager(request: Request) -> PlaywrightBrowserManager:
    return request.app.state.browser_manager


@router.get("/status", dependencies=[Depends(require_browser_token)])
async def browser_status(request: Request) -> dict[str, Any]:
    return await _manager(request).status()


@router.get("/approvals", dependencies=[Depends(require_browser_token)])
async def pending_approvals(request: Request) -> dict[str, Any]:
    return {"approvals": _manager(request).pending_approvals()}


@router.get("/approvals/{approval_id}/screenshot", dependencies=[Depends(require_browser_token)])
async def approval_screenshot(approval_id: str, request: Request) -> dict[str, str]:
    return _manager(request).approval_screenshot(approval_id)


@router.post("/approvals/{approval_id}/decision", dependencies=[Depends(require_browser_token)])
async def resolve_approval(
    approval_id: str, body: ApprovalDecision, request: Request
) -> dict[str, Any]:
    agent_result = await request.app.state.browser_agent.decide_approval_by_id(approval_id, body.approved)
    if agent_result is not None:
        return agent_result
    return await _manager(request).resolve_approval(approval_id, body.approved)


@router.post("/sessions", status_code=status.HTTP_201_CREATED, dependencies=[Depends(require_browser_token)])
async def create_session(body: CreateBrowserSession, request: Request) -> dict[str, Any]:
    return await _manager(request).create_session(body.initial_url)


@router.delete("/sessions/{session_id}", dependencies=[Depends(require_browser_token)])
async def close_session(session_id: str, request: Request) -> dict[str, Any]:
    return await _manager(request).close_session(session_id)


@router.get("/sessions/{session_id}/snapshot", dependencies=[Depends(require_browser_token)])
async def get_snapshot(
    session_id: str,
    request: Request,
    include_screenshot: bool = Query(default=False),
) -> dict[str, Any]:
    return await _manager(request).snapshot(session_id, include_screenshot)


@router.post("/sessions/{session_id}/navigate", dependencies=[Depends(require_browser_token)])
async def navigate(
    session_id: str, body: NavigateRequest, request: Request
) -> dict[str, Any]:
    return await _manager(request).navigate(session_id, body.url)


@router.post("/sessions/{session_id}/actions", dependencies=[Depends(require_browser_token)])
async def perform_action(
    session_id: str, body: BrowserActionRequest, request: Request
) -> dict[str, Any]:
    return await _manager(request).perform_action(
        session_id=session_id,
        action=body.action,
        target=body.target.model_dump(exclude_none=True) if body.target else None,
        mark_id=body.mark_id,
        value=body.value,
        key=body.key,
        timeout_ms=body.timeout_ms,
    )


@router.post("/sessions/{session_id}/click-relative", dependencies=[Depends(require_browser_token)])
async def click_relative(
    session_id: str, body: RelativeClickRequest, request: Request
) -> dict[str, Any]:
    return await _manager(request).click_relative(session_id, body.x, body.y)


@agent_router.post("/scrapes", status_code=status.HTTP_202_ACCEPTED, dependencies=[Depends(require_browser_token)])
async def submit_agent_scrape(body: AgentScrapeRequest, request: Request) -> dict[str, Any]:
    return await request.app.state.browser_agent.submit_scrape(
        body.query,
        [store.model_dump() for store in body.stores],
        body.max_results_per_store,
    )


@agent_router.post("/goals", status_code=status.HTTP_202_ACCEPTED, dependencies=[Depends(require_browser_token)])
async def submit_agent_goal(body: AgentGoalRequest, request: Request) -> dict[str, Any]:
    return await request.app.state.browser_agent.submit_goal(
        body.goal, body.initial_url, body.purchase_mode
    )


@agent_router.post("/purchases", status_code=status.HTTP_202_ACCEPTED, dependencies=[Depends(require_browser_token)])
async def submit_purchase_workflow(body: PurchaseWorkflowRequest, request: Request) -> dict[str, Any]:
    return await request.app.state.browser_agent.submit_purchase(
        body.initial_url,
        [step.model_dump(exclude_none=True) for step in body.steps],
    )


@agent_router.get("/tasks/{task_id}", dependencies=[Depends(require_browser_token)])
async def get_agent_task(task_id: str, request: Request) -> dict[str, Any]:
    return await request.app.state.browser_agent.get(task_id)


@agent_router.post("/tasks/{task_id}/approvals/{approval_id}", dependencies=[Depends(require_browser_token)])
async def decide_agent_approval(
    task_id: str, approval_id: str, body: ApprovalDecision, request: Request
) -> dict[str, Any]:
    return await request.app.state.browser_agent.decide_approval(task_id, approval_id, body.approved)


async def browser_exception_handler(request: Request, exc: BrowserEngineError) -> Any:
    from fastapi.responses import JSONResponse

    if isinstance(exc, ApprovalRequiredError):
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "approval_required": True,
                "approval": exc.approval,
            },
        )
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": {"error": "browser_error", "message": str(exc)}},
    )
