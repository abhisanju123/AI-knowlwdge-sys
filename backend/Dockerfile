# Backend image. Build context is the repository root (npm workspaces share one lockfile):
#   docker build -f backend/Dockerfile -t nexaknowledge-backend .
# docker compose builds it for you.

# --- build: install everything, compile TypeScript ---------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

# Every workspace manifest is needed for `npm ci` to accept the shared lockfile.
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace backend --ignore-scripts

COPY backend/tsconfig.json backend/tsconfig.build.json backend/
COPY backend/src backend/src
RUN npm run build --workspace backend

# --- runtime: production dependencies, compiled code, migrations, the sample documents ---------
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace backend --omit=dev --ignore-scripts && npm cache clean --force

COPY --from=build /app/backend/dist backend/dist
COPY backend/migrations backend/migrations
# The sample dataset and the evaluation ground truth, for `docs:ingest` and `eval:rag` in the container.
COPY data/company-docs data/company-docs
COPY data/eval/ground-truth.json data/eval/ground-truth.json

WORKDIR /app/backend
USER node
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

# Applies pending migrations (safe to run from several containers: the migrator takes a lock),
# then starts the API.
CMD ["sh", "-c", "node dist/cli/migrate.js && node dist/server.js"]
