# Configuration & Entra ID OIDC

## Bootstrap Environment Variables

| Variable                   |  Required  | Description                                                            |
| :------------------------- | :--------: | :--------------------------------------------------------------------- |
| `DATABASE_URL`             |    Yes     | PostgreSQL connection string                                           |
| `APP_ENCRYPTION_KEY`       |    Yes     | 32-byte key (64 hex chars or base64) for AES-256-GCM secret encryption |
| `SESSION_SECRET`           |    Yes     | Signing secret for session cookies (min 32 chars)                      |
| `APP_BASE_URL`             |    Yes     | Public application URL (e.g., `https://snow-bam.example.com`)          |
| `BOOTSTRAP_ADMIN_EMAIL`    | First boot | Initial break-glass Global Admin email                                 |
| `BOOTSTRAP_ADMIN_PASSWORD` | First boot | Initial break-glass Global Admin password                              |
| `DEFAULT_CONNECTOR_MODE`   |     No     | `mock` (default) or `live`                                             |
| `PORT`                     |     No     | HTTP listen port (default `8080`)                                      |

> When `APP_BASE_URL` starts with `https://`, session cookies automatically use the hardened `__Host-snow_bam_session` prefix (`HttpOnly`, `SameSite=Lax`, `Secure`, `Path=/`).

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
- **Auth State Hygiene**: expired `user_sessions` and `oidc_auth_states` are pruned automatically every hour.

## Appearance & Branding

Under **Admin Settings → Appearance**, Global Admins can select a preset theme, customize Light/Dark primary and hover accents, update the application title, and upload a sanitized logo (`PNG`, `JPEG`, `WebP`, or `SVG`, max `250 KB`) stored in PostgreSQL.
