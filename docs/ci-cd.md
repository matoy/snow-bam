# CI/CD & DevSecOps Pipeline

Snow-BAM uses a **Trunk-Based** workflow with **Build Once, Promote Everywhere** via **GitHub Actions** (Node.js 26, v7 core actions) and **GitHub Container Registry (GHCR)**.
No Azure credentials are required in GitHub: Azure App Service instances pull public GHCR tags (`:dev` and `:prod`) and are restarted manually by the operator once ready.

```mermaid
flowchart LR
    Local["Local: npm run verify:local + docker compose up --build"] --> Push["Push / PR to main"]
    Push --> CI["ci.yml (Quality, API+Web Coverage, 11 E2E + axe-core, Security)"]
    CI -->|"100% green on main"| DevImg["publish-dev.yml: Build once → GHCR :sha-XXXX + :dev"]
    DevImg --> AzDev["Azure App Service Dev (:dev) — manual restart"]
    DevImg -.->|"Validated in Dev"| Trigger["promote-prod.yml (manual dispatch or tag v*.*.*)"]
    Trigger --> Validate["Job validate: verify digest & CI=success on exact SHA"]
    Validate --> Approve["GitHub Environment: production (Required Reviewers)"]
    Approve --> Promote["Job promote: re-tag WITHOUT rebuild → :prod, :latest, :version + Release"]
    Promote --> AzProd["Azure App Service Prod (:prod) — manual restart"]
```

## Local Pre-Push Workflow

Before pushing to `main` (or opening a short-lived PR):

```bash
npm run verify:local      # format:check + build shared + typecheck + lint + unit tests
docker compose up -d --build
```

- Database integration tests automatically skip when `DATABASE_URL` is unset, so `npm run verify:local` runs fast even without PostgreSQL.
- When `DATABASE_URL` is set, the full PostgreSQL integration suite runs locally as well.

## Blocking Gates on Every Pull Request & Push (`ci.yml`)

1. **Quality (`quality`)**: Strict TypeScript compilation, ESLint 10 (`--max-warnings 0`, including `react-hooks/set-state-in-effect`), Prettier format check.
2. **Unit & Integration (`unit-integration`)**: `npm run test:coverage` runs:
   - **`@snow-bam/shared`**: RBAC, Health Roll-up, and Icon Catalog tests.
   - **`@snow-bam/api`**: Unit, connector (mocked ServiceNow & Centreon submodules), security (CSRF, `__Host-` HTTPS cookie, rate-limit, bodyLimit, `Permissions-Policy`, OIDC PKCE), backup/restore (Zod, SHA-256, dry-run preview, zip-bomb guard, atomic rollback), scheduler, notification, and real PostgreSQL 16 integration tests with blocking Vitest v8 coverage thresholds (**lines ≥ 75%**, **statements ≥ 75%**, **functions ≥ 70%**, **branches ≥ 65%**).
   - **`@snow-bam/web`**: Vitest + `jsdom` + Testing Library component/lib tests plus automated **4-locale i18n key parity** validation (`en`, `fr`, `es`, `de`), with blocking coverage thresholds (**lines ≥ 55%**, **statements ≥ 55%**, **functions ≥ 50%**, **branches ≥ 45%**).
3. **Browser E2E (`e2e`)**: Full production build (Vite 8 Rolldown) + Playwright Chromium suite verifying **11 end-to-end workflows** (including dry-run restore preview and WCAG 2.1 AA accessibility audit via `@axe-core/playwright`).
4. **Security (`security` + `codeql.yml`)**:
   - **Gitleaks**: secret detection across git history using `.gitleaks.toml`.
   - **CodeQL**: SAST for TypeScript/JavaScript.
   - **`npm audit --audit-level=high`**: dependency vulnerability gate.
   - **Trivy FS & Image**: blocks fixable `HIGH` / `CRITICAL` vulnerabilities against the hardened `node:26-alpine` runtime image.
   - **Syft SBOM**: SPDX JSON artifact uploaded per build.

## Dev Image Publication (`publish-dev.yml`)

- Triggered via `workflow_run` **only after `CI` finishes with `success`** on `main` (also supports manual `workflow_dispatch`).
- Checks out the exact validated `head_sha`, builds **once**, embeds the full 40-char `org.opencontainers.image.revision` OCI label, and pushes:
  - `ghcr.io/<owner>/<repo>:sha-<7>` (immutable)
  - `ghcr.io/<owner>/<repo>:dev` (tracked by Azure App Service **Dev**)
- Never modifies `:prod` or `:latest`.

## Production Promotion & Release (`promote-prod.yml`)

- Triggered either by **1-click manual dispatch** (`source_tag`, default `dev`; optional `release_version`, default CalVer `vYYYY.MM.DD.HHMM`) or by pushing a Git tag `v*.*.*`.
- **Job `validate` (before approval)**:
  - Pulls the source image from GHCR and extracts its immutable `sha256:...` digest and `org.opencontainers.image.revision` commit SHA.
  - On Git tags `v*.*.*`, verifies the image commit matches the tagged commit.
  - Queries GitHub Actions API to confirm a completed **successful** `ci.yml` run exists for that exact commit SHA.
  - Captures the previous `:prod` digest as a rollback reference.
- **Job `promote` (manual approval gate)**:
  - Protected by the **`production` GitHub Environment** (_Required reviewers_).
  - **Re-tags the exact immutable digest without rebuilding** via `docker buildx imagetools create` to `:prod`, `:latest`, and `:<release_version>`.
  - Creates (or updates) a **GitHub Release** targeting that exact commit with auto-generated release notes, digest, tags, and rollback reference.

### One-Time GitHub Setup

1. Open **Settings → Environments → `production`**.
2. Enable **Required reviewers** and add your maintainer account(s).
3. Ensure GHCR package visibility matches your Azure App Service pull configuration (public requires zero registry credentials).

## Dependency Maintenance (`.github/dependabot.yml`)

Dependabot groups updates into clean PRs for `npm-dependencies` and `github-actions` to minimize churn while staying current with security and framework releases.
