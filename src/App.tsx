import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveScope,
  BenutzerKonto,
  ClubKontext,
  TeamKontext,
  TeamRolle,
} from '@sidelineos/plugin-sdk';
import {
  Archive,
  FileText,
  Moon,
  ShieldCheck,
  Sun,
  User,
  Users,
} from 'lucide-react';
import pdfmePlugin from './client.tsx';
import { erstelleVorschauBackendStore } from './dev/previewBackendAdapter.ts';

type VorschauAnsicht =
  | 'app-user'
  | 'app-team-admin'
  | 'app-team-member'
  | 'panel-club'
  | 'panel-system';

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

const DEMO_ADMIN_USER: BenutzerKonto = {
  uuid: 'user-coach-1',
  benutzername: 'coach.moritz',
  vollerName: 'Moritz Coach',
  email: 'coach@lions.local',
  istSysadmin: true,
  preferredLocale: 'de',
  metadata: {},
  erstelltAm: '2026-01-15T09:50:00.000Z',
};

const DEMO_MEMBER_USER: BenutzerKonto = {
  uuid: 'user-player-2',
  benutzername: 'alex.spieler',
  vollerName: 'Alex Spieler',
  email: 'alex@lions.local',
  istSysadmin: false,
  preferredLocale: 'de',
  metadata: {},
  erstelltAm: '2026-02-01T10:00:00.000Z',
};

const PFAD_LABELS: Record<VorschauAnsicht, string> = {
  'app-user': '/app/pdfme (user:user-coach-1)',
  'app-team-admin': '/app/pdfme (team · TEAM_ADMIN)',
  'app-team-member': '/app/pdfme (team · MEMBER)',
  'panel-club': '/admin/club/pdfme-templates',
  'panel-system': '/admin/system/pdfme-catalog',
};

/**
 * Lokale SidelineOS-Core-dev-Host-Vorschau (Multi-Scope & Rollen-Simulation).
 * Ermöglicht Live-Tests von persönlichem Bereich, Team-Admin, regulärem Mitglied und System-Katalog.
 */
export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [ansicht, setAnsicht] = useState<VorschauAnsicht>('app-team-admin');
  const [teamId, setTeamId] = useState<string>(DEMO_TEAMS[0].id);
  const storeRef = useRef<ReturnType<typeof erstelleVorschauBackendStore> | null>(null);
  if (!storeRef.current) {
    storeRef.current = erstelleVorschauBackendStore();
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const aktivesTeam = DEMO_TEAMS.find((t) => t.id === teamId) ?? DEMO_TEAMS[0];
  const aktiverUser = ansicht === 'app-team-member' ? DEMO_MEMBER_USER : DEMO_ADMIN_USER;
  const effektiveTeamRolle: TeamRolle = ansicht === 'app-team-member' ? 'MEMBER' : 'TEAM_ADMIN';

  const backendScope =
    ansicht === 'panel-system'
      ? 'system'
      : ansicht === 'app-user'
        ? 'user'
        : ansicht === 'panel-club'
          ? 'club'
          : 'team';

  const apiFetch = useMemo(
    () =>
      storeRef.current!.erstelleApiFetch({
        scope: backendScope,
        club: ansicht === 'app-user' ? null : DEMO_CLUB,
        team: ansicht === 'app-user' ? null : aktivesTeam,
        user: aktiverUser,
        clubRolle: ansicht === 'app-team-member' ? 'CLUB_MEMBER' : 'CLUB_ADMIN',
        effektiveTeamRolle,
      }),
    [backendScope, ansicht, aktivesTeam, aktiverUser, effektiveTeamRolle]
  );

  const HauptAnsicht = pdfmePlugin.HauptAnsicht;
  const SettingsPanel = pdfmePlugin.SettingsPanel;

  const activeScope: ActiveScope =
    ansicht === 'app-user'
      ? { type: 'user', id: aktiverUser.uuid }
      : { type: 'team', id: aktivesTeam.id };

  const navItems: Array<{
    id: VorschauAnsicht;
    gruppe: string;
    label: string;
    icon: typeof User;
  }> = [
    { id: 'app-user', gruppe: 'App-Surface (Multi-Scope)', label: 'Persönlicher Bereich', icon: User },
    { id: 'app-team-admin', gruppe: 'App-Surface (Multi-Scope)', label: 'Team (Admin / Designer)', icon: Users },
    { id: 'app-team-member', gruppe: 'App-Surface (Multi-Scope)', label: 'Team (Mitglied / Ausfüllen)', icon: FileText },
    { id: 'panel-club', gruppe: 'Einstellungen', label: 'Club-Admin: Templates', icon: FileText },
    { id: 'panel-system', gruppe: 'Einstellungen', label: 'System: PDF-Katalog', icon: ShieldCheck },
  ];

  return (
    <div className="min-h-screen bg-sl-canvas text-sl-primary flex flex-col">
      {/* Ebene 0: CoreTopBar (56px) */}
      <header className="h-14 border-b border-sl-border bg-sl-topbar px-4 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <span className="font-semibold tracking-tight text-sl-heading whitespace-nowrap shrink-0">
            SidelineOS
          </span>
          <span className="hidden sm:inline truncate text-xs font-mono text-sl-muted">
            {PFAD_LABELS[ansicht]}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {ansicht !== 'app-user' && ansicht !== 'panel-system' && (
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
          )}

          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-2.5 py-1 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === 'dark' ? 'Hell' : 'Dunkel'}
          </button>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        {/* Ebene 2: ContextSidebar (248px) */}
        <aside className="w-[248px] shrink-0 border-r border-sl-border bg-sl-surface p-3 space-y-4 hidden md:block">
          {['App-Surface (Multi-Scope)', 'Einstellungen'].map((gruppe) => (
            <div key={gruppe} className="space-y-1">
              <div className="px-2.5 text-xs font-medium text-sl-muted">{gruppe}</div>
              {navItems
                .filter((i) => i.gruppe === gruppe)
                .map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setAnsicht(item.id)}
                      className={`w-full flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-left whitespace-nowrap ${
                        ansicht === item.id
                          ? 'bg-sl-elevated font-medium text-sl-heading'
                          : 'text-sl-primary hover:bg-sl-elevated'
                      }`}
                    >
                      <Icon className="h-4 w-4 text-sl-accent shrink-0" />
                      {item.label}
                    </button>
                  );
                })}
            </div>
          ))}
        </aside>

        <div className="flex-1 min-w-0 flex flex-col">
          {/* Mobile Umschalter */}
          <div className="flex md:hidden items-center gap-1.5 overflow-x-auto border-b border-sl-border bg-sl-surface px-3 py-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setAnsicht(item.id)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  ansicht === item.id ? 'bg-sl-elevated text-sl-heading' : 'text-sl-muted'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <main className="flex-1 min-w-0 p-4 md:p-6 space-y-4 overflow-y-auto">
            {aktivesTeam.status === 'ARCHIVED' &&
              (ansicht === 'app-team-admin' ||
                ansicht === 'app-team-member' ||
                ansicht === 'panel-club') && (
                <div className="flex items-center gap-2 rounded-lg border border-sl-border-strong bg-sl-elevated px-4 py-2.5 text-sm text-sl-warning-text">
                  <Archive className="h-4 w-4 shrink-0" />
                  Archiviertes Team: Änderungen an Vorlagen sind gesperrt — Ausfüllen & PDF-Export
                  bleiben verfügbar.
                </div>
              )}

            {ansicht.startsWith('app-') && HauptAnsicht ? (
              <HauptAnsicht
                ctx={{
                  pluginId: 'pdfme',
                  activeScope,
                  club: ansicht === 'app-user' ? null : DEMO_CLUB,
                  team: ansicht === 'app-user' ? null : aktivesTeam,
                  isReadOnly: ansicht !== 'app-user' && aktivesTeam.status === 'ARCHIVED',
                  clubRolle:
                    ansicht === 'app-user'
                      ? null
                      : ansicht === 'app-team-member'
                        ? 'CLUB_MEMBER'
                        : 'CLUB_ADMIN',
                  effektiveTeamRolle: ansicht === 'app-user' ? null : effektiveTeamRolle,
                  user: aktiverUser,
                  userGroups: [],
                  activeView: '',
                  navigateToView: () => {},
                  locale: 'de',
                  apiBaseUrl:
                    ansicht === 'app-user'
                      ? '/api/v2/plugins/pdfme/me'
                      : `/api/v2/plugins/pdfme/teams/${aktivesTeam.id}`,
                  apiFetch,
                }}
              />
            ) : SettingsPanel ? (
              <SettingsPanel
                panelId={ansicht === 'panel-system' ? 'pdfme-catalog' : 'pdfme-templates'}
                target={ansicht === 'panel-system' ? 'system' : 'club'}
                club={DEMO_CLUB}
                team={aktivesTeam}
                user={DEMO_ADMIN_USER}
                locale="de"
                apiFetch={apiFetch}
                onContextRefresh={async () => {}}
              />
            ) : null}
          </main>
        </div>
      </div>
    </div>
  );
}
