# CI/CD & DevSecOps Pipeline

Snow-BAM uses a **Trunk-Based** workflow with **Build Once, Promote Everywhere** via **GitHub Actions** (Node.js 26, v7 core actions) and **GitHub Container Registry (GHCR)**.
No Azure credentials are required in GitHub: Azure App Service instances pull public GHCR tags (`:dev` and `:prod`) and are restarted manually by the operator once ready.

```mermaid
flowchart LR
    Local["Local: npm run verify:local + docker compose up --build"] --> Push["Push / PR to main"]
    Push --> CI["ci.yml (Quality, Coverage, 14 E2E + axe-core, Security)"]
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

### Local Testing

`npm run test:coverage` needs PostgreSQL to reach its thresholds. Use a disposable database, never the one of an installation you want to keep:

```bash
docker run -d --rm --name snowbam-test -p 55432:5432 \
  -e POSTGRES_USER=snowbam -e POSTGRES_PASSWORD=snowbam -e POSTGRES_DB=snowbam postgres:18-alpine

DATABASE_URL=postgresql://snowbam:snowbam@127.0.0.1:55432/snowbam npm run test:coverage
docker stop snowbam-test
```

In PowerShell, set the variable first with `$env:DATABASE_URL = '...'`.

Two checks run on demand and are not part of CI:

- **`npm run test:mutation`** (a few minutes) alters the RBAC, health roll-up, Centreon matching, diagram traversal and change resolution rules and verifies that a test fails each time. Read the survivors to find missing cases.
- **`npm run test:load`** sends concurrent read requests to a running instance. It fails on any error or when the 95th percentile exceeds the limit. It requires `E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD`.

| Variable          | Default                 | Meaning                             |
| :---------------- | :---------------------- | :---------------------------------- |
| `E2E_BASE_URL`    | `http://127.0.0.1:8080` | Instance to test                    |
| `LOAD_USERS`      | `20`                    | Concurrent users                    |
| `LOAD_SECONDS`    | `15`                    | Duration                            |
| `LOAD_MAX_P95_MS` | `1000`                  | Maximum 95th percentile per request |

`npm run test:e2e` (Playwright) relies on mock connector data: a global setup logs in with `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` and stops the run immediately with an explicit message when the instance at `E2E_BASE_URL` is not in mock mode.

### TypeScript Versions

`tsc` is TypeScript 7 (`@typescript/native`). The `typescript` package stays on version 6 because `typescript-eslint` still relies on its JavaScript API. Each application has a `tsconfig.json` that covers tests and a `tsconfig.build.json` that excludes them from the build.

## Blocking Gates on Every Pull Request & Push (`ci.yml`)

1. **Quality (`quality`)**: Strict TypeScript compilation, ESLint 10 (`--max-warnings 0`: type-aware rules such as `no-floating-promises`, React Hooks, and JSX accessibility), Prettier format check.
2. **Unit & Integration (`unit-integration`)**: `npm run test:coverage` runs:
   - **`@snow-bam/shared`**: RBAC access matrix, health roll-up, settings, and icon catalog tests (**lines ≥ 93%**, **statements ≥ 92%**, **functions ≥ 92%**, **branches ≥ 88%**).
   - **`@snow-bam/api`**: Unit, connector (mocked ServiceNow & Centreon submodules), security (CSRF, `__Host-` HTTPS cookie, rate-limit, bodyLimit, `Permissions-Policy`, OIDC PKCE), backup/restore (Zod, SHA-256, dry-run preview, zip-bomb guard, atomic rollback), sync engine, scheduler, notification, multi-instance, and real PostgreSQL 18 integration tests (**lines ≥ 84%**, **statements ≥ 82%**, **functions ≥ 82%**, **branches ≥ 67%**). `access-control.test.ts` checks the access rules of the API routes.
   - **`@snow-bam/web`**: Vitest + `jsdom` + Testing Library component, page, and canvas tests (**lines ≥ 83%**, **statements ≥ 82%**, **functions ≥ 74%**, **branches ≥ 72%**). Three guards also fail the build: a translation key missing in `en`, `fr`, `es`, or `de`; visible text that does not go through i18n; and a form field without an accessible name.
   - Coverage is measured on all source files, including those no test imports. Excluded files are limited to test files/helpers, type-only declarations (`types.ts`, `*.d.ts`), and thin CLI/process bootstrap entrypoints (`server.ts`, `run-migrate.ts`, `reencrypt-secrets.ts`, `main.tsx`).
3. **Browser E2E (`e2e`)**: Full production build (Vite 8 Rolldown) + Playwright Chromium suite verifying **14 end-to-end workflows** (including automatic layouts without overlap, monitoring rules and manual bindings, dry-run restore preview, and a WCAG 2.2 AA accessibility audit via `@axe-core/playwright`).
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

## Weekly Quality Checks (`weekly-quality.yml`)

Runs every Monday at 04:00 UTC and on manual dispatch, without blocking any merge or deployment:

- **Mutation testing** (`npm run test:mutation`, Stryker): covers `packages/shared` (health roll-up, RBAC) and the API's pure computation, security, and backup modules, using only their database-free unit tests (`apps/api/vitest.mutation.config.ts`): Centreon matching (`services/diagram/matching.ts`), CMDB graph traversal and HA pool derivation for diagrams (`services/diagram/scope.ts`), change-to-environment resolution (`services/downtime/change-resolution.ts`), URL sanitization and crypto keyring (`security/url.ts`, `security/crypto.ts`), and backup validation/safety-snapshot abort (`services/backup/payload.ts`, `services/backup/restore.ts`). Both HTML reports are uploaded as one workflow artifact.
- **Load test** (`npm run test:load`): builds the app, starts it in mock mode against a PostgreSQL service, then runs 10 virtual users for 30 seconds and checks the p95 latency budget.

## Supply-Chain Hardening

Every third-party action is pinned to a full commit SHA, with the version in a trailing comment (for example `actions/checkout@<sha> # v7.0.1`). Dependabot keeps both the SHA and the comment up to date.

## Dependency Maintenance (`.github/dependabot.yml`)

Dependabot groups updates into clean PRs for `npm-dependencies` and `github-actions` to minimize churn while staying current with security and framework releases.
