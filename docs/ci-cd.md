# CI/CD & DevSecOps Pipeline

Snow-BAM follows a **Trunk-Based / GitHub Flow** workflow using **GitHub Actions** and **GitHub Container Registry (GHCR)**:

```mermaid
flowchart LR
    Issue["Feature Issue"] --> PR["Short-lived PR Branch"]
    PR --> Quality["Typecheck, ESLint, Prettier"]
    PR --> Tests["Vitest + Postgres 16 Integration"]
    PR --> E2E["Playwright Chromium E2E"]
    PR --> Sec["Gitleaks, CodeQL, npm audit, Trivy FS/Image, SBOM"]
    Quality & Tests & E2E & Sec --> Merge["Merge to main"]
    Merge --> GHCR["Publish Immutable Image (GHCR)"]
    GHCR --> Staging["Auto-Deploy Staging"]
    Staging --> Tag["Release Tag vX.Y.Z"]
    Tag --> Prod["Protected Production Promotion"]
```

## Blocking Gates on Every Pull Request

1. **Quality (`quality`)**: Strict TypeScript compilation, ESLint, Prettier format check.
2. **Unit & Integration (`unit-integration`)**: Vitest tests with ≥ 80% coverage threshold on `@snow-bam/shared` plus real PostgreSQL 16 API integration tests.
3. **Browser E2E (`e2e`)**: Full production build + Playwright Chromium suite verifying auth, ServiceNow filters, Data Interfaces hidden by default, HA degraded mode, external components, annotations, CHG downtimes, online help, dark mode, and 4 languages.
4. **Security (`security` + `codeql.yml`)**:
   - **Gitleaks**: secret detection across git history.
   - **CodeQL**: SAST for TypeScript/JavaScript.
   - **`npm audit --audit-level=high`**: dependency vulnerability gate.
   - **Trivy FS & Image**: blocks fixable `HIGH` / `CRITICAL` vulnerabilities.
   - **Syft SBOM**: SPDX JSON artifact uploaded per build.

## Release & Promotion (`release.yml`)

- Pushes to `main` publish `ghcr.io/<owner>/<repo>:sha-<sha>` and trigger the `staging` environment.
- Semantic version tags (`v*.*.*`) promote the exact verified container image (no rebuild) through a manually approved `production` GitHub Environment.
