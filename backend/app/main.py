from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import (
    agents,
    approvals,
    audit,
    auth,
    data_lab,
    documents,
    email,
    memory,
    monitoring,
    providers,
    reports,
    tasks,
    templates,
    tools,
    workflows,
)
from app.core.config import get_settings
from app.core.database import get_session_factory, init_db
from app.core.logging import configure_logging
from app.core.security import enforce_rate_limit
from app.llm.registry import ensure_provider_rows


configure_logging()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    with get_session_factory()() as db:
        ensure_provider_rows(db)
    yield


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="NEXUS AI — Enterprise Autonomous AI Agent Platform",
        version="2.0.0",
        lifespan=lifespan,
        dependencies=[Depends(enforce_rate_limit)],
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        return response

    @app.exception_handler(Exception)
    async def global_err(request: Request, exc: Exception):
        return JSONResponse(status_code=500, content={"detail": f"Internal server error: {type(exc).__name__}"})

    @app.get("/api/health")
    def health():
        return {
            "status": "ok",
            "service": "nexus-ai",
            "version": "2.0.0",
            "dev_echo_enabled": settings.nexus_enable_dev_echo,
        }

    for r in [
        auth.router,
        providers.router,
        workflows.router,
        agents.router,
        documents.router,
        data_lab.router,
        approvals.router,
        memory.router,
        tools.router,
        monitoring.router,
        audit.router,
        tasks.router,
        email.router,
        reports.router,
        templates.router,
    ]:
        app.include_router(r)

    return app


app = create_app()
