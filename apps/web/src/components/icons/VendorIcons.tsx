import type { IconKey } from '@snow-bam/shared';
import {
  Cloud,
  Cpu,
  Database,
  ExternalLink,
  Flame,
  HardDrive,
  Layers,
  Laptop,
  Network,
  Router,
  Server,
  Shield,
  Box,
  GitBranch,
  Boxes,
  Lock,
} from 'lucide-react';

interface VendorIconProps {
  iconKey: IconKey;
  size?: number;
  className?: string;
}

const BADGE_META: Record<IconKey, { color: string; short: string }> = {
  'azure-generic': { color: '#0078D4', short: 'AZ' },
  'azure-vm': { color: '#0078D4', short: 'VM' },
  'azure-aks': { color: '#326CE5', short: 'AKS' },
  'azure-app-service': { color: '#0078D4', short: 'APP' },
  'azure-sql': { color: '#0078D4', short: 'SQL' },
  'azure-storage': { color: '#0078D4', short: 'STG' },
  'azure-firewall': { color: '#D83B01', short: 'FW' },
  'azure-vnet': { color: '#0078D4', short: 'VNET' },
  'cisco-router': { color: '#049FD9', short: 'RTR' },
  'cisco-switch': { color: '#049FD9', short: 'SW' },
  meraki: { color: '#78BE20', short: 'MRK' },
  'f5-bigip': { color: '#E40046', short: 'F5' },
  'palo-alto': { color: '#FA582D', short: 'PAN' },
  'vpn-gateway': { color: '#7C3AED', short: 'VPN' },
  'network-stack': { color: '#0284C7', short: 'STK' },
  'network-generic': { color: '#0284C7', short: 'NET' },
  vmware: { color: '#607078', short: 'VMW' },
  'linux-server': { color: '#E95420', short: 'LNX' },
  'windows-server': { color: '#00A4EF', short: 'WIN' },
  'server-generic': { color: '#475569', short: 'SRV' },
  'db-postgresql': { color: '#336791', short: 'PG' },
  'db-oracle': { color: '#C74634', short: 'ORA' },
  'db-mssql': { color: '#CC2927', short: 'MS' },
  'db-mariadb': { color: '#00768A', short: 'MDB' },
  'db-generic': { color: '#0F766E', short: 'DB' },
  'business-app': { color: '#4F46E5', short: 'APP' },
  environment: { color: '#0EA5E9', short: 'ENV' },
  'data-interface': { color: '#64748B', short: 'IF' },
  workstation: { color: '#64748B', short: 'PC' },
  'external-system': { color: '#D97706', short: 'EXT' },
  'ci-generic': { color: '#64748B', short: 'CI' },
};

export function VendorIcon({ iconKey, size = 20, className = '' }: VendorIconProps) {
  const meta = BADGE_META[iconKey] ?? BADGE_META['ci-generic'];

  const renderGlyph = () => {
    switch (iconKey) {
      case 'azure-generic':
      case 'azure-vnet':
        return <Cloud size={size * 0.6} />;
      case 'azure-vm':
        return <Cpu size={size * 0.6} />;
      case 'azure-aks':
        return <Boxes size={size * 0.6} />;
      case 'azure-app-service':
        return <Layers size={size * 0.6} />;
      case 'azure-sql':
      case 'db-postgresql':
      case 'db-oracle':
      case 'db-mssql':
      case 'db-mariadb':
      case 'db-generic':
        return <Database size={size * 0.6} />;
      case 'azure-storage':
        return <HardDrive size={size * 0.6} />;
      case 'azure-firewall':
      case 'palo-alto':
        return <Flame size={size * 0.6} />;
      case 'cisco-router':
        return <Router size={size * 0.6} />;
      case 'cisco-switch':
      case 'network-generic':
      case 'meraki':
        return <Network size={size * 0.6} />;
      case 'network-stack':
        return <Layers size={size * 0.6} />;
      case 'f5-bigip':
        return <Shield size={size * 0.6} />;
      case 'vpn-gateway':
        return <Lock size={size * 0.6} />;
      case 'vmware':
      case 'linux-server':
      case 'windows-server':
      case 'server-generic':
        return <Server size={size * 0.6} />;
      case 'data-interface':
        return <GitBranch size={size * 0.6} />;
      case 'workstation':
        return <Laptop size={size * 0.6} />;
      case 'external-system':
        return <ExternalLink size={size * 0.6} />;
      default:
        return <Box size={size * 0.6} />;
    }
  };

  return (
    <span
      className={`inline-flex flex-col items-center justify-center rounded-lg text-white shrink-0 font-bold leading-none select-none ${className}`}
      style={{
        width: size * 1.6,
        height: size * 1.6,
        backgroundColor: meta.color,
      }}
      title={meta.short}
      aria-hidden="true"
    >
      {renderGlyph()}
      <span style={{ fontSize: Math.max(7, size * 0.34), marginTop: 1 }}>{meta.short}</span>
    </span>
  );
}
