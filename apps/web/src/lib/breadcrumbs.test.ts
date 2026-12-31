import { describe, expect, it } from 'vitest';
import {
  appendScopeParams,
  buildBreadcrumbItems,
  extractScopeParams,
  type BreadcrumbRegistry,
} from './breadcrumbs';

const labels = {
  domains: 'Domains',
  catalog: 'Applications',
  downtime: 'Schedule Downtime',
  loading: 'Loading...',
};

const registry: BreadcrumbRegistry = {
  domains: { 'dom-1': 'Digital Commerce' },
  teams: { 'team-1': { name: 'Web Squad', domainId: 'dom-1' } },
  apps: { 'app-1': 'Storefront' },
  envs: {
    'env-1': { name: 'Storefront PROD', businessAppId: 'app-1', businessAppName: 'Storefront' },
  },
};

describe('breadcrumbs helpers', () => {
  it('extracts only unambiguous single domainId or teamId scopes', () => {
    expect(extractScopeParams('?domainId=dom-1')).toEqual({ domainId: 'dom-1', teamId: null });
    expect(extractScopeParams('?teamId=team-1')).toEqual({ domainId: null, teamId: 'team-1' });
    expect(extractScopeParams('?domainId=dom-1&domainId=dom-2')).toEqual({
      domainId: null,
      teamId: null,
    });
    expect(extractScopeParams('?domainId=dom-1&teamId=team-1')).toEqual({
      domainId: null,
      teamId: null,
    });
    expect(extractScopeParams('')).toEqual({ domainId: null, teamId: null });
  });

  it('appends scope params cleanly to paths with or without query strings', () => {
    expect(appendScopeParams('/applications/app-1', { domainId: 'dom-1' })).toBe(
      '/applications/app-1?domainId=dom-1',
    );
    expect(appendScopeParams('/downtime?envId=env-1', { teamId: 'team-1' })).toBe(
      '/downtime?envId=env-1&teamId=team-1',
    );
    expect(appendScopeParams('/environments/env-1', { domainId: null, teamId: null })).toBe(
      '/environments/env-1',
    );
  });

  it('returns empty trails on level-1 routes', () => {
    for (const [pathname, search] of [
      ['/domains', ''],
      ['/', ''],
      ['/downtime', ''],
      ['/governance', ''],
      ['/admin', ''],
      ['/help', ''],
    ] as const) {
      expect(buildBreadcrumbItems({ pathname, search, registry, labels })).toEqual([]);
    }
  });

  it('builds domain, team, catalog, app, env, and downtime trails accurately', () => {
    expect(
      buildBreadcrumbItems({ pathname: '/', search: '?domainId=dom-1', registry, labels }),
    ).toEqual([{ label: 'Domains', to: '/domains' }, { label: 'Digital Commerce' }]);

    expect(
      buildBreadcrumbItems({ pathname: '/', search: '?teamId=team-1', registry, labels }),
    ).toEqual([
      { label: 'Domains', to: '/domains' },
      { label: 'Digital Commerce', to: '/?domainId=dom-1' },
      { label: 'Web Squad' },
    ]);

    expect(
      buildBreadcrumbItems({
        pathname: '/applications/app-1',
        search: '?domainId=dom-1',
        registry,
        labels,
      }),
    ).toEqual([
      { label: 'Domains', to: '/domains' },
      { label: 'Digital Commerce', to: '/?domainId=dom-1' },
      { label: 'Storefront' },
    ]);

    expect(
      buildBreadcrumbItems({
        pathname: '/environments/env-1',
        search: '?teamId=team-1',
        registry,
        labels,
      }),
    ).toEqual([
      { label: 'Domains', to: '/domains' },
      { label: 'Digital Commerce', to: '/?domainId=dom-1' },
      { label: 'Web Squad', to: '/?teamId=team-1' },
      { label: 'Storefront', to: '/applications/app-1?teamId=team-1' },
      { label: 'Storefront PROD' },
    ]);

    expect(
      buildBreadcrumbItems({
        pathname: '/environments/env-1',
        search: '',
        registry,
        labels,
      }),
    ).toEqual([
      { label: 'Applications', to: '/' },
      { label: 'Storefront', to: '/applications/app-1' },
      { label: 'Storefront PROD' },
    ]);

    expect(
      buildBreadcrumbItems({
        pathname: '/downtime',
        search: '?envId=env-1&domainId=dom-1',
        registry,
        labels,
      }),
    ).toEqual([
      { label: 'Domains', to: '/domains' },
      { label: 'Digital Commerce', to: '/?domainId=dom-1' },
      { label: 'Storefront', to: '/applications/app-1?domainId=dom-1' },
      { label: 'Storefront PROD', to: '/environments/env-1?domainId=dom-1' },
      { label: 'Schedule Downtime' },
    ]);
  });

  it('uses loading fallback instead of raw UUIDs when names are not yet cached', () => {
    const emptyRegistry: BreadcrumbRegistry = { domains: {}, teams: {}, apps: {}, envs: {} };
    expect(
      buildBreadcrumbItems({
        pathname: '/applications/00000000-0000-4000-8000-000000000099',
        search: '?domainId=00000000-0000-4000-8000-000000000001',
        registry: emptyRegistry,
        labels,
      }),
    ).toEqual([
      { label: 'Domains', to: '/domains' },
      { label: 'Loading...', to: '/?domainId=00000000-0000-4000-8000-000000000001' },
      { label: 'Loading...' },
    ]);
  });
});
