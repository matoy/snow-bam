# Security Policy

## Supported Versions

Only the latest image published from `main` (`ghcr.io/matoy/snow-bam:dev`, then promoted to `:prod`) receives security fixes. Older tags are not patched; upgrade to the latest release.

## Reporting a Vulnerability

Please **do not open a public issue** for security problems.

1. Use GitHub's private reporting: **Security → Report a vulnerability** on this repository.
2. Include the affected version or commit, the impact, reproduction steps and, if possible, a proof of concept.
3. You will get an acknowledgement within 5 business days and a remediation plan once the report is confirmed. Fixes are released as a new image and listed in [CHANGELOG.md](CHANGELOG.md).

Please give us reasonable time to fix the issue before disclosing it.

## Security Measures in Place

The full description lives in [docs/architecture.md](docs/architecture.md#security-hardening). In short:

- **Secrets**: connector, OIDC, SMTP, Microsoft Graph and webhook secrets are encrypted in PostgreSQL with AES-256-GCM and never returned by the API (write-only, masked previews).
- **Authentication**: Microsoft Entra ID OIDC (Authorization Code + PKCE `S256`) and a break-glass local admin whose password is hashed with `scrypt`.
- **Sessions**: `__Host-` prefixed `HttpOnly`, `Secure`, `SameSite=Lax` cookies over HTTPS, absolute and idle expiration (`SESSION_IDLE_TIMEOUT_MINUTES`).
- **Request protection**: CSRF checks (`Sec-Fetch-Site`, `Origin`, `Referer`), strict Content Security Policy and security headers, body size limits, rate limits shared by all instances through PostgreSQL, client address only taken from proxies declared in `TRUST_PROXY`.
- **Authorization**: 8-role RBAC enforced server-side on every route; the last global administrator cannot be removed.
- **Supply chain**: Gitleaks, CodeQL, `npm audit`, Trivy (filesystem and image), Syft SPDX SBOM, Dependabot, and GitHub Actions pinned to full commit SHAs.
- **Runtime**: non-root, read-only Docker container with no filesystem persistence.
