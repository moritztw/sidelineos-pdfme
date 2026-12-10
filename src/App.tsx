import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveScope,
  BenutzerKonto,
  ClubKontext,
  ClubRolle,
  TeamKontext,
  TeamRolle,
} from '@sidelineos/plugin-sdk';
import {
  Archive,
  Building2,
  ExternalLink,
  FileDown,
  FileText,
  Moon,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sun,
  User,
  Users,
} from 'lucide-react';
import pdfmePlugin from './client.tsx';
import {
  SCOPE_LABELS,
  erstelleExportHandoffApi,
  ladeExportTemplatesApi,
  rendereExportTemplateApi,
  type ApiFetchFn,
  type ExportTemplateDto,
} from './client/pdfmeApi.ts';
import { base64ZuPdfBlobUrl, ladePdfUrlHerunter } from './client/pdfExport.ts';
import { erstelleVorschauBackendStore } from './dev/previewBackendAdapter.ts';

type VorschauAnsicht =
  | 'app-user'
  | 'app-club-admin'
  | 'app-club-member'
  | 'app-team-admin'
  | 'app-team-member'
  | 'export-simulator'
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
  'app-club-admin': '/app/pdfme (club:club-lions · CLUB_ADMIN)',
  'app-club-member': '/app/pdfme (club:club-lions · CLUB_MEMBER)',
  'app-team-admin': '/app/pdfme (team · TEAM_ADMIN)',
  'app-team-member': '/app/pdfme (team · MEMBER)',
  'export-simulator': 'Fremd-Plugin → /api/v2/plugins/pdfme/teams/:id/export/*',
  'panel-club': '/admin/club/pdfme-templates',
  'panel-system': '/admin/system/pdfme-catalog',
};

const SIMULATOR_BEISPIEL_DATEN: Record<string, { label: string; fileName: string; inputs: Record<string, unknown>[] }> = {
  playbook: {
    label: 'Playbook-Modul (2 Spielzüge → Mehrseiten-PDF)',
    fileName: 'lions-playbook-export',
    inputs: [
      {
        playName: 'Trips Right — Mesh Concept',
        formationTag: '11 Personnel · Shotgun',
        diagramCaption: 'X: Shallow Drag · Y: Sit @ 6 yds · Z: Deep Corner',
        coachingPoints: 'QB liest zuerst Corner gegen Cover 2, dann Mesh-Kreuzung auf 5 Yards.',
      },
      {
        playName: 'Twins Left — Inside Zone Read',
        formationTag: '11 Personnel · Pistol',
        diagramCaption: 'OL blockt Zone links · QB liest Backside DE',
        coachingPoints: 'Bei Crashendem DE hält der QB und attackiert das C-Gap.',
      },
    ],
  },
  roster: {
    label: 'Kader-Modul (Spieler-Tabelle)',
    fileName: 'seniors-kader-2026',
    inputs: [
      {
        clubName: 'SidelineOS Lions e.V.',
        documentTitle: 'Aktueller Kader — Seniors Tackle',
        seasonDate: '2026-04-12',
        teamSummary: 'Seniors Tackle · 4 aktive Spieler im Export',
        rosterTable: [
          ['7', 'Lukas Weber', 'QB', 'Aktiv'],
          ['24', 'Jonas Richter', 'RB', 'Aktiv'],
          ['55', 'Tim Krause', 'LB', 'Aktiv'],
          ['88', 'Max Hoffmann', 'WR', 'Verletzt'],
        ],
      },
    ],
  },
  attendance: {
    label: 'Anwesenheits- / Spieltags-Modul',
    fileName: 'spieltag-checkliste-export',
    inputs: [
      {
        clubName: 'SidelineOS Lions e.V.',
        matchupTitle: 'Lions vs. Falcons — Heimspiel',
        kickoffDate: '2026-05-10',
        gameInfo: 'Kickoff 15:00 Uhr · Stadion Nord',
        notes: 'Passcheck 90 Minuten vor Kickoff durch Team-Manager.',
      },
    ],
  },
};

function FremdPluginExportSimulator({
  apiFetch,
  onOeffneHandoff,
}: {
  apiFetch: ApiFetchFn;
  onOeffneHandoff: (handoffId: string) => void;
}) {
  const [modulId, setModulId] = useState<'playbook' | 'roster' | 'attendance'>('playbook');
  const [templates, setTemplates] = useState<ExportTemplateDto[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [aktionId, setAktionId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const ladeListe = useCallback(async () => {
    setLaedt(true);
    setFehler(null);
    try {
      const res = await ladeExportTemplatesApi(apiFetch, modulId);
      setTemplates(res.templates);
      setScopes(res.includedScopes);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Export-Templates konnten nicht geladen werden.');
    } finally {
      setLaedt(false);
    }
  }, [apiFetch, modulId]);

  useEffect(() => {
    void ladeListe();
  }, [ladeListe]);

  const beispiel = SIMULATOR_BEISPIEL_DATEN[modulId];

  const handleDirektPdf = async (tpl: ExportTemplateDto) => {
    setAktionId(`pdf:${tpl.id}`);
    setFehler(null);
    setStatus(null);
    try {
      const res = await rendereExportTemplateApi(apiFetch, tpl.id, {
        inputs: beispiel.inputs,
        fileName: beispiel.fileName,
      });
      const { url } = base64ZuPdfBlobUrl(res.pdfBase64);
      ladePdfUrlHerunter(url, res.fileName);
      setStatus(
        `Direkt-Export erfolgreich: „${res.fileName}“ (${res.pageCount} Seite(n), ${(res.byteLength / 1024).toFixed(1)} KiB) aus Ebene „${SCOPE_LABELS[tpl.scopeType]}“.`
      );
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Direkt-PDF fehlgeschlagen.');
    } finally {
      setAktionId(null);
    }
  };

  const handleHandoff = async (tpl: ExportTemplateDto) => {
    setAktionId(`hof:${tpl.id}`);
    setFehler(null);
    setStatus(null);
    try {
      const res = await erstelleExportHandoffApi(apiFetch, {
        templateId: tpl.id,
        sourceModule: modulId,
        inputs: beispiel.inputs,
        fileName: beispiel.fileName,
      });
      onOeffneHandoff(res.handoffId);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Handoff fehlgeschlagen.');
    } finally {
      setAktionId(null);
    }
  };

  return (
    <section className="sideline-pdfme-root space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-sl-border pb-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-sl-heading">
            Fremd-Plugin Export-Simulator (v0.4.0)
          </h1>
          <p className="text-sm text-sl-muted">
            Simuliert ein anderes SidelineOS-Modul, das über die Export-API alle passenden
            Vorlagen aus allen Ebenen ({scopes.join(' + ') || 'user + club + team'}) abruft und
            automatisch mit Modul-Daten befüllt.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Quell-Modul wählen"
            value={modulId}
            onChange={(e) => setModulId(e.target.value as 'playbook' | 'roster' | 'attendance')}
            className="rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 font-mono text-xs text-sl-primary"
          >
            <option value="playbook">Modul: playbook</option>
            <option value="roster">Modul: roster</option>
            <option value="attendance">Modul: attendance</option>
          </select>

          <button
            type="button"
            disabled={laedt}
            onClick={() => void ladeListe()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${laedt ? 'animate-spin' : ''}`} />
            Neu abfragen
          </button>
        </div>
      </header>

      {fehler && (
        <div
          role="alert"
          className="rounded-lg border border-sl-danger bg-sl-surface px-4 py-3 text-sm text-sl-danger-text"
        >
          {fehler}
        </div>
      )}

      {status && !fehler && (
        <div className="rounded-lg border border-sl-border bg-sl-surface px-4 py-2.5 text-sm text-sl-success-text">
          {status}
        </div>
      )}

      <div className="rounded-xl border border-sl-border bg-sl-surface overflow-hidden">
        <div className="border-b border-sl-border px-5 py-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-sl-heading">
            Verfügbare Export-Vorlagen für <code className="font-mono">{modulId}</code> ({templates.length})
          </span>
          <span className="text-xs text-sl-muted">{beispiel.label}</span>
        </div>

        {laedt ? (
          <div className="px-5 py-8 text-center text-xs text-sl-muted">Lädt Export-Vorlagen…</div>
        ) : templates.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-2">
            <p className="text-sm font-medium text-sl-heading">
              Keine freigegebenen Vorlagen für Modul „{modulId}“
            </p>
            <p className="text-xs text-sl-muted">
              Markiere im Designer eine Vorlage mit <code className="font-mono">{modulId}</code>{' '}
              und gib sie im Verein oder Team frei — sie erscheint dann sofort hier.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-sl-border">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span className="font-medium text-sl-heading">{tpl.name}</span>
                    <span className="font-mono text-xs text-sl-accent">
                      Ebene: {SCOPE_LABELS[tpl.scopeType]}
                    </span>
                  </div>
                  {tpl.description && <p className="text-xs text-sl-muted">{tpl.description}</p>}
                  <div className="text-xs text-sl-muted font-mono">
                    Felder: {tpl.fields.map((f) => f.name).join(', ') || 'keine'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={aktionId !== null}
                    onClick={() => void handleHandoff(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {aktionId === `hof:${tpl.id}` ? 'Übergibt…' : 'Vorgefüllt nachbearbeiten (Option C)'}
                  </button>
                  <button
                    type="button"
                    disabled={aktionId !== null}
                    onClick={() => void handleDirektPdf(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3 py-1.5 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    {aktionId === `pdf:${tpl.id}` ? 'Rendert…' : 'Direkt als PDF (Option A)'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Lokale SidelineOS-Core-dev-Host-Vorschau (Multi-Scope, echte Club-Ebene & Cross-Plugin Export-Simulator).
 */
export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [ansicht, setAnsicht] = useState<VorschauAnsicht>('app-team-admin');
  const [teamId, setTeamId] = useState<string>(DEMO_TEAMS[0].id);
  const [aktiverHandoffId, setAktiverHandoffId] = useState<string | null>(null);
  const storeRef = useRef<ReturnType<typeof erstelleVorschauBackendStore> | null>(null);
  if (!storeRef.current) {
    storeRef.current = erstelleVorschauBackendStore();
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const aktivesTeam = DEMO_TEAMS.find((t) => t.id === teamId) ?? DEMO_TEAMS[0];
  const istMemberAnsicht = ansicht === 'app-team-member' || ansicht === 'app-club-member';
  const aktiverUser = istMemberAnsicht ? DEMO_MEMBER_USER : DEMO_ADMIN_USER;
  const effektiveTeamRolle: TeamRolle | null =
    ansicht === 'app-user' || ansicht === 'app-club-admin' || ansicht === 'app-club-member'
      ? null
      : ansicht === 'app-team-member'
        ? 'MEMBER'
        : 'TEAM_ADMIN';
  const clubRolle: ClubRolle | null =
    ansicht === 'app-user'
      ? null
      : istMemberAnsicht
        ? 'CLUB_MEMBER'
        : 'CLUB_ADMIN';

  const backendScope =
    ansicht === 'panel-system'
      ? 'system'
      : ansicht === 'app-user'
        ? 'user'
        : ansicht === 'app-club-admin' || ansicht === 'app-club-member' || ansicht === 'panel-club'
          ? 'club'
          : 'team';

  const kontextTeamFuerBackend =
    ansicht === 'app-user' || ansicht === 'app-club-admin' || ansicht === 'app-club-member'
      ? null
      : aktivesTeam;

  const apiFetch = useMemo(
    () =>
      storeRef.current!.erstelleApiFetch({
        scope: backendScope,
        club: ansicht === 'app-user' ? null : DEMO_CLUB,
        team: kontextTeamFuerBackend,
        user: aktiverUser,
        clubRolle,
        effektiveTeamRolle,
      }),
    [backendScope, ansicht, kontextTeamFuerBackend, aktiverUser, clubRolle, effektiveTeamRolle]
  );

  const HauptAnsicht = pdfmePlugin.HauptAnsicht;
  const SettingsPanel = pdfmePlugin.SettingsPanel;

  const activeScope: ActiveScope =
    ansicht === 'app-user'
      ? { type: 'user', id: aktiverUser.uuid }
      : ansicht === 'app-club-admin' || ansicht === 'app-club-member'
        ? { type: 'club', id: DEMO_CLUB.id }
        : { type: 'team', id: aktivesTeam.id };

  const navItems: Array<{
    id: VorschauAnsicht;
    gruppe: string;
    label: string;
    icon: typeof User;
  }> = [
    { id: 'app-user', gruppe: 'App-Surface (Multi-Scope)', label: 'Persönlicher Bereich', icon: User },
    { id: 'app-club-admin', gruppe: 'App-Surface (Multi-Scope)', label: 'Verein (Club-Admin)', icon: Building2 },
    { id: 'app-club-member', gruppe: 'App-Surface (Multi-Scope)', label: 'Verein (Mitglied)', icon: FileText },
    { id: 'app-team-admin', gruppe: 'App-Surface (Multi-Scope)', label: 'Team (Admin / Designer)', icon: Users },
    { id: 'app-team-member', gruppe: 'App-Surface (Multi-Scope)', label: 'Team (Mitglied / Ausfüllen)', icon: FileText },
    { id: 'export-simulator', gruppe: 'Plugin-Integration', label: 'Fremd-Plugin Export-Demo', icon: Plug },
    { id: 'panel-club', gruppe: 'Einstellungen', label: 'Club-Admin: Templates', icon: FileText },
    { id: 'panel-system', gruppe: 'Einstellungen', label: 'System: PDF-Katalog', icon: ShieldCheck },
  ];

  const zeigeTeamAuswahl =
    ansicht === 'app-team-admin' ||
    ansicht === 'app-team-member' ||
    ansicht === 'export-simulator' ||
    ansicht === 'panel-club';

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
          {zeigeTeamAuswahl && (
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
          {['App-Surface (Multi-Scope)', 'Plugin-Integration', 'Einstellungen'].map((gruppe) => (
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
                      onClick={() => {
                        setAktiverHandoffId(null);
                        setAnsicht(item.id);
                      }}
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
                onClick={() => {
                  setAktiverHandoffId(null);
                  setAnsicht(item.id);
                }}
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

            {ansicht === 'export-simulator' ? (
              <FremdPluginExportSimulator
                apiFetch={apiFetch}
                onOeffneHandoff={(handoffId) => {
                  setAktiverHandoffId(handoffId);
                  setAnsicht('app-team-admin');
                }}
              />
            ) : ansicht.startsWith('app-') && HauptAnsicht ? (
              <HauptAnsicht
                ctx={{
                  pluginId: 'pdfme',
                  activeScope,
                  club: ansicht === 'app-user' ? null : DEMO_CLUB,
                  team: kontextTeamFuerBackend,
                  isReadOnly:
                    (ansicht === 'app-team-admin' || ansicht === 'app-team-member') &&
                    aktivesTeam.status === 'ARCHIVED',
                  clubRolle,
                  effektiveTeamRolle,
                  user: aktiverUser,
                  userGroups: [],
                  activeView: aktiverHandoffId ? `?handoff=${aktiverHandoffId}` : '',
                  navigateToView: () => {},
                  locale: 'de',
                  apiBaseUrl:
                    ansicht === 'app-user'
                      ? '/api/v2/plugins/pdfme/me'
                      : ansicht === 'app-club-admin' || ansicht === 'app-club-member'
                        ? `/api/v2/plugins/pdfme/clubs/${DEMO_CLUB.id}`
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
