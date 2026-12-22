# CI/CD & DevSecOps Pipeline

Snow-BAM follows a **Trunk-Based / GitHub Flow** workflow using **GitHub Actions** (Node.js 26, v7 core actions) and **GitHub Container Registry (GHCR)**:

```mermaid
flowchart LR
    Issue["Feature Issue"] --> PR["Short-lived PR Branch"]
    PR --> Quality["Typecheck, ESLint 10, Prettier"]
    PR --> Tests["Vitest Coverage Gates + Postgres 16 + Testing Library"]
    PR --> E2E["Playwright Chromium E2E (10 Flows)"]
    PR --> Sec["Gitleaks, CodeQL, npm audit, Trivy FS/Image, SBOM"]
    Quality & Tests & E2E & Sec --> Merge["Merge to main"]
    Merge --> GHCR["Publish Immutable Image (GHCR)"]
    GHCR --> Staging["Auto-Deploy Staging"]
    Staging --> Tag["CalVer / SemVer Release Tag"]
    Tag --> Prod["Protected Production Promotion"]
```

## Blocking Gates on Every Pull Request (`ci.yml`)

1. **Quality (`quality`)**: Strict TypeScript 5.9 compilation, ESLint 10 (`--max-warnings 0`), Prettier format check.
2. **Unit & Integration (`unit-integration`)**: `npm run test:coverage` runs:
   - **`@snow-bam/shared`**: RBAC, Health Roll-up, and Icon Catalog tests.
   - **`@snow-bam/api`**: Unit, connector (mocked ServiceNow & Centreon submodules), security (CSRF, rate-limit, bodyLimit, OIDC PKCE), backup/restore (Zod, SHA-256, zip-bomb guard, atomic rollback), scheduler, notification, and real PostgreSQL 16 integration tests with blocking Vitest v8 coverage thresholds (**lines ≥ 75%**, **statements ≥ 75%**, **functions ≥ 70%**, **branches ≥ 65%**).
   - **`@snow-bam/web`**: Vitest + `jsdom` + Testing Library component tests (`HealthBadge`, `ModalDialog`, `ErrorBoundary`, `ToastProvider`, `MultiSelectFilter`, `TriStateFilter`) plus automated **4-locale i18n key parity** validation (`en`, `fr`, `es`, `de`).
3. **Browser E2E (`e2e`)**: Full production build (Vite 8 Rolldown) + Playwright Chromium suite verifying 10 end-to-end workflows:
   - Login, dark mode toggle, and 4-language switching
   - ServiceNow catalog filters & Data Interfaces hidden by default
   - Level 3 Canvas (HA Degraded mode, live Centreon refresh, external component, note, zone, save & reload persistence)
   - Approved CHG downtime scheduling & history
   - Online Help Center & contextual help drawer
   - Governance & masked admin secrets
   - Domains overview & navigation
   - RBAC & Admin Impersonation (`/admin` blocked, App Owner safeguard triggered on `/downtime`, clean exit)
   - Database Backup & Restore UI (create snapshot, restore, pre-import safety snapshot, session preserved)
   - Appearance & Branding (title update, reload persistence, reset defaults)
4. **Security (`security` + `codeql.yml`)**:
   - **Gitleaks**: secret detection across git history using `.gitleaks.toml` (allowlisting only deterministic test fixture keys).
   - **CodeQL**: SAST for TypeScript/JavaScript.
   - **`npm audit --audit-level=high`**: dependency vulnerability gate.
   - **Trivy FS & Image**: blocks fixable `HIGH` / `CRITICAL` vulnerabilities against the hardened `node:26-alpine` runtime image.
   - **Syft SBOM**: SPDX JSON artifact uploaded per build.

## Dependency Maintenance (`.github/dependabot.yml`)

Dependabot groups updates into clean PRs for `npm-dependencies` and `github-actions` to minimize churn while staying current with security and framework releases.

## Release & Promotion (`release.yml`)

- Pushes to `main` publish `ghcr.io/<owner>/<repo>:sha-<sha>` and trigger the `staging` environment.
- Build metadata uses **CalVer** (`YYYY.MM.DD.<sha>` / release tag), exposed on `/healthz` and **Admin Settings**.
- Release tags (`v*.*.*`) promote the exact verified container image (no rebuild) through a manually approved `production` GitHub Environment.
