# Configuration & Entra ID OIDC

## Bootstrap Environment Variables

| Variable                       |   Required   | Description                                                                                                                                                                                              |
| :----------------------------- | :----------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                 |     Yes      | PostgreSQL connection string                                                                                                                                                                             |
| `DB_POOL_MAX`                  |      No      | Maximum PostgreSQL connections per instance (`2–100`, default `15`). Scale down when running multiple App Service instances so total connections stay below your PostgreSQL SKU limit.                   |
| `DB_POOL_MAX`                  |      No      | Maximum PostgreSQL connections per instance (`2–100`, default `15`). Scale down when running multiple App Service instances so total connections stay below your PostgreSQL SKU limit.                   |
| `APP_ENCRYPTION_KEY`           |     Yes      | 32-byte key (64 hex chars or base64) for AES-256-GCM secret encryption                                                                                                                                   |
| `APP_ENCRYPTION_KEY_ID`        |      No      | Active key identifier stored alongside encrypted secrets (default `v1`)                                                                                                                                  |
| `APP_ENCRYPTION_PREVIOUS_KEYS` |      No      | Comma-separated previous keys (`kid:rawKey` or bare `rawKey`) kept temporarily for zero-downtime key rotation                                                                                            |
| `SESSION_SECRET`               |     Yes      | Signing secret for session cookies (min 32 chars)                                                                                                                                                        |
| `APP_BASE_URL`                 |  Production  | Public application URL (e.g., `https://snow-bam.example.com`); default `http://localhost:8080`. An `https://` URL enables the `__Host-` secure session cookie and is used to build the OIDC redirect URI |
| `BOOTSTRAP_ADMIN_EMAIL`        |  First boot  | Initial break-glass Global Admin email                                                                                                                                                                   |
| `BOOTSTRAP_ADMIN_PASSWORD`     |  First boot  | Initial break-glass Global Admin password                                                                                                                                                                |
| `POSTGRES_PASSWORD`            | Compose only | Password of the bundled `postgres` service in `docker-compose.yml` (default `snowbam_change_me`)                                                                                                         |
| `DEFAULT_CONNECTOR_MODE`       |      No      | `mock` (default) or `live`                                                                                                                                                                               |
| `PORT`                         |      No      | HTTP listen port (default `8080`)                                                                                                                                                                        |
| `NODE_ENV`                     |      No      | `production` (default), `development` or `test`                                                                                                                                                          |
| `LOG_LEVEL`                    |      No      | `fatal`, `error`, `warn`, `info` (default), `debug`, `trace` or `silent`                                                                                                                                 |
| `SERVE_STATIC`                 |      No      | `false` stops the API from serving the built web UI (default: served when present)                                                                                                                       |
| `TRUST_PROXY`                  |      No      | Reverse proxies allowed to set the client address (see below)                                                                                                                                            |
| `SESSION_IDLE_TIMEOUT_MINUTES` |      No      | Sign out sessions idle for this many minutes (default `480`, `0` disables)                                                                                                                               |
| `BACKUP_BLOB_CONTAINER_URL`    |      No      | Azure Blob container URL (with optional SAS token, or bare `https://` URL using Azure Managed Identity) for off-site snapshot copy, listing, and restore (see below)                                     |

> When `APP_BASE_URL` starts with `https://`, session cookies automatically use the hardened `__Host-snow_bam_session` prefix (`HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/`).

### Trusted Proxies

Rate limits and session records need the real client address. Behind a reverse proxy, it is read from `X-Forwarded-For`, which any client can forge unless the proxy is known.

| `TRUST_PROXY` value                    | Effect                                                                      |
| :------------------------------------- | :-------------------------------------------------------------------------- |
| Empty (default)                        | One proxy on Azure App Service (detected automatically), none anywhere else |
| `false` or `0`                         | Ignore `X-Forwarded-For`                                                    |
| `1` to `10`                            | Number of proxies in front of the application                               |
| `10.0.0.5,10.1.0.0/16`                 | Addresses or CIDR ranges of the proxies                                     |
| `loopback`, `linklocal`, `uniquelocal` | Predefined private ranges, can be combined with addresses                   |

`true` is rejected at startup because it would trust every client. If a self-hosted reverse proxy is not declared, all users share the proxy address and therefore the same rate limits. On Azure, set `2` when Front Door or Application Gateway sits in front of App Service.

## Microsoft Entra ID App Registration

1. Create a new **App registration** in Microsoft Entra ID.
2. Add a **Web** redirect URI matching the value displayed in **Admin Settings → Entra OIDC**:
   `https://<your-host>/api/v1/auth/oidc/callback`
3. Create a client secret and enter **Tenant ID**, **Client ID**, and **Client Secret** in **Admin Settings → Entra OIDC**.
4. Ensure ID tokens include the `email` or `preferred_username` claim (`openid profile email` scopes).
5. Click **Test Discovery**, enable OIDC, sign in with your Entra account, grant that account `GLOBAL_ADMIN` in **Governance**, and then optionally disable the break-glass local admin.

## Change & Downtime Notifications

Under **Admin Settings → Notifications & CHG**:

- Toggle **Enable Change/Downtime Notifications** off to disable all notifications completely.
- Configure **IT Owner Lookup Level** (`business_app`, `business_service`, `business_service_then_app`, or `business_app_then_service`) and independent ServiceNow field names for **Business App** and **Business Service** (supports `sys_user` dot-walking and plain email fields).
- Choose exact recipient groups independently:
  - ServiceNow IT Owner
  - Domain Managers
  - Team Managers
  - Team Editors (off by default — freely toggled)
  - Business Service stakeholders mailing list (configurable ServiceNow field, toggleable at downtime)
  - Optional static email addresses
- Enable any combination of **In-App**, **SMTP**, **Microsoft Graph API (M365 `sendMail`)**, and **HTTP Webhook** (Generic JSON / Teams / Slack).

## Background Scheduler & Retention

Under **Admin Settings → Connector Mode** and **Admin Settings → Database & Snapshots**:

- **ServiceNow CMDB Auto-Sync**: configurable interval in minutes (`min 5`).
- **Centreon Auto-Polling**: configurable interval in seconds (`min 15`) and parallel API page concurrency (`1–16` under **Centreon 26.10**).
- **Recurring Database Snapshots**: configurable frequency in hours (`min 1`), retention count (`1–50`), and whether to include encrypted secrets.
- **Auth State Hygiene**: expired or idle `user_sessions` and expired `oidc_auth_states` are pruned automatically every hour.
- **Snapshot Audit & Alerts**: scheduled snapshots are recorded in the audit log (`db.snapshot_created` or `db.snapshot_failed`). A failure sends an alert to every active Global Admin, in the app and through the enabled SMTP, Microsoft Graph and webhook channels (even when change notifications are turned off for in-app delivery).

### Idle Session Timeout

A session is signed out after `SESSION_IDLE_TIMEOUT_MINUTES` without user activity, in addition to its absolute lifetime. Background polling (notifications, system status, sync progress) is marked passive with the `X-Snow-Bam-Passive` header and does not keep a session alive. The login page then tells the user that the session expired.

### Encryption Key Rotation (`APP_ENCRYPTION_KEY`)

Snow-BAM stores the active `kid` (`secret_key_id`) alongside every encrypted secret in `app_settings`:

1. Keep the old key available in `APP_ENCRYPTION_PREVIOUS_KEYS` (e.g. `v1:<old-hex-key>`).
2. Set the new primary `APP_ENCRYPTION_KEY` and bump `APP_ENCRYPTION_KEY_ID` (e.g. `v2`).
3. Restart the application — reads continue transparently across `v1` and `v2`, while new writes use `v2`.
4. Run `npm run db:reencrypt-secrets` to re-encrypt every stored `secret.%` row to `v2`.
5. Once the command reports `reencrypted: 0`, remove `APP_ENCRYPTION_PREVIOUS_KEYS`.

### Off-site Snapshot Copy & Restore (Azure Blob Storage)

Snapshots live in the same database. To survive its loss, set `BACKUP_BLOB_CONTAINER_URL` to an `https://` Azure Blob container URL:

- **Recommended (Azure App Service Managed Identity)**: provide the bare container URL (no query string), e.g. `https://<account>.blob.core.windows.net/snow-bam-backups`, and grant the app's Managed Identity the **Storage Blob Data Contributor** role on the container. Snow-BAM acquires and caches bearer tokens automatically from `IDENTITY_ENDPOINT` (or IMDS).
- **SAS token alternative**: append a SAS query string allowing read, list, create, and write (`?sv=...&sp=crlw&sig=...`) if Managed Identity is unavailable.

After every snapshot (scheduled, manual or pre-import), the gzip file is uploaded as `snow-bam-<trigger>-<timestamp>.json.gz`. Global Admins can also list, preview, and restore off-site snapshots directly from **Admin Settings → Database & Snapshots**.

- Retention inside PostgreSQL is enforced **per trigger** (`scheduled`, `manual`, `pre_import`), so a series of restores or manual backups cannot evict scheduled snapshots.
- The result is audited (`db.snapshot_offsite_copied`, `db.snapshot_offsite_failed`, `db.offsite_snapshot_restored`); SAS tokens and bearer tokens are never logged.
- A failed copy alerts the Global Admins but does not fail the snapshot.
- Enable lifecycle management and immutability policies on the storage container to protect off-site copies against accidental deletion.

## Appearance & Branding

Under **Admin Settings → Appearance**, Global Admins can select a preset theme, customize Light/Dark primary and hover accents, update the application title, and upload a sanitized logo (`PNG`, `JPEG`, `WebP`, or `SVG`, max `250 KB`) stored in PostgreSQL.
