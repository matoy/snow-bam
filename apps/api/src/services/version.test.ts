import { describe, expect, it } from 'vitest';
import { formatCalVerUtc, getBuildInfo } from './version.service.js';

describe('version.service (CalVer Docker metadata)', () => {
  it('formats UTC dates as YYYY.MM.DD.HHmm', () => {
    expect(formatCalVerUtc(new Date('2026-12-22T09:05:42.000Z'))).toBe('2026.12.22.0905');
    expect(formatCalVerUtc(new Date('2027-01-03T23:59:00.000Z'))).toBe('2027.01.03.2359');
  });

  it('returns build metadata with version, gitSha, buildDate, nodeVersion, and uptime', () => {
    const info = getBuildInfo();
    expect(info.version).toBeTruthy();
    expect(info.gitSha).toBeTruthy();
    expect(Number.isNaN(new Date(info.buildDate).getTime())).toBe(false);
    expect(info.nodeVersion.startsWith('v')).toBe(true);
    expect(info.uptimeSeconds).toBeGreaterThanOrEqual(0);
  });
});
