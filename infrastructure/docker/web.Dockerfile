FROM node:22-alpine AS builder

ENV PNPM_STORE_DIR="/root/.local/share/pnpm/store"

RUN npm install -g pnpm@10.30.3

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/config/package.json ./packages/config/
COPY packages/config/tsconfig.base.json packages/config/tsconfig.node.json ./packages/config/
COPY packages/shared-types/package.json packages/shared-types/tsconfig.json packages/shared-types/tsconfig.build.json ./packages/shared-types/
COPY apps/web/package.json apps/web/tsconfig.json apps/web/next.config.ts apps/web/postcss.config.mjs apps/web/tailwind.config.ts apps/web/next-env.d.ts ./apps/web/

RUN --mount=type=cache,id=eventx-pnpm-store,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile --filter @eventx/shared-types... --filter @eventx/web... --filter .

COPY packages/shared-types/src ./packages/shared-types/src
COPY apps/web/src ./apps/web/src

ARG NEXT_PUBLIC_API_URL=http://localhost:8080/api/v1
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
ENV NEXT_OUTPUT_STANDALONE=true
ENV NEXT_TELEMETRY_DISABLED=1

RUN mkdir -p /app/apps/web/public \
  && pnpm --filter @eventx/shared-types build \
  && pnpm --filter @eventx/web build

FROM node:22-alpine AS runtime

LABEL org.opencontainers.image.title="eventx-web" \
      org.opencontainers.image.description="EventX Next.js Production Frontend"

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public

USER node

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/web/server.js"]
