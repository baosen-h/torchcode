# syntax=docker/dockerfile:1

# Stage 1: Build Next.js production bundle (lightweight Alpine)
FROM node:22-alpine AS web-builder
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
ENV NEXT_TELEMETRY_DISABLED=1
ENV TORCHCODE_API_URL=http://127.0.0.1:8000
RUN npm run build && npm prune --omit=dev

# Stage 2: Slim Python + Node runtime with CPU PyTorch (~2.5 GB lighter than CUDA images)
FROM python:3.11-slim AS runtime
WORKDIR /app

COPY --from=web-builder /usr/local/bin/node /usr/local/bin/node

COPY api/requirements.txt ./api/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r api/requirements.txt

COPY api/ ./api/
COPY torch_judge/ ./torch_judge/
COPY problem-packs/ ./problem-packs/
COPY docs/visual-assets-manifest.json ./docs/visual-assets-manifest.json
COPY --from=web-builder /build/web/.next ./web/.next
COPY --from=web-builder /build/web/public ./web/public
COPY --from=web-builder /build/web/node_modules ./web/node_modules
COPY --from=web-builder /build/web/package.json ./web/package.json
COPY docker/entrypoint.sh ./docker/entrypoint.sh
RUN chmod +x ./docker/entrypoint.sh && mkdir -p /app/data

ENV PYTHONUTF8=1
ENV PYTHONUNBUFFERED=1
ENV NEXT_TELEMETRY_DISABLED=1
ENV TORCHCODE_API_URL=http://127.0.0.1:8000
ENV TORCHCODE_DB_PATH=/app/data/library.db

EXPOSE 3000

ENTRYPOINT ["/app/docker/entrypoint.sh"]
