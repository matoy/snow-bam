# CMDB Relationship Model

Snow-BAM maps ServiceNow CMDB classes and `cmdb_rel_ci` relationships using the configurable **CMDB Schema Editor** (**Admin Settings → ServiceNow**), pre-populated with a ready-to-use default schema.

## Default Classes & Relations

| Parent Class                                  | Child Class                                           | Relation Type (`cmdb_rel_ci`)       | Notes                                                                                                     |
| :-------------------------------------------- | :---------------------------------------------------- | :---------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| Business Application (`cmdb_ci_business_app`) | Business Service (`cmdb_ci_service`)                  | `Instantiates::Instance of`         | Maps apps to environments (Production, Preprod, etc.)                                                     |
| Business Service (`cmdb_ci_service`)          | Server / Cloud Resource / Network Device / Generic CI | `Depends on::Used by`               | Primary infrastructure dependencies                                                                       |
| Database (`cmdb_ci_database`)                 | Server (`cmdb_ci_server`)                             | `Hosted on::Hosts`                  | **Database is parent, Server is child** — Snow-BAM runs a reverse lookup when drilling down from a Server |
| Network Device Stack (`cmdb_ci_netgear`)      | Switch (`cmdb_ci_netgear`)                            | `Members::Member of`                | Groups stack members                                                                                      |
| Business Application                          | Data Interface (`u_cmdb_ci_data_interface`)           | `Receives data from::Sends data to` | Traversed bidirectionally; **hidden by default** in UI and excluded from health roll-up                   |
| Generic CI (`cmdb_ci`)                        | —                                                     | —                                   | VPN gateways identified by `category IN ('VPN-P2S', 'VPN-S2S')`                                           |

Classes configured with kind `ha_pool` (and diagram visibility enabled) automatically render as **HA Redundancy Pools** whose members follow the configured relation rules.

## Default Custom Filter Fields

- **IT Domain**: `u_it_domain` (configurable; also powers Domain auto-assignment rules in **Governance**)
- **Business Criticality**: `u_business_criticality` (configurable; normalized to exclude placeholder values like `-- none --`)
- **Managed By Group**: `managed_by_group` (supports multi-group Team auto-assignment filters in **Governance**)

## Centreon 26.10 Correlation & Downtime

- Auto-matching correlates CMDB `fqdn` / `name` / `ip_address` against Centreon `name` / `alias` / `address` (case-insensitive, optional FQDN domain strip).
- Users with edit permissions can override matching per component to bind a specific **Centreon Host** or **specific Centreon Services** (essential for databases hosted on shared servers).
- Resource synchronization supports configurable parallel API page fetching (`syncConcurrency`, `1–16`).
- Bulk downtimes invoke Centreon 26.10 `POST /api/{apiVersion}/monitoring/resources/downtime` (with `apiVersion` defaulting to `latest` and configurable in **Admin Settings → Centreon 26.10**, e.g. `v26.10`, `v27.04`), sending `with_services: true` for whole-host targets and targeting individual service IDs for service-bound components.
