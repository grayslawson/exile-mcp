# syntax=docker/dockerfile:1
# Pure JS/ESM build with zero native addons: compile once natively on $BUILDPLATFORM
# (avoids slow QEMU arm64 emulation during TypeScript compilation).
FROM --platform=$BUILDPLATFORM node:26-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --prefer-offline --no-audit --no-fund

COPY src ./src
RUN npm run build

# Install production runtime dependencies only (pure JS, zero native addons) so the
# final image stays slim, avoids QEMU arm64 emulation, and picks up future deps.
FROM --platform=$BUILDPLATFORM node:26-alpine AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund

FROM node:26-alpine
WORKDIR /app

ENV NODE_ENV=production \
    EXILE_MCP_HOST=0.0.0.0 \
    EXILE_MCP_PORT=8091 \
    EXILE_MCP_NO_UPDATE_CHECK=1

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY data ./data
COPY skills ./skills
COPY commands ./commands
COPY agents ./agents
COPY .claude-plugin ./.claude-plugin
COPY openclaw.plugin.json package.json LICENSE README.md ./

EXPOSE 8091

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${EXILE_MCP_PORT}/health" || exit 1

USER node
ENTRYPOINT ["node", "dist/mcp/cli.js"]
CMD ["--http"]
