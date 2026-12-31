import { describe, expect, it } from 'vitest';
import { ICON_CATALOG, inferIconKey } from './catalog.js';
import { isMaskedOrEmpty, MASK_PLACEHOLDER } from '../types/settings.js';

describe('Icon catalog & auto-inference', () => {
  it('contains all expected vendor & database icons', () => {
    const keys = new Set(ICON_CATALOG.map((i) => i.key));
    for (const expected of [
      'azure-aks',
      'cisco-switch',
      'meraki',
      'f5-bigip',
      'palo-alto',
      'vmware',
      'db-postgresql',
      'db-oracle',
      'db-mssql',
      'db-mariadb',
      'vpn-gateway',
      'external-system',
    ]) {
      expect(keys.has(expected as never)).toBe(true);
    }
  });

  it('infers VPN icon on generic cmdb_ci items with VPN-P2S / VPN-S2S category', () => {
    expect(inferIconKey({ sysClassName: 'cmdb_ci', category: 'VPN-P2S', name: 'remote-vpn' })).toBe(
      'vpn-gateway',
    );
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci', category: 'VPN-S2S', name: 'hq-branch-tunnel' }),
    ).toBe('vpn-gateway');
  });

  it('infers vendor, cloud, database, OS, and external icons accurately', () => {
    expect(inferIconKey({ isExternal: true, name: 'Payment SaaS' })).toBe('external-system');
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_database',
        name: 'orders-pg',
        manufacturer: 'PostgreSQL',
      }),
    ).toBe('db-postgresql');
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci_database', name: 'erp-ora', category: 'Oracle' }),
    ).toBe('db-oracle');
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_database',
        name: 'fin-db',
        manufacturer: 'Microsoft SQL Server',
      }),
    ).toBe('db-mssql');
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci_database', name: 'cms-db', manufacturer: 'MariaDB' }),
    ).toBe('db-mariadb');
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci_netgear', manufacturer: 'F5', name: 'lb-01' }),
    ).toBe('f5-bigip');
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci_netgear', manufacturer: 'Palo Alto', name: 'fw-01' }),
    ).toBe('palo-alto');
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_netgear',
        manufacturer: 'Cisco Meraki',
        name: 'mr-01',
      }),
    ).toBe('meraki');
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_netgear',
        manufacturer: 'Cisco',
        name: 'cat9k-stack-01',
        isStack: true,
      }),
    ).toBe('network-stack');
    expect(inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'azure-aks-prod' })).toBe(
      'azure-aks',
    );
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'azure-app-service-01' }),
    ).toBe('azure-app-service');
    expect(inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'azure-sql-db' })).toBe(
      'azure-sql',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'azure-storage-01' })).toBe(
      'azure-storage',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'azure-firewall-01' })).toBe(
      'azure-firewall',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'azure-vnet-01' })).toBe(
      'azure-vnet',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'azure-vm-01' })).toBe(
      'azure-vm',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_cmp_resource', name: 'generic-cloud' })).toBe(
      'azure-generic',
    );
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_netgear',
        manufacturer: 'Cisco',
        deviceType: 'Router',
        name: 'edge-01',
      }),
    ).toBe('cisco-router');
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_netgear',
        manufacturer: 'Cisco',
        deviceType: 'Switch',
        name: 'access-01',
      }),
    ).toBe('cisco-switch');
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_netgear',
        manufacturer: 'Cisco',
        deviceType: 'Switch Stack',
        name: 'core-01',
      }),
    ).toBe('network-stack');
    expect(
      inferIconKey({
        sysClassName: 'cmdb_ci_netgear',
        manufacturer: 'Cisco',
        name: 'isr-router-01',
      }),
    ).toBe('cisco-router');
    expect(inferIconKey({ sysClassName: 'cmdb_ci_netgear', name: 'generic-net' })).toBe(
      'network-generic',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_computer', name: 'laptop-01' })).toBe(
      'workstation',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_server', os: 'Ubuntu Linux 24.04' })).toBe(
      'linux-server',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_server', os: 'Windows Server 2022' })).toBe(
      'windows-server',
    );
    expect(
      inferIconKey({ sysClassName: 'cmdb_ci_server', manufacturer: 'VMware', name: 'esxi-01' }),
    ).toBe('vmware');
    expect(inferIconKey({ sysClassName: 'cmdb_ci_server', name: 'bare-srv' })).toBe(
      'server-generic',
    );
    expect(inferIconKey({ sysClassName: 'cmdb_ci_business_app' })).toBe('business-app');
    expect(inferIconKey({ sysClassName: 'cmdb_ci_service' })).toBe('environment');
    expect(inferIconKey({ sysClassName: 'u_cmdb_ci_data_interface' })).toBe('data-interface');
    expect(inferIconKey({ sysClassName: 'cmdb_ci', name: 'unknown-ci' })).toBe('ci-generic');
  });

  it('detects masked or empty secrets', () => {
    expect(isMaskedOrEmpty(undefined)).toBe(true);
    expect(isMaskedOrEmpty('')).toBe(true);
    expect(isMaskedOrEmpty('   ')).toBe(true);
    expect(isMaskedOrEmpty(MASK_PLACEHOLDER)).toBe(true);
    expect(isMaskedOrEmpty('real-secret')).toBe(false);
  });
});
