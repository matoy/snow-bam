import { eq } from 'drizzle-orm';
import { ADVISORY_LOCKS } from './advisory-lock.js';
import { getDb, getPool } from './client.js';
import { users } from './schema.js';
import { hashPassword } from '../security/crypto.js';
import { getEnv } from '../config.js';

const INIT_SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE',
  global_role text,
  oidc_subject text,
  is_local_account boolean NOT NULL DEFAULT false,
  password_hash text,
  locale text NOT NULL DEFAULT 'en',
  theme text NOT NULL DEFAULT 'light',
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_oidc_subject_idx ON users (oidc_subject) WHERE oidc_subject IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  impersonated_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS impersonated_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS user_sessions_token_hash_idx ON user_sessions (token_hash);
CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx ON user_sessions (user_id);
CREATE INDEX IF NOT EXISTS user_sessions_expires_at_idx ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS oidc_auth_states (
  state text PRIMARY KEY,
  nonce text NOT NULL,
  code_verifier text NOT NULL,
  redirect_to text NOT NULL DEFAULT '/',
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS oidc_auth_states_expires_at_idx ON oidc_auth_states (expires_at);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret_ciphertext text,
  secret_iv text,
  secret_tag text,
  secret_key_id text,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app_settings ADD COLUMN IF NOT EXISTS secret_key_id text;

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_email text,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_created_at_idx ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_target_created_at_idx ON audit_logs (target_type, target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  category text NOT NULL DEFAULT 'downtime',
  environment_id uuid,
  chg_number text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications (recipient_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text,
  snow_it_domain_filter text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS domains_name_idx ON domains (lower(name));

CREATE TABLE IF NOT EXISTS domain_memberships (
  domain_id uuid NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (domain_id, user_id)
);
CREATE INDEX IF NOT EXISTS domain_memberships_user_idx ON domain_memberships (user_id);

CREATE TABLE IF NOT EXISTS teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id uuid NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  snow_managed_by_group_filter text,
  snow_managed_by_group_filters jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE teams ADD COLUMN IF NOT EXISTS snow_managed_by_group_filter text;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS snow_managed_by_group_filters jsonb NOT NULL DEFAULT '[]'::jsonb;
UPDATE teams
SET snow_managed_by_group_filters = jsonb_build_array(trim(snow_managed_by_group_filter))
WHERE snow_managed_by_group_filter IS NOT NULL
  AND trim(snow_managed_by_group_filter) <> ''
  AND (
    snow_managed_by_group_filters IS NULL
    OR jsonb_typeof(snow_managed_by_group_filters) <> 'array'
    OR jsonb_array_length(snow_managed_by_group_filters) = 0
  );
CREATE UNIQUE INDEX IF NOT EXISTS teams_domain_name_idx ON teams (domain_id, lower(name));

CREATE TABLE IF NOT EXISTS team_memberships (
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS team_memberships_user_idx ON team_memberships (user_id);

CREATE TABLE IF NOT EXISTS cmdb_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sys_id text NOT NULL,
  sys_class_name text NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  fqdn text,
  ip_address text,
  category text,
  manufacturer text,
  os text,
  it_domain text,
  business_criticality text,
  operational_status text,
  owned_by text,
  owned_by_email text,
  it_application_owner text,
  managed_by_group text,
  support_group text,
  description text,
  environment_name text,
  snow_deep_link text,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cmdb_items_sys_id_idx ON cmdb_items (sys_id);
CREATE INDEX IF NOT EXISTS cmdb_items_kind_idx ON cmdb_items (kind);
CREATE INDEX IF NOT EXISTS cmdb_items_it_domain_idx ON cmdb_items (it_domain);
ALTER TABLE cmdb_items ADD COLUMN IF NOT EXISTS managed_by_group text;
ALTER TABLE cmdb_items ADD COLUMN IF NOT EXISTS it_application_owner text;

CREATE TABLE IF NOT EXISTS cmdb_relations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_sys_id text NOT NULL,
  child_sys_id text NOT NULL,
  relation_type text NOT NULL,
  source text NOT NULL DEFAULT 'cmdb',
  last_synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS cmdb_relations_unique_idx ON cmdb_relations (parent_sys_id, child_sys_id, relation_type);
CREATE INDEX IF NOT EXISTS cmdb_relations_parent_idx ON cmdb_relations (parent_sys_id);
CREATE INDEX IF NOT EXISTS cmdb_relations_child_idx ON cmdb_relations (child_sys_id);

CREATE TABLE IF NOT EXISTS domain_applications (
  domain_id uuid NOT NULL REFERENCES domains(id) ON DELETE CASCADE,
  app_item_id uuid NOT NULL REFERENCES cmdb_items(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (domain_id, app_item_id)
);

CREATE TABLE IF NOT EXISTS team_applications (
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  app_item_id uuid NOT NULL REFERENCES cmdb_items(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, app_item_id)
);

CREATE TABLE IF NOT EXISTS cmdb_sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  target_id text,
  status text NOT NULL,
  item_count integer NOT NULL DEFAULT 0,
  details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
ALTER TABLE cmdb_sync_runs ADD COLUMN IF NOT EXISTS details_json jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS cmdb_sync_runs_scope_started_idx ON cmdb_sync_runs (scope, started_at DESC);

CREATE TABLE IF NOT EXISTS centreon_status_cache (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id integer NOT NULL,
  host_name text NOT NULL,
  host_alias text,
  host_address text,
  host_status text NOT NULL,
  in_downtime boolean NOT NULL DEFAULT false,
  acknowledged boolean NOT NULL DEFAULT false,
  output text,
  services_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  deep_link text,
  last_synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS centreon_cache_host_id_idx ON centreon_status_cache (host_id);
CREATE INDEX IF NOT EXISTS centreon_cache_host_name_idx ON centreon_status_cache (host_name);

CREATE TABLE IF NOT EXISTS environment_diagrams (
  environment_item_id uuid PRIMARY KEY REFERENCES cmdb_items(id) ON DELETE CASCADE,
  has_layout_saved boolean NOT NULL DEFAULT false,
  last_cmdb_sync_at timestamptz,
  last_centreon_sync_at timestamptz,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE environment_diagrams ADD COLUMN IF NOT EXISTS monitoring_overrides jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE environment_diagrams ADD COLUMN IF NOT EXISTS suppressed_cmdb_pool_sys_ids jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS diagram_redundancy_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_item_id uuid NOT NULL REFERENCES cmdb_items(id) ON DELETE CASCADE,
  name text NOT NULL,
  min_healthy integer NOT NULL DEFAULT 1,
  color text NOT NULL DEFAULT '#3b82f6',
  position_x double precision,
  position_y double precision,
  width double precision,
  height double precision,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE diagram_redundancy_groups ADD COLUMN IF NOT EXISTS position_x double precision;
ALTER TABLE diagram_redundancy_groups ADD COLUMN IF NOT EXISTS position_y double precision;
ALTER TABLE diagram_redundancy_groups ADD COLUMN IF NOT EXISTS width double precision;
ALTER TABLE diagram_redundancy_groups ADD COLUMN IF NOT EXISTS height double precision;
ALTER TABLE diagram_redundancy_groups ADD COLUMN IF NOT EXISTS cmdb_pool_sys_id text;
ALTER TABLE diagram_redundancy_groups ADD COLUMN IF NOT EXISTS service_checks jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS diagram_redundancy_groups_env_idx ON diagram_redundancy_groups (environment_item_id);

CREATE TABLE IF NOT EXISTS diagram_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_item_id uuid NOT NULL REFERENCES cmdb_items(id) ON DELETE CASCADE,
  node_key text NOT NULL,
  source text NOT NULL DEFAULT 'cmdb',
  cmdb_item_id uuid REFERENCES cmdb_items(id) ON DELETE SET NULL,
  label text NOT NULL,
  subtitle text,
  description text,
  external_kind text,
  custom_icon_key text,
  impact text NOT NULL DEFAULT 'critical',
  redundancy_group_id uuid REFERENCES diagram_redundancy_groups(id) ON DELETE SET NULL,
  position_x double precision NOT NULL DEFAULT 0,
  position_y double precision NOT NULL DEFAULT 0,
  parent_node_key text,
  is_shared_or_network boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS diagram_nodes_env_key_idx ON diagram_nodes (environment_item_id, node_key);
ALTER TABLE diagram_nodes ADD COLUMN IF NOT EXISTS pool_membership_override boolean;
ALTER TABLE diagram_nodes ADD COLUMN IF NOT EXISTS redundancy_group_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
UPDATE diagram_nodes
  SET redundancy_group_ids = jsonb_build_array(redundancy_group_id)
  WHERE redundancy_group_id IS NOT NULL AND jsonb_array_length(redundancy_group_ids) = 0;

CREATE TABLE IF NOT EXISTS component_centreon_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_item_id uuid NOT NULL REFERENCES cmdb_items(id) ON DELETE CASCADE,
  node_key text NOT NULL,
  mode text NOT NULL DEFAULT 'auto',
  host_id integer,
  host_name text,
  service_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  service_names jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS centreon_binding_env_node_idx ON component_centreon_bindings (environment_item_id, node_key);
ALTER TABLE component_centreon_bindings ADD COLUMN IF NOT EXISTS check_targets jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS diagram_edges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_item_id uuid NOT NULL REFERENCES cmdb_items(id) ON DELETE CASCADE,
  source_node_key text NOT NULL,
  target_node_key text NOT NULL,
  label text,
  relation_type text,
  source text NOT NULL DEFAULT 'manual',
  style text NOT NULL DEFAULT 'solid'
);
CREATE INDEX IF NOT EXISTS diagram_edges_env_idx ON diagram_edges (environment_item_id);

CREATE TABLE IF NOT EXISTS diagram_annotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_item_id uuid NOT NULL REFERENCES cmdb_items(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text,
  content text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT '#fef08a',
  position_x double precision NOT NULL DEFAULT 0,
  position_y double precision NOT NULL DEFAULT 0,
  width double precision NOT NULL DEFAULT 240,
  height double precision NOT NULL DEFAULT 140,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS diagram_annotations_env_idx ON diagram_annotations (environment_item_id);

CREATE TABLE IF NOT EXISTS downtime_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment_item_id uuid REFERENCES cmdb_items(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_email text NOT NULL,
  mode text NOT NULL,
  chg_number text,
  start_time timestamptz NOT NULL,
  end_time timestamptz NOT NULL,
  comment text NOT NULL,
  targets_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  safeguard_required boolean NOT NULL DEFAULT false,
  safeguard_confirmed boolean NOT NULL DEFAULT false,
  resolved_it_owner_email text,
  notification_status text NOT NULL DEFAULT 'skipped',
  status text NOT NULL DEFAULT 'succeeded',
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE downtime_executions ALTER COLUMN environment_item_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS downtime_executions_env_idx ON downtime_executions (environment_item_id, created_at DESC);

CREATE TABLE IF NOT EXISTS db_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  trigger text NOT NULL DEFAULT 'manual',
  include_secrets boolean NOT NULL DEFAULT false,
  size_bytes integer NOT NULL DEFAULT 0,
  row_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload_gzip_base64 text NOT NULL,
  created_by_email text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS db_snapshots_created_at_idx ON db_snapshots (created_at DESC);

CREATE UNLOGGED TABLE IF NOT EXISTS rate_limit_counters (
  key text PRIMARY KEY,
  hits integer NOT NULL,
  reset_at timestamptz NOT NULL
);
`;

export async function runMigrations(): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCKS.migrations]);
    await client.query(INIT_SQL);
  } finally {
    await client
      .query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCKS.migrations])
      .catch(() => {});
    client.release();
  }

  await ensureBootstrapAdmin();
}

export async function ensureBootstrapAdmin(): Promise<void> {
  const env = getEnv();
  if (!env.BOOTSTRAP_ADMIN_EMAIL || !env.BOOTSTRAP_ADMIN_PASSWORD) {
    return;
  }

  const db = getDb();
  const existingAdmins = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.globalRole, 'GLOBAL_ADMIN'))
    .limit(1);

  if (existingAdmins.length > 0) {
    return;
  }

  const normalizedEmail = env.BOOTSTRAP_ADMIN_EMAIL.trim().toLowerCase();
  const existingByEmail = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  if (existingByEmail.length > 0) {
    return;
  }

  await db.insert(users).values({
    email: normalizedEmail,
    displayName: 'Bootstrap Global Admin',
    status: 'ACTIVE',
    globalRole: 'GLOBAL_ADMIN',
    isLocalAccount: true,
    passwordHash: await hashPassword(env.BOOTSTRAP_ADMIN_PASSWORD),
    locale: 'en',
    theme: 'light',
  });
}
