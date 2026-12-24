import fs from 'node:fs';
import path from 'node:path';
import { buildOpenApiDocument } from './document.js';

export const OPENAPI_FILE = path.resolve(import.meta.dirname, '../../../../docs/openapi.json');

export function renderOpenApiDocument(): string {
  return `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  fs.writeFileSync(OPENAPI_FILE, renderOpenApiDocument());
  console.info(`Wrote ${path.relative(process.cwd(), OPENAPI_FILE)}`);
}
