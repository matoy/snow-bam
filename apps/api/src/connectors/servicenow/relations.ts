import type { CmdbRelationRule, CmdbSchemaConfig, ServiceNowConfig } from '@snow-bam/shared';
import type { SnowHttpClient } from './client.js';
import type { RawCmdbRelation } from './types.js';
import { getSnowRawValue, getSnowStr, runAdaptiveChunks } from './utils.js';

interface RelationContext {
  client: SnowHttpClient;
  config: ServiceNowConfig;
  schema: CmdbSchemaConfig;
}

async function fetchRelationsByIds(
  { client, config }: RelationContext,
  field: 'parent' | 'child',
  sysIds: string[],
  relationTypeName: string,
  concurrency = 4,
): Promise<RawCmdbRelation[]> {
  const unique = Array.from(new Set(sysIds.filter(Boolean)));
  if (unique.length === 0) return [];
  return runAdaptiveChunks(
    unique,
    80,
    10,
    async (chunk) => {
      const rows = await client.tableGetAll(
        config.tables.relationships,
        {
          sysparm_query: `${field}IN${chunk.join(',')}^type.name=${relationTypeName}`,
          sysparm_fields: 'parent,child,type',
        },
        1000,
        200,
      );
      const rels: RawCmdbRelation[] = [];
      for (const r of rows) {
        const parentSysId = getSnowRawValue(r, 'parent');
        const childSysId = getSnowRawValue(r, 'child');
        const relationType = getSnowStr(r, 'type');
        if (parentSysId && childSysId && relationType) {
          rels.push({ parentSysId, childSysId, relationType });
        }
      }
      return rels;
    },
    concurrency,
  );
}

export async function fetchRelationsForRules(
  context: RelationContext,
  seedIds: string[],
  rules: CmdbRelationRule[],
  concurrency = 4,
): Promise<{ relations: RawCmdbRelation[]; discoveredIds: Set<string> }> {
  const uniqueSeeds = Array.from(new Set(seedIds.filter(Boolean)));
  const seedSet = new Set(uniqueSeeds);
  const relations: RawCmdbRelation[] = [];
  const discoveredIds = new Set<string>();
  if (uniqueSeeds.length === 0 || rules.length === 0) return { relations, discoveredIds };

  const tasks: Array<Promise<{ dir: 'parent' | 'child'; rels: RawCmdbRelation[] }>> = [];
  for (const rule of rules) {
    if (!rule.enabled || !rule.relationType.trim()) continue;
    if (rule.direction === 'parent_to_child' || rule.direction === 'both') {
      tasks.push(
        fetchRelationsByIds(context, 'parent', uniqueSeeds, rule.relationType, concurrency).then(
          (rels) => ({ dir: 'parent' as const, rels }),
        ),
      );
    }
    if (rule.direction === 'child_to_parent' || rule.direction === 'both') {
      tasks.push(
        fetchRelationsByIds(context, 'child', uniqueSeeds, rule.relationType, concurrency).then(
          (rels) => ({ dir: 'child' as const, rels }),
        ),
      );
    }
  }

  const results = await Promise.all(tasks);
  for (const { dir, rels } of results) {
    for (const rel of rels) {
      relations.push(rel);
      if (dir === 'parent' && seedSet.has(rel.parentSysId)) discoveredIds.add(rel.childSysId);
      else if (dir === 'child' && seedSet.has(rel.childSysId)) discoveredIds.add(rel.parentSysId);
    }
  }
  return { relations, discoveredIds };
}

export async function expandComponentFrontier(
  context: RelationContext,
  initialIds: Set<string>,
  rules: CmdbRelationRule[],
  excludedIds: Set<string>,
  concurrency: number,
): Promise<{ relations: RawCmdbRelation[]; componentIds: Set<string> }> {
  const relations: RawCmdbRelation[] = [];
  const componentIds = new Set<string>(initialIds);
  let frontier = Array.from(initialIds);
  const visited = new Set<string>(frontier);
  for (let depth = 0; depth < context.schema.maxTraversalDepth && frontier.length > 0; depth += 1) {
    const stepRes = await fetchRelationsForRules(context, frontier, rules, concurrency);
    for (const rel of stepRes.relations) relations.push(rel);
    const nextFrontier: string[] = [];
    for (const id of stepRes.discoveredIds) {
      componentIds.add(id);
      if (!visited.has(id) && !excludedIds.has(id)) {
        visited.add(id);
        nextFrontier.push(id);
      }
    }
    frontier = nextFrontier;
  }
  return { relations, componentIds };
}
