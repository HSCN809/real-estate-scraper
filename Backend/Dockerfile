# Backend Dockerfile - FastAPI only (scraping runs in the worker)
# syntax=docker/dockerfile:1.4
FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7

ARG APP_UID=10001
ARG APP_GID=10001

WORKDIR /app

# Digest'e sabit base image'daki paketler Debian güvenlik yamalarını almaz.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && apt-get upgrade -y --no-install-recommends

COPY requirements-api.lock .
# pip 26.3: 26.2.x'in gömülü msgpack/urllib3 CVE'leri.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --no-cache-dir pip==26.3 \
    && pip install --no-cache-dir --require-hashes -r requirements-api.lock

COPY Backend/ .

RUN groupadd --gid ${APP_GID} appuser \
    && useradd --uid ${APP_UID} --gid ${APP_GID} --create-home --shell /bin/bash appuser \
    && mkdir -p /app/database /app/logs /app/outputs /home/appuser \
    && chown -R appuser:appuser /app /home/appuser \
    && chmod -R 755 /app

EXPOSE 8000

ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1
ENV HOME=/home/appuser
ENV LOG_FALLBACK_DIR=/tmp/scraper-logs
ENV FASTAPI_HOST=0.0.0.0
ENV FASTAPI_PORT=8000
ENV DATABASE_PATH=/app/database/real_estate.db

USER appuser

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
