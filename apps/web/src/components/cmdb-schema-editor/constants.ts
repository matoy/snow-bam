import {
  CmdbItemKindSchema,
  type CmdbItemKind,
  type CmdbRelationDirection,
  type CmdbRelationRole,
} from '@snow-bam/shared';

export const ITEM_KINDS: CmdbItemKind[] = CmdbItemKindSchema.options.filter(
  (k) => k !== 'external',
);

export const RELATION_ROLES: Array<{ value: CmdbRelationRole; label: string }> = [
  { value: 'app_to_environment', label: 'App → Environment' },
  { value: 'environment_to_component', label: 'Environment → Component' },
  { value: 'component_to_component', label: 'Component ↔ Component' },
  { value: 'data_interface', label: 'App ↔ Data Interface' },
];

export const RELATION_DIRECTIONS: Array<{ value: CmdbRelationDirection; label: string }> = [
  { value: 'parent_to_child', label: 'Parent → Child' },
  { value: 'child_to_parent', label: 'Child → Parent' },
  { value: 'both', label: 'Both' },
];
