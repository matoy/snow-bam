# CMDB Relationship Model

Snow-BAM maps ServiceNow CMDB classes and `cmdb_rel_ci` relationships using the configurable **CMDB Schema Editor** (**Admin Settings → ServiceNow**), pre-populated with a ready-to-use default schema.

## Default Classes & Relations

Default traversal depth (`maxTraversalDepth`): **`5`** (supports chains such as `BA → BS → LB Service → LB Pool → Server → Database`).

| Rule (Role)                                                                 | From Class(es)                                            | To Class(es)                                                                      | Relation Type (`cmdb_rel_ci`)       | Direction / ServiceNow orientation                                                      |
| :-------------------------------------------------------------------------- | :-------------------------------------------------------- | :-------------------------------------------------------------------------------- | :---------------------------------- | :-------------------------------------------------------------------------------------- |
| **Business App → Business Service (Environment)** (`app_to_environment`)    | `cmdb_ci_business_app`                                    | `cmdb_ci_service`                                                                 | `Instantiates::Instance of`         | `parent_to_child` (SN: parent=BA, child=BS)                                             |
| **Business Service (Environment) → Component** (`environment_to_component`) | `cmdb_ci_service`                                         | `cmdb_ci_netgear`, `cmdb_ci_lb_service`, `cmdb_ci_cmp_resource`, `cmdb_ci_server` | `Depends on::Used by`               | `parent_to_child` (SN: parent=BS, child=CI)                                             |
| **LB Service → LB Pool** (`component_to_component`)                         | `cmdb_ci_lb_service`                                      | `cmdb_ci_lb_pool`                                                                 | `Depends on::Used by`               | `parent_to_child` (SN: parent=LB Service, child=LB Pool)                                |
| **LB Pool → Component** (`component_to_component`)                          | `cmdb_ci_lb_pool`                                         | `cmdb_ci_server`, `cmdb_ci_cmp_resource`, `cmdb_ci_lb_service`                    | `Depends on::Used by`               | `parent_to_child` (SN: parent=LB Pool, child=Member)                                    |
| **Database server → Database** (`component_to_component`)                   | `cmdb_ci_server`, `cmdb_ci_cmp_resource`                  | `cmdb_ci_database`                                                                | `Hosted on::Hosts`                  | `child_to_parent` (SN: parent=Database, child=Server / Cloud resource — reverse lookup) |
| **Switch Stack → Switch** (`component_to_component`)                        | `cmdb_ci_netgear`                                         | `cmdb_ci_netgear`                                                                 | `Members::Member of`                | `parent_to_child` (SN: parent=Stack, child=Switch)                                      |
| **Business App ↔ Data Interface** (`data_interface`)                        | `*` (`cmdb_ci_business_app` / `u_cmdb_ci_data_interface`) | `*`                                                                               | `Receives data from::Sends data to` | `both` (hidden by default in UI and excluded from health roll-up)                       |

Generic CI (`cmdb_ci`) entries matching `category IN ('VPN-P2S', 'VPN-S2S')` are classified as **VPN** gateways and shown on diagrams when linked.

Classes configured with kind `ha_pool` (and diagram visibility enabled) automatically render as **HA Redundancy Pools** whose members follow the configured relation rules.
The default pool rule includes direct `cmdb_ci_lb_service` children alongside servers and cloud resources. A service pointing to a pool is upstream and is not a member by that relation. An editor can use the CMDB membership, choose a different pool, or explicitly remove the assignment.

## Default Custom Filter Fields

- **IT Domain**: `u_it_domain` (configurable; also powers Domain auto-assignment rules in **Governance**)
- **Business Criticality**: `u_business_criticality` (configurable; normalized to exclude placeholder values like `-- none --`)
- **Managed By Group**: `managed_by_group` (supports multi-group Team auto-assignment filters in **Governance**)

## Centreon 26.10 Correlation & Downtime

- Auto-matching correlates CMDB `fqdn` / `name` / `ip_address` against Centreon `name` / `alias` / `address` (case-insensitive, optional FQDN domain strip).
- Users with edit permissions can override matching per component to bind a specific **Centreon Host** or **specific Centreon Services** (essential for databases hosted on shared servers).
- A `cmdb_ci_lb_service` selects its monitoring rule from the **class of the CI referenced by `load_balancer`**, not from a vendor name or CI naming convention. Run a CMDB sync after upgrading to populate the reference class. If it cannot be read, the diagram shows the missing reference rather than guessing a host.
- **Network equipment** (`cmdb_ci_netgear` by default): the last segment of a `Vserver-/…` check must exactly match the LB service name. Checks with the same full path across hosts are grouped; distinct paths are ambiguous unless a path filter narrows the match. The service is critical only when all usable checks are critical, degraded for mixed results, and unknown when no matched check is usable. Checks in downtime and cache snapshots older than twice the polling interval are excluded from the aggregation.
- **Cloud resource** (`cmdb_ci_cmp_resource` by default): a service named `device/rule` matches the exact Centreon host `device`. The diagram labels this as shared host monitoring, not individual rule monitoring. In an HA pool, several rules bound automatically to the same host count once toward the healthy threshold. Shared host bindings and network multihost bindings are for monitoring only; they do not automatically target the underlying hosts for downtime.
- Edit the global profiles and the automatic LB pool membership switch in **Admin Settings → Centreon → Monitoring rules**. In a diagram, inherit or override each profile and the membership switch. Use **Preview matches** to check the saved CMDB topology and proposed targets, then apply the settings and save the diagram. The inspector can override the automatic binding with a host, selected checks on one or more hosts, or no monitoring. Restoring automatic matching uses the diagram's effective rules.
- Resource synchronization supports configurable parallel API page fetching (`syncConcurrency`, `1–16`).
- Bulk downtimes invoke Centreon 26.10 `POST /api/{apiVersion}/monitoring/resources/downtime` (with `apiVersion` defaulting to `latest` and configurable in **Admin Settings → Centreon 26.10**, e.g. `v26.10`, `v27.04`), sending `with_services: true` for whole-host targets and targeting individual service IDs for service-bound components.
