# syntax=docker/dockerfile:1

# ---- Build stage -------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app

# Install dependencies first so Docker layer-caches survive source edits.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

# ---- Runtime stage -----------------------------------------------------
# Minimal image: only the standalone server bundle and static chunks.
# No devDependencies, no source tree, no package manager in the final layer.
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0

COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static

# Never run as root.
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1 || exit 1

CMD ["node", "server.js"]