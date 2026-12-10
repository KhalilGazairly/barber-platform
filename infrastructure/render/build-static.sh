#!/usr/bin/env bash
# Builds one of the web front ends on Render's static-site builder.
#   infrastructure/render/build-static.sh business|customer|admin
# Each app reads its API address at build time (EXPO_PUBLIC_API_URL / VITE_API_URL).
set -euo pipefail
app="${1:?usage: build-static.sh business|customer|admin}"
command -v pnpm >/dev/null 2>&1 || npm install -g pnpm@10.28.0
pnpm install --frozen-lockfile
pnpm build:packages
case "$app" in
  business) pnpm --filter @barber/business-mobile exec expo export -p web --output-dir dist ;;
  customer) pnpm --filter @barber/customer-mobile exec expo export -p web --output-dir dist ;;
  admin)    pnpm --filter @barber/admin-dashboard run build ;;
  *) echo "unknown app: $app" >&2; exit 1 ;;
esac
