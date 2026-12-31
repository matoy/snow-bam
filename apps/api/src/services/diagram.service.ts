export {
  autoMatchHost,
  autoMatchHostIndexed,
  buildCentreonCacheIndex,
  type CentreonCacheIndex,
} from './diagram/matching.js';
export {
  findParentBusinessAppForEnv,
  getAppScopeByAppItemId,
  getEnvironmentAppScope,
} from './diagram/scope.js';
export {
  computeEnvironmentsHealthBatch,
  invalidateHealthSummaryCache,
  type EnvironmentHealthSummary,
} from './diagram/health-batch.js';
export {
  buildEnvironmentDiagram,
  renderCachedEnvironmentDiagramJson,
  type BuildEnvironmentDiagramOptions,
} from './diagram/builder.js';
