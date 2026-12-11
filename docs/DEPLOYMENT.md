# Deployment

## Components

| Component | Artifact | Notes |
|---|---|---|
| API | Docker image from `infrastructure/docker/api.Dockerfile` (build context: repo root) | stateless, scale horizontally behind a TLS load balancer; Socket.IO needs sticky sessions (or the Redis adapter — see *Scaling*) |
| Job workers | same image with `JOBS_ENABLED=true` | at least one replica; API replicas can run with `JOBS_ENABLED=false` |
| PostgreSQL 16 | managed instance | extensions `citext`, `btree_gist`; daily backups + PITR |
| Redis 7 | managed instance | BullMQ queues and schedulers (AOF persistence) |
| Admin dashboard | static files (`apps/admin-dashboard/dist`) | any static host/CDN with SPA fallback to `index.html` |
| Mobile apps | EAS builds (`apps/business-mobile`, `apps/customer-mobile`) | store releases; `EXPO_PUBLIC_API_URL` per build profile |

## 1. Database

1. Create the roles (once per cluster) with `infrastructure/postgres/init-roles.sh`, which reads
   `DB_OWNER_PASSWORD` and `DB_APP_PASSWORD` from the environment:
   * `barber_owner` — owns the schema and runs migrations (no superuser);
   * `app_runtime` — NOLOGIN group that receives the DML grants;
   * `barber_app` — the API's login role, member of `app_runtime`, **NOBYPASSRLS**.
2. Create the database owned by `barber_owner` and enable `citext` and `btree_gist` (the first migration
   does `CREATE EXTENSION IF NOT EXISTS`; on managed services allow-list them first).
3. Run migrations as the owner:

   ```bash
   MIGRATION_DATABASE_URL=postgresql://barber_owner:…@host:5432/barber pnpm db:migrate
   ```

   Migrations are forward-only SQL (`apps/api/prisma/migrations`). Run them as a release step before the new API version starts.
4. Point the API at `DATABASE_URL=postgresql://barber_app:…@host:5432/barber` (use `?sslmode=require` and a pooler such as PgBouncer in **transaction** mode; tenant context uses transaction-local settings, so transaction pooling is safe).

## 2. Environment variables (API and workers)

Validated at start-up by `packages/configuration`; the process refuses to start on invalid values.
Never commit real values — `.env.example` documents every key.

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` (disables Swagger, enforces the rules below) |
| `PORT` | `3000` |
| `DATABASE_URL` | `barber_app` connection string |
| `MIGRATION_DATABASE_URL` | `barber_owner` connection string (release job only) |
| `REDIS_URL` | `rediss://…` |
| `JWT_ACCESS_SECRET`, `JWT_CUSTOMER_ACCESS_SECRET`, `OTP_HMAC_SECRET`, `REFRESH_TOKEN_HMAC_SECRET` | distinct random values, ≥ 32 chars each (`openssl rand -base64 48`), from a secret manager |
| `JWT_ACCESS_TTL_SECONDS` / `REFRESH_TOKEN_TTL_DAYS` | `900` / `30` |
| `SMS_DRIVER` | `http` (`console` is rejected in production) |
| `SMS_HTTP_URL`, `SMS_HTTP_API_KEY`, `SMS_SENDER_ID` | your gateway; the API POSTs `{ to, body, sender }` as JSON with `Authorization: Bearer <key>` — put a small adapter in front if your Egyptian SMS provider has a different contract |
| `PUSH_DRIVER` | `fcm` (`log` is rejected in production) |
| `FCM_SERVICE_ACCOUNT_BASE64` | base64 of the Firebase service-account JSON |
| `JOBS_ENABLED` | `true` on worker replicas, `false` elsewhere |
| `CORS_ORIGINS` | the admin dashboard origin(s), comma separated (mobile apps don't need CORS) |
| `STORAGE_DRIVER` | `s3` (`local` is rejected in production) |
| `S3_BUCKET`, `S3_REGION` | the bucket for logos and staff photos. Objects are written under `salons/<salon_id>/…` with immutable cache headers; the bucket (or a CDN in front of it) must allow public read of those keys |
| `S3_ENDPOINT`, `S3_FORCE_PATH_STYLE` | only for S3-compatible stores (MinIO, Cloudflare R2, DigitalOcean Spaces); MinIO needs `S3_FORCE_PATH_STYLE=true` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | omit to use the instance/task IAM role |
| `PUBLIC_UPLOADS_URL` | public base URL the stored keys are served from, e.g. `https://cdn.example.com` (required with `s3`) |

## 3. API

```bash
docker build -f infrastructure/docker/api.Dockerfile -t barber-api:<version> .
docker run --env-file prod.env -p 3000:3000 barber-api:<version>
```

* Health check: `GET /api/v1/health` (checks the database).
* The app sets `trust proxy` (one hop) and Helmet headers; terminate TLS at the load balancer.
* Logs go to stdout. Each response carries `x-request-id`; error bodies include it as `request_id`.
* Throttling uses in-memory counters per instance — see *Known limitations* in the README.

## 4. Platform admin bootstrap

The first platform admin is created with a script (credentials only from the environment, never logged):

```bash
ADMIN_PHONE=+2010XXXXXXXX ADMIN_NAME="Ops" ADMIN_PASSWORD='<at least 12 chars>' pnpm --filter @barber/api admin:create
```

## 5. Admin dashboard

```bash
VITE_API_URL=https://api.example.com/api/v1 pnpm --filter @barber/admin-dashboard build
```

Serve `apps/admin-dashboard/dist` with SPA fallback and strict headers, for example:

```
Content-Security-Policy: default-src 'self'; connect-src https://api.example.com; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

The dashboard keeps the refresh token in `sessionStorage`, so the CSP matters. Add the origin to `CORS_ORIGINS`.

## 6. Mobile apps (Expo / EAS)

1. `eas init` in each app and set the bundle ids in `app.json` (`eg.barberly.customer`, `eg.barberly.business` are placeholders).
2. Per build profile set `EXPO_PUBLIC_API_URL=https://api.example.com/api/v1` (`eas.json` → `env`).
3. **Push**: the customer app registers the native device token. Android uses FCM directly — add
   `google-services.json` (`android.googleServicesFile`). iOS returns an APNs token; to deliver through FCM
   add the Firebase iOS SDK (e.g. `@react-native-firebase/messaging`) in a development build and register
   the FCM token instead, and upload the APNs key to Firebase.
4. `eas build -p android|ios --profile production`, then `eas submit`.

Arabic is the default language and the apps force RTL layout when Arabic is active.

## 7. Scaling notes

* Socket.IO: with more than one API replica, enable sticky sessions on the load balancer, or add the
  Socket.IO Redis adapter so `queue.updated` events reach clients on every replica.
* BullMQ schedulers are idempotent (`upsertJobScheduler`), so several workers can start safely; jobs use
  `SKIP LOCKED` / per-salon locks.

## 8. Backups and data

* PostgreSQL PITR + daily snapshots; test restores. Financial tables are append-only, so restores are auditable.
* Never use production data in development or tests; `pnpm db:seed` creates a demo salon through the API.

## Free trial server (Render + Neon)

For trying the platform with test users only, not for real customers. Everything runs on free tiers.

| Piece | Where | Notes |
|---|---|---|
| PostgreSQL | Neon free project | Does not expire. Its owner role can create roles, and the roles it creates do not bypass RLS. |
| API + jobs | Render free web service (Docker) | Sleeps after 15 minutes idle. The first request after that takes about a minute. |
| Redis | Render free Key Value | Queues and rate limits; not persisted. |
| Business / customer / admin web | Three Render static sites | Built with the API address baked in. |

`render.yaml` at the repository root describes all of it.

### Steps

1. In Neon, create a project in the Frankfurt region. Copy its connection string (the owner role, the direct or pooled host both work).
2. In Render, choose **New → Blueprint** and connect this repository and branch.
3. Render asks for the values marked `sync: false`:
   - `MIGRATION_DATABASE_URL`: the Neon connection string.
   - `ADMIN_PHONE`: an Egyptian mobile number in +20 form.
   - `ADMIN_PASSWORD`: at least 12 characters.
4. Deploy. Render generates the other secrets itself.

If Render reports a service name as taken, change the `k7q2` suffix in every place it appears in `render.yaml`. The service names fix the public addresses, which both CORS and the web builds use.

### What the container does at start (`apps/api/src/release.ts`)

1. Connects as the Neon owner on the direct (non-pooler) host.
2. Creates the `app_runtime` and `barber_app` roles if they are missing, and sets `barber_app`'s password to `DB_APP_PASSWORD`.
3. Refuses to start if `barber_app` can bypass RLS.
4. Runs `prisma migrate deploy`.
5. Creates or updates the SUPER_ADMIN from `ADMIN_PHONE` / `ADMIN_PASSWORD`.
6. Starts the API as `barber_app`, so RLS applies.

Each step is idempotent, so restarts and redeploys are safe.

### Demo mode (`DEMO_MODE=true`)

There is no SMS provider on the trial server. Instead:

- The OTP send endpoints return the code as `demo_code`.
- The apps show the code on screen and fill it in.
- Push notifications are only logged.
- Uploads are stored on the container disk. They are lost on every redeploy or restart.

Demo mode is also the only way production accepts the console SMS, log push and local storage drivers. Never turn it on where real customers sign in.

### No card: run the trial on your own computer

`infrastructure/trial/` runs the same images with Docker Compose on one machine. Three free Cloudflare quick tunnels give it public links. This needs no account and no card. See `infrastructure/trial/README.md`.

## Local development

```bash
cp .env.example .env                 # fill in local secrets
docker compose -f infrastructure/docker/docker-compose.yml up -d
pnpm install && pnpm build:packages
pnpm db:migrate && pnpm db:seed      # prints the demo owner login
pnpm dev:api                         # http://localhost:3000/api/docs
pnpm --filter @barber/customer-mobile start
pnpm --filter @barber/business-mobile start
pnpm --filter @barber/admin-dashboard dev
```
