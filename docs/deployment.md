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
| `TRUST_PROXY`              | Leave unset for App Service alone; `2` behind Front Door or Application Gateway            |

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
3. Terminate TLS in front of port `8080` using a reverse proxy (Caddy, Nginx, Traefik, or cloud load balancer) forwarding `X-Forwarded-Proto` and `Host` (used by CSRF `Origin`/`Referer` validation), and declare it in [`TRUST_PROXY`](configuration.md#trusted-proxies), for example `TRUST_PROXY=1`.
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
- Restores execute inside a single atomic PostgreSQL transaction, automatically capture a `pre_import` safety snapshot, and preserve the acting Global Admin's active session. If the safety snapshot cannot be created, the restore is aborted before any change and audited as `db.import_aborted`.
- Audit logs and notifications are included. A restore **merges** audit logs: entries created after the backup are kept, and none is ever deleted. Notifications are replaced by those of the backup, for the users it contains; restoring an older backup that has none removes the existing ones.
- Sessions, OIDC states, synchronization logs, the Centreon cache, and rate-limit counters are not included because they are rebuilt automatically.
- Legacy v1 backups without a `checksumSha256` field, audit logs, or notifications remain supported.
- Snapshots are stored in the same database. Set `BACKUP_BLOB_CONTAINER_URL` to copy each one to Azure Blob Storage automatically (see [Off-site snapshot copy](configuration.md#off-site-snapshot-copy-azure-blob-storage)), or keep another external copy (exported file, `pg_dump`, or Azure automated backups) to survive the loss of the database.
- Scheduled snapshots and off-site copies are audited; failures alert the Global Admins.

### 2. PostgreSQL Logical Backup (`pg_dump`)

```bash
# Backup
docker compose exec -T postgres pg_dump -U snowbam -d snowbam | gzip > snowbam-backup.sql.gz

# Restore
gunzip -c snowbam-backup.sql.gz | docker compose exec -T postgres psql -U snowbam -d snowbam
```

> **Important:** Back up `APP_ENCRYPTION_KEY` securely outside the database. Without the exact master key, encrypted secrets stored in `app_settings` cannot be decrypted after a restore.

## Upgrading PostgreSQL 16 to 18

PostgreSQL cannot open the data files of another major version. The Compose file therefore uses a new volume, `snowbam_pgdata18`, and leaves the previous one, `snowbam_pgdata`, untouched.

### Docker Compose

Run these commands **while the PostgreSQL 16 container is still running**, before any `docker compose up`:

```bash
# 1. Stop the application, then back up the database outside the container
docker compose stop snow-bam
docker compose exec postgres pg_dump -U snowbam -d snowbam -Fc -f /tmp/snowbam.dump
docker compose cp postgres:/tmp/snowbam.dump ./snowbam-pg16.dump

# 2. Start PostgreSQL 18 on its new, empty volume (with the updated docker-compose.yml)
docker compose up -d --wait postgres

# 3. Restore
docker compose cp ./snowbam-pg16.dump postgres:/tmp/snowbam.dump
docker compose exec postgres pg_restore -U snowbam -d snowbam --exit-on-error --no-owner /tmp/snowbam.dump
docker compose exec postgres vacuumdb -U snowbam -d snowbam --analyze-only

# 4. Start the application and check it
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8080/readyz
```

Restore before starting the application: on an empty database it would create its own tables, and the restore would fail.

If PostgreSQL 18 was already started by mistake, the PostgreSQL 16 data is still in `<project>_snowbam_pgdata`. Start a temporary `postgres:16-alpine` container on that volume to run `pg_dump`, then restore into an empty `snowbam_pgdata18` volume.

To go back, restore the previous `docker-compose.yml` and run `docker compose up -d`: the old volume contains the data as it was before the upgrade. Delete it with `docker volume rm` only once the new version has been validated.

### Azure Database for PostgreSQL Flexible Server

Use the in-place **major version upgrade** from the Azure portal, on Dev first. Check that version 18 is offered in your region, take an on-demand backup, and plan a maintenance window because the server is unavailable during the upgrade. An in-place upgrade cannot be undone: rolling back means restoring the backup to a new server. Snow-BAM does not require a specific PostgreSQL version for this release, so this upgrade can be planned separately from the application deployment.

## Disaster Recovery (RPO / RTO)

Snow-BAM uses a **two-layer recovery strategy** in production on Azure:

| Recovery Layer                                    | RPO target                | RTO target  | Primary Use Case                                                               |
| :------------------------------------------------ | :------------------------ | :---------- | :----------------------------------------------------------------------------- |
| **1. Azure PostgreSQL Flexible Server PITR**      | `≤ 5 min`                 | `15–45 min` | Database corruption, accidental mass deletion, regional outage (geo-redundant) |
| **2. Off-site Azure Blob snapshots (`.json.gz`)** | Snapshot freq. (`1–24 h`) | `10–20 min` | Logical rollback, cross-environment restore, immutable off-site archive        |

### Primary Safety Net: Azure PostgreSQL Point-in-Time Restore (PITR)

1. In the Azure portal, open your **Azure Database for PostgreSQL Flexible Server** → **Backup and restore**.
2. Select **Restore** and choose the target restore timestamp (just before the incident).
3. Deploy the restored server with the same SKU/networking rules and verify connectivity.
4. Update `DATABASE_URL` in Azure App Service settings and restart the application.
5. Verify `/readyz` returns `200 OK` and review recent audit logs.

### Secondary Recovery: Off-site Azure Blob Snapshot Restore

1. Enable **immutability / time-based retention** and lifecycle deletion rules on your Azure Storage container so snapshots cannot be overwritten or deleted prematurely.
2. In **Admin Settings → Database & Snapshots → Off-site Azure Blob Snapshots**, click **Restore** on the target blob to run a dry-run checksum and row-diff preview before restoring (Snow-BAM also captures a local `pre_import` safety snapshot inside the database before replacing rows).
3. If the database is completely empty (disaster recovery onto a fresh instance):
   - Boot Snow-BAM with the same `APP_ENCRYPTION_KEY` (and `APP_ENCRYPTION_PREVIOUS_KEYS` if rotating) so encrypted secrets decrypt properly.
   - Sign in with the bootstrap admin account, download the `.json.gz` snapshot from Azure Blob Storage, and upload it via **Import Backup** (`POST /api/v1/admin/db/import`).
   - Run a post-restore sanity check on `/readyz`, applications, diagrams, and Centreon polling.

### Automated DR Drill in CI

The `unit-integration` CI job runs an automated export → wipe → restore drill against PostgreSQL (`apps/api/src/api.integration.test.ts`), asserting exact row-count parity across every persistent table and confirming encrypted secrets decrypt after restore.

## Rollback

Because images published to GHCR are immutable (`sha-<commit>` / `vX.Y.Z`), roll back by updating the image tag and running `docker compose up -d`.
