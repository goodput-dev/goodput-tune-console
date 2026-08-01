# syntax=docker/dockerfile:1.7
#
# Static Astro build served by nginx.
#
# PUBLIC_* values are inlined into the bundle at build time by Vite, so the API
# base URL is a build argument, not a runtime environment variable. A different
# environment needs a different image — which is the honest representation of
# what a static build actually is.

FROM node:24-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG PUBLIC_ONRUP_API_BASE_URL=https://api.onrup.com
ENV PUBLIC_ONRUP_API_BASE_URL=${PUBLIC_ONRUP_API_BASE_URL}
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
# The unprivileged image already runs as uid 101 and writes its temp files
# under /tmp, so the pod can keep a read-only root filesystem.
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
