-- Migration 002: Persönlicher User-Scope (user:<id>) & explizite Team-Freigabe (published)

ALTER TABLE team_templates
  ADD COLUMN IF NOT EXISTS scope_type TEXT NOT NULL DEFAULT 'team',
  ADD COLUMN IF NOT EXISTS owner_user_uuid TEXT,
  ADD COLUMN IF NOT EXISTS published BOOLEAN NOT NULL DEFAULT TRUE;

-- Neu angelegte Team-Templates starten als Entwurf (Freigabe durch Admin erforderlich);
-- bereits existierende Team-Vorlagen aus Migration 001 bleiben durch das obige DEFAULT TRUE sichtbar.
ALTER TABLE team_templates
  ALTER COLUMN published SET DEFAULT FALSE;

ALTER TABLE team_templates
  ALTER COLUMN club_id DROP NOT NULL,
  ALTER COLUMN team_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_team_templates_scope_target'
  ) THEN
    ALTER TABLE team_templates
      ADD CONSTRAINT chk_team_templates_scope_target CHECK (
        (scope_type = 'team' AND club_id IS NOT NULL AND team_id IS NOT NULL) OR
        (scope_type = 'user' AND owner_user_uuid IS NOT NULL)
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_team_templates_user_updated
  ON team_templates (owner_user_uuid, updated_at DESC)
  WHERE scope_type = 'user';

CREATE INDEX IF NOT EXISTS idx_team_templates_team_published
  ON team_templates (club_id, team_id, published, updated_at DESC)
  WHERE scope_type = 'team';
