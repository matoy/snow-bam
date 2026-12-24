# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Production releases are created by the `promote-prod.yml` workflow (see [docs/ci-cd.md](docs/ci-cd.md)).

## [Unreleased]

### Added

- **Diagram layout**: automatic layout choice in the environment diagram editor (layered top-down, layered left-right and grid by tier) instead of a single horizontal row.
- **Load balancer monitoring rules**: automatic mapping of Centreon services to CMDB `cmdb_ci_lb_service` items, with one check per cluster node aggregated into a single health, and a manual override per component.
  - Network load balancers (CMDB `netgear` class) are matched through the virtual server services carried by each cluster node.
  - Cloud load balancers (CMDB `cmp` class, e.g. Azure Load Balancer and Application Gateway) are matched through the hosts of the load balancer and of its pool members.
  - Global defaults in the Centreon settings, overridable per diagram.
- **HA pools**: `lb_service` items that are children of a pool can become automatic pool members.
- **Backups**: audit log entries and failure notifications for scheduled and manual backups, optional copy of each snapshot to an Azure Blob Storage container (`BACKUP_BLOB_CONTAINER_URL`).
- **Sessions**: idle expiration (`SESSION_IDLE_TIMEOUT_MINUTES`) in addition to the absolute lifetime.
- **Quality**: weekly workflow (`weekly-quality.yml`) running mutation tests and a load test, `test:load` and `test:mutation` scripts, reinforced unit, integration and end-to-end tests.
- `SECURITY.md` and this changelog.

### Changed

- Framework and dependency upgrades (Fastify 5, React 19, Vite, Vitest, Drizzle, `@fastify/compress` 9.4.3, Node.js 26, PostgreSQL 18).
- UX and translations harmonized across English, French, Spanish and German.
- Long modules split into smaller units (backup, downtime, CMDB schema editor, governance page).
- **Performance**: the environment diagram is cached for 15 s per environment (user-specific fields are still computed per request) and per-service deep links are only sent for load balancer services, which cuts the heaviest response from 1.09 MB to 355 KB; the application catalogue only loads the CMDB attributes it uses.
- GitHub Actions are pinned to full commit SHAs (kept up to date by Dependabot).
- Documentation brought up to date; obsolete hosting references removed.

### Fixed

- The last global administrator can no longer be demoted or deleted.
- Third-party CI lookups use the ServiceNow item `sys_id`.
- PostgreSQL constraint errors are returned as clean HTTP errors instead of 500.
- Saving a diagram with duplicate node keys is rejected.
- Backup payloads are fully validated before preview and restore.

### Security

- `TRUST_PROXY` must now list the trusted proxies: `X-Forwarded-For` is no longer trusted unconditionally, so the client address used by rate limits cannot be forged.
- Rate limits are shared by all instances through PostgreSQL instead of per-process memory.

## [1.0.0]

- Initial release: ServiceNow CMDB and Centreon business activity monitoring with environment diagrams, health roll-up, HA redundancy pools, downtimes, RBAC with impersonation, notifications, backups and Microsoft Entra ID sign-in.
