# Gravity FastAPI backend for Poteto isolated preview.
# Platform requirements: listen on 0.0.0.0:$PORT, run as UID 10001, read-only root FS.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=3000

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY app.py chat_api.py admin_api.py social_api.py community_api.py matching_api.py \
     study_api.py database.py schemas.py security.py discovery.py device_v2.py \
     request_limits.py ble_protocol.py \
     study_service.py study_models.py study_records.py study_files.py study_imports.py \
     matching_service.py matching_rules.py matching_models.py \
     schema.sql ./
COPY migrations/ ./migrations/
# app.py mounts /account-demo as StaticFiles(ROOT / "frontend"); the dir must exist.
COPY frontend/ ./frontend/

# SQLite DB goes to the mounted persistent volume (/data, PAAS_DATA_DIR).
# A fresh volume is empty: initialize() in app.py creates the schema on boot.
ENV GRAVITY_DB=/data/gravity.sqlite3

# UID 10001 is the platform runtime user.
USER 10001:10001

EXPOSE 3000

# $PORT is injected by the platform; default to 3000 for local checks.
CMD sh -c 'exec uvicorn app:app --host 0.0.0.0 --port "${PORT:-3000}"'
