# REST API

The web application talks to the API under `/api/v1`. The same API can be used by scripts, for example to export a backup or to start a synchronization.

The full reference is [openapi.json](openapi.json) (OpenAPI 3.1). Open it in any OpenAPI viewer, such as the Swagger Editor or the OpenAPI extension of VS Code. A running instance also serves it at `GET /api/v1/openapi.json` to global administrators.

## Authentication

The API uses the session cookie set at sign-in. There are no API keys or bearer tokens.

| Sign-in             | Route                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------- |
| Microsoft Entra ID  | `GET /api/v1/auth/oidc/login` (browser redirect)                                                        |
| Break-glass account | `POST /api/v1/auth/login` with `{ "email", "password" }`, when local sign-in is enabled in the settings |

The cookie is named `__Host-snow_bam_session` when `APP_BASE_URL` uses HTTPS, and `snow_bam_session` otherwise. It is `HttpOnly` and `SameSite=Lax`. A session expires after `SESSION_IDLE_TIMEOUT_MINUTES` without activity.

Example with `curl` and the break-glass account:

```bash
curl -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"…"}' \
  https://snowbam.example.com/api/v1/auth/login

curl -b cookies.txt https://snowbam.example.com/api/v1/admin/sync/latest
```

## Access Levels

Each operation in the reference states the access it needs:

| Access         | Meaning                                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Public         | No session needed (sign-in, branding, health probes).                                                                                  |
| Session        | Any signed-in user. Lists are filtered to what the user can see.                                                                       |
| Scoped         | A role on the domain, team, application or environment in the path. See [RBAC](architecture.md#8-role-orthogonal-rbac--impersonation). |
| `GLOBAL_ADMIN` | Global administrators only. All `/api/v1/admin/*` routes, user management and impersonation.                                           |

A missing session returns `401`, a missing permission `403`.

## Write Requests and CSRF

Browsers must send write requests (`POST`, `PUT`, `PATCH`, `DELETE`) from the application origin. The API rejects them with `403` when `Sec-Fetch-Site` is `cross-site`, or when `Origin` (or `Referer`) does not match `APP_BASE_URL` or the request host. Scripts that send neither header are accepted.

Bodies are JSON, limited to 2 MiB. Backup imports also accept the `.json.gz` file as `application/gzip` or `application/octet-stream`, up to 50 MiB.

## Errors

Errors use one format:

```json
{ "error": "Invalid payload", "issues": [] }
```

`issues` lists the Zod validation errors when the body is invalid (`400`). Other codes are `401`, `403`, `404`, `409` (conflict, such as a duplicate name), `429` (rate limit) and `500`.

## Rate Limits

Sign-in, impersonation, downtime scheduling, connector tests, backup previews and restores have a limit per client and per minute. The reference gives the limit of each route. Limits are shared by all instances. Above the limit the API returns `429` with a `Retry-After` header.

## Keeping the Reference Up to Date

The reference is generated from the Zod schemas that validate the requests, so it cannot drift from the code:

- `apps/api/src/openapi/catalog.ts` lists every route with its access, request schemas and, when known, its response schema.
- `npm run docs:api` writes `docs/openapi.json`.
- `apps/api/src/openapi/openapi.test.ts` fails when a route is missing from the catalog or when `docs/openapi.json` is out of date.

When you add or change a route, update the catalog, then run `npm run docs:api`.
