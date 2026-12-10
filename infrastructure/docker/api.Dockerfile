# Production image for the API (build context: repository root)
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm build:packages \
 && pnpm --filter @barber/api run prisma:generate \
 && pnpm --filter @barber/api run build \
 && pnpm --filter @barber/api deploy --prod --legacy /out

FROM node:22-bookworm-slim
ENV NODE_ENV=production
# openssl for Prisma's query engine; the Prisma CLI runs migrations at start (see src/release.ts)
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && npm install -g prisma@6.19.3
WORKDIR /app
COPY --from=build /out .
COPY --from=build /repo/apps/api/prisma ./prisma
RUN prisma generate --schema prisma/schema.prisma \
 && mkdir -p var/uploads && chown -R node:node var
USER node
EXPOSE 3000
# Prepares the database when MIGRATION_DATABASE_URL is set, then starts dist/main.js
CMD ["node", "dist/release.js"]
