# The three web front ends behind one nginx (build context: repository root).
# They call the API on their own address (/api/v1), which nginx forwards to the api container.
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
ENV CI=1 EXPO_OFFLINE=1 EXPO_PUBLIC_API_URL=/api/v1 VITE_API_URL=/api/v1
RUN pnpm install --frozen-lockfile \
 && pnpm build:packages \
 && pnpm --filter @barber/business-mobile exec expo export -p web --output-dir /out/business \
 && pnpm --filter @barber/customer-mobile exec expo export -p web --output-dir /out/customer \
 && pnpm --filter @barber/admin-dashboard run build \
 && cp -r apps/admin-dashboard/dist /out/admin

FROM nginx:1.27-alpine
COPY infrastructure/trial/nginx.conf /etc/nginx/conf.d/default.conf
COPY infrastructure/trial/api-proxy.conf /etc/nginx/api-proxy.conf
COPY --from=build /out /srv
