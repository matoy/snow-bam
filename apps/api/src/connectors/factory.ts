import {
  SETTING_KEYS,
  getCentreonConfig,
  getConnectorMode,
  getSecret,
  getServiceNowConfig,
} from '../services/settings.service.js';
import type { SnowConnector } from './servicenow/types.js';
import { MockSnowConnector } from './servicenow/mock.js';
import { LiveSnowConnector } from './servicenow/live.js';
import type { CentreonConnector } from './centreon/types.js';
import { MockCentreonConnector } from './centreon/mock.js';
import { LiveCentreonConnector } from './centreon/live.js';

export async function getSnowConnector(): Promise<SnowConnector> {
  const mode = await getConnectorMode();
  if (mode === 'mock') {
    return new MockSnowConnector();
  }
  const [config, password, clientSecret] = await Promise.all([
    getServiceNowConfig(),
    getSecret(SETTING_KEYS.secretSnowPassword),
    getSecret(SETTING_KEYS.secretSnowClientSecret),
  ]);
  return new LiveSnowConnector(config, { password, clientSecret });
}

export async function getCentreonConnector(): Promise<CentreonConnector> {
  const mode = await getConnectorMode();
  if (mode === 'mock') {
    return new MockCentreonConnector();
  }
  const [config, password, apiToken] = await Promise.all([
    getCentreonConfig(),
    getSecret(SETTING_KEYS.secretCentreonPassword),
    getSecret(SETTING_KEYS.secretCentreonApiToken),
  ]);
  return new LiveCentreonConnector(config, { password, apiToken });
}
