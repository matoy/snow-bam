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
- Configure **IT Owner Lookup Level** (`business_app`, `business_service`, or fallbacks) and **ServiceNow IT Owner Field** (e.g., `owned_by`, `managed_by`, `u_it_owner`).
- Choose exact recipient groups independently:
  - ServiceNow IT Owner
  - Domain Managers
  - Team Managers
  - Team Editors (off by default — freely toggled)
  - Optional static email addresses
- Enable any combination of **In-App**, **SMTP**, **Microsoft Graph API (M365 `sendMail`)**, and **HTTP Webhook** (Generic JSON / Teams / Slack).
