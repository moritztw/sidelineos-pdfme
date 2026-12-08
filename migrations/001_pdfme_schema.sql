-- sidelineos-pdfme Schema (ausgeführt im isolierten Core-Schema plugin_pdfme)

CREATE TABLE IF NOT EXISTS catalog_sources (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'custom', -- official | custom
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  cache_ttl_minutes INTEGER NOT NULL DEFAULT 30,
  etag TEXT,
  last_fetched_at TIMESTAMPTZ,
  last_error TEXT,
  cached_catalog_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS team_templates (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'general',
  domain TEXT NOT NULL DEFAULT 'core',
  template_json JSONB NOT NULL,
  sample_data_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  base_pdf_storage_key TEXT,
  catalog_source_id TEXT,
  catalog_template_id TEXT,
  catalog_version TEXT,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_team_templates_team_updated
  ON team_templates (team_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_team_templates_team_catalog
  ON team_templates (team_id, catalog_template_id);
