import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STARTED_AT = new Date();

export interface BuildInfo {
  version: string;
  gitSha: string;
  buildDate: string;
  nodeVersion: string;
  startedAt: string;
  uptimeSeconds: number;
}

interface RawBuildInfoFile {
  version?: string;
  gitSha?: string;
  buildDate?: string;
}

export function formatCalVerUtc(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}.${pad(date.getUTCMonth() + 1)}.${pad(date.getUTCDate())}.${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`;
}

let cachedFileInfo: RawBuildInfoFile | null | undefined;

function readBuildInfoFile(): RawBuildInfoFile | null {
  if (cachedFileInfo !== undefined) return cachedFileInfo;
  const candidates = [
    path.resolve(__dirname, '../../../../build-info.json'),
    path.resolve(__dirname, '../../../build-info.json'),
    path.resolve(process.cwd(), 'build-info.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as RawBuildInfoFile;
        cachedFileInfo = parsed;
        return parsed;
      }
    } catch {
      // Ignore unreadable metadata file and fall back to env/defaults
    }
  }
  cachedFileInfo = null;
  return null;
}

export function getBuildInfo(): BuildInfo {
  const fileInfo = readBuildInfoFile();
  const version =
    fileInfo?.version?.trim() || process.env.APP_VERSION?.trim() || `${formatCalVerUtc()}-dev`;
  const gitSha = fileInfo?.gitSha?.trim() || process.env.APP_GIT_SHA?.trim() || 'local';
  const buildDate =
    fileInfo?.buildDate?.trim() || process.env.APP_BUILD_DATE?.trim() || STARTED_AT.toISOString();

  return {
    version,
    gitSha,
    buildDate,
    nodeVersion: process.version,
    startedAt: STARTED_AT.toISOString(),
    uptimeSeconds: Math.max(0, Math.floor((Date.now() - STARTED_AT.getTime()) / 1000)),
  };
}
