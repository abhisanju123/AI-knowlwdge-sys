# Frontend image: builds the Vite app and serves it with nginx, which also proxies /api to the
# backend (so the browser talks to one origin and CORS is not needed).
# Build context is the repository root:  docker build -f frontend/Dockerfile -t nexaknowledge-frontend .

# --- build ---------------------------------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace frontend --ignore-scripts

COPY frontend/ frontend/
# Relative base URL: the nginx below forwards /api/ to the backend.
ARG VITE_APP_NAME="NexaKnowledge AI"
ENV VITE_APP_NAME=$VITE_APP_NAME
RUN npm run build --workspace frontend

# --- serve ---------------------------------------------------------------------------------------
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY docker/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
