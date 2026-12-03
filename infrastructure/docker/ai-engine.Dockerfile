# CodeMind AI engine (FastAPI)
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY apps/ai-engine/requirements.txt ./
RUN pip install -r requirements.txt && pip install bandit
COPY apps/ai-engine/app ./app
RUN useradd --create-home --uid 10001 engine && mkdir -p /data && chown -R engine /data /app
USER engine
ENV QDRANT_PATH=/data/qdrant KEYWORD_INDEX_PATH=/data/keyword.sqlite
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD curl -fsS http://localhost:8000/health/live || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2", "--proxy-headers"]
