"""CodeMind AI engine — FastAPI application."""
from __future__ import annotations

import json
import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .api.routes import router
from .config import get_settings
from .embeddings.providers import get_embedder
from .llm.factory import get_llm


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        data = {"ts": self.formatTime(record), "level": record.levelname, "logger": record.name, "msg": record.getMessage()}
        for k in ("request_id", "path", "status", "duration_ms"):
            if hasattr(record, k):
                data[k] = getattr(record, k)
        if record.exc_info:
            data["exc"] = self.formatException(record.exc_info)
        return json.dumps(data)


handler = logging.StreamHandler()
handler.setFormatter(JsonFormatter())
logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
log = logging.getLogger("codemind.ai")

settings = get_settings()  # validates configuration at startup (raises on invalid production config)
app = FastAPI(title="CodeMind AI Engine", version="0.1.0", docs_url="/docs" if settings.env != "production" else None)


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        log.exception("unhandled error", extra={"request_id": rid, "path": request.url.path})
        response = JSONResponse({"detail": {"code": "INTERNAL_ERROR", "message": "Internal error"}}, status_code=500)
    response.headers["x-request-id"] = rid
    log.info("request", extra={"request_id": rid, "path": request.url.path, "status": response.status_code,
                               "duration_ms": round((time.perf_counter() - start) * 1000, 1)})
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError):
    return JSONResponse({"detail": {"code": "VALIDATION_ERROR", "message": "Invalid request", "errors": exc.errors()[:10]}}, status_code=422)


@app.get("/health/live")
async def live():
    return {"status": "ok"}


@app.get("/health/ready")
async def ready():
    checks = {}
    try:
        from .rag.vector_store import get_vector_store
        get_vector_store().client.get_collections()
        checks["qdrant"] = "ok"
    except Exception as e:
        checks["qdrant"] = f"error: {type(e).__name__}"
    llm = get_llm()
    checks["llm"] = f"{llm.name}:{llm.model}" if llm else "not configured (evidence-only mode)"
    checks["embeddings"] = get_embedder().name
    ok = checks["qdrant"] == "ok"
    return JSONResponse({"status": "ready" if ok else "degraded", "checks": checks}, status_code=200 if ok else 503)


app.include_router(router)
