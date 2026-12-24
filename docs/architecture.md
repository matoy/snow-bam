# Architecture & Security

## System Overview

Snow-BAM is a TypeScript monorepo (`npm workspaces`, Node.js 26):

- **`packages/shared`**: Shared Zod 4 schemas, CMDB/Centreon/Diagram/Branding types, pure **8-role RBAC evaluator**, **Health Roll-up Engine** (with HA redundancy groups), and icon catalog/inference rules.
- **`apps/api`**: Fastify 5 REST API (`@fastify/compress`, `@fastify/rate-limit`, targeted `bodyLimit`), Drizzle ORM (`node-postgres`) with automatic advisory-locked migrations, AES-256-GCM secret vault, Microsoft Entra ID OIDC (`openid-client`, Authorization Code + PKCE `S256`), modular connectors & services, background scheduler, backup/restore service, notification dispatcher, and static SPA serving.
  - `src/connectors/servicenow/`: `utils.ts`, `client.ts`, `mapper.ts`, `change-requests.ts`, `enrichment.ts`, `relations.ts`, `live.ts`, `mock.ts`
  - `src/connectors/centreon/`: `urls.ts`, `mapper.ts`, `live.ts`, `mock.ts`
  - `src/services/diagram/`: `matching.ts`, `scope.ts`, `health-batch.ts`, `builder.ts`
  - `src/services/sync/`: `progress.ts`, `persistence.ts`, `runner.ts`
  - `src/routes/admin/`: `system.routes.ts`, `connectors.routes.ts`, `database.routes.ts`
  - `src/routes/applications/`: `helpers.ts`, `catalog.routes.ts`, `detail.routes.ts`
  - `src/routes/governance/`: `helpers.ts`, `users.routes.ts`, `domains.routes.ts`, `teams.routes.ts`
  - `src/openapi/`: route catalog and OpenAPI 3.1 generator built from the request Zod schemas (see [REST API](api.md))
- **`apps/web`**: React 19 + Vite 8 (Rolldown vendor `codeSplitting` + `React.lazy` routes) + Tailwind CSS v4 + `@xyflow/react` v13 + `@dagrejs/dagre` v3 + `html-to-image` v2 + `lucide-react` v1 + `i18next` (`en`, `fr`, `es`, `de`) + TanStack Query + global `ErrorBoundary` & unified `ToastProvider` (`useToast`).
  - Feature modules: `src/features/admin/`, `src/features/canvas/` (incl. `buildFlowElements.ts`, `useCanvasActions.ts`), `src/features/catalog/`, `src/features/domains/`, `src/features/downtime/`, `src/features/governance/`
- **`e2e`**: Playwright Chromium browser end-to-end test suite (14 workflows, including `@axe-core/playwright` WCAG 2.2 AA audit).

## Zero Filesystem Persistence

All state is persisted in PostgreSQL (`user_sessions`, `oidc_auth_states`, `app_settings`, `audit_logs`, `notifications`, `db_snapshots`, `cmdb_sync_runs`, `domains`, `domain_memberships`, `teams`, `team_memberships`, `cmdb_items`, `cmdb_relations`, `centreon_status_cache`, `component_centreon_bindings`, `environment_diagrams`, `diagram_nodes`, `diagram_edges`, `diagram_annotations`, `diagram_redundancy_groups`, `downtime_executions`, `rate_limit_counters`). The production container runs with `read_only: true`, non-root user `node`, `cap_drop: [ALL]`, and `no-new-privileges:true`.

## Security Hardening

- **Secrets & Encryption**: Only bootstrap parameters (`DATABASE_URL`, `APP_ENCRYPTION_KEY`, `SESSION_SECRET`, `APP_BASE_URL`, initial break-glass admin credentials) are supplied via environment variables. All connector, OIDC, SMTP, Microsoft Graph, and webhook secrets are encrypted in PostgreSQL using **AES-256-GCM** with random 12-byte IVs and authentication tags. Admin API responses only return masked previews (strictly write-only).
- **HTTP Protections & Caching**:
  - **Security headers**: Helmet CSP + `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`.
  - **Static asset caching**: Hashed Vite bundles under `/assets/*` are served with `Cache-Control: public, max-age=31536000, immutable`; `index.html` is served with `Cache-Control: no-cache`.
  - **HTTPS Session Cookie**: Automatically uses the `__Host-snow_bam_session` prefix (`HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/`) when `APP_BASE_URL` uses `https://` (with backward-compatible read fallback).
  - **Client address**: `X-Forwarded-For` is only read from the proxies declared in `TRUST_PROXY` (see [Configuration](configuration.md#trusted-proxies)), so a client cannot forge the address used by rate limits.
  - **Rate-limiting** (`@fastify/rate-limit`, opt-in per sensitive route, fixed windows counted in PostgreSQL and shared by all instances): `POST /api/v1/auth/login` (25/min), `POST /api/v1/auth/impersonate` & `/stop` (20/min), `POST /api/v1/downtimes/execute` (20/min), `POST /api/v1/admin/db/import` & `/snapshots/:id/restore` (10/min), `POST /api/v1/admin/db/import/preview` & `GET /snapshots/:id/preview` (20/min), and connector/OIDC/notification test endpoints (20/min).
  - **Payload Limits**: `2 MiB` global `bodyLimit`, overridden to `50 MiB` solely on `POST /api/v1/admin/db/import` and `POST /api/v1/admin/db/import/preview`.
  - **Compression**: `@fastify/compress` enabled for responses ≥ 1 KiB.
  - **CSRF Defense**: State-changing requests reject `Sec-Fetch-Site: cross-site` and validate `Origin` (falling back to `Referer`) against `APP_BASE_URL` and request `Host`.
  - **Password hashing**: `scrypt` runs asynchronously and does not block other requests during a login. Unknown, non-local, or passwordless accounts still pay one `scrypt` verification, so response times do not reveal which emails exist.
  - **Post-login redirects**: the OIDC `redirect` parameter is reduced to a same-origin path; absolute, protocol-relative, backslash (`/\host`) and control-character variants fall back to `/`.
  - **Session & OIDC State Hygiene**: `hydrateAuthUser` runs user/domain/team lookups in parallel; expired `user_sessions` and `oidc_auth_states` are pruned automatically every hour by the background scheduler.
  - **Idle Session Timeout**: sessions without user activity for `SESSION_IDLE_TIMEOUT_MINUTES` (default 480) are rejected and pruned. `last_seen_at` is refreshed at most once a minute, and passive polling requests (`X-Snow-Bam-Passive`) never extend a session.
- **Database Indexes**: Includes dedicated indexes on `user_sessions(expires_at)`, `oidc_auth_states(expires_at)`, `cmdb_sync_runs(scope, started_at DESC)`, `diagram_redundancy_groups(environment_item_id)`, `diagram_edges(environment_item_id)`, and `diagram_annotations(environment_item_id)`.
- **Backup Integrity & Dry-Run**: `snow-bam-backup` v1 exports are validated with strict Zod schemas, include a **SHA-256 checksum** (backwards-compatible with legacy v1 backups without checksum), support **dry-run diff preview** (`previewDatabaseBackup`), use async `zlib.gzip`/`gunzip` with a **100 MiB anti zip-bomb limit**, restore atomically inside a single PostgreSQL transaction (no silent conflict skipping), create a pre-import safety snapshot, preserve the acting Global Admin's active session, and merge audit logs without ever deleting existing entries.
- **Supply Chain & Runtime Image**: `Dockerfile` uses `node:26-alpine` with `apk upgrade --no-cache` and removes `npm`/`corepack`/`yarn` from the runtime stage to eliminate bundled CVE surface.

## Running Several Instances

Instances share nothing but PostgreSQL:

- **Scheduled jobs** (ServiceNow sync, Centreon polling, snapshots) and migrations take a PostgreSQL advisory lock, so only one instance runs each job. The lock is released automatically if that instance stops.
- **Rate limits** are counted in the `rate_limit_counters` table. It is `UNLOGGED`: counters restart from zero after a database crash, which is acceptable for short windows.
- **Health cache**: each instance keeps the Centreon statuses in memory and reloads them when another instance has refreshed them.

## 8-Role Orthogonal RBAC & Impersonation

Users can belong to **multiple domains** and **multiple teams** simultaneously:

| Role             | Scope                 | Capabilities                                                                                          |
| :--------------- | :-------------------- | :---------------------------------------------------------------------------------------------------- |
| `GLOBAL_ADMIN`   | Global                | System settings & encrypted secrets, domains, global roles, backups, impersonation, audit logs, R/W   |
| `GLOBAL_EDITOR`  | Global                | Edit all modeled apps & environments, assign apps to domains/teams (no admin settings/secrets)        |
| `GLOBAL_READER`  | Global                | Read-only access across all domains, teams, and modeled apps                                          |
| `DOMAIN_MANAGER` | Assigned Domain(s)    | Manage teams, assign `DOMAIN_VIEWER`/`TEAM_MANAGER`, assign apps to domain/teams, full edit in domain |
| `DOMAIN_VIEWER`  | Assigned Domain(s)    | Read-only across all apps in assigned domain(s) and their teams                                       |
| `TEAM_MANAGER`   | Assigned Team(s) only | Manage team members (including email pre-provisioning), edit team's apps                              |
| `TEAM_EDITOR`    | Assigned Team(s) only | Edit diagrams, icons, annotations, HA pools, and bindings on team's apps                              |
| `TEAM_VIEWER`    | Assigned Team(s) only | Read-only on team's apps                                                                              |

- **Admin Impersonation**: Global Admins can impersonate any `ACTIVE` or `INVITED` user to inspect exact RBAC visibility and behavior. Every action remains audited under the real Global Admin account, and a persistent banner provides one-click exit.
- **Downtime Safeguard**: Any authenticated user (including `TEAM_VIEWER` and `GLOBAL_READER`) can initiate a **CHG-backed Centreon downtime** via `/downtime`; if the user does not hold edit access on the target app, a mandatory **App Owner coordination safeguard** modal and audit record are enforced.

## Health Roll-Up & HA Redundancy Pools

- Severity order: `CRITICAL` > `WARNING` > `UNKNOWN` > `OK` > `UNMONITORED`.
- `informational` components and Data Interfaces are excluded from parent roll-up.
- **HA Redundancy Groups**: if a group has `minHealthy = k`:
  - All critical members `OK` → `OK`
  - Healthy count ≥ `k` and at least one member degraded/down → **`WARNING` (Degraded)**
  - Healthy count < `k` → **`CRITICAL`** (when any member is `CRITICAL`)
- Single points of failure (nodes outside any group, such as an unclustered load balancer) escalate directly to parent status.
