import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveScope,
  BenutzerKonto,
  MemberSpaceSummary,
  PluginSearchResultItem,
  SpaceBreadcrumbEintrag,
  SpaceKontext,
  SpaceRolle,
} from '@sidelineos/plugin-sdk';
import {
  Archive,
  Building2,
  ExternalLink,
  FileDown,
  FileText,
  Layers,
  Lock,
  Moon,
  Plug,
  RefreshCw,
  Search,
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
  | 'app-space-admin'
  | 'app-space-member'
  | 'app-space-guest'
  | 'export-simulator'
  | 'panel-space'
  | 'panel-system';

const DEMO_SPACES: SpaceKontext[] = [
  {
    id: 'spc-verein',
    parentSpaceId: null,
    rootSpaceId: 'spc-verein',
    depth: 0,
    kind: 'club',
    slug: 'lions',
    name: 'SidelineOS Lions e.V.',
    description: 'Hauptverein',
    accentColor: '#2563eb',
    visibility: 'private',
    joinPolicy: 'invite_only',
    memberListVisibility: 'members',
    status: 'ACTIVE',
    inheritParentAdmins: true,
    storageMode: 'own',
    storageNodeId: 'local-default',
    storageQuotaBytes: 5 * 1024 * 1024 * 1024,
    storageUsedBytes: 128 * 1024 * 1024,
    storageSoftLimitPercent: 90,
    metadata: {},
    createdAt: '2026-01-15T10:00:00.000Z',
  },
  {
    id: 'spc-herren',
    parentSpaceId: 'spc-verein',
    rootSpaceId: 'spc-verein',
    depth: 1,
    kind: 'team',
    slug: 'herren',
    name: 'Herren Tackle',
    description: '1. Herrenmannschaft',
    accentColor: '#2563eb',
    visibility: 'private',
    joinPolicy: 'invite_only',
    memberListVisibility: 'members',
    status: 'ACTIVE',
    inheritParentAdmins: true,
    storageMode: 'inherit_parent',
    storageNodeId: 'local-default',
    storageQuotaBytes: null,
    storageUsedBytes: 42 * 1024 * 1024,
    storageSoftLimitPercent: 90,
    metadata: {},
    createdAt: '2026-01-15T10:05:00.000Z',
  },
  {
    id: 'spc-offense',
    parentSpaceId: 'spc-herren',
    rootSpaceId: 'spc-verein',
    depth: 2,
    kind: 'unit',
    slug: 'offense',
    name: 'Offense-Unit',
    description: 'Offense-Positionsgruppe',
    accentColor: '#0891b2',
    visibility: 'private',
    joinPolicy: 'invite_only',
    memberListVisibility: 'members',
    status: 'ACTIVE',
    inheritParentAdmins: true,
    storageMode: 'inherit_parent',
    storageNodeId: 'local-default',
    storageQuotaBytes: null,
    storageUsedBytes: 12 * 1024 * 1024,
    storageSoftLimitPercent: 90,
    metadata: {},
    createdAt: '2026-01-16T09:00:00.000Z',
  },
  {
    id: 'spc-archiv',
    parentSpaceId: 'spc-verein',
    rootSpaceId: 'spc-verein',
    depth: 1,
    kind: 'team',
    slug: 'u19-2025',
    name: 'U19 Saison 2025 (Archiv)',
    description: 'Archivierte Saison',
    accentColor: '#64748b',
    visibility: 'private',
    joinPolicy: 'invite_only',
    memberListVisibility: 'members',
    status: 'ARCHIVED',
    inheritParentAdmins: true,
    storageMode: 'inherit_parent',
    storageNodeId: 'local-default',
    storageQuotaBytes: null,
    storageUsedBytes: 8 * 1024 * 1024,
    storageSoftLimitPercent: 90,
    metadata: {},
    createdAt: '2025-01-10T10:00:00.000Z',
  },
  {
    id: 'spc-locked',
    parentSpaceId: 'spc-verein',
    rootSpaceId: 'spc-verein',
    depth: 1,
    kind: 'group',
    slug: 'camp-2026',
    name: 'Trainingslager (Offline-Lock)',
    description: 'Offline ausgecheckt',
    accentColor: '#d97706',
    visibility: 'private',
    joinPolicy: 'invite_only',
    memberListVisibility: 'members',
    status: 'LOCKED',
    lockOwnerNode: 'camp-node-01',
    lockExpiresAt: '2026-12-31T20:00:00.000Z',
    inheritParentAdmins: true,
    storageMode: 'inherit_parent',
    storageNodeId: 'local-default',
    storageQuotaBytes: null,
    storageUsedBytes: 5 * 1024 * 1024,
    storageSoftLimitPercent: 90,
    metadata: {},
    createdAt: '2026-02-10T08:00:00.000Z',
  },
];

function ermittleBreadcrumbs(spaceId: string): SpaceBreadcrumbEintrag[] {
  const pfad: SpaceBreadcrumbEintrag[] = [];
  let aktuell = DEMO_SPACES.find((s) => s.id === spaceId) ?? null;
  while (aktuell) {
    pfad.unshift({
      id: aktuell.id,
      slug: aktuell.slug,
      name: aktuell.name,
      kind: aktuell.kind,
      depth: aktuell.depth,
    });
    aktuell = aktuell.parentSpaceId
      ? DEMO_SPACES.find((s) => s.id === aktuell!.parentSpaceId) ?? null
      : null;
  }
  return pfad;
}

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

const DEMO_GUEST_USER: BenutzerKonto = {
  uuid: 'user-guest-3',
  benutzername: 'gast.scout',
  vollerName: 'Gast Scout',
  email: 'gast@extern.local',
  istSysadmin: false,
  preferredLocale: 'de',
  metadata: {},
  erstelltAm: '2026-03-01T10:00:00.000Z',
};

const SIMULATOR_BEISPIEL_DATEN: Record<
  string,
  { label: string; fileName: string; inputs: Record<string, unknown>[] }
> = {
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
        coachingPoints: 'Bei crashendem DE hält der QB und attackiert das C-Gap.',
      },
    ],
  },
  roster: {
    label: 'Kader-Modul (Spieler-Tabelle)',
    fileName: 'herren-kader-2026',
    inputs: [
      {
        clubName: 'SidelineOS Lions e.V.',
        documentTitle: 'Aktueller Kader — Herren Tackle',
        seasonDate: '2026-04-12',
        teamSummary: 'Herren Tackle · 4 aktive Spieler im Export',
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
  aktiverSpaceName,
  breadcrumbPfad,
  onOeffneHandoff,
}: {
  apiFetch: ApiFetchFn;
  aktiverSpaceName: string;
  breadcrumbPfad: string;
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
      setFehler(
        err instanceof Error ? err.message : 'Export-Templates konnten nicht geladen werden.'
      );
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
            Fremd-Plugin Export-Simulator (SDK v3.0)
          </h1>
          <p className="text-sm text-sl-muted">
            Simuliert ein Fremd-Modul im Space <strong>{aktiverSpaceName}</strong> ({breadcrumbPfad}
            ). Aggregiert automatisch eigene Vorlagen, übergeordnete Space-Ebenen und
            Principal-Freigaben ({scopes.join(' + ') || 'user + space'}).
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
            Verfügbare Export-Vorlagen für <code className="font-mono">{modulId}</code> (
            {templates.length})
          </span>
          <span className="text-xs text-sl-muted">{beispiel.label}</span>
        </div>

        {laedt ? (
          <div className="px-5 py-8 text-center text-xs text-sl-muted">
            Lädt Export-Vorlagen…
          </div>
        ) : templates.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-2">
            <p className="text-sm font-medium text-sl-heading">
              Keine freigegebenen Vorlagen für Modul „{modulId}“
            </p>
            <p className="text-xs text-sl-muted">
              Markiere im Designer eine Vorlage mit <code className="font-mono">{modulId}</code>{' '}
              und gib sie im Space frei — sie erscheint sofort hier und in allen Unter-Spaces.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-sl-border">
            {templates.map((tpl) => {
              const herkunftSpace = tpl.spaceId
                ? DEMO_SPACES.find((s) => s.id === tpl.spaceId)?.name ?? tpl.spaceId
                : null;
              return (
                <div
                  key={tpl.id}
                  className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium text-sl-heading">{tpl.name}</span>
                      <span className="font-mono text-xs text-sl-accent">
                        {SCOPE_LABELS[tpl.scopeType]}
                        {herkunftSpace ? ` · ${herkunftSpace}` : ''}
                        {tpl.sharedViaGrant ? ' · via Freigabe' : ''}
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
                      {aktionId === `hof:${tpl.id}`
                        ? 'Übergibt…'
                        : 'Vorgefüllt nachbearbeiten (Option C)'}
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
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Lokale SidelineOS-Core-v0.3.0-Host-Vorschau (SDK v3.0 — Unified Space Model,
 * 3-Ebenen-Space-Baum, Archiv/Lock-Zustände, Principal-Grants, ⌘K-Suche & Export-Simulator).
 */
export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [ansicht, setAnsicht] = useState<VorschauAnsicht>('app-space-admin');
  const [spaceId, setSpaceId] = useState<string>('spc-offense');
  const [aktiveView, setAktiveView] = useState<string>('');
  const [suchbegriff, setSuchbegriff] = useState('');
  const [suchTreffer, setSuchTreffer] = useState<PluginSearchResultItem[]>([]);

  const storeRef = useRef<ReturnType<typeof erstelleVorschauBackendStore> | null>(null);
  if (!storeRef.current) {
    storeRef.current = erstelleVorschauBackendStore();
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const aktiverSpace = DEMO_SPACES.find((s) => s.id === spaceId) ?? DEMO_SPACES[0];
  const spaceBreadcrumbs = useMemo(() => ermittleBreadcrumbs(aktiverSpace.id), [aktiverSpace.id]);

  const aktiverUser =
    ansicht === 'app-space-member'
      ? DEMO_MEMBER_USER
      : ansicht === 'app-space-guest'
        ? DEMO_GUEST_USER
        : DEMO_ADMIN_USER;

  const effectiveRole: SpaceRolle | null =
    ansicht === 'app-user' || ansicht === 'panel-system'
      ? null
      : ansicht === 'app-space-member'
        ? 'MEMBER'
        : ansicht === 'app-space-guest'
          ? 'GUEST'
          : 'SPACE_ADMIN';

  const memberSpaces: MemberSpaceSummary[] = useMemo(
    () =>
      DEMO_SPACES.map((s) => ({
        spaceId: s.id,
        parentSpaceId: s.parentSpaceId,
        rootSpaceId: s.rootSpaceId,
        depth: s.depth,
        slug: s.slug,
        name: s.name,
        kind: s.kind,
        accentColor: s.accentColor,
        status: s.status,
        effectiveRole: effectiveRole ?? 'SPACE_ADMIN',
        tags: [],
      })),
    [effectiveRole]
  );

  const backendScope: 'user' | 'space' | 'system' =
    ansicht === 'panel-system'
      ? 'system'
      : ansicht === 'app-user'
        ? 'user'
        : 'space';

  const kontextKonfig = useMemo(
    () => ({
      scope: backendScope,
      space: backendScope === 'space' ? aktiverSpace : null,
      spaceBreadcrumbs: backendScope === 'space' ? spaceBreadcrumbs : [],
      memberSpaces,
      user: aktiverUser,
      effectiveRole,
    }),
    [backendScope, aktiverSpace, spaceBreadcrumbs, memberSpaces, aktiverUser, effectiveRole]
  );

  const apiFetch = useMemo(
    () => storeRef.current!.erstelleApiFetch(kontextKonfig),
    [kontextKonfig]
  );

  useEffect(() => {
    if (suchbegriff.trim().length < 2) {
      setSuchTreffer([]);
      return;
    }
    setSuchTreffer(storeRef.current!.sucheTemplates(suchbegriff, kontextKonfig));
  }, [suchbegriff, kontextKonfig]);

  const HauptAnsicht = pdfmePlugin.HauptAnsicht;
  const SettingsPanel = pdfmePlugin.SettingsPanel;

  const activeScope: ActiveScope =
    ansicht === 'app-user'
      ? { type: 'user' }
      : { type: 'space', spaceId: aktiverSpace.id };

  const breadcrumbPfad = spaceBreadcrumbs.map((b) => b.name).join(' / ');

  const pfadAnzeige =
    ansicht === 'app-user'
      ? `/api/v3/plugins/pdfme/me (${aktiverUser.benutzername})`
      : ansicht === 'panel-system'
        ? '/api/v3/plugins/pdfme/system/catalog-sources'
        : ansicht === 'export-simulator'
          ? `/api/v3/plugins/pdfme/spaces/${aktiverSpace.id}/export/*`
          : `/api/v3/plugins/pdfme/spaces/${aktiverSpace.id} (${effectiveRole ?? 'SPACE_ADMIN'})`;

  const navItems: Array<{
    id: VorschauAnsicht;
    gruppe: string;
    label: string;
    icon: typeof User;
  }> = [
    { id: 'app-user', gruppe: 'App-Surface (SDK v3.0)', label: 'Persönlicher Bereich (/me)', icon: User },
    { id: 'app-space-admin', gruppe: 'App-Surface (SDK v3.0)', label: 'Space (SPACE_ADMIN)', icon: Building2 },
    { id: 'app-space-member', gruppe: 'App-Surface (SDK v3.0)', label: 'Space (MEMBER)', icon: Users },
    { id: 'app-space-guest', gruppe: 'App-Surface (SDK v3.0)', label: 'Space (GUEST)', icon: FileText },
    { id: 'export-simulator', gruppe: 'Plugin-Integration', label: 'Fremd-Plugin Export-Demo', icon: Plug },
    { id: 'panel-space', gruppe: 'Einstellungen', label: 'Space-Admin: Templates', icon: Layers },
    { id: 'panel-system', gruppe: 'Einstellungen', label: 'System: PDF-Katalog', icon: ShieldCheck },
  ];

  const zeigeSpaceAuswahl = ansicht !== 'app-user' && ansicht !== 'panel-system';

  return (
    <div className="min-h-screen bg-sl-canvas text-sl-primary flex flex-col">
      {/* Ebene 0: CoreTopBar (56px) */}
      <header className="h-14 border-b border-sl-border bg-sl-topbar px-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-semibold tracking-tight text-sl-heading whitespace-nowrap shrink-0">
            SidelineOS v0.3
          </span>
          <span className="hidden lg:inline truncate text-xs font-mono text-sl-muted">
            {pfadAnzeige}
          </span>
        </div>

        {/* ⌘K Suchleiste (searchEntities-Vorschau) */}
        <div className="relative hidden md:block w-56 lg:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-muted" />
          <input
            type="search"
            value={suchbegriff}
            onChange={(e) => setSuchbegriff(e.target.value)}
            placeholder="⌘K Vorlagen suchen…"
            aria-label="Globale Template-Suche"
            className="w-full rounded-lg border border-sl-border bg-sl-surface py-1 pl-8 pr-3 text-xs text-sl-primary"
          />
          {suchTreffer.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1 rounded-lg border border-sl-border bg-sl-surface shadow-lg overflow-hidden">
              {suchTreffer.map((item) => (
                <button
                  key={item.uri}
                  type="button"
                  onClick={() => {
                    setSuchbegriff('');
                    setSuchTreffer([]);
                    if (item.spaceId) {
                      setSpaceId(item.spaceId);
                    }
                    setAktiveView(`/template/${item.id}`);
                    if (!ansicht.startsWith('app-')) setAnsicht('app-space-admin');
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-sl-elevated border-b border-sl-border last:border-b-0"
                >
                  <div className="text-xs font-medium text-sl-heading truncate">{item.title}</div>
                  <div className="text-[11px] font-mono text-sl-muted truncate">{item.uri}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {zeigeSpaceAuswahl && (
            <select
              aria-label="Aktiven Space wählen"
              value={spaceId}
              onChange={(e) => {
                setAktiveView('');
                setSpaceId(e.target.value);
              }}
              className="rounded-lg border border-sl-border bg-sl-surface px-2.5 py-1 text-xs text-sl-primary"
            >
              {DEMO_SPACES.map((s) => (
                <option key={s.id} value={s.id}>
                  {'— '.repeat(s.depth)}
                  {s.name} ({s.kind})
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
          {['App-Surface (SDK v3.0)', 'Plugin-Integration', 'Einstellungen'].map((gruppe) => (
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
                        setAktiveView('');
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

          {zeigeSpaceAuswahl && (
            <div className="rounded-lg border border-sl-border bg-sl-canvas p-2.5 space-y-1 text-xs">
              <div className="font-medium text-sl-heading">Space-Hierarchie</div>
              <div className="text-sl-muted leading-snug">{breadcrumbPfad}</div>
              <div className="font-mono text-[11px] text-sl-muted">
                Status: {aktiverSpace.status} · Depth {aktiverSpace.depth}
              </div>
            </div>
          )}
        </aside>

        <div className="flex-1 min-w-0 flex flex-col">
          {/* Mobile Umschalter */}
          <div className="flex md:hidden items-center gap-1.5 overflow-x-auto border-b border-sl-border bg-sl-surface px-3 py-2">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setAktiveView('');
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
            {zeigeSpaceAuswahl && aktiverSpace.status === 'ARCHIVED' && (
              <div className="flex items-center gap-2 rounded-lg border border-sl-border-strong bg-sl-elevated px-4 py-2.5 text-sm text-sl-warning-text">
                <Archive className="h-4 w-4 shrink-0" />
                Archivierter Space (409 SPACE_ARCHIVED): Schreibvorgänge sind gesperrt — Ausfüllen &
                PDF-Export bleiben verfügbar.
              </div>
            )}

            {zeigeSpaceAuswahl && aktiverSpace.status === 'LOCKED' && (
              <div className="flex items-center gap-2 rounded-lg border border-sl-border-strong bg-sl-elevated px-4 py-2.5 text-sm text-sl-warning-text">
                <Lock className="h-4 w-4 shrink-0" />
                Offline-Sperre aktiv (423 SPACE_LOCKED · Node {aktiverSpace.lockOwnerNode}): Nur
                lesender Zugriff möglich.
              </div>
            )}

            {ansicht === 'export-simulator' ? (
              <FremdPluginExportSimulator
                apiFetch={apiFetch}
                aktiverSpaceName={aktiverSpace.name}
                breadcrumbPfad={breadcrumbPfad}
                onOeffneHandoff={(handoffId) => {
                  setAktiveView(`?handoff=${handoffId}`);
                  setAnsicht('app-space-admin');
                }}
              />
            ) : ansicht.startsWith('app-') && HauptAnsicht ? (
              <HauptAnsicht
                ctx={{
                  pluginId: 'pdfme',
                  activeScope,
                  space: backendScope === 'space' ? aktiverSpace : null,
                  spaceBreadcrumbs: backendScope === 'space' ? spaceBreadcrumbs : [],
                  memberSpaces,
                  isReadOnly:
                    backendScope === 'space' &&
                    (aktiverSpace.status === 'ARCHIVED' ||
                      aktiverSpace.status === 'LOCKED' ||
                      effectiveRole !== 'SPACE_ADMIN'),
                  lockInfo:
                    backendScope === 'space' && aktiverSpace.status === 'LOCKED'
                      ? {
                          ownerNode: aktiverSpace.lockOwnerNode ?? 'camp-node-01',
                          expiresAt: aktiverSpace.lockExpiresAt ?? null,
                        }
                      : null,
                  effectiveRole,
                  user: aktiverUser,
                  userTags: [],
                  activeView: aktiveView,
                  navigateToView: (view) => setAktiveView(view),
                  locale: 'de',
                  apiBaseUrl:
                    ansicht === 'app-user'
                      ? '/api/v3/plugins/pdfme/me'
                      : `/api/v3/plugins/pdfme/spaces/${aktiverSpace.id}`,
                  apiFetch,
                }}
              />
            ) : SettingsPanel ? (
              <SettingsPanel
                panelId={ansicht === 'panel-system' ? 'pdfme-catalog' : 'pdfme-templates'}
                target={ansicht === 'panel-system' ? 'system' : 'space'}
                space={ansicht === 'panel-system' ? null : aktiverSpace}
                spaceBreadcrumbs={ansicht === 'panel-system' ? [] : spaceBreadcrumbs}
                memberSpaces={memberSpaces}
                effectiveRole={ansicht === 'panel-system' ? null : 'SPACE_ADMIN'}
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
