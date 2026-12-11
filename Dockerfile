# Tower Defense — Next.js standalone deployment.
# Two stages: build the app with full devDependencies, then ship only the
# trimmed standalone server (no node_modules, no toolchain) in the runtime.

# ---- build stage ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime stage ----
FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
# Standalone server + its traced node_modules subset.
COPY --from=build /app/.next/standalone ./
# Static chunks and public assets are NOT included in the standalone trace.
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
EXPOSE 3000
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "server.js"]