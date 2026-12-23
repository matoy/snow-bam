import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import type { IconKey } from '@snow-bam/shared';
import { VendorIcon } from './VendorIcons';

const SAMPLE_KEYS: IconKey[] = [
  'azure-generic',
  'azure-vm',
  'azure-aks',
  'azure-app-service',
  'azure-sql',
  'azure-storage',
  'azure-firewall',
  'azure-vnet',
  'cisco-router',
  'cisco-switch',
  'meraki',
  'f5-bigip',
  'palo-alto',
  'vpn-gateway',
  'network-stack',
  'network-generic',
  'vmware',
  'linux-server',
  'windows-server',
  'server-generic',
  'db-postgresql',
  'db-oracle',
  'db-mssql',
  'db-mariadb',
  'db-generic',
  'business-app',
  'environment',
  'data-interface',
  'workstation',
  'external-system',
  'ci-generic',
];

describe('VendorIcon', () => {
  it('renders every icon key without throwing', () => {
    for (const key of SAMPLE_KEYS) {
      const { container, unmount } = render(<VendorIcon iconKey={key} size={20} />);
      expect(container.firstChild).toBeTruthy();
      unmount();
    }
  });
});
