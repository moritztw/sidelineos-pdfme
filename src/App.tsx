import { useEffect, useState } from 'react';
import type { ClubKontext, TeamKontext, BenutzerKonto } from '@sidelineos/plugin-sdk';
import { Archive, FileText, Moon, ShieldCheck, Sun } from 'lucide-react';
import pdfmePlugin from './client.tsx';

const DEMO_CLUB: ClubKontext = {
  id: 'club-lions',
  slug: 'lions',
  name: 'SidelineOS Lions e.V.',
  speicher: {
    nodeId: 'local-default',
    quotaBytes: 5 * 1024 * 1024 * 1024,
    usedBytes: 128 * 1024 * 1024,
    softLimitPercent: 90,
    auslastungProzent: 2.5,
    softLimitErreicht: false,
    hardLimitErreicht: false,
  },
  metadata: {},
  erstelltAm: '2026-01-15T10:00:00.000Z',
};

const DEMO_TEAMS: TeamKontext[] = [
  {
    id: 'team-seniors',
    clubId: 'club-lions',
    slug: 'seniors',
    name: 'Seniors Tackle',
    status: 'ACTIVE',
    akzentFarbe: '#2563eb',
    metadata: {},
    erstelltAm: '2026-01-15T10:05:00.000Z',
  },
  {
    id: 'team-u19-2025',
    clubId: 'club-lions',
    slug: 'u19-2025',
    name: 'U19 Saison 2025 (Archiv)',
    status: 'ARCHIVED',
    akzentFarbe: '#64748b',
    metadata: {},
    erstelltAm: '2025-01-10T10:00:00.000Z',
  },
];

const DEMO_USER: BenutzerKonto = {
  uuid: 'user-coach-1',
  benutzername: 'coach.moritz',
  vollerName: 'Moritz Coach',
  email: 'coach@lions.local',
  istSysadmin: true,
  preferredLocale: 'de',
  metadata: {},
  erstelltAm: '2026-01-15T09:50:00.000Z',
};

/**
 * Lokale SidelineOS-Core-v0.2.0-Host-Vorschau (4-Ebenen-Layout) für den Phase-0-Spike.
 * Ermöglicht Live-Prüfung von React-19-Mount, Dark/Light-CSS-Isolation und Team-Archiv-ReadOnly.
 */
export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [aktivesPanel, setAktivesPanel] = useState<'pdfme-templates' | 'pdfme-catalog'>(
    'pdfme-templates'
  );
  const [teamId, setTeamId] = useState<string>(DEMO_TEAMS[0].id);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const aktivesTeam = DEMO_TEAMS.find((t) => t.id === teamId) ?? DEMO_TEAMS[0];
  const SettingsPanel = pdfmePlugin.SettingsPanel;

  return (
    <div className="min-h-screen bg-sl-canvas text-sl-primary flex flex-col">
      {/* Ebene 0: CoreTopBar (56px) */}
      <header className="h-14 border-b border-sl-border bg-sl-topbar px-4 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4">
          <span className="font-semibold tracking-tight text-sl-heading">
            SidelineOS <span className="font-mono text-xs text-sl-muted">Core v0.2.0 Host</span>
          </span>
          <span className="hidden sm:inline text-xs font-mono text-sl-muted">
            {aktivesPanel === 'pdfme-templates'
              ? '/admin/club/pdfme-templates'
              : '/admin/system/pdfme-catalog'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Aktives Team wählen"
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            className="rounded-lg border border-sl-border bg-sl-surface px-2.5 py-1 text-xs text-sl-primary"
          >
            {DEMO_TEAMS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-2.5 py-1 text-xs font-medium text-sl-primary hover:bg-sl-elevated"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === 'dark' ? 'Hell' : 'Dunkel'}
          </button>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Ebene 2: ContextSidebar (248px) */}
        <aside className="w-[248px] shrink-0 border-r border-sl-border bg-sl-surface p-3 space-y-4 hidden md:block">
          <div className="space-y-1">
            <div className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-sl-muted">
              Verein / Team-Admin
            </div>
            <button
              type="button"
              onClick={() => setAktivesPanel('pdfme-templates')}
              className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-left ${
                aktivesPanel === 'pdfme-templates'
                  ? 'bg-sl-elevated font-medium text-sl-heading'
                  : 'text-sl-primary hover:bg-sl-elevated'
              }`}
            >
              <FileText className="h-4 w-4 text-sl-accent" />
              PDF-Templates
            </button>
          </div>

          <div className="space-y-1">
            <div className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-sl-muted">
              System-Administration
            </div>
            <button
              type="button"
              onClick={() => setAktivesPanel('pdfme-catalog')}
              className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-left ${
                aktivesPanel === 'pdfme-catalog'
                  ? 'bg-sl-elevated font-medium text-sl-heading'
                  : 'text-sl-primary hover:bg-sl-elevated'
              }`}
            >
              <ShieldCheck className="h-4 w-4 text-sl-accent" />
              PDF-Katalog
            </button>
          </div>
        </aside>

        {/* Inhaltsfläche */}
        <main className="flex-1 min-w-0 p-4 md:p-6 space-y-4 overflow-y-auto">
          {aktivesTeam.status === 'ARCHIVED' && aktivesPanel === 'pdfme-templates' && (
            <div className="flex items-center gap-2 rounded-lg border border-sl-border-strong bg-sl-elevated px-4 py-2.5 text-sm text-sl-warning-text">
              <Archive className="h-4 w-4 shrink-0" />
              Archiviertes Team: Schreibvorgänge gesperrt — Plugin schaltet automatisch in den
              Read-Only-Viewer.
            </div>
          )}

          {SettingsPanel ? (
            <SettingsPanel
              panelId={aktivesPanel}
              target={aktivesPanel === 'pdfme-catalog' ? 'system' : 'club'}
              club={DEMO_CLUB}
              team={aktivesTeam}
              user={DEMO_USER}
              locale="de"
              apiFetch={async () => new Response(JSON.stringify({ ok: true }), { status: 200 })}
              onContextRefresh={async () => {}}
            />
          ) : null}
        </main>
      </div>
    </div>
  );
}
