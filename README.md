# Snow-BAM

**Snow-BAM** is an open-source, containerized web platform that integrates with **ServiceNow CMDB** (application architecture source of truth) and **Centreon 26.10** (monitoring & health source of truth) via REST APIs.

All persistent state — sessions, OIDC PKCE states, encrypted secrets, RBAC, CMDB graph caches, Centreon health caches, diagram layouts, third-party/external components, annotations, zones, HA redundancy groups, branding presets, database snapshots, notifications, downtime executions, and audit logs — lives strictly in **PostgreSQL 18** (zero local filesystem persistence).

## Key Features

- **Domains Overview & 3-Level Drill-Down**: Dedicated **Domains Overview** (`/domains`) with aggregated health roll-ups and tri-state supervision filters → Business Application Catalog (filterable by `u_it_domain`, `u_business_criticality`, managed-by group, operational status, owner, support group, and health) → Business Application Detail (Environments + optional Data Interfaces hidden by default) → Interactive Architecture Canvas (`@xyflow/react` v13 + `@dagrejs/dagre` v3).
- **CMDB Schema Editor**: Configure ServiceNow CI classes, relationship rules, traversal directions, and diagram visibility directly in **Admin Settings → ServiceNow**, pre-populated with a ready-to-use default schema.
- **HA Redundancy Pools**: Group redundant components (for example, web frontends behind a load balancer) with configurable `minHealthy` quorum so a single node outage reports **Warning (Degraded)** rather than **Critical**.
- **Centreon 26.10 Integration**: Hybrid caching + on-demand **Refresh Centreon Live** for displayed items, configurable parallel API page fetching (`syncConcurrency`), auto-matching + manual Host/Service bindings (ideal for shared hosts and databases).
- **Approved CHG Downtimes**: Schedule maintenance windows across modeled environments directly from ServiceNow Change Requests (`change_request`), with safe target previews, mandatory **App Owner coordination safeguard** for non-editors/read-only roles, and configurable notifications.
- **Configurable Change Notifications**: Master disable toggle, independent ServiceNow IT Owner lookup fields for Business App and Business Service with fallbacks, granular recipient checkboxes (IT Owner, Domain Managers, Team Managers, optional Team Editors, Business Service stakeholders mailing list, static emails), and channels (In-App, SMTP, **Microsoft Graph API M365**, HTTP Webhook).
- **8-Role Orthogonal RBAC, Entra ID OIDC & Impersonation**: Composable roles with multi-domain & multi-team membership (`GLOBAL_ADMIN`, `GLOBAL_EDITOR`, `GLOBAL_READER`, `DOMAIN_MANAGER`, `DOMAIN_VIEWER`, `TEAM_MANAGER`, `TEAM_EDITOR`, `TEAM_VIEWER`), email pre-provisioning before first SSO login, and audited **Global Admin impersonation** of `ACTIVE` / `INVITED` accounts.
- **Database Backup, Restore & Snapshots**: Gzip-compressed **PostgreSQL** export/import (`snow-bam-backup` v1) with strict Zod schema validation, **SHA-256 integrity checksums**, **dry-run diff preview** before restore/import, async compression with a **100 MiB anti zip-bomb limit**, atomic transactional restore with automatic pre-import safety snapshot, admin session preservation, audit log and notification backup, and configurable recurring snapshots.
- **Background Auto-Refresh Scheduler**: Live-configurable ServiceNow CMDB auto-sync, Centreon polling, recurring database snapshots, and automatic hourly pruning of expired sessions and OIDC states.
- **Appearance & Branding**: Preset light/dark themes, custom primary/hover accents, application title, and sanitized custom logo upload (PNG, JPEG, WebP, SVG ≤ 250 KB) stored in PostgreSQL.
- **Customization & Annotations**: Curated vendor icon catalog (Azure, Cisco, Meraki, VMware, F5, Palo Alto, PostgreSQL, Oracle, MSSQL, MariaDB, VPN, Linux, Windows, External), third-party CMDB CI pinning, external components, sticky notes, colored zones, and PNG/SVG export (`html-to-image` v2).
- **Multilingual & Accessible**: English (default), French, Spanish, and German UI with locale-aware dates and automated checks for missing keys and hardcoded text, Light/Dark themes, global `ErrorBoundary` + accessible `ToastProvider`, and built-in searchable Online Help (`/help` + contextual `?` drawer).
- **Security & DevSecOps**: AES-256-GCM encrypted write-only secrets, `__Host-` HTTPS session cookies, `Permissions-Policy`, immutable asset caching, rate limits shared by all instances through PostgreSQL, configurable trusted proxies (`TRUST_PROXY`), `@fastify/compress`, targeted `bodyLimit` (2 MiB global / 50 MiB import & preview), CSRF protection (`Sec-Fetch-Site` + `Origin` + `Referer`), hardened non-root `node:26-alpine` `read_only: true` Docker container, Trunk-Based GitHub Actions CI → GHCR `:dev` image (`publish-dev.yml`) → zero-rebuild approved `:prod` promotion & GitHub Release (`promote-prod.yml`) ready for **Azure App Service**, blocking Vitest coverage gates on every package, Playwright E2E + `axe-core` WCAG 2.2 AA audit, Gitleaks, CodeQL, `npm audit`, Trivy FS & Image, Syft SPDX SBOM, and grouped Dependabot.

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` and set strong random values for `APP_ENCRYPTION_KEY`, `SESSION_SECRET`, `POSTGRES_PASSWORD`, and `BOOTSTRAP_ADMIN_PASSWORD`.
2. Start PostgreSQL and Snow-BAM:
   ```bash
   docker compose up -d --build
   ```

> **Existing installation on PostgreSQL 16?** Follow the [database upgrade procedure](docs/deployment.md#upgrading-postgresql-16-to-18) before running this command. The Compose file now uses a new volume, so the application would otherwise start with an empty database.

3. Open `http://localhost:8080` and sign in with your bootstrap Global Admin account (`DEFAULT_CONNECTOR_MODE=mock` loads a generic enterprise demo dataset immediately).

## Local Development

```bash
npm install
npm run build
# Requires PostgreSQL running on DATABASE_URL
npm run dev
```

## Testing & Quality

```bash
npm run verify:local   # pre-push check: format:check + build shared + typecheck + lint + unit tests
npm run format:check
npm run typecheck
npm run lint           # ESLint 10 with --max-warnings 0 (type-aware, React Hooks, JSX accessibility)
npm run test           # shared + api + web unit/component/integration tests
npm run test:coverage  # enforces coverage thresholds on every package (requires DATABASE_URL)
npm run test:e2e       # 14 Playwright Chromium E2E workflows (incl. axe-core WCAG 2.2 AA audit)
npm run test:load      # read-only load test against a running instance (on demand)
npm run test:mutation  # mutation tests of the RBAC, health roll-up, CMDB matching/scope and change resolution rules (on demand)
npm run docs:api       # regenerate docs/openapi.json after changing a route
```

Without `DATABASE_URL`, the API integration tests are skipped and `test:coverage` fails its thresholds. See [Local testing](docs/ci-cd.md#local-testing) for a disposable database and the load test settings.

## Documentation

- [Architecture & Security](docs/architecture.md)
- [REST API](docs/api.md) ([OpenAPI reference](docs/openapi.json))
- [CMDB Relationship Model](docs/cmdb-model.md)
- [Configuration & Entra ID OIDC](docs/configuration.md)
- [Deployment & Operations](docs/deployment.md)
- [CI/CD & DevSecOps Pipeline](docs/ci-cd.md)
- [Security Policy](SECURITY.md)

## License

MIT
