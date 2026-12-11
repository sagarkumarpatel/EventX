FROM node:22-alpine AS builder

ENV PNPM_STORE_DIR="/root/.local/share/pnpm/store"

RUN apk add --no-cache openssl \
  && npm install -g pnpm@10.30.3

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/config/package.json ./packages/config/
COPY packages/config/tsconfig.base.json packages/config/tsconfig.node.json ./packages/config/
COPY packages/shared-types/package.json packages/shared-types/tsconfig.json packages/shared-types/tsconfig.build.json ./packages/shared-types/
COPY apps/api/package.json apps/api/tsconfig.json apps/api/tsconfig.build.json ./apps/api/
COPY prisma ./prisma/

RUN --mount=type=cache,id=eventx-pnpm-store,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --filter @eventx/shared-types... --filter @eventx/api... --filter .

COPY packages/shared-types/src ./packages/shared-types/src
COPY apps/api/src ./apps/api/src

RUN pnpm --filter @eventx/shared-types build \
  && pnpm exec prisma generate --schema=./prisma/schema.prisma \
  && pnpm --filter @eventx/api build \
  && pnpm --filter @eventx/api --prod deploy --legacy /prod/api \
  && rm -rf /prod/api/node_modules/@eventx/shared-types/dist \
  && cp -r /app/packages/shared-types/dist /prod/api/node_modules/@eventx/shared-types/dist \
  && cp -r /app/apps/api/dist /prod/api/dist

FROM builder AS migrator

LABEL org.opencontainers.image.title="eventx-migrator" \
      org.opencontainers.image.description="EventX Prisma migration runner"

CMD ["pnpm", "exec", "prisma", "migrate", "deploy", "--schema=./prisma/schema.prisma"]

FROM node:22-alpine AS runtime

LABEL org.opencontainers.image.title="eventx-api" \
      org.opencontainers.image.description="EventX API Server and Background Workers"

RUN apk add --no-cache openssl ca-certificates

WORKDIR /app

ENV NODE_ENV=production
ENV API_PORT=4000

COPY --from=builder --chown=node:node /prod/api ./

USER node

EXPOSE 4000

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
