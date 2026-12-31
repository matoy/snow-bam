import { z } from 'zod';

export const IconKeySchema = z.enum([
  // Cloud / Azure
  'azure-generic',
  'azure-vm',
  'azure-aks',
  'azure-app-service',
  'azure-sql',
  'azure-storage',
  'azure-firewall',
  'azure-vnet',
  // Network & Security
  'cisco-router',
  'cisco-switch',
  'meraki',
  'f5-bigip',
  'palo-alto',
  'vpn-gateway',
  'network-stack',
  'network-generic',
  // Compute & Virtualization
  'vmware',
  'linux-server',
  'windows-server',
  'server-generic',
  // Databases
  'db-postgresql',
  'db-oracle',
  'db-mssql',
  'db-mariadb',
  'db-generic',
  // Core CMDB & Other
  'business-app',
  'environment',
  'data-interface',
  'workstation',
  'external-system',
  'ci-generic',
]);

export type IconKey = z.infer<typeof IconKeySchema>;

export interface IconCatalogEntry {
  key: IconKey;
  label: string;
  category: 'cloud' | 'network' | 'compute' | 'database' | 'other';
  accentColor: string;
}

export const ICON_CATALOG: IconCatalogEntry[] = [
  { key: 'azure-generic', label: 'Azure Cloud', category: 'cloud', accentColor: '#0078D4' },
  { key: 'azure-vm', label: 'Azure VM', category: 'cloud', accentColor: '#0078D4' },
  { key: 'azure-aks', label: 'Azure AKS', category: 'cloud', accentColor: '#326CE5' },
  {
    key: 'azure-app-service',
    label: 'Azure App Service',
    category: 'cloud',
    accentColor: '#0078D4',
  },
  { key: 'azure-sql', label: 'Azure SQL', category: 'cloud', accentColor: '#0078D4' },
  { key: 'azure-storage', label: 'Azure Storage', category: 'cloud', accentColor: '#0078D4' },
  { key: 'azure-firewall', label: 'Azure Firewall', category: 'cloud', accentColor: '#D83B01' },
  { key: 'azure-vnet', label: 'Azure VNet', category: 'cloud', accentColor: '#0078D4' },

  { key: 'cisco-router', label: 'Cisco Router', category: 'network', accentColor: '#049FD9' },
  { key: 'cisco-switch', label: 'Cisco Switch', category: 'network', accentColor: '#049FD9' },
  { key: 'meraki', label: 'Meraki', category: 'network', accentColor: '#78BE20' },
  { key: 'f5-bigip', label: 'F5 BIG-IP', category: 'network', accentColor: '#E40046' },
  { key: 'palo-alto', label: 'Palo Alto Firewall', category: 'network', accentColor: '#FA582D' },
  {
    key: 'vpn-gateway',
    label: 'VPN Tunnel / Gateway',
    category: 'network',
    accentColor: '#7C3AED',
  },
  { key: 'network-stack', label: 'Network Stack', category: 'network', accentColor: '#0284C7' },
  { key: 'network-generic', label: 'Network Device', category: 'network', accentColor: '#0284C7' },

  { key: 'vmware', label: 'VMware ESXi / vCenter', category: 'compute', accentColor: '#607078' },
  { key: 'linux-server', label: 'Linux Server', category: 'compute', accentColor: '#E95420' },
  { key: 'windows-server', label: 'Windows Server', category: 'compute', accentColor: '#00A4EF' },
  { key: 'server-generic', label: 'Server', category: 'compute', accentColor: '#475569' },

  { key: 'db-postgresql', label: 'PostgreSQL', category: 'database', accentColor: '#336791' },
  { key: 'db-oracle', label: 'Oracle DB', category: 'database', accentColor: '#C74634' },
  { key: 'db-mssql', label: 'SQL Server (MSSQL)', category: 'database', accentColor: '#CC2927' },
  { key: 'db-mariadb', label: 'MariaDB / MySQL', category: 'database', accentColor: '#003545' },
  { key: 'db-generic', label: 'Database', category: 'database', accentColor: '#0F766E' },

  { key: 'business-app', label: 'Business App', category: 'other', accentColor: '#4F46E5' },
  { key: 'environment', label: 'Environment / Service', category: 'other', accentColor: '#0EA5E9' },
  { key: 'data-interface', label: 'Data Interface', category: 'other', accentColor: '#64748B' },
  { key: 'workstation', label: 'Workstation', category: 'other', accentColor: '#64748B' },
  {
    key: 'external-system',
    label: 'External Component',
    category: 'other',
    accentColor: '#D97706',
  },
  { key: 'ci-generic', label: 'Generic CI', category: 'other', accentColor: '#64748B' },
];

export interface IconInferenceInput {
  sysClassName?: string | null;
  category?: string | null;
  deviceType?: string | null;
  manufacturer?: string | null;
  name?: string | null;
  os?: string | null;
  isExternal?: boolean;
  isStack?: boolean;
}

/**
 * Automatically selects the most appropriate vendor/component icon from CMDB attributes.
 * Notably maps generic `cmdb_ci` items with category `VPN-P2S` or `VPN-S2S` to `vpn-gateway`.
 */
export function inferIconKey(input: IconInferenceInput): IconKey {
  if (input.isExternal) return 'external-system';

  const cls = (input.sysClassName ?? '').toLowerCase();
  const cat = (input.category ?? '').toLowerCase();
  const dt = (input.deviceType ?? '').toLowerCase();
  const mfg = (input.manufacturer ?? '').toLowerCase();
  const name = (input.name ?? '').toLowerCase();
  const os = (input.os ?? '').toLowerCase();
  const combined = `${cls} ${cat} ${dt} ${mfg} ${name} ${os}`;

  // VPN CIs on generic cmdb_ci class (VPN-P2S / VPN-S2S)
  if (cat === 'vpn-p2s' || cat === 'vpn-s2s' || /\bvpn\b/.test(cat)) {
    return 'vpn-gateway';
  }

  if (cls.includes('business_app')) return 'business-app';
  if (cls === 'cmdb_ci_service' || cls.includes('service_discovered')) return 'environment';
  if (cls.includes('data_interface') || cat.includes('data interface')) return 'data-interface';
  if (cls.includes('computer') && !cls.includes('server')) return 'workstation';

  // Databases
  if (
    cls.includes('database') ||
    cls.includes('db_instance') ||
    cls.includes('cmdb_ci_db_') ||
    cls.includes('oracle') ||
    cls.includes('mssql') ||
    cls.includes('postgres') ||
    cls.includes('mariadb') ||
    cls.includes('mysql')
  ) {
    if (combined.includes('postgres') || combined.includes('pgsql')) return 'db-postgresql';
    if (combined.includes('oracle')) return 'db-oracle';
    if (
      combined.includes('mssql') ||
      combined.includes('sql server') ||
      combined.includes('sqlserver')
    ) {
      return 'db-mssql';
    }
    if (combined.includes('maria') || combined.includes('mysql')) return 'db-mariadb';
    return 'db-generic';
  }

  // Network & Security vendors
  if (
    combined.includes('palo alto') ||
    combined.includes('paloalto') ||
    combined.includes('pan-os')
  ) {
    return 'palo-alto';
  }
  if (combined.includes('f5') || combined.includes('big-ip') || combined.includes('bigip')) {
    return 'f5-bigip';
  }
  if (combined.includes('meraki')) return 'meraki';
  if (input.isStack || combined.includes('stack')) return 'network-stack';
  if (combined.includes('cisco')) {
    if (combined.includes('router') || combined.includes('isr') || combined.includes('asr')) {
      return 'cisco-router';
    }
    return 'cisco-switch';
  }

  // Azure & Cloud resources
  if (cls.includes('cloud') || cls.includes('cmp_resource') || combined.includes('azure')) {
    if (combined.includes('aks') || combined.includes('kubernetes')) return 'azure-aks';
    if (
      combined.includes('app service') ||
      combined.includes('app-service') ||
      combined.includes('webapp') ||
      combined.includes('appservice')
    ) {
      return 'azure-app-service';
    }
    if (combined.includes('sql')) return 'azure-sql';
    if (combined.includes('storage') || combined.includes('blob')) return 'azure-storage';
    if (combined.includes('firewall')) return 'azure-firewall';
    if (combined.includes('vnet') || combined.includes('virtual network')) return 'azure-vnet';
    if (combined.includes('vm') || combined.includes('virtual machine')) return 'azure-vm';
    return 'azure-generic';
  }

  // Network generic & load balancers
  if (
    cls.includes('netgear') ||
    cls.includes('ip_switch') ||
    cls.includes('ip_router') ||
    cls.includes('ip_firewall') ||
    cls.includes('lb_') ||
    cls.includes('load_balancer')
  ) {
    return 'network-generic';
  }

  // Virtualization / Servers
  if (combined.includes('vmware') || combined.includes('esxi') || combined.includes('vcenter')) {
    return 'vmware';
  }
  if (cls.includes('server') || cls.includes('linux') || cls.includes('win_server')) {
    if (
      cls.includes('linux') ||
      os.includes('linux') ||
      os.includes('ubuntu') ||
      os.includes('rhel') ||
      os.includes('debian')
    ) {
      return 'linux-server';
    }
    if (cls.includes('win') || os.includes('windows')) return 'windows-server';
    return 'server-generic';
  }

  return 'ci-generic';
}
