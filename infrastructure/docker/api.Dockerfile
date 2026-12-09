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
WORKDIR /app
COPY --from=build /out .
COPY --from=build /repo/apps/api/prisma ./prisma
RUN npx prisma generate --schema prisma/schema.prisma
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
