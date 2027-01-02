"""The FastAPI app: the API under /api and the built frontend at /."""

import threading
from contextlib import asynccontextmanager
from pathlib import Path

from argon2 import extract_parameters
from argon2.exceptions import InvalidHashError
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse

from . import api, jev_runtime, source_loader, store_runtime, store_source
from .ai.chat import Transport
from .ai_runtime import AIRuntime
from .auth import Auth
from .db import make_engine, migrate
from .jev.client import Jev
from .page_fetch import PageFetcher, Resolver
from .settings import Settings
from .stores.base import Store


def create_app(
    settings: Settings | None = None,
    *,
    ai_transport: Transport | None = None,
    page_transport: httpx.BaseTransport | None = None,
    page_resolver: Resolver | None = None,
    store: Store | None = None,
    jev: Jev | None = None,
) -> FastAPI:
    """`ai_transport`, `page_transport`, `page_resolver`, `store` and `jev` are
    for tests; the address check on fetched pages has no switch."""
    settings = settings or Settings.from_env()
    _check_login_settings(settings)
    ai = AIRuntime(settings, ai_transport)  # a bad AI setting stops the app, like a bad login one
    close_store = None
    if store is None:
        store, close_store = store_runtime.open_store(settings)  # a bad contact stops the app too
    close_jev = None
    if jev is None:
        jev, close_jev = jev_runtime.open_jev(settings)
    page_fetcher = PageFetcher(page_transport, page_resolver)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if settings.migrate_on_startup:
            migrate(settings.database_url)
            source_loader.load_all(app.state.engine, settings.data_sources_dir)
            if settings.store_on:
                store_source.ensure_mathem(app.state.engine)
        yield
        ai.close()
        page_fetcher.close()
        if close_store is not None:
            close_store()
        if close_jev is not None:
            close_jev()
        app.state.engine.dispose()

    app = FastAPI(title="Meal planner", lifespan=lifespan)
    # JSON repeats its names: a saved week shrinks some 15 times. Cloud Run doesn't compress.
    app.add_middleware(GZipMiddleware, minimum_size=1000, compresslevel=6)
    app.state.engine = make_engine(settings.database_url)
    app.state.ai = ai
    app.state.page_fetcher = page_fetcher
    app.state.store = store  # None: Mathem is off
    app.state.store_run = threading.Lock()  # held by a matching or refresh run, one at a time
    app.state.jev = jev  # None: Jev is off
    app.state.jev_daily_limit = settings.jev_daily_limit
    app.state.label_run = threading.Lock()  # held by a label run, one at a time
    app.state.auth = Auth(settings.password_hash, settings.session_key)
    app.state.running_solve = api.solve.RunningSolve()
    app.include_router(api.router)
    if settings.web_dist.is_dir():
        _serve_frontend(app, settings.web_dist)
    return app


def _check_login_settings(settings: Settings) -> None:
    """Refuse to start without a usable password hash and session key."""
    try:
        extract_parameters(settings.password_hash)
    except InvalidHashError:
        raise ValueError(
            "PASSWORD_HASH must be an Argon2 hash; make one with: python -m server.hash_password"
        ) from None
    if not settings.session_key:
        raise ValueError("SESSION_KEY must be set")


def _serve_frontend(app: FastAPI, web_dist: Path) -> None:
    """Serve built files, and index.html for any other path (the SPA routes)."""
    root = web_dist.resolve()

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str) -> FileResponse:
        if path == "api" or path.startswith("api/"):
            raise HTTPException(status_code=404)
        file = (root / path).resolve()
        if path and file.is_file() and file.is_relative_to(root):
            return FileResponse(file)
        return FileResponse(root / "index.html")
