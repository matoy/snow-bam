import type { ServiceNowConfig } from '@snow-bam/shared';
import { requestWithTls } from '../../security/http-client.js';
import { HttpStatusError } from './utils.js';

export interface SnowCredentials {
  password: string | null;
  clientSecret: string | null;
}

export class SnowHttpClient {
  private oauthToken: { value: string; expiresAt: number } | null = null;

  constructor(
    public readonly baseUrl: string,
    public readonly config: ServiceNowConfig,
    private readonly credentials: SnowCredentials,
  ) {}

  private async getAuthHeader(): Promise<string> {
    if (this.config.authMode === 'basic') {
      const token = Buffer.from(
        `${this.config.username}:${this.credentials.password ?? ''}`,
      ).toString('base64');
      return `Basic ${token}`;
    }

    if (this.oauthToken && Date.now() < this.oauthToken.expiresAt - 60_000) {
      return `Bearer ${this.oauthToken.value}`;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.config.clientId,
      client_secret: this.credentials.clientSecret ?? '',
    });

    const resp = await requestWithTls(`${this.baseUrl}/oauth_token.do`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      timeoutMs: 15_000,
      verifyTls: this.config.verifyTls,
      customCaCertPem: this.config.customCaCertPem,
    });

    if (!resp.ok) {
      throw new Error(`ServiceNow OAuth2 token request failed (${resp.status})`);
    }
    const json = await resp.json<{ access_token: string; expires_in?: number }>();
    this.oauthToken = {
      value: json.access_token,
      expiresAt: Date.now() + (json.expires_in ?? 1800) * 1000,
    };
    return `Bearer ${json.access_token}`;
  }

  async tableGet(
    table: string,
    params: Record<string, string>,
  ): Promise<Array<Record<string, unknown>>> {
    const auth = await this.getAuthHeader();
    const qs = new URLSearchParams({
      sysparm_display_value: 'all',
      sysparm_exclude_reference_link: 'true',
      ...params,
    });
    const resp = await requestWithTls(
      `${this.baseUrl}/api/now/table/${encodeURIComponent(table)}?${qs}`,
      {
        headers: {
          Authorization: auth,
          Accept: 'application/json',
        },
        timeoutMs: 20_000,
        verifyTls: this.config.verifyTls,
        customCaCertPem: this.config.customCaCertPem,
      },
    );
    if (!resp.ok) {
      throw new HttpStatusError(
        resp.status,
        `ServiceNow Table API error on ${table}: HTTP ${resp.status}`,
      );
    }
    const data = await resp.json<{ result?: Array<Record<string, unknown>> }>();
    return data.result ?? [];
  }

  async tableGetAll(
    table: string,
    params: Record<string, string>,
    pageSize = 500,
    maxPages = 200,
  ): Promise<Array<Record<string, unknown>>> {
    const all: Array<Record<string, unknown>> = [];
    for (let page = 0; page < maxPages; page += 1) {
      const rows = await this.tableGet(table, {
        ...params,
        sysparm_suppress_pagination_header: 'true',
        sysparm_limit: String(pageSize),
        sysparm_offset: String(page * pageSize),
      });
      for (const r of rows) all.push(r);
      if (rows.length < pageSize) break;
    }
    return all;
  }
}
