import type { CentreonServiceCheck } from '@snow-bam/shared';
import type {
  CentreonConnector,
  CentreonDowntimePayload,
  CentreonFetchProgress,
  CentreonHostSnapshot,
} from './types.js';

function deepLink(hostName: string): string {
  return `https://mock-centreon.example.com/centreon/monitoring/resources?filter=${encodeURIComponent(JSON.stringify({ search: hostName }))}`;
}

function svc(
  hostId: number,
  hostName: string,
  serviceId: number,
  name: string,
  status: CentreonServiceCheck['status'],
  output: string,
  inDowntime = false,
  acknowledged = false,
): CentreonServiceCheck {
  return {
    serviceId,
    hostId,
    hostName,
    name,
    status,
    output,
    inDowntime,
    acknowledged,
    lastCheck: new Date().toISOString(),
    deepLink: deepLink(`${hostName} ${name}`),
  };
}

function createInitialHosts(): CentreonHostSnapshot[] {
  return [
    {
      hostId: 101,
      hostName: 'f5-ecom-lb-01',
      hostAlias: 'F5 E-Commerce LB',
      hostAddress: '10.10.1.10',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - BIG-IP virtual servers active',
      deepLink: deepLink('f5-ecom-lb-01'),
      services: [
        svc(
          101,
          'f5-ecom-lb-01',
          1011,
          'VIP-Storefront-HTTPS',
          'OK',
          'Pool has 1/2 active members',
        ),
        svc(101, 'f5-ecom-lb-01', 1012, 'CPU-Load', 'OK', 'CPU usage 18%'),
      ],
    },
    // HA Demo: web-front-01 is CRITICAL, web-front-02 is OK => HA Pool is WARNING (Degraded mode!)
    {
      hostId: 102,
      hostName: 'web-front-01.prod.example.com',
      hostAlias: 'web-front-01',
      hostAddress: '10.10.2.11',
      hostStatus: 'CRITICAL',
      inDowntime: false,
      acknowledged: false,
      output: 'CRITICAL - HTTP 503 healthcheck failed',
      deepLink: deepLink('web-front-01.prod.example.com'),
      services: [
        svc(
          102,
          'web-front-01.prod.example.com',
          1021,
          'HTTPS-Health',
          'CRITICAL',
          'Connection refused on port 443',
        ),
        svc(
          102,
          'web-front-01.prod.example.com',
          1022,
          'Disk-Root',
          'WARNING',
          'Root partition 84% used',
        ),
      ],
    },
    {
      hostId: 103,
      hostName: 'web-front-02.prod.example.com',
      hostAlias: 'web-front-02',
      hostAddress: '10.10.2.12',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - Serving traffic normally',
      deepLink: deepLink('web-front-02.prod.example.com'),
      services: [
        svc(103, 'web-front-02.prod.example.com', 1031, 'HTTPS-Health', 'OK', 'HTTP 200 OK (19ms)'),
        svc(
          103,
          'web-front-02.prod.example.com',
          1032,
          'Disk-Root',
          'OK',
          'Root partition 42% used',
        ),
      ],
    },
    {
      hostId: 104,
      hostName: 'db-linux-01.prod.example.com',
      hostAlias: 'db-linux-01',
      hostAddress: '10.10.3.20',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - Host UP',
      deepLink: deepLink('db-linux-01.prod.example.com'),
      services: [
        svc(
          104,
          'db-linux-01.prod.example.com',
          1041,
          'PG-orders-pg-prod',
          'OK',
          'PostgreSQL accepting connections (12ms)',
        ),
        svc(
          104,
          'db-linux-01.prod.example.com',
          1042,
          'Disk-Data',
          'OK',
          '/var/lib/postgresql 58% used',
        ),
        svc(104, 'db-linux-01.prod.example.com', 1043, 'PG-Replication-Lag', 'OK', 'Lag 0.4s'),
      ],
    },
    {
      hostId: 105,
      hostName: 'azure-aks-ecom-prod',
      hostAlias: 'AKS Storefront Prod',
      hostAddress: '10.20.1.50',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - 6/6 nodes Ready',
      deepLink: deepLink('azure-aks-ecom-prod'),
      services: [
        svc(105, 'azure-aks-ecom-prod', 1051, 'AKS-Pods-Healthy', 'OK', '48/48 pods Running'),
      ],
    },
    {
      hostId: 106,
      hostName: 'cisco-core-stack-01',
      hostAlias: 'Core Stack 01',
      hostAddress: '10.0.1.1',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - Stack ring healthy',
      deepLink: deepLink('cisco-core-stack-01'),
      services: [svc(106, 'cisco-core-stack-01', 1061, 'Stack-Power', 'OK', 'Redundant PSU OK')],
    },
    {
      hostId: 107,
      hostName: 'cisco-sw-dist-01',
      hostAlias: 'Switch Dist 01',
      hostAddress: '10.0.1.2',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - Switch member UP',
      deepLink: deepLink('cisco-sw-dist-01'),
      services: [svc(107, 'cisco-sw-dist-01', 1071, 'Uplinks', 'OK', 'All uplinks UP')],
    },
    {
      hostId: 108,
      hostName: 'cisco-sw-dist-02',
      hostAlias: 'Switch Dist 02',
      hostAddress: '10.0.1.3',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - Switch member UP',
      deepLink: deepLink('cisco-sw-dist-02'),
      services: [svc(108, 'cisco-sw-dist-02', 1081, 'Uplinks', 'OK', 'All uplinks UP')],
    },
    {
      hostId: 109,
      hostName: 'vpn-dc-to-azure-s2s',
      hostAlias: 'VPN S2S DC-Azure',
      hostAddress: '198.51.100.14',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - IPsec tunnel established',
      deepLink: deepLink('vpn-dc-to-azure-s2s'),
      services: [svc(109, 'vpn-dc-to-azure-s2s', 1091, 'IPsec-SA', 'OK', 'Tunnel UP')],
    },
    {
      hostId: 110,
      hostName: 'web-preprod-01.preprod.example.com',
      hostAlias: 'web-preprod-01',
      hostAddress: '10.11.2.11',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - Preprod running',
      deepLink: deepLink('web-preprod-01.preprod.example.com'),
      services: [
        svc(110, 'web-preprod-01.preprod.example.com', 1101, 'HTTPS-Health', 'OK', 'HTTP 200 OK'),
      ],
    },
    {
      hostId: 201,
      hostName: 'pa-dc-fw-01',
      hostAlias: 'Palo Alto DC FW',
      hostAddress: '10.30.0.1',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - HA active/passive',
      deepLink: deepLink('pa-dc-fw-01'),
      services: [svc(201, 'pa-dc-fw-01', 2011, 'PAN-HA-State', 'OK', 'Active')],
    },
    {
      hostId: 202,
      hostName: 'meraki-warehouse-01',
      hostAlias: 'Meraki Warehouse 01',
      hostAddress: '10.30.10.5',
      hostStatus: 'WARNING',
      inDowntime: false,
      acknowledged: true,
      output: 'WARNING - High Wi-Fi channel utilization (acknowledged)',
      deepLink: deepLink('meraki-warehouse-01'),
      services: [
        svc(202, 'meraki-warehouse-01', 2021, 'Latency', 'WARNING', 'RTT 68ms', false, true),
      ],
    },
    {
      hostId: 203,
      hostName: 'erp-app-win-01.prod.example.com',
      hostAlias: 'erp-app-win-01',
      hostAddress: '10.30.2.15',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - ERP services UP',
      deepLink: deepLink('erp-app-win-01.prod.example.com'),
      services: [
        svc(
          203,
          'erp-app-win-01.prod.example.com',
          2031,
          'Oracle-erp-oracle-prod',
          'OK',
          'Tablespace OK',
        ),
      ],
    },
    {
      hostId: 301,
      hostName: 'vmware-esxi-fin-01.prod.example.com',
      hostAlias: 'ESXi Finance 01',
      hostAddress: '10.40.1.10',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - Hypervisor healthy',
      deepLink: deepLink('vmware-esxi-fin-01.prod.example.com'),
      services: [
        svc(
          301,
          'vmware-esxi-fin-01.prod.example.com',
          3011,
          'MSSQL-finance',
          'OK',
          'SQL Agent running',
        ),
        svc(
          301,
          'vmware-esxi-fin-01.prod.example.com',
          3012,
          'MariaDB-cache',
          'OK',
          'Queries/s normal',
        ),
      ],
    },
    {
      hostId: 401,
      hostName: 'azure-app-payment-01',
      hostAlias: 'Payment Hub App Service',
      hostAddress: '10.20.5.10',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - HTTP 200',
      deepLink: deepLink('azure-app-payment-01'),
      services: [svc(401, 'azure-app-payment-01', 4011, 'API-Health', 'OK', 'Latency 42ms')],
    },
    {
      hostId: 501,
      hostName: 'redis-shared-cache-01',
      hostAlias: 'Shared Redis 01',
      hostAddress: '10.50.1.25',
      hostStatus: 'OK',
      inDowntime: false,
      acknowledged: false,
      output: 'OK - PING PONG',
      deepLink: deepLink('redis-shared-cache-01'),
      services: [svc(501, 'redis-shared-cache-01', 5011, 'Memory', 'OK', 'Memory 31%')],
    },
  ];
}

// Module-level mutable store so downtime actions persist across mock refreshes during runtime/tests
let mockHostsState: CentreonHostSnapshot[] = createInitialHosts();

export function resetMockCentreonState(): void {
  mockHostsState = createInitialHosts();
}

export class MockCentreonConnector implements CentreonConnector {
  async testConnection() {
    return {
      ok: true,
      message: 'Connected to built-in Mock Centreon 26.10 REST API v2',
      hostCount: mockHostsState.length,
    };
  }

  async fetchAllHostsWithServices(
    onProgress?: (p: CentreonFetchProgress) => void | Promise<void>,
  ): Promise<CentreonHostSnapshot[]> {
    const hosts = mockHostsState.map((h) => ({
      ...h,
      services: h.services.map((s) => ({ ...s })),
    }));
    if (onProgress) {
      const servicesCount = hosts.reduce((acc, h) => acc + h.services.length, 0);
      await onProgress({
        page: 1,
        totalPages: 1,
        resourcesFetched: hosts.length + servicesCount,
        hostsCount: hosts.length,
        servicesCount,
      });
    }
    return hosts;
  }

  async fetchHostsByIds(hostIds: number[]): Promise<CentreonHostSnapshot[]> {
    const idSet = new Set(hostIds);
    return mockHostsState
      .filter((h) => idSet.has(h.hostId))
      .map((h) => ({ ...h, services: h.services.map((s) => ({ ...s })) }));
  }

  async searchHosts(query: string, limit = 25): Promise<CentreonHostSnapshot[]> {
    const q = query.trim().toLowerCase();
    return mockHostsState
      .filter((h) => {
        if (!q) return true;
        return (
          h.hostName.toLowerCase().includes(q) ||
          (h.hostAlias?.toLowerCase().includes(q) ?? false) ||
          (h.hostAddress?.toLowerCase().includes(q) ?? false)
        );
      })
      .slice(0, limit);
  }

  async scheduleDowntime(
    payload: CentreonDowntimePayload,
  ): Promise<{ ok: boolean; appliedCount: number }> {
    let appliedCount = 0;
    for (const target of payload.resources) {
      if (target.type === 'host') {
        const host = mockHostsState.find((h) => h.hostId === target.id);
        if (host) {
          host.inDowntime = true;
          if (payload.withServices) {
            host.services.forEach((s) => {
              s.inDowntime = true;
            });
          }
          appliedCount += 1;
        }
      } else {
        const host = mockHostsState.find((h) => h.hostId === target.parentHostId);
        const service = host?.services.find((s) => s.serviceId === target.id);
        if (service) {
          service.inDowntime = true;
          appliedCount += 1;
        }
      }
    }
    return { ok: true, appliedCount };
  }

  buildDeepLink(hostName: string): string {
    return deepLink(hostName);
  }
}
