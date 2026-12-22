# Snow-BAM

**Snow-BAM** is an open-source, containerized web platform that integrates with **ServiceNow CMDB** (application architecture source of truth) and **Centreon 26.10** (monitoring & health source of truth) via REST APIs.

All persistent state — sessions, OIDC PKCE states, encrypted secrets, RBAC, CMDB graph caches, Centreon health caches, diagram layouts, third-party/external components, annotations, zones, HA redundancy groups, notifications, downtime executions, and audit logs — lives strictly in **PostgreSQL** (zero local filesystem persistence).

## Key Features

- **3-Level Drill-Down**: Business Application Catalog (filterable by `u_it_domain`, `u_business_criticality`, operational status, owner, support group, and health) → Business Application Detail (Environments + optional Data Interfaces hidden by default) → Interactive Architecture Canvas (`@xyflow/react`).
- **HA Redundancy Pools**: Group redundant components (for example, web frontends behind a load balancer) with configurable `minHealthy` quorum so a single node outage reports **Warning (Degraded)** rather than **Critical**.
- **Centreon 26.10 Integration**: Hybrid caching + on-demand **Refresh Centreon Live** for displayed items, auto-matching + manual Host/Service bindings (ideal for shared hosts and databases).
- **Approved CHG Downtimes**: Schedule maintenance windows across modeled environments directly from ServiceNow Change Requests (`change_request`), with safe target previews, mandatory **App Owner coordination safeguard** for non-editors/read-only roles, and configurable notifications.
- **Configurable Change Notifications**: Master disable toggle, configurable ServiceNow IT Owner lookup level (`business_app` / `business_service` / fallbacks) and field name, granular recipient checkboxes (IT Owner, Domain Managers, Team Managers, optional Team Editors, static emails), and channels (In-App, SMTP, **Microsoft Graph API M365**, HTTP Webhook).
- **8-Role Orthogonal RBAC & Entra ID OIDC**: Composable roles with multi-domain & multi-team membership (`GLOBAL_ADMIN`, `GLOBAL_EDITOR`, `GLOBAL_READER`, `DOMAIN_MANAGER`, `DOMAIN_VIEWER`, `TEAM_MANAGER`, `TEAM_EDITOR`, `TEAM_VIEWER`), email pre-provisioning before first SSO login, and strict team isolation.
- **Customization & Annotations**: Curated vendor icon set (Azure, Cisco, Meraki, VMware, F5, Palo Alto, PostgreSQL, Oracle, MSSQL, MariaDB, VPN, Linux, Windows, External), third-party CMDB CI pinning, external components, sticky notes, colored zones, and PNG/SVG export.
- **Multilingual & Accessible**: English (default), French, Spanish, and German UI with Light/Dark themes and built-in searchable Online Help (`/help` + contextual `?` drawer).
- **Security & DevSecOps**: AES-256-GCM encrypted write-only secrets, non-root `read_only: true` Docker container, GitHub Actions CI with Vitest, Postgres integration tests, Playwright E2E, Gitleaks, CodeQL, `npm audit`, Trivy, and SPDX SBOM generation.

## Quick Start (Docker Compose)

1. Copy `.env.example` to `.env` and set strong random values for `APP_ENCRYPTION_KEY`, `SESSION_SECRET`, `POSTGRES_PASSWORD`, and `BOOTSTRAP_ADMIN_PASSWORD`.
2. Start PostgreSQL and Snow-BAM:
   ```bash
   docker compose up -d --build
   ```
3. Open `http://localhost:8080` and sign in with your bootstrap Global Admin account (`DEFAULT_CONNECTOR_MODE=mock` loads a generic enterprise demo dataset immediately).

## Local Development

```bash
npm install
npm run build
# Requires PostgreSQL running on DATABASE_URL
npm run dev
```

## Testing

```bash
npm run typecheck
npm run lint
npm run test
npm run test:e2e
```

## Documentation

- [Architecture & Security](docs/architecture.md)
- [CMDB Relationship Model](docs/cmdb-model.md)
- [Configuration & Entra ID OIDC](docs/configuration.md)
- [Deployment & Operations](docs/deployment.md)
- [CI/CD & DevSecOps Pipeline](docs/ci-cd.md)

## License

MIT
