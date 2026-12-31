import {
  DEFAULT_CMDB_SCHEMA,
  matchesClassFilterList,
  type ChangeRequestInfo,
  type CmdbItemKind,
  type OwnerLookupLevel,
} from '@snow-bam/shared';
import type {
  RawAppGraph,
  RawCmdbItem,
  RawCmdbRelation,
  ResolvedOwner,
  SnowConnector,
} from './types.js';

function deepLink(cls: string, sysId: string): string {
  return `https://mock-servicenow.example.com/nav_to.do?uri=${encodeURIComponent(`${cls}.do?sys_id=${sysId}`)}`;
}

function makeItem(
  partial: Omit<RawCmdbItem, 'snowDeepLink' | 'attributes'> & {
    attributes?: Record<string, unknown>;
  },
): RawCmdbItem {
  return {
    ...partial,
    snowDeepLink: deepLink(partial.sysClassName, partial.sysId),
    attributes: partial.attributes ?? {},
  };
}

const MOCK_ITEMS: RawCmdbItem[] = [
  // Business Apps
  makeItem({
    sysId: 'ba-ecommerce-001',
    sysClassName: 'cmdb_ci_business_app',
    kind: 'business_app',
    name: 'E-Commerce Storefront',
    fqdn: null,
    ipAddress: null,
    category: 'Customer Facing',
    manufacturer: null,
    os: null,
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Alice Martin',
    ownedByEmail: 'alice.martin@example.com',
    itApplicationOwner: 'Alice Martin',
    managedByGroup: 'Digital Platform Ops',
    supportGroup: 'Digital Platform Ops',
    description: 'Primary online storefront handling catalog, checkout, and customer orders.',
    environmentName: null,
    attributes: {
      u_it_domain: 'Digital',
      u_business_criticality: '1 - Critical',
      u_ba_owner: 'ba.owner@example.com',
    },
  }),
  makeItem({
    sysId: 'ba-erp-002',
    sysClassName: 'cmdb_ci_business_app',
    kind: 'business_app',
    name: 'Supply Chain ERP',
    fqdn: null,
    ipAddress: null,
    category: 'Enterprise Core',
    manufacturer: null,
    os: null,
    itDomain: 'Operations',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Bob Carter',
    ownedByEmail: 'bob.carter@example.com',
    itApplicationOwner: 'Bob Carter',
    managedByGroup: 'ERP Operations',
    supportGroup: 'ERP Operations',
    description: 'Inventory management, procurement, and logistics planning platform.',
    environmentName: null,
    attributes: { u_it_domain: 'Operations', u_business_criticality: '1 - Critical' },
  }),
  makeItem({
    sysId: 'ba-finance-003',
    sysClassName: 'cmdb_ci_business_app',
    kind: 'business_app',
    name: 'Finance Reporting Portal',
    fqdn: null,
    ipAddress: null,
    category: 'Internal Analytics',
    manufacturer: null,
    os: null,
    itDomain: 'Finance',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Claire Novak',
    ownedByEmail: 'claire.novak@example.com',
    itApplicationOwner: 'Claire Novak',
    managedByGroup: 'Finance IT',
    supportGroup: 'Finance IT',
    description: 'Consolidated financial closing, budgeting, and regulatory reporting portal.',
    environmentName: null,
    attributes: { u_it_domain: 'Finance', u_business_criticality: '2 - High' },
  }),
  makeItem({
    sysId: 'ba-payments-004',
    sysClassName: 'cmdb_ci_business_app',
    kind: 'business_app',
    name: 'Payment Gateway Hub',
    fqdn: null,
    ipAddress: null,
    category: 'Financial Integration',
    manufacturer: null,
    os: null,
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'David Kim',
    ownedByEmail: 'david.kim@example.com',
    itApplicationOwner: 'David Kim',
    managedByGroup: 'Payments SRE',
    supportGroup: 'Payments SRE',
    description: 'Payment tokenization and PSP routing microservice platform.',
    environmentName: null,
    attributes: {
      u_it_domain: 'Digital',
      u_business_criticality: '1 - Critical',
      u_ba_owner: 'ba.owner@example.com',
    },
  }),

  // Business Services (Environments)
  makeItem({
    sysId: 'bs-ecom-prod',
    sysClassName: 'cmdb_ci_service',
    kind: 'business_service',
    name: 'E-Commerce Storefront - Production',
    fqdn: 'shop.example.com',
    ipAddress: null,
    category: 'Production',
    manufacturer: null,
    os: null,
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Alice Martin',
    ownedByEmail: 'alice.martin@example.com',
    itApplicationOwner: 'Alice Martin',
    managedByGroup: 'Digital Platform Ops',
    supportGroup: 'Digital Platform Ops',
    description: 'Production customer-facing storefront environment.',
    environmentName: 'Production',
    attributes: {
      used_for: 'Production',
      u_it_domain: 'Digital',
      u_business_criticality: '1 - Critical',
    },
  }),
  makeItem({
    sysId: 'bs-ecom-preprod',
    sysClassName: 'cmdb_ci_service',
    kind: 'business_service',
    name: 'E-Commerce Storefront - Preprod',
    fqdn: 'preprod-shop.example.com',
    ipAddress: null,
    category: 'Pre-production',
    manufacturer: null,
    os: null,
    itDomain: 'Digital',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Emma Lopez',
    ownedByEmail: 'emma.lopez@example.com',
    supportGroup: 'Digital Platform Ops',
    description: 'Staging and release validation environment.',
    environmentName: 'Preprod',
    attributes: {
      used_for: 'Staging',
      u_it_domain: 'Digital',
      u_business_criticality: '2 - High',
      u_bs_owner: '',
    },
  }),
  makeItem({
    sysId: 'bs-erp-prod',
    sysClassName: 'cmdb_ci_service',
    kind: 'business_service',
    name: 'Supply Chain ERP - Production',
    fqdn: 'erp.example.com',
    ipAddress: null,
    category: 'Production',
    manufacturer: null,
    os: null,
    itDomain: 'Operations',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Bob Carter',
    ownedByEmail: 'bob.carter@example.com',
    itApplicationOwner: 'Bob Carter',
    managedByGroup: 'ERP Operations',
    supportGroup: 'ERP Operations',
    description: 'Production ERP cluster.',
    environmentName: 'Production',
    attributes: {
      used_for: 'Production',
      u_it_domain: 'Operations',
      u_business_criticality: '1 - Critical',
    },
  }),
  makeItem({
    sysId: 'bs-fin-prod',
    sysClassName: 'cmdb_ci_service',
    kind: 'business_service',
    name: 'Finance Reporting Portal - Production',
    fqdn: 'finance.example.com',
    ipAddress: null,
    category: 'Production',
    manufacturer: null,
    os: null,
    itDomain: 'Finance',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Claire Novak',
    ownedByEmail: 'claire.novak@example.com',
    itApplicationOwner: 'Claire Novak',
    managedByGroup: 'Finance IT',
    supportGroup: 'Finance IT',
    description: 'Production financial reporting environment.',
    environmentName: 'Production',
    attributes: {
      used_for: 'Production',
      u_it_domain: 'Finance',
      u_business_criticality: '2 - High',
    },
  }),
  makeItem({
    sysId: 'bs-pay-prod',
    sysClassName: 'cmdb_ci_service',
    kind: 'business_service',
    name: 'Payment Gateway Hub - Production',
    fqdn: 'pay.example.com',
    ipAddress: null,
    category: 'Production',
    manufacturer: null,
    os: null,
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'David Kim',
    ownedByEmail: 'david.kim@example.com',
    itApplicationOwner: 'David Kim',
    managedByGroup: 'Payments SRE',
    supportGroup: 'Payments SRE',
    description: 'Production payment hub.',
    environmentName: 'Production',
    attributes: {
      used_for: 'Production',
      u_it_domain: 'Digital',
      u_business_criticality: '1 - Critical',
    },
  }),

  // E-Commerce Prod Components
  makeItem({
    sysId: 'ci-f5-ecom-01',
    sysClassName: 'cmdb_ci_netgear',
    kind: 'network_device',
    name: 'f5-ecom-lb-01',
    fqdn: 'f5-ecom-lb-01.infra.example.com',
    ipAddress: '10.10.1.10',
    category: 'Load Balancer',
    manufacturer: 'F5',
    os: 'TMOS 17.1',
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Primary F5 BIG-IP load balancer fronting storefront web nodes.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-web-ecom-01',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'web-front-01',
    fqdn: 'web-front-01.prod.example.com',
    ipAddress: '10.10.2.11',
    category: 'Web Server',
    manufacturer: 'VMware',
    os: 'Ubuntu Linux 24.04',
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Alice Martin',
    ownedByEmail: 'alice.martin@example.com',
    itApplicationOwner: 'Alice Martin',
    managedByGroup: 'Digital Platform Ops',
    supportGroup: 'Digital Platform Ops',
    description: 'Web frontend node 1 behind f5-ecom-lb-01.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-web-ecom-02',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'web-front-02',
    fqdn: 'web-front-02.prod.example.com',
    ipAddress: '10.10.2.12',
    category: 'Web Server',
    manufacturer: 'VMware',
    os: 'Ubuntu Linux 24.04',
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Alice Martin',
    ownedByEmail: 'alice.martin@example.com',
    itApplicationOwner: 'Alice Martin',
    managedByGroup: 'Digital Platform Ops',
    supportGroup: 'Digital Platform Ops',
    description: 'Web frontend node 2 behind f5-ecom-lb-01.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-srv-db-01',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'db-linux-01',
    fqdn: 'db-linux-01.prod.example.com',
    ipAddress: '10.10.3.20',
    category: 'Database Host',
    manufacturer: 'Dell',
    os: 'RHEL 9.4',
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'DBA Team',
    ownedByEmail: 'dba@example.com',
    supportGroup: 'Database Operations',
    description: 'Shared Linux host running PostgreSQL instances.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-db-orders-pg',
    sysClassName: 'cmdb_ci_database',
    kind: 'database',
    name: 'orders-pg-prod',
    fqdn: null,
    ipAddress: '10.10.3.20',
    category: 'PostgreSQL',
    manufacturer: 'PostgreSQL',
    os: null,
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'DBA Team',
    ownedByEmail: 'dba@example.com',
    supportGroup: 'Database Operations',
    description: 'Primary transactional PostgreSQL database for orders.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-aks-ecom-01',
    sysClassName: 'cmdb_ci_cmp_resource',
    kind: 'cloud_resource',
    name: 'azure-aks-ecom-prod',
    fqdn: 'aks-ecom-prod.azure.example.com',
    ipAddress: '10.20.1.50',
    category: 'Kubernetes',
    manufacturer: 'Microsoft Azure',
    os: 'Azure Linux',
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Cloud Platform',
    ownedByEmail: 'cloud@example.com',
    supportGroup: 'Cloud SRE',
    description: 'AKS cluster running checkout and catalog microservices.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-net-stack-01',
    sysClassName: 'cmdb_ci_netgear',
    kind: 'network_device',
    name: 'cisco-core-stack-01',
    fqdn: 'core-stack-01.net.example.com',
    ipAddress: '10.0.1.1',
    category: 'Switch Stack',
    manufacturer: 'Cisco',
    os: 'IOS-XE 17.9',
    itDomain: 'Infrastructure',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Core Catalyst stack interconnecting DC pods.',
    environmentName: 'Production',
    attributes: { is_stack: true },
  }),
  makeItem({
    sysId: 'ci-net-sw-01',
    sysClassName: 'cmdb_ci_netgear',
    kind: 'network_device',
    name: 'cisco-sw-dist-01',
    fqdn: 'sw-dist-01.net.example.com',
    ipAddress: '10.0.1.2',
    category: 'Switch',
    manufacturer: 'Cisco',
    os: 'IOS-XE 17.9',
    itDomain: 'Infrastructure',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Member switch 1 of core stack.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-net-sw-02',
    sysClassName: 'cmdb_ci_netgear',
    kind: 'network_device',
    name: 'cisco-sw-dist-02',
    fqdn: 'sw-dist-02.net.example.com',
    ipAddress: '10.0.1.3',
    category: 'Switch',
    manufacturer: 'Cisco',
    os: 'IOS-XE 17.9',
    itDomain: 'Infrastructure',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Member switch 2 of core stack.',
    environmentName: 'Production',
  }),
  // Generic CI VPN (explicitly cmdb_ci class with category VPN-S2S / VPN-P2S!)
  makeItem({
    sysId: 'ci-vpn-hq-cloud',
    sysClassName: 'cmdb_ci',
    kind: 'vpn',
    name: 'vpn-dc-to-azure-s2s',
    fqdn: null,
    ipAddress: '198.51.100.14',
    category: 'VPN-S2S',
    manufacturer: 'Microsoft Azure',
    os: null,
    itDomain: 'Infrastructure',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Site-to-site IPsec VPN linking primary DC to Azure VNet.',
    environmentName: 'Production',
  }),

  // Preprod Component
  makeItem({
    sysId: 'ci-web-ecom-preprod',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'web-preprod-01',
    fqdn: 'web-preprod-01.preprod.example.com',
    ipAddress: '10.11.2.11',
    category: 'Web Server',
    manufacturer: 'VMware',
    os: 'Ubuntu Linux 24.04',
    itDomain: 'Digital',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Emma Lopez',
    ownedByEmail: 'emma.lopez@example.com',
    supportGroup: 'Digital Platform Ops',
    description: 'Preproduction web server.',
    environmentName: 'Preprod',
  }),

  // Supply Chain ERP Prod Components
  makeItem({
    sysId: 'ci-pa-fw-01',
    sysClassName: 'cmdb_ci_netgear',
    kind: 'network_device',
    name: 'pa-dc-fw-01',
    fqdn: 'pa-dc-fw-01.sec.example.com',
    ipAddress: '10.30.0.1',
    category: 'Firewall',
    manufacturer: 'Palo Alto',
    os: 'PAN-OS 11.1',
    itDomain: 'Operations',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Security Team',
    ownedByEmail: 'secops@example.com',
    supportGroup: 'Security Operations',
    description: 'Perimeter Palo Alto firewall protecting ERP zone.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-meraki-wh-01',
    sysClassName: 'cmdb_ci_netgear',
    kind: 'network_device',
    name: 'meraki-warehouse-01',
    fqdn: 'meraki-wh-01.net.example.com',
    ipAddress: '10.30.10.5',
    category: 'Network Appliance',
    manufacturer: 'Cisco Meraki',
    os: 'Meraki MR',
    itDomain: 'Operations',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Warehouse Meraki gateway for scanner devices.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-erp-win-01',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'erp-app-win-01',
    fqdn: 'erp-app-win-01.prod.example.com',
    ipAddress: '10.30.2.15',
    category: 'Application Server',
    manufacturer: 'VMware',
    os: 'Windows Server 2022',
    itDomain: 'Operations',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Bob Carter',
    ownedByEmail: 'bob.carter@example.com',
    itApplicationOwner: 'Bob Carter',
    managedByGroup: 'ERP Operations',
    supportGroup: 'ERP Operations',
    description: 'Windows application server for ERP backend.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-erp-ora-01',
    sysClassName: 'cmdb_ci_database',
    kind: 'database',
    name: 'erp-oracle-prod',
    fqdn: null,
    ipAddress: '10.30.2.15',
    category: 'Oracle',
    manufacturer: 'Oracle',
    os: null,
    itDomain: 'Operations',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'DBA Team',
    ownedByEmail: 'dba@example.com',
    supportGroup: 'Database Operations',
    description: 'Oracle Enterprise database for Supply Chain ERP.',
    environmentName: 'Production',
  }),

  // Finance Portal Prod Components
  makeItem({
    sysId: 'ci-fin-esxi-01',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'vmware-esxi-fin-01',
    fqdn: 'esxi-fin-01.prod.example.com',
    ipAddress: '10.40.1.10',
    category: 'Hypervisor',
    manufacturer: 'VMware',
    os: 'ESXi 8.0',
    itDomain: 'Finance',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Infra Team',
    ownedByEmail: 'infra@example.com',
    supportGroup: 'Infrastructure Ops',
    description: 'Dedicated VMware host for finance workloads.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-fin-mssql-01',
    sysClassName: 'cmdb_ci_database',
    kind: 'database',
    name: 'finance-mssql-prod',
    fqdn: null,
    ipAddress: '10.40.1.10',
    category: 'SQL Server',
    manufacturer: 'Microsoft SQL Server',
    os: null,
    itDomain: 'Finance',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'DBA Team',
    ownedByEmail: 'dba@example.com',
    supportGroup: 'Database Operations',
    description: 'SQL Server instance storing consolidated ledgers.',
    environmentName: 'Production',
  }),
  makeItem({
    sysId: 'ci-fin-maria-01',
    sysClassName: 'cmdb_ci_database',
    kind: 'database',
    name: 'finance-mariadb-cache',
    fqdn: null,
    ipAddress: '10.40.1.10',
    category: 'MariaDB',
    manufacturer: 'MariaDB',
    os: null,
    itDomain: 'Finance',
    businessCriticality: '3 - Moderate',
    operationalStatus: 'Operational',
    ownedBy: 'Claire Novak',
    ownedByEmail: 'claire.novak@example.com',
    itApplicationOwner: 'Claire Novak',
    managedByGroup: 'Finance IT',
    supportGroup: 'Finance IT',
    description: 'MariaDB reporting staging cache.',
    environmentName: 'Production',
  }),

  // Payment Hub Prod Component
  makeItem({
    sysId: 'ci-pay-az-app',
    sysClassName: 'cmdb_ci_cmp_resource',
    kind: 'cloud_resource',
    name: 'azure-app-payment-01',
    fqdn: 'pay-api.azure.example.com',
    ipAddress: '10.20.5.10',
    category: 'App Service',
    manufacturer: 'Microsoft Azure',
    os: 'Linux',
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'David Kim',
    ownedByEmail: 'david.kim@example.com',
    itApplicationOwner: 'David Kim',
    managedByGroup: 'Payments SRE',
    supportGroup: 'Payments SRE',
    description: 'Azure App Service hosting payment gateway API.',
    environmentName: 'Production',
  }),

  // Data Interfaces (HIDDEN BY DEFAULT in UI, excluded from health roll-up)
  makeItem({
    sysId: 'di-ecom-to-pay',
    sysClassName: 'u_cmdb_ci_data_interface',
    kind: 'data_interface',
    name: 'IF-ECOM-PAY-AUTH',
    fqdn: null,
    ipAddress: null,
    category: 'REST API',
    manufacturer: null,
    os: null,
    itDomain: 'Digital',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Alice Martin',
    ownedByEmail: 'alice.martin@example.com',
    itApplicationOwner: 'Alice Martin',
    managedByGroup: 'Digital Platform Ops',
    supportGroup: 'Digital Platform Ops',
    description: 'Real-time payment authorization interface between Storefront and Payment Hub.',
    environmentName: null,
  }),
  makeItem({
    sysId: 'di-erp-to-ecom',
    sysClassName: 'u_cmdb_ci_data_interface',
    kind: 'data_interface',
    name: 'IF-ERP-STOCK-SYNC',
    fqdn: null,
    ipAddress: null,
    category: 'Event Stream',
    manufacturer: null,
    os: null,
    itDomain: 'Operations',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Bob Carter',
    ownedByEmail: 'bob.carter@example.com',
    itApplicationOwner: 'Bob Carter',
    managedByGroup: 'ERP Operations',
    supportGroup: 'ERP Operations',
    description: 'Inventory synchronization feed from ERP to Storefront.',
    environmentName: null,
  }),

  // Unlinked third-party CMDB CIs (available via search to pin on any diagram)
  makeItem({
    sysId: 'ci-3p-redis-01',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'redis-shared-cache-01',
    fqdn: 'redis-shared-01.infra.example.com',
    ipAddress: '10.50.1.25',
    category: 'Cache Server',
    manufacturer: 'VMware',
    os: 'Ubuntu Linux 24.04',
    itDomain: 'Infrastructure',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Infra Team',
    ownedByEmail: 'infra@example.com',
    supportGroup: 'Infrastructure Ops',
    description: 'Shared Redis cluster not directly linked via CMDB relations.',
    environmentName: 'Shared',
  }),
  makeItem({
    sysId: 'ci-3p-vpn-p2s',
    sysClassName: 'cmdb_ci',
    kind: 'vpn',
    name: 'vpn-admin-p2s-gateway',
    fqdn: 'vpn-p2s.example.com',
    ipAddress: '198.51.100.88',
    category: 'VPN-P2S',
    manufacturer: 'Microsoft Azure',
    os: null,
    itDomain: 'Infrastructure',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Point-to-site admin VPN gateway.',
    environmentName: 'Shared',
  }),
  makeItem({
    sysId: 'ci-3p-az-fw',
    sysClassName: 'cmdb_ci_cmp_resource',
    kind: 'cloud_resource',
    name: 'azure-firewall-hub-01',
    fqdn: 'azfw-hub-01.azure.example.com',
    ipAddress: '10.20.0.4',
    category: 'Firewall',
    manufacturer: 'Microsoft Azure',
    os: null,
    itDomain: 'Infrastructure',
    businessCriticality: '1 - Critical',
    operationalStatus: 'Operational',
    ownedBy: 'Security Team',
    ownedByEmail: 'secops@example.com',
    supportGroup: 'Security Operations',
    description: 'Centralized Azure Firewall hub.',
    environmentName: 'Shared',
  }),
  // Standalone HA LB Pool & backend servers (available for third-party CMDB CI testing)
  makeItem({
    sysId: 'ci-lb-pool-shared-01',
    sysClassName: 'cmdb_ci_lb_pool',
    kind: 'ha_pool',
    name: 'Shared API HA Pool',
    fqdn: null,
    ipAddress: null,
    category: 'Load Balancer Pool',
    manufacturer: 'F5 Networks',
    os: null,
    itDomain: 'Infrastructure',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Network Team',
    ownedByEmail: 'netops@example.com',
    supportGroup: 'Network Operations',
    description: 'Shared HA pool balancing backend API servers.',
    environmentName: 'Shared',
  }),
  makeItem({
    sysId: 'ci-shared-api-01',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'shared-api-srv-01',
    fqdn: 'shared-api-srv-01.corp.example.com',
    ipAddress: '10.20.1.11',
    category: 'Server',
    manufacturer: 'Dell',
    os: 'Linux',
    itDomain: 'Infrastructure',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Platform Team',
    ownedByEmail: 'platform@example.com',
    supportGroup: 'Platform Operations',
    description: 'Shared API backend server node 1.',
    environmentName: 'Shared',
  }),
  makeItem({
    sysId: 'ci-shared-api-02',
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    name: 'shared-api-srv-02',
    fqdn: 'shared-api-srv-02.corp.example.com',
    ipAddress: '10.20.1.12',
    category: 'Server',
    manufacturer: 'Dell',
    os: 'Linux',
    itDomain: 'Infrastructure',
    businessCriticality: '2 - High',
    operationalStatus: 'Operational',
    ownedBy: 'Platform Team',
    ownedByEmail: 'platform@example.com',
    supportGroup: 'Platform Operations',
    description: 'Shared API backend server node 2.',
    environmentName: 'Shared',
  }),
];

const MOCK_RELATIONS: RawCmdbRelation[] = [
  // Business App -> Business Service (Instantiates::Instance of)
  {
    parentSysId: 'ba-ecommerce-001',
    childSysId: 'bs-ecom-prod',
    relationType: 'Instantiates::Instance of',
  },
  {
    parentSysId: 'ba-ecommerce-001',
    childSysId: 'bs-ecom-preprod',
    relationType: 'Instantiates::Instance of',
  },
  {
    parentSysId: 'ba-erp-002',
    childSysId: 'bs-erp-prod',
    relationType: 'Instantiates::Instance of',
  },
  {
    parentSysId: 'ba-finance-003',
    childSysId: 'bs-fin-prod',
    relationType: 'Instantiates::Instance of',
  },
  {
    parentSysId: 'ba-payments-004',
    childSysId: 'bs-pay-prod',
    relationType: 'Instantiates::Instance of',
  },

  // Business App <-> Data Interface (Receives data from::Sends data to)
  {
    parentSysId: 'ba-ecommerce-001',
    childSysId: 'di-erp-to-ecom',
    relationType: 'Receives data from::Sends data to',
  },
  {
    parentSysId: 'di-erp-to-ecom',
    childSysId: 'ba-erp-002',
    relationType: 'Receives data from::Sends data to',
  },
  {
    parentSysId: 'di-ecom-to-pay',
    childSysId: 'ba-ecommerce-001',
    relationType: 'Receives data from::Sends data to',
  },
  {
    parentSysId: 'ba-payments-004',
    childSysId: 'di-ecom-to-pay',
    relationType: 'Receives data from::Sends data to',
  },

  // Business Service -> Infra (Depends on::Used by)
  { parentSysId: 'bs-ecom-prod', childSysId: 'ci-f5-ecom-01', relationType: 'Depends on::Used by' },
  {
    parentSysId: 'bs-ecom-prod',
    childSysId: 'ci-web-ecom-01',
    relationType: 'Depends on::Used by',
  },
  {
    parentSysId: 'bs-ecom-prod',
    childSysId: 'ci-web-ecom-02',
    relationType: 'Depends on::Used by',
  },
  { parentSysId: 'bs-ecom-prod', childSysId: 'ci-srv-db-01', relationType: 'Depends on::Used by' },
  {
    parentSysId: 'bs-ecom-prod',
    childSysId: 'ci-aks-ecom-01',
    relationType: 'Depends on::Used by',
  },
  {
    parentSysId: 'bs-ecom-prod',
    childSysId: 'ci-net-stack-01',
    relationType: 'Depends on::Used by',
  },
  {
    parentSysId: 'bs-ecom-prod',
    childSysId: 'ci-vpn-hq-cloud',
    relationType: 'Depends on::Used by',
  },

  {
    parentSysId: 'bs-ecom-preprod',
    childSysId: 'ci-web-ecom-preprod',
    relationType: 'Depends on::Used by',
  },

  { parentSysId: 'bs-erp-prod', childSysId: 'ci-pa-fw-01', relationType: 'Depends on::Used by' },
  {
    parentSysId: 'bs-erp-prod',
    childSysId: 'ci-meraki-wh-01',
    relationType: 'Depends on::Used by',
  },
  { parentSysId: 'bs-erp-prod', childSysId: 'ci-erp-win-01', relationType: 'Depends on::Used by' },

  { parentSysId: 'bs-fin-prod', childSysId: 'ci-fin-esxi-01', relationType: 'Depends on::Used by' },
  { parentSysId: 'bs-pay-prod', childSysId: 'ci-pay-az-app', relationType: 'Depends on::Used by' },

  // Database (PARENT) -> Server (CHILD) (Hosted on::Hosts)
  { parentSysId: 'ci-db-orders-pg', childSysId: 'ci-srv-db-01', relationType: 'Hosted on::Hosts' },
  { parentSysId: 'ci-erp-ora-01', childSysId: 'ci-erp-win-01', relationType: 'Hosted on::Hosts' },
  {
    parentSysId: 'ci-fin-mssql-01',
    childSysId: 'ci-fin-esxi-01',
    relationType: 'Hosted on::Hosts',
  },
  {
    parentSysId: 'ci-fin-maria-01',
    childSysId: 'ci-fin-esxi-01',
    relationType: 'Hosted on::Hosts',
  },

  // Network Stack (PARENT) -> Switch (CHILD) (Members::Member of)
  {
    parentSysId: 'ci-net-stack-01',
    childSysId: 'ci-net-sw-01',
    relationType: 'Members::Member of',
  },
  {
    parentSysId: 'ci-net-stack-01',
    childSysId: 'ci-net-sw-02',
    relationType: 'Members::Member of',
  },

  // Standalone HA LB Pool -> Backend API Servers (Depends on::Used by)
  {
    parentSysId: 'ci-lb-pool-shared-01',
    childSysId: 'ci-shared-api-01',
    relationType: 'Depends on::Used by',
  },
  {
    parentSysId: 'ci-lb-pool-shared-01',
    childSysId: 'ci-shared-api-02',
    relationType: 'Depends on::Used by',
  },
];

const MOCK_CHANGES: Record<string, ChangeRequestInfo> = {
  CHG0012345: {
    number: 'CHG0012345',
    sysId: 'chg-sys-001',
    shortDescription: 'Planned OS security patching on production web & database nodes',
    state: 'scheduled',
    approval: 'approved',
    isApproved: true,
    startDate: new Date(Date.now() + 3600 * 1000).toISOString(),
    endDate: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
    cmdbCiSysId: 'bs-ecom-prod',
    cmdbCiName: 'E-Commerce Storefront - Production',
    cmdbCiClass: 'cmdb_ci_service',
    snowDeepLink: deepLink('change_request', 'chg-sys-001'),
    rejectionReason: null,
  },
  CHG0067890: {
    number: 'CHG0067890',
    sysId: 'chg-sys-002',
    shortDescription: 'Emergency F5 TLS certificate rotation',
    state: 'implement',
    approval: 'approved',
    isApproved: true,
    startDate: new Date(Date.now() - 600 * 1000).toISOString(),
    endDate: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
    cmdbCiSysId: 'ci-f5-ecom-01',
    cmdbCiName: 'f5-ecom-lb-01',
    cmdbCiClass: 'cmdb_ci_netgear',
    snowDeepLink: deepLink('change_request', 'chg-sys-002'),
    rejectionReason: null,
  },
  CHG0054321: {
    number: 'CHG0054321',
    sysId: 'chg-sys-004',
    shortDescription: 'Supply Chain ERP scheduled quarterly maintenance',
    state: 'scheduled',
    approval: 'approved',
    isApproved: true,
    startDate: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
    endDate: new Date(Date.now() + 6 * 3600 * 1000).toISOString(),
    cmdbCiSysId: 'ba-erp-002',
    cmdbCiName: 'Supply Chain ERP',
    cmdbCiClass: 'cmdb_ci_business_app',
    snowDeepLink: deepLink('change_request', 'chg-sys-004'),
    rejectionReason: null,
  },
  CHG0099999: {
    number: 'CHG0099999',
    sysId: 'chg-sys-003',
    shortDescription: 'Unapproved firmware upgrade request',
    state: 'assess',
    approval: 'requested',
    isApproved: false,
    startDate: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
    endDate: new Date(Date.now() + 26 * 3600 * 1000).toISOString(),
    cmdbCiSysId: 'ci-net-sw-01',
    cmdbCiName: 'cisco-sw-dist-01',
    cmdbCiClass: 'cmdb_ci_netgear',
    snowDeepLink: deepLink('change_request', 'chg-sys-003'),
    rejectionReason: 'Change request is not approved (approval: requested, state: assess)',
  },
};

export function getMockItemBySysId(sysId: string): RawCmdbItem | undefined {
  return MOCK_ITEMS.find((i) => i.sysId === sysId);
}

export class MockSnowConnector implements SnowConnector {
  async testConnection() {
    return {
      ok: true,
      message: 'Connected to built-in Mock ServiceNow CMDB dataset',
      sampleCount: MOCK_ITEMS.filter((i) => i.kind === 'business_app').length,
    };
  }

  async listBusinessApps(): Promise<RawCmdbItem[]> {
    return MOCK_ITEMS.filter((i) => i.kind === 'business_app');
  }

  async fetchAppGraph(appSysId: string): Promise<RawAppGraph | null> {
    const byId = new Map(MOCK_ITEMS.map((i) => [i.sysId, i]));
    const businessApp = byId.get(appSysId);
    if (!businessApp || businessApp.kind !== 'business_app') return null;

    const envIds = new Set<string>();
    const diIds = new Set<string>();
    const counterpartAppIds = new Set<string>();
    const componentIds = new Set<string>();
    const relevantRelations: RawCmdbRelation[] = [];

    for (const rel of MOCK_RELATIONS) {
      if (rel.relationType === 'Instantiates::Instance of' && rel.parentSysId === appSysId) {
        envIds.add(rel.childSysId);
        relevantRelations.push(rel);
      }
      if (rel.relationType === 'Receives data from::Sends data to') {
        if (rel.parentSysId === appSysId) {
          diIds.add(rel.childSysId);
          relevantRelations.push(rel);
        } else if (rel.childSysId === appSysId) {
          diIds.add(rel.parentSysId);
          relevantRelations.push(rel);
        }
      }
    }

    // Also include counterpart business apps linked to those data interfaces
    for (const rel of MOCK_RELATIONS) {
      if (rel.relationType === 'Receives data from::Sends data to') {
        if (diIds.has(rel.parentSysId) && rel.childSysId !== appSysId) {
          const cp = byId.get(rel.childSysId);
          if (cp?.kind === 'business_app') {
            counterpartAppIds.add(cp.sysId);
            relevantRelations.push(rel);
          }
        }
        if (diIds.has(rel.childSysId) && rel.parentSysId !== appSysId) {
          const cp = byId.get(rel.parentSysId);
          if (cp?.kind === 'business_app') {
            counterpartAppIds.add(cp.sysId);
            relevantRelations.push(rel);
          }
        }
      }
    }

    // Environment -> infra components (Depends on::Used by)
    for (const rel of MOCK_RELATIONS) {
      if (rel.relationType === 'Depends on::Used by' && envIds.has(rel.parentSysId)) {
        componentIds.add(rel.childSysId);
        relevantRelations.push(rel);
      }
    }

    // Reverse lookup: Database (parent) -> Server (child) via Hosted on::Hosts
    for (const rel of MOCK_RELATIONS) {
      if (rel.relationType === 'Hosted on::Hosts' && componentIds.has(rel.childSysId)) {
        componentIds.add(rel.parentSysId);
        relevantRelations.push(rel);
      }
    }

    // Stack (parent) -> Switch (child) via Members::Member of
    for (const rel of MOCK_RELATIONS) {
      if (rel.relationType === 'Members::Member of' && componentIds.has(rel.parentSysId)) {
        componentIds.add(rel.childSysId);
        relevantRelations.push(rel);
      }
    }

    const collect = (ids: Set<string>) =>
      Array.from(ids)
        .map((id) => byId.get(id))
        .filter((x): x is RawCmdbItem => Boolean(x));

    return {
      businessApp,
      environments: collect(envIds),
      dataInterfaces: collect(diIds),
      counterpartApps: collect(counterpartAppIds),
      components: collect(componentIds),
      relations: relevantRelations,
    };
  }

  async searchCIs(query: string, limit = 25): Promise<RawCmdbItem[]> {
    const q = query.trim().toLowerCase();
    const excludeKinds = new Set<CmdbItemKind>([
      'business_app',
      'business_service',
      'data_interface',
    ]);
    return MOCK_ITEMS.filter((i) => !excludeKinds.has(i.kind))
      .filter((i) => {
        if (!q) return true;
        return (
          i.name.toLowerCase().includes(q) ||
          (i.fqdn?.toLowerCase().includes(q) ?? false) ||
          (i.ipAddress?.toLowerCase().includes(q) ?? false) ||
          (i.category?.toLowerCase().includes(q) ?? false) ||
          (i.manufacturer?.toLowerCase().includes(q) ?? false)
        );
      })
      .slice(0, limit);
  }

  async getCIBySysId(sysId: string): Promise<RawCmdbItem | null> {
    const item = getMockItemBySysId(sysId);
    if (!item || ['business_app', 'business_service', 'data_interface'].includes(item.kind)) {
      return null;
    }
    return item;
  }

  async fetchDirectChildren(
    parentSysId: string,
    limit = 50,
  ): Promise<{ children: RawCmdbItem[]; relations: RawCmdbRelation[] }> {
    const parent = getMockItemBySysId(parentSysId);
    if (!parent) return { children: [], relations: [] };

    const compRules = DEFAULT_CMDB_SCHEMA.relations.filter(
      (r) => r.enabled && r.role === 'component_to_component',
    );
    const byId = new Map(MOCK_ITEMS.map((i) => [i.sysId, i]));
    const matchedRelations: RawCmdbRelation[] = [];
    const seenRel = new Set<string>();
    const childIds = new Set<string>();

    for (const rel of MOCK_RELATIONS) {
      for (const rule of compRules) {
        if (rel.relationType !== rule.relationType) continue;
        let childSysId: string | null = null;
        if (
          (rule.direction === 'parent_to_child' || rule.direction === 'both') &&
          rel.parentSysId === parentSysId
        ) {
          childSysId = rel.childSysId;
        } else if (
          (rule.direction === 'child_to_parent' || rule.direction === 'both') &&
          rel.childSysId === parentSysId
        ) {
          childSysId = rel.parentSysId;
        }
        if (!childSysId || childSysId === parentSysId) continue;
        const child = byId.get(childSysId);
        if (!child || child.operationalStatus?.trim().toLowerCase() === 'retired') continue;
        if (!matchesClassFilterList(parent, rule.fromClasses)) continue;
        if (!matchesClassFilterList(child, rule.toClasses)) continue;
        if (childIds.size >= limit && !childIds.has(childSysId)) continue;
        childIds.add(childSysId);
        const key = `${rel.parentSysId}|${rel.childSysId}|${rel.relationType}`;
        if (!seenRel.has(key)) {
          seenRel.add(key);
          matchedRelations.push(rel);
        }
      }
    }

    const children = Array.from(childIds)
      .map((id) => byId.get(id))
      .filter((x): x is RawCmdbItem => Boolean(x));
    return { children, relations: matchedRelations };
  }

  async listUpcomingChangeRequests(limit = 100): Promise<ChangeRequestInfo[]> {
    const now = Date.now();
    return Object.values(MOCK_CHANGES)
      .filter((c) => c.isApproved && (!c.endDate || new Date(c.endDate).getTime() >= now))
      .sort((a, b) => {
        const ta = a.startDate ? new Date(a.startDate).getTime() : Number.MAX_SAFE_INTEGER;
        const tb = b.startDate ? new Date(b.startDate).getTime() : Number.MAX_SAFE_INTEGER;
        return ta - tb;
      })
      .slice(0, limit);
  }

  async lookupChangeRequest(chgNumber: string): Promise<ChangeRequestInfo | null> {
    const normalized = chgNumber.trim().toUpperCase();
    return MOCK_CHANGES[normalized] ?? null;
  }

  async resolveItOwner(
    appSysId: string | null,
    envSysId: string | null,
    level: OwnerLookupLevel,
    fields: string | { businessAppField: string; businessServiceField: string },
  ): Promise<ResolvedOwner> {
    const app = appSysId ? getMockItemBySysId(appSysId) : undefined;
    const env = envSysId ? getMockItemBySysId(envSysId) : undefined;

    const businessAppField =
      (typeof fields === 'string' ? fields : fields.businessAppField)?.trim() || 'owned_by';
    const businessServiceField =
      (typeof fields === 'string' ? fields : fields.businessServiceField)?.trim() || 'owned_by';

    const readFrom = (
      item: RawCmdbItem | undefined,
      fromLevel: 'business_app' | 'business_service',
      fieldName: string,
    ): ResolvedOwner | null => {
      if (!item) return null;
      if (Object.prototype.hasOwnProperty.call(item.attributes, fieldName)) {
        const customVal = item.attributes[fieldName];
        if (typeof customVal === 'string') {
          const trimmed = customVal.trim();
          if (!trimmed) return null;
          if (trimmed.includes('@')) {
            return {
              name: trimmed.split('@')[0] ?? trimmed,
              email: trimmed,
              fromLevel,
              fromField: fieldName,
            };
          }
          return {
            name: trimmed,
            email: null,
            fromLevel,
            fromField: fieldName,
          };
        }
        return null;
      }
      if (item.ownedByEmail || item.ownedBy) {
        return {
          name: item.ownedBy,
          email: item.ownedByEmail,
          fromLevel,
          fromField: fieldName,
        };
      }
      return null;
    };

    const order: Array<'business_app' | 'business_service'> =
      level === 'business_app'
        ? ['business_app']
        : level === 'business_service'
          ? ['business_service']
          : level === 'business_service_then_app'
            ? ['business_service', 'business_app']
            : ['business_app', 'business_service'];

    let partialFallback: ResolvedOwner | null = null;

    for (const candidate of order) {
      const targetItem = candidate === 'business_app' ? app : env;
      const targetField = candidate === 'business_app' ? businessAppField : businessServiceField;
      const resolved = readFrom(targetItem, candidate, targetField);
      if (resolved?.email) return resolved;
      if (resolved?.name && !partialFallback) partialFallback = resolved;
    }

    return (
      partialFallback ?? {
        name: null,
        email: null,
        fromLevel: 'none',
        fromField: order[0] === 'business_service' ? businessServiceField : businessAppField,
      }
    );
  }

  async resolveBusinessServiceStakeholders(
    envSysId: string | null,
    fieldName: string,
  ): Promise<string[]> {
    if (!envSysId) return [];
    const env = getMockItemBySysId(envSysId);
    if (!env) return [];
    const safeField = (fieldName || 'stakeholders').trim() || 'stakeholders';
    const raw = env.attributes[safeField];
    if (typeof raw !== 'string' || !raw.trim()) return [];
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const unique = new Set<string>();
    for (const token of raw.split(/[,;\s]+/)) {
      const cleaned = token.trim().toLowerCase();
      if (cleaned && emailRe.test(cleaned)) unique.add(cleaned);
    }
    return Array.from(unique);
  }

  buildDeepLink(sysClassName: string, sysId: string): string {
    return deepLink(sysClassName, sysId);
  }
}
