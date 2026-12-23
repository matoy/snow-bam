# CI/CD & DevSecOps Pipeline

Snow-BAM follows a **Trunk-Based / GitHub Flow** workflow using **GitHub Actions** (Node.js 26, v7 core actions) and **GitHub Container Registry (GHCR)**:

```mermaid
flowchart LR
    Issue["Feature Issue"] --> PR["Short-lived PR Branch"]
    PR --> Quality["Typecheck, ESLint 10 Strict, Prettier"]
    PR --> Tests["Vitest Coverage Gates (API + Web) + Postgres 16"]
    PR --> E2E["Playwright Chromium E2E (11 Flows incl. axe-core)"]
    PR --> Sec["Gitleaks, CodeQL, npm audit, Trivy FS/Image, SBOM"]
    Quality & Tests & E2E & Sec --> Merge["Merge to main"]
    Merge --> GHCR["Publish Immutable Image (GHCR, gated by CI)"]
    GHCR --> Staging["SSH Staging Deploy (/readyz + Auto-Rollback)"]
    Staging --> Tag["Release Tag v*.*.*"]
    Tag --> VerifyTag["CI Gate (workflow_call)"]
    VerifyTag --> Prod["Protected Production Promotion (Auto-Rollback)"]
```

## Blocking Gates on Every Pull Request (`ci.yml`)

1. **Quality (`quality`)**: Strict TypeScript compilation, ESLint 10 (`--max-warnings 0`, including `react-hooks/set-state-in-effect`), Prettier format check.
2. **Unit & Integration (`unit-integration`)**: `npm run test:coverage` runs:
   - **`@snow-bam/shared`**: RBAC, Health Roll-up, and Icon Catalog tests.
   - **`@snow-bam/api`**: Unit, connector (mocked ServiceNow & Centreon submodules), security (CSRF, `__Host-` HTTPS cookie, rate-limit, bodyLimit, `Permissions-Policy`, OIDC PKCE), backup/restore (Zod, SHA-256, dry-run preview, zip-bomb guard, atomic rollback), scheduler, notification, and real PostgreSQL 16 integration tests with blocking Vitest v8 coverage thresholds (**lines ≥ 75%**, **statements ≥ 75%**, **functions ≥ 70%**, **branches ≥ 65%**).
   - **`@snow-bam/web`**: Vitest + `jsdom` + Testing Library component/lib tests (`HealthBadge`, `ModalDialog`, `ErrorBoundary`, `ToastProvider`, `MultiSelectFilter`, `TriStateFilter`, `DatabaseSettingsTab`, `SyncProgressPanel`, `AppearanceSettingsTab`, `UserEmailPicker`, `apiFetch`, `ThemeProvider`) plus automated **4-locale i18n key parity** validation (`en`, `fr`, `es`, `de`), with blocking coverage thresholds (**lines ≥ 55%**, **statements ≥ 55%**, **functions ≥ 50%**, **branches ≥ 45%**).
3. **Browser E2E (`e2e`)**: Full production build (Vite 8 Rolldown) + Playwright Chromium suite verifying **11 end-to-end workflows**:
   - Login, dark mode toggle, and 4-language switching
   - ServiceNow catalog filters & Data Interfaces hidden by default
   - Level 3 Canvas (HA Degraded mode, live Centreon refresh, external component, note, zone, save & reload persistence)
   - Approved CHG downtime scheduling & history
   - Online Help Center & contextual help drawer
   - Governance & masked admin secrets
   - Domains overview & navigation
   - RBAC & Admin Impersonation (`/admin` blocked, App Owner safeguard triggered on `/downtime`, clean exit)
   - Database Backup & Restore UI (create snapshot, dry-run diff preview, restore, pre-import safety snapshot, session preserved)
   - Appearance & Branding (title update, reload persistence, reset defaults)
   - WCAG 2.1 AA accessibility audit via `@axe-core/playwright` (0 `critical`/`serious` violations on Login, Catalog, Domains, Downtime, and Admin Settings)
4. **Security (`security` + `codeql.yml`)**:
   - **Gitleaks**: secret detection across git history using `.gitleaks.toml` (allowlisting only deterministic test fixture keys).
   - **CodeQL**: SAST for TypeScript/JavaScript.
   - **`npm audit --audit-level=high`**: dependency vulnerability gate.
   - **Trivy FS & Image**: blocks fixable `HIGH` / `CRITICAL` vulnerabilities against the hardened `node:26-alpine` runtime image.
   - **Syft SBOM**: SPDX JSON artifact uploaded per build.

## Dependency Maintenance (`.github/dependabot.yml`)

Dependabot groups updates into clean PRs for `npm-dependencies` and `github-actions` to minimize churn while staying current with security and framework releases.

## Release & Promotion (`release.yml`)

- **`main` branch (gated)**: `release.yml` is triggered via `workflow_run` **only after `CI` completes with `success`** on `main`, checking out the exact `head_sha` to publish `ghcr.io/<owner>/<repo>:sha-<sha>`, CalVer, and `latest`.
- **Release tags (`v*.*.*`)**: Invoke `ci.yml` as a reusable blocking `verify` job (`workflow_call`) before publishing immutable version tags and promoting through the protected `production` GitHub Environment.
- **Automated SSH Deploy & Rollback**: `deploy-staging` and `deploy-production` update `SNOW_BAM_IMAGE` over SSH, execute `docker compose pull snow-bam && docker compose up -d snow-bam`, poll `DEPLOY_HEALTH_URL` (default `http://127.0.0.1:8080/readyz`), and automatically roll back to the previous image tag if readiness fails.
  - Configure optional environment secrets: `DEPLOY_HOST`, `DEPLOY_SSH_KEY`, `DEPLOY_USER` (default `deploy`), `DEPLOY_KNOWN_HOSTS`, `DEPLOY_PATH` (default `/opt/snow-bam`), `DEPLOY_HEALTH_URL`.
  - When `DEPLOY_HOST` or `DEPLOY_SSH_KEY` are unset, deployment steps emit a GitHub notice and exit cleanly (`0`).
