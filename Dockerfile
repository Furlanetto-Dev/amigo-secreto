FROM oven/bun:1.3.14 AS build
WORKDIR /app

COPY package.json bun.lock tsconfig.json vite.config.ts drizzle.config.ts index.html ./
RUN bun install --frozen-lockfile

COPY public ./public
COPY src ./src
COPY drizzle ./drizzle

ARG SOURCE_COMMIT=""
ARG GIT_SHA=""
ENV SOURCE_COMMIT=$SOURCE_COMMIT
ENV GIT_SHA=$GIT_SHA

RUN bun run build \
  && bun -e 'const fs = require("node:fs"); const sha = (process.env.SOURCE_COMMIT || process.env.GIT_SHA || "").trim().slice(0, 7) || null; fs.mkdirSync("dist", { recursive: true }); fs.writeFileSync("dist/build-meta.json", JSON.stringify({ commit: sha, builtAt: new Date().toISOString() }));'

FROM oven/bun:1.3.14-alpine AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.3.14-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8812

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/src ./src
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/dist ./dist

USER bun
EXPOSE 8812

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD bun -e 'fetch("http://127.0.0.1:" + (process.env.PORT || 8812) + "/api/health").then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))'

CMD ["sh", "-c", "bun run db:migrate && exec bun run start"]
