# Deployment & Operations (Docker VM)

## Production Docker Compose

1. Provision a Linux VM with Docker Engine and Docker Compose plugin.
2. Place `docker-compose.yml` and a secured `.env` file on the VM:
   ```bash
   openssl rand -hex 32   # Use for APP_ENCRYPTION_KEY
   openssl rand -base64 36 # Use for SESSION_SECRET
   ```
3. Terminate TLS in front of port `8080` using a reverse proxy (Caddy, Nginx, Traefik, or cloud load balancer) forwarding `X-Forwarded-Proto` and `Host`.
4. Start or upgrade:
   ```bash
   docker compose pull
   docker compose up -d
   ```
5. Verify health:
   ```bash
   curl -fsS http://127.0.0.1:8080/healthz
   curl -fsS http://127.0.0.1:8080/readyz
   ```

## Backups & Restore

Because **zero state is stored on the application filesystem**, backing up PostgreSQL covers 100% of Snow-BAM (including encrypted secrets, layouts, annotations, RBAC, and audit logs):

```bash
# Backup
docker compose exec -T postgres pg_dump -U snowbam -d snowbam | gzip > snowbam-backup.sql.gz

# Restore
gunzip -c snowbam-backup.sql.gz | docker compose exec -T postgres psql -U snowbam -d snowbam
```

> **Important:** Back up `APP_ENCRYPTION_KEY` securely outside the database. Without the exact master key, encrypted secrets stored in `app_settings` cannot be decrypted after a restore.

## Rollback

Because images published to GHCR are immutable (`sha-<commit>` / `vX.Y.Z`), roll back by updating the image tag and running `docker compose up -d`.
