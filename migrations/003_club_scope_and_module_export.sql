-- Migration 003: Echte Club-Ebene (scope_type = 'club'), Modul-Markierung (target_modules)
-- und kurzlebige, nutzergebundene Export-Handoffs (Option C)

ALTER TABLE team_templates
  ADD COLUMN IF NOT EXISTS target_modules TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE team_templates
  DROP CONSTRAINT IF EXISTS chk_team_templates_scope_target;

ALTER TABLE team_templates
  ADD CONSTRAINT chk_team_templates_scope_target CHECK (
    (scope_type = 'team' AND club_id IS NOT NULL AND team_id IS NOT NULL) OR
    (scope_type = 'club' AND club_id IS NOT NULL AND team_id IS NULL) OR
    (scope_type = 'user' AND owner_user_uuid IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS idx_team_templates_club_published
  ON team_templates (club_id, published, updated_at DESC)
  WHERE scope_type = 'club';

CREATE INDEX IF NOT EXISTS idx_team_templates_target_modules
  ON team_templates USING GIN (target_modules);

CREATE TABLE IF NOT EXISTS export_handoffs (
  id              TEXT PRIMARY KEY,
  user_uuid       TEXT NOT NULL,
  template_id     TEXT NOT NULL REFERENCES team_templates(id) ON DELETE CASCADE,
  source_module   TEXT NOT NULL,
  file_name       TEXT,
  inputs_json     JSONB NOT NULL,
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_export_handoffs_user_expires
  ON export_handoffs (user_uuid, expires_at DESC);
