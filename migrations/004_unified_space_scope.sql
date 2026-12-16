-- Migration 004: Unified Space Model (SDK v3.0 / SidelineOS Core v0.3.0)
-- Verlustfreie Überführung bestehender Club- und Team-Templates in den einheitlichen Space-Scope.
-- Core-Migration 004 übernimmt bestehende club.id und team.id 1:1 als space.id.

-- WICHTIG: Bestehenden Check-Constraint aus Migration 003 ZUERST entfernen,
-- da dieser scope_type = 'space' noch nicht erlaubt und sonst das folgende UPDATE blockiert.
ALTER TABLE team_templates
  DROP CONSTRAINT IF EXISTS chk_team_templates_scope_target;

ALTER TABLE team_templates
  ADD COLUMN IF NOT EXISTS space_id TEXT;

ALTER TABLE team_templates
  ALTER COLUMN scope_type SET DEFAULT 'space';

UPDATE team_templates
   SET space_id = COALESCE(team_id, club_id)
 WHERE space_id IS NULL
   AND scope_type IN ('club', 'team');

UPDATE team_templates
   SET scope_type = 'space'
 WHERE scope_type IN ('club', 'team');

ALTER TABLE team_templates
  ADD CONSTRAINT chk_team_templates_scope_target CHECK (
    (scope_type = 'space' AND space_id IS NOT NULL) OR
    (scope_type = 'user' AND owner_user_uuid IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS idx_team_templates_space_published
  ON team_templates (space_id, published, updated_at DESC)
  WHERE scope_type = 'space';
