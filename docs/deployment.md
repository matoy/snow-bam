# Deployment & Operations

## Azure App Service for Containers (Dev & Prod)

Snow-BAM runs cleanly as two isolated **Azure App Service (Linux Container)** instances backed by two isolated **Azure Database for PostgreSQL Flexible Server** instances (zero local filesystem persistence).

### 1. Container Image Mapping (Build Once, Promote Everywhere)

| Environment | Azure Web App Image           | Updated By                         | Restart Policy |
| :---------- | :---------------------------- | :--------------------------------- | :------------- |
| **Dev**     | `ghcr.io/<owner>/<repo>:dev`  | `publish-dev.yml` after green `CI` | Manual restart |
| **Prod**    | `ghcr.io/<owner>/<repo>:prod` | `promote-prod.yml` after approval  | Manual restart |

Because both environments pull from public GHCR, no Azure federated OIDC credentials or registry secrets are needed in GitHub Actions.

### 2. Required App Settings (per Web App)

| Setting                    | Value / Notes                                                                              |
| :------------------------- | :----------------------------------------------------------------------------------------- |
| `WEBSITES_PORT`            | `8080`                                                                                     |
| `PORT`                     | `8080`                                                                                     |
| `APP_BASE_URL`             | `https://<your-app-service-url>` (automatically enables `__Host-snow_bam_session` cookies) |
| `DATABASE_URL`             | PostgreSQL Flexible Server connection string (with `?sslmode=require`)                     |
| `APP_ENCRYPTION_KEY`       | 32-byte key (`openssl rand -hex 32`) — distinct per environment, backed up outside DB      |
| `SESSION_SECRET`           | Random signing secret (`openssl rand -base64 36`) — distinct per environment               |
| `DEFAULT_CONNECTOR_MODE`   | `mock` (Dev) or `live` (Prod)                                                              |
| `BOOTSTRAP_ADMIN_EMAIL`    | First-boot break-glass admin email                                                         |
| `BOOTSTRAP_ADMIN_PASSWORD` | First-boot break-glass admin password (rotate/disable after Entra ID OIDC setup)           |

### 3. Health Check & Restart / Rollback

- Set **Configuration → Health check path** to `/readyz` (verifies PostgreSQL connectivity).
- **Deploy**: after `publish-dev.yml` (Dev) or `promote-prod.yml` (Prod) finishes, click **Restart** in the target Azure App Service to pull the updated `:dev` or `:prod` tag.
- **Instant Rollback**: point the Azure App Service container tag to the previous immutable tag (`:sha-<7>`, `:vX.Y.Z`, or `@sha256:...` printed in the GitHub Release notes) and restart.

---

## Production Docker Compose (Self-Hosted VM)

1. Provision a Linux VM with Docker Engine and Docker Compose plugin.
2. Place `docker-compose.yml` and a secured `.env` file on the VM:
   ```bash
   openssl rand -hex 32   # Use for APP_ENCRYPTION_KEY
   openssl rand -base64 36 # Use for SESSION_SECRET
   ```
3. Terminate TLS in front of port `8080` using a reverse proxy (Caddy, Nginx, Traefik, or cloud load balancer) forwarding `X-Forwarded-Proto` and `Host` (used by CSRF `Origin`/`Referer` validation).
4. Start or upgrade:
   ```bash
   docker compose pull
   docker compose up -d
   ```
5. Verify health & build metadata:
   ```bash
   curl -fsS http://127.0.0.1:8080/healthz
   curl -fsS http://127.0.0.1:8080/readyz
   ```

The production Docker image is built on **`node:26-alpine`**, runs `apk upgrade --no-cache`, strips `npm`/`corepack`/`yarn` in the runtime stage, executes as non-root `node`, and supports `read_only: true` with `cap_drop: [ALL]`.

## Backups & Restore

Because **zero state is stored on the application filesystem**, backing up PostgreSQL covers 100% of Snow-BAM (including encrypted secrets, layouts, annotations, branding, RBAC, and audit logs). Two complementary options are available:

### 1. Built-in Application Backup / Restore (`snow-bam-backup` v1)

Under **Admin Settings → Database & Snapshots**:

- Export/import gzip-compressed `.json.gz` (or legacy `.json`) backups validated by strict Zod schemas and **SHA-256 checksums**.
- **Dry-run restore preview**: before applying any file import or snapshot restore, the UI calls `POST /api/v1/admin/db/import/preview` or `GET /api/v1/admin/db/snapshots/:id/preview` to display checksum verification status, table-by-table row count diffs (`Current / Backup / Delta`), and warnings (excluded secrets, acting admin preservation, large CMDB drops).
- Async decompression enforces a **100 MiB anti zip-bomb limit** and the import/preview endpoints allow up to `50 MiB` upload payloads (while regular API routes remain capped at `2 MiB`).
- Restores execute inside a single atomic PostgreSQL transaction, automatically capture a `pre_import` safety snapshot, and preserve the acting Global Admin's active session.
- Legacy v1 backups without a `checksumSha256` field remain supported.

### 2. PostgreSQL Logical Backup (`pg_dump`)

```bash
# Backup
docker compose exec -T postgres pg_dump -U snowbam -d snowbam | gzip > snowbam-backup.sql.gz

# Restore
gunzip -c snowbam-backup.sql.gz | docker compose exec -T postgres psql -U snowbam -d snowbam
```

> **Important:** Back up `APP_ENCRYPTION_KEY` securely outside the database. Without the exact master key, encrypted secrets stored in `app_settings` cannot be decrypted after a restore.

## Rollback

Because images published to GHCR are immutable (`sha-<commit>` / `vX.Y.Z`), roll back by updating the image tag and running `docker compose up -d`.
