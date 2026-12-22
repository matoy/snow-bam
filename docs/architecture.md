# Architecture & Security

## System Overview

Snow-BAM is a TypeScript monorepo (`npm workspaces`):

- **`packages/shared`**: Shared Zod schemas, CMDB/Centreon/Diagram types, pure **8-role RBAC evaluator**, **Health Roll-up Engine** (with HA redundancy groups), and icon catalog/inference rules.
- **`apps/api`**: Fastify 5 REST API, Drizzle ORM (`node-postgres`) with automatic advisory-locked migrations, AES-256-GCM secret vault, Microsoft Entra ID OIDC (`openid-client`, Authorization Code + PKCE `S256`), ServiceNow & Centreon 26.10 connectors (Live & Mock), notification dispatcher, and static SPA serving.
- **`apps/web`**: React 19 + Vite + Tailwind CSS v4 + `@xyflow/react` + `@dagrejs/dagre` + `html-to-image` + `i18next` (`en`, `fr`, `es`, `de`) + TanStack Query.
- **`e2e`**: Playwright browser end-to-end test suite.

## Zero Filesystem Persistence

All state is persisted in PostgreSQL (`user_sessions`, `oidc_auth_states`, `app_settings`, `audit_logs`, `notifications`, `domains`, `domain_memberships`, `teams`, `team_memberships`, `cmdb_items`, `cmdb_relations`, `centreon_status_cache`, `component_centreon_bindings`, `environment_diagrams`, `diagram_nodes`, `diagram_edges`, `diagram_annotations`, `diagram_redundancy_groups`, `downtime_executions`). The production container runs with `read_only: true`, non-root user `node`, `cap_drop: [ALL]`, and `no-new-privileges:true`.

## Secrets & Encryption

Only bootstrap parameters (`DATABASE_URL`, `APP_ENCRYPTION_KEY`, `SESSION_SECRET`, `APP_BASE_URL`, initial break-glass admin credentials) are supplied via environment variables. All connector, OIDC, SMTP, Microsoft Graph, and webhook secrets are encrypted in PostgreSQL using **AES-256-GCM** with random 12-byte IVs and authentication tags. Admin API responses only return `{ hasValue: boolean, masked: "••••••••" | null }` (strictly write-only).

## 8-Role Orthogonal RBAC

Users can belong to **multiple domains** and **multiple teams** simultaneously:

| Role             | Scope                 | Capabilities                                                                                          |
| :--------------- | :-------------------- | :---------------------------------------------------------------------------------------------------- |
| `GLOBAL_ADMIN`   | Global                | System settings & encrypted secrets, domains, global roles, audit logs, full read/write               |
| `GLOBAL_EDITOR`  | Global                | Edit all modeled apps & environments, assign apps to domains/teams (no admin settings/secrets)        |
| `GLOBAL_READER`  | Global                | Read-only access across all domains, teams, and modeled apps                                          |
| `DOMAIN_MANAGER` | Assigned Domain(s)    | Manage teams, assign `DOMAIN_VIEWER`/`TEAM_MANAGER`, assign apps to domain/teams, full edit in domain |
| `DOMAIN_VIEWER`  | Assigned Domain(s)    | Read-only across all apps in assigned domain(s) and their teams                                       |
| `TEAM_MANAGER`   | Assigned Team(s) only | Manage team members (including email pre-provisioning), edit team's apps                              |
| `TEAM_EDITOR`    | Assigned Team(s) only | Edit diagrams, icons, annotations, HA pools, and bindings on team's apps                              |
| `TEAM_VIEWER`    | Assigned Team(s) only | Read-only on team's apps                                                                              |

Any authenticated user (including `TEAM_VIEWER` and `GLOBAL_READER`) can initiate a **CHG-backed Centreon downtime** via `/downtime`; if the user does not hold edit access on the target app, a mandatory **App Owner coordination safeguard** modal and audit record are enforced.

## Health Roll-Up & HA Redundancy Pools

- Severity order: `CRITICAL` > `WARNING` > `UNKNOWN` > `OK` > `UNMONITORED`.
- `informational` components and Data Interfaces are excluded from parent roll-up.
- **HA Redundancy Groups**: if a group has `minHealthy = k`:
  - All critical members `OK` → `OK`
  - Healthy count ≥ `k` and at least one member degraded/down → **`WARNING` (Degraded)**
  - Healthy count < `k` → **`CRITICAL`** (when any member is `CRITICAL`)
- Single points of failure (nodes outside any group, such as an unclustered load balancer) escalate directly to parent status.
