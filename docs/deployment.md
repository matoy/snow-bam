# Deployment & Operations (Docker VM)

## Production Docker Compose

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
