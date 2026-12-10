import type { Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import type {
  ClubKontext,
  ClubRolle,
  TeamKontext,
  TeamRolle,
  BenutzerKonto,
} from '@sidelineos/plugin-sdk';
import starterCatalog from '../../catalog-repo/catalog.json';
import rosterTemplate from '../../catalog-repo/templates/roster-default/template.json';
import rosterSample from '../../catalog-repo/templates/roster-default/sample-data.json';
import gamedayTemplate from '../../catalog-repo/templates/gameday-sheet/template.json';
import gamedaySample from '../../catalog-repo/templates/gameday-sheet/sample-data.json';
import playbookTemplate from '../../catalog-repo/templates/playbook-page/template.json';
import playbookSample from '../../catalog-repo/templates/playbook-page/sample-data.json';
import {
  GUELTIGE_KATALOG_KATEGORIEN,
  bereinigeTargetModules,
  istGueltigeModulId,
  validierePdfmeTemplateJson,
  type KatalogDokument,
  type KatalogKategorie,
} from '../shared/catalogContract.ts';
import {
  PDFME_SCHEMA_PLUGINS,
  baueSicherenPdfDateinamen,
  erstelleVorschauInputs,
  extrahiereTemplateFelder,
  fuelleInputDatensatzMitDefaults,
} from '../shared/pdfmePlugins.ts';
import type {
  ApiFetchFn,
  ExportHandoffDetailDto,
  KatalogQuelleDto,
  KatalogTemplateDto,
  TeamTemplateDto,
  TemplateScopeTypDto,
} from '../client/pdfmeApi.ts';

const STARTER_KATALOG_URL =
  'https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json';

const STARTER_ASSETS: Record<
  string,
  { template: Template; sampleData: Record<string, string>[] }
> = {
  'roster-default': {
    template: rosterTemplate as unknown as Template,
    sampleData: rosterSample as unknown as Record<string, string>[],
  },
  'gameday-sheet': {
    template: gamedayTemplate as unknown as Template,
    sampleData: gamedaySample as unknown as Record<string, string>[],
  },
  'playbook-page': {
    template: playbookTemplate as unknown as Template,
    sampleData: playbookSample as unknown as Record<string, string>[],
  },
};

interface QuelleEintrag extends KatalogQuelleDto {
  catalog: KatalogDokument | null;
}

type HandoffEintrag = ExportHandoffDetailDto['handoff'];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function uint8ArrayZuBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binaer = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binaer += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binaer);
}

function pruefeHttpsUrlBrowser(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error('Ungültige Katalog-URL.');
  }
  if (url.protocol !== 'https:') {
    throw new Error('Es sind ausschließlich HTTPS-URLs für Katalog-Quellen zulässig.');
  }
  if (url.hostname === 'localhost' || url.hostname.endsWith('.local')) {
    throw new Error('Lokale Hosts sind als Katalog-Quelle nicht zulässig.');
  }
  return url.toString();
}

function erzeugeUuidV4Like(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Browser-seitiger In-Memory-Backend-Adapter ausschließlich für die lokale AI-Studio-Vorschau (App.tsx).
 * Spiegelt den exakten Multi-Scope-Vertrag (user / club / team / system + Cross-Plugin Export-API) aus src/server.ts wider.
 */
export function erstelleVorschauBackendStore() {
  const jetzt = new Date().toISOString();
  const katalog = starterCatalog as unknown as KatalogDokument;

  const quellen: QuelleEintrag[] = [
    {
      id: 'official',
      label: 'Offizieller SidelineOS PDF-Katalog',
      url: STARTER_KATALOG_URL,
      kind: 'official',
      enabled: true,
      cacheTtlMinutes: 30,
      etag: '"starter-v1"',
      lastFetchedAt: jetzt,
      lastError: null,
      templateCount: katalog.templates.length,
      createdAt: jetzt,
      catalog: katalog,
    },
  ];

  const templates: TeamTemplateDto[] = [
    {
      id: 'tpl-demo-user-personal',
      scopeType: 'user',
      ownerUserUuid: 'user-coach-1',
      clubId: null,
      teamId: null,
      published: true,
      targetModules: ['playbook'],
      name: 'Mein persönliches Playbook-Blatt',
      description: 'Private Vorlage im persönlichen Bereich — im Playbook-Export nur für dich sichtbar.',
      category: 'playbook',
      domain: 'playbook',
      templateJson: structuredClone(STARTER_ASSETS['playbook-page'].template),
      sampleData: structuredClone(STARTER_ASSETS['playbook-page'].sampleData),
      basePdfStorageKey: null,
      catalogSourceId: 'official',
      catalogTemplateId: 'playbook-page',
      catalogVersion: '1.0.0',
      catalogLatestVersion: '1.0.0',
      updateVerfuegbar: false,
      createdBy: 'user-coach-1',
      updatedBy: 'user-coach-1',
      createdAt: jetzt,
      updatedAt: jetzt,
    },
    {
      id: 'tpl-demo-club-playbook',
      scopeType: 'club',
      ownerUserUuid: null,
      clubId: 'club-lions',
      teamId: null,
      published: true,
      targetModules: ['playbook'],
      name: 'Lions Vereins-Playbook (Offiziell)',
      description: 'Vereinsweit freigegebene Vorlage — für alle Teams im Playbook-Export verfügbar.',
      category: 'playbook',
      domain: 'playbook',
      templateJson: structuredClone(STARTER_ASSETS['playbook-page'].template),
      sampleData: structuredClone(STARTER_ASSETS['playbook-page'].sampleData),
      basePdfStorageKey: null,
      catalogSourceId: 'official',
      catalogTemplateId: 'playbook-page',
      catalogVersion: '1.0.0',
      catalogLatestVersion: '1.0.0',
      updateVerfuegbar: false,
      createdBy: 'user-coach-1',
      updatedBy: 'user-coach-1',
      createdAt: jetzt,
      updatedAt: jetzt,
    },
    {
      id: 'tpl-demo-club-draft',
      scopeType: 'club',
      ownerUserUuid: null,
      clubId: 'club-lions',
      teamId: null,
      published: false,
      targetModules: ['roster', 'attendance'],
      name: 'Vereins-Kaderbogen (Entwurf)',
      description: 'Vereins-Entwurf — erst nach Freigabe durch Vereins-Admins für Mitglieder & Export sichtbar.',
      category: 'roster',
      domain: 'core',
      templateJson: structuredClone(STARTER_ASSETS['roster-default'].template),
      sampleData: structuredClone(STARTER_ASSETS['roster-default'].sampleData),
      basePdfStorageKey: null,
      catalogSourceId: 'official',
      catalogTemplateId: 'roster-default',
      catalogVersion: '1.0.0',
      catalogLatestVersion: '1.0.0',
      updateVerfuegbar: false,
      createdBy: 'user-coach-1',
      updatedBy: 'user-coach-1',
      createdAt: jetzt,
      updatedAt: jetzt,
    },
    {
      id: 'tpl-demo-seniors-roster',
      scopeType: 'team',
      ownerUserUuid: null,
      clubId: 'club-lions',
      teamId: 'team-seniors',
      published: true,
      targetModules: ['roster', 'playbook'],
      name: 'Kaderliste Seniors (Saison 2026)',
      description: 'Freigegebene Team-Vorlage — im Team-Ausfüllmodus sowie für Kader/Playbook-Export nutzbar.',
      category: 'roster',
      domain: 'core',
      templateJson: structuredClone(STARTER_ASSETS['roster-default'].template),
      sampleData: structuredClone(STARTER_ASSETS['roster-default'].sampleData),
      basePdfStorageKey: null,
      catalogSourceId: 'official',
      catalogTemplateId: 'roster-default',
      catalogVersion: '1.0.0',
      catalogLatestVersion: '1.0.0',
      updateVerfuegbar: false,
      createdBy: 'user-coach-1',
      updatedBy: 'user-coach-1',
      createdAt: jetzt,
      updatedAt: jetzt,
    },
    {
      id: 'tpl-demo-seniors-draft',
      scopeType: 'team',
      ownerUserUuid: null,
      clubId: 'club-lions',
      teamId: 'team-seniors',
      published: false,
      targetModules: ['attendance', 'gameday'],
      name: 'Spieltags-Checkliste (Entwurf)',
      description: 'Noch nicht freigegeben — erst nach Freigabe für Team-Mitglieder und Exporte sichtbar.',
      category: 'gameday',
      domain: 'core',
      templateJson: structuredClone(STARTER_ASSETS['gameday-sheet'].template),
      sampleData: structuredClone(STARTER_ASSETS['gameday-sheet'].sampleData),
      basePdfStorageKey: null,
      catalogSourceId: 'official',
      catalogTemplateId: 'gameday-sheet',
      catalogVersion: '1.0.0',
      catalogLatestVersion: '1.0.0',
      updateVerfuegbar: false,
      createdBy: 'user-coach-1',
      updatedBy: 'user-coach-1',
      createdAt: jetzt,
      updatedAt: jetzt,
    },
    {
      id: 'tpl-demo-u19-archive',
      scopeType: 'team',
      ownerUserUuid: null,
      clubId: 'club-lions',
      teamId: 'team-u19-2025',
      published: true,
      targetModules: ['gameday'],
      name: 'U19 Spieltagsbogen 2025',
      description: 'Archivierte Vorlage der vergangenen Saison (schreibgeschützt).',
      category: 'gameday',
      domain: 'core',
      templateJson: structuredClone(STARTER_ASSETS['gameday-sheet'].template),
      sampleData: structuredClone(STARTER_ASSETS['gameday-sheet'].sampleData),
      basePdfStorageKey: null,
      catalogSourceId: 'official',
      catalogTemplateId: 'gameday-sheet',
      catalogVersion: '1.0.0',
      catalogLatestVersion: '1.0.0',
      updateVerfuegbar: false,
      createdBy: 'user-coach-1',
      updatedBy: 'user-coach-1',
      createdAt: '2025-09-14T11:30:00.000Z',
      updatedAt: '2025-09-14T11:30:00.000Z',
    },
  ];

  const handoffs: HandoffEintrag[] = [];

  const zuQuelleDto = (q: QuelleEintrag): KatalogQuelleDto => ({
    id: q.id,
    label: q.label,
    url: q.url,
    kind: q.kind,
    enabled: q.enabled,
    cacheTtlMinutes: q.cacheTtlMinutes,
    etag: q.etag,
    lastFetchedAt: q.lastFetchedAt,
    lastError: q.lastError,
    templateCount: q.catalog?.templates.length ?? 0,
    createdAt: q.createdAt,
  });

  const sammleKatalogTemplates = (): KatalogTemplateDto[] => {
    const liste: KatalogTemplateDto[] = [];
    for (const q of quellen) {
      if (!q.enabled || !q.catalog) continue;
      for (const t of q.catalog.templates) {
        liste.push({ ...t, sourceId: q.id, sourceLabel: q.label });
      }
    }
    return liste;
  };

  let idZaehler = 1;

  return {
    erstelleApiFetch(kontext: {
      scope: 'user' | 'team' | 'club' | 'system';
      club: ClubKontext | null;
      team: TeamKontext | null;
      user: BenutzerKonto;
      clubRolle?: ClubRolle | null;
      effektiveTeamRolle?: TeamRolle | null;
    }): ApiFetchFn {
      return async (subPfad: string, init: RequestInit = {}): Promise<Response> => {
        const method = (init.method ?? 'GET').toUpperCase();
        const [rawPfad, queryStr] = subPfad.split('?');
        const query = new URLSearchParams(queryStr ?? '');
        const pfad = rawPfad === '/' ? '/' : rawPfad.replace(/\/+$/, '');
        const body: Record<string, unknown> =
          typeof init.body === 'string' && init.body.trim() ? JSON.parse(init.body) : {};

        // -------------------------------------------------------------------
        // 1. System-Scope
        // -------------------------------------------------------------------
        if (kontext.scope === 'system') {
          if (!kontext.user.istSysadmin) {
            return jsonResponse({ fehler: 'Nur Sysadmins erlaubt.', code: 'SYSADMIN_REQUIRED' }, 403);
          }

          if (method === 'GET' && (pfad === '/' || pfad === '/catalog-sources')) {
            return jsonResponse({ sources: quellen.map(zuQuelleDto) });
          }

          if (method === 'POST' && pfad === '/catalog-sources') {
            try {
              const label = typeof body.label === 'string' ? body.label.trim() : '';
              if (!label) {
                return jsonResponse({ fehler: 'Name ist erforderlich.', code: 'INVALID_LABEL' }, 400);
              }
              const url = pruefeHttpsUrlBrowser(String(body.url ?? ''));
              if (quellen.some((q) => q.url === url)) {
                return jsonResponse({ fehler: 'Diese Katalog-URL existiert bereits.', code: 'DUPLICATE_SOURCE' }, 409);
              }
              const ttl = Math.min(1440, Math.max(5, Number(body.cacheTtlMinutes) || 30));
              const neu: QuelleEintrag = {
                id: `src-preview-${idZaehler++}`,
                label,
                url,
                kind: 'custom',
                enabled: true,
                cacheTtlMinutes: ttl,
                etag: null,
                lastFetchedAt: null,
                lastError: null,
                templateCount: 0,
                createdAt: new Date().toISOString(),
                catalog: null,
              };
              quellen.push(neu);
              return jsonResponse({ source: zuQuelleDto(neu) }, 201);
            } catch (err) {
              return jsonResponse(
                { fehler: err instanceof Error ? err.message : 'Ungültige Quelle.' },
                400
              );
            }
          }

          if (method === 'POST' && pfad === '/catalog-sources/sync-all') {
            const results = quellen
              .filter((q) => q.enabled)
              .map((q) => {
                q.lastFetchedAt = new Date().toISOString();
                q.lastError = null;
                if (q.kind === 'official') {
                  q.catalog = katalog;
                  q.etag = '"starter-v1"';
                  return { sourceId: q.id, ok: true, notModified: true };
                }
                q.catalog = q.catalog ?? { schemaVersion: 1, templates: [] };
                return { sourceId: q.id, ok: true, notModified: false };
              });
            return jsonResponse({ results, sources: quellen.map(zuQuelleDto) });
          }

          const syncMatch = pfad.match(/^\/catalog-sources\/([^/]+)\/sync$/);
          if (method === 'POST' && syncMatch) {
            const id = decodeURIComponent(syncMatch[1]);
            const q = quellen.find((s) => s.id === id);
            if (!q) return jsonResponse({ fehler: 'Quelle nicht gefunden.' }, 404);
            const hatteEtag = Boolean(q.etag);
            q.lastFetchedAt = new Date().toISOString();
            q.lastError = null;
            if (q.kind === 'official') {
              q.catalog = katalog;
              q.etag = '"starter-v1"';
            } else {
              q.catalog = q.catalog ?? { schemaVersion: 1, templates: [] };
              q.etag = '"custom-v1"';
            }
            return jsonResponse({ source: zuQuelleDto(q), notModified: hatteEtag });
          }

          const srcMatch = pfad.match(/^\/catalog-sources\/([^/]+)$/);
          if (srcMatch) {
            const id = decodeURIComponent(srcMatch[1]);
            const idx = quellen.findIndex((s) => s.id === id);
            if (idx === -1) return jsonResponse({ fehler: 'Quelle nicht gefunden.' }, 404);

            if (method === 'PATCH') {
              try {
                const q = quellen[idx];
                if (typeof body.label === 'string' && body.label.trim()) q.label = body.label.trim();
                if (typeof body.url === 'string' && body.url.trim()) {
                  q.url = pruefeHttpsUrlBrowser(body.url);
                }
                if (body.enabled !== undefined) q.enabled = Boolean(body.enabled);
                if (body.cacheTtlMinutes !== undefined) {
                  q.cacheTtlMinutes = Math.min(1440, Math.max(5, Number(body.cacheTtlMinutes) || 30));
                }
                return jsonResponse({ source: zuQuelleDto(q) });
              } catch (err) {
                return jsonResponse(
                  { fehler: err instanceof Error ? err.message : 'Ungültige Eingabe.' },
                  400
                );
              }
            }

            if (method === 'DELETE') {
              if (quellen[idx].kind === 'official') {
                return jsonResponse(
                  { fehler: 'Der offizielle Standard-Katalog kann nicht gelöscht werden.' },
                  400
                );
              }
              quellen.splice(idx, 1);
              return jsonResponse({ deleted: true });
            }
          }

          if (method === 'GET' && pfad === '/catalog-templates') {
            return jsonResponse({
              templates: sammleKatalogTemplates(),
              sources: quellen.filter((q) => q.enabled).map(zuQuelleDto),
            });
          }

          return jsonResponse({ fehler: 'System-Route nicht gefunden.' }, 404);
        }

        // -------------------------------------------------------------------
        // 2. Cross-Plugin Export-API (ebenenübergreifend: user + club + team)
        // -------------------------------------------------------------------
        const istExportSichtbar = (t: TeamTemplateDto): boolean => {
          if (t.scopeType === 'user') {
            return t.ownerUserUuid === kontext.user.uuid;
          }
          if (t.scopeType === 'club') {
            return Boolean(kontext.club && t.clubId === kontext.club.id && t.published);
          }
          return Boolean(
            kontext.club &&
              kontext.team &&
              t.clubId === kontext.club.id &&
              t.teamId === kontext.team.id &&
              t.published
          );
        };

        if (pfad === '/export/templates' || pfad.startsWith('/export/')) {
          if (method === 'GET' && pfad === '/export/templates') {
            const rawModul = query.get('module')?.trim().toLowerCase() ?? '';
            if (rawModul && !istGueltigeModulId(rawModul)) {
              return jsonResponse({ fehler: `Ungültige Modul-ID "${rawModul}".` }, 400);
            }
            const treffer = templates
              .filter((t) => {
                if (!istExportSichtbar(t)) return false;
                if (rawModul && !t.targetModules.includes(rawModul)) return false;
                return true;
              })
              .map((t) => ({
                id: t.id,
                scopeType: t.scopeType,
                name: t.name,
                description: t.description,
                category: t.category,
                domain: t.domain,
                targetModules: [...t.targetModules],
                fields: extrahiereTemplateFelder(t.templateJson),
                pageCount: Math.max(1, t.templateJson.schemas.length),
                updatedAt: t.updatedAt,
              }));

            return jsonResponse({
              module: rawModul || null,
              includedScopes: [
                'user',
                ...(kontext.club ? ['club'] : []),
                ...(kontext.club && kontext.team ? ['team'] : []),
              ],
              templates: treffer,
            });
          }

          const exportRenderMatch = pfad.match(/^\/export\/templates\/([^/]+)\/render$/);
          if (method === 'POST' && exportRenderMatch) {
            const id = decodeURIComponent(exportRenderMatch[1]);
            const tpl = templates.find((t) => t.id === id && istExportSichtbar(t));
            if (!tpl) {
              return jsonResponse(
                { fehler: 'Export-Template nicht gefunden oder nicht freigegeben.' },
                404
              );
            }
            try {
              const rawInputs = Array.isArray(body.inputs) ? body.inputs : null;
              const inputs =
                rawInputs && rawInputs.length > 0
                  ? rawInputs.map((e) =>
                      fuelleInputDatensatzMitDefaults(
                        tpl.templateJson,
                        e as Record<string, unknown>
                      )
                    )
                  : erstelleVorschauInputs(tpl.templateJson, tpl.sampleData);

              const pdfBytes = await generate({
                template: tpl.templateJson,
                inputs,
                plugins: PDFME_SCHEMA_PLUGINS,
              });
              const fileName = baueSicherenPdfDateinamen(
                typeof body.fileName === 'string' && body.fileName.trim()
                  ? body.fileName
                  : tpl.name
              );
              return jsonResponse({
                templateId: tpl.id,
                templateName: tpl.name,
                scopeType: tpl.scopeType,
                fileName,
                mimeType: 'application/pdf',
                byteLength: pdfBytes.byteLength,
                pageCount: Math.max(1, tpl.templateJson.schemas.length) * inputs.length,
                pdfBase64: uint8ArrayZuBase64(pdfBytes),
                generatedAt: new Date().toISOString(),
              });
            } catch (err) {
              return jsonResponse(
                { fehler: err instanceof Error ? err.message : 'PDF-Export fehlgeschlagen.' },
                400
              );
            }
          }

          if (method === 'POST' && pfad === '/export/handoffs') {
            const templateId = typeof body.templateId === 'string' ? body.templateId.trim() : '';
            const sourceModule =
              typeof body.sourceModule === 'string' ? body.sourceModule.trim().toLowerCase() : '';
            if (!templateId || !istGueltigeModulId(sourceModule)) {
              return jsonResponse(
                { fehler: 'templateId und gültige sourceModule-ID erforderlich.' },
                400
              );
            }
            const tpl = templates.find((t) => t.id === templateId && istExportSichtbar(t));
            if (!tpl) {
              return jsonResponse(
                { fehler: 'Export-Template nicht gefunden oder nicht freigegeben.' },
                404
              );
            }
            const rawInputs = Array.isArray(body.inputs) ? body.inputs : [];
            const inputs =
              rawInputs.length > 0
                ? rawInputs.map((e) =>
                    fuelleInputDatensatzMitDefaults(
                      tpl.templateJson,
                      e as Record<string, unknown>
                    )
                  )
                : erstelleVorschauInputs(tpl.templateJson, tpl.sampleData);

            const id = `hof-${erzeugeUuidV4Like()}`;
            const now = new Date();
            const expiresAt = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
            const eintrag: HandoffEintrag = {
              id,
              userUuid: kontext.user.uuid,
              templateId: tpl.id,
              sourceModule,
              fileName:
                typeof body.fileName === 'string' && body.fileName.trim()
                  ? body.fileName.trim()
                  : null,
              inputs,
              expiresAt,
              createdAt: now.toISOString(),
            };
            handoffs.unshift(eintrag);
            return jsonResponse(
              {
                handoffId: id,
                templateId: tpl.id,
                templateName: tpl.name,
                scopeType: tpl.scopeType,
                sourceModule,
                fileName: eintrag.fileName,
                expiresAt,
                openQuery: `?handoff=${encodeURIComponent(id)}`,
              },
              201
            );
          }

          const handoffGetMatch = pfad.match(/^\/export\/handoffs\/([^/]+)$/);
          if (method === 'GET' && handoffGetMatch) {
            const handoffId = decodeURIComponent(handoffGetMatch[1]);
            const eintrag = handoffs.find(
              (h) =>
                h.id === handoffId &&
                h.userUuid === kontext.user.uuid &&
                new Date(h.expiresAt).getTime() > Date.now()
            );
            if (!eintrag) {
              return jsonResponse(
                { fehler: 'Export-Übergabe nicht gefunden oder abgelaufen.' },
                404
              );
            }
            const tpl = templates.find((t) => t.id === eintrag.templateId && istExportSichtbar(t));
            if (!tpl) {
              return jsonResponse(
                { fehler: 'Zugehörige Vorlage ist nicht mehr verfügbar.' },
                404
              );
            }
            return jsonResponse({
              handoff: structuredClone(eintrag),
              template: structuredClone(tpl),
            });
          }

          return jsonResponse({ fehler: 'Export-Route nicht gefunden.' }, 404);
        }

        // -------------------------------------------------------------------
        // 3. Standard-CRUD: User-Scope, Club-Scope oder Team-Scope
        // -------------------------------------------------------------------
        const istUserScope = kontext.scope === 'user';
        const expliziteTeamId = istUserScope
          ? ''
          : query.get('teamId')?.trim() || kontext.team?.id || '';
        const istEchterClubScope = kontext.scope === 'club' && !expliziteTeamId;
        const aktiverScopeTyp: TemplateScopeTypDto = istUserScope
          ? 'user'
          : istEchterClubScope
            ? 'club'
            : 'team';

        const teamRolle = kontext.effektiveTeamRolle ?? 'TEAM_ADMIN';
        const clubRolle = kontext.clubRolle ?? 'CLUB_MEMBER';
        const darfVerwalten = istUserScope
          ? true
          : istEchterClubScope
            ? clubRolle === 'CLUB_ADMIN' || Boolean(kontext.user.istSysadmin)
            : teamRolle === 'TEAM_ADMIN' ||
              clubRolle === 'CLUB_ADMIN' ||
              Boolean(kontext.user.istSysadmin);
        const nurFreigegebene = !istUserScope && !darfVerwalten;
        const isReadOnly = istUserScope
          ? false
          : istEchterClubScope
            ? !darfVerwalten
            : kontext.team?.status === 'ARCHIVED' || !darfVerwalten;

        const passtZumScope = (t: TeamTemplateDto) => {
          if (aktiverScopeTyp === 'user') {
            return t.scopeType === 'user' && t.ownerUserUuid === kontext.user.uuid;
          }
          if (aktiverScopeTyp === 'club') {
            if (t.scopeType !== 'club' || t.clubId !== kontext.club?.id) return false;
            return nurFreigegebene ? t.published : true;
          }
          if (
            t.scopeType !== 'team' ||
            t.clubId !== kontext.club?.id ||
            t.teamId !== expliziteTeamId
          ) {
            return false;
          }
          return nurFreigegebene ? t.published : true;
        };

        const sperrePruefen = () => {
          if (!darfVerwalten) {
            return jsonResponse(
              {
                fehler: istEchterClubScope
                  ? 'Nur Vereinsadministratoren dürfen Vereins-PDF-Templates bearbeiten.'
                  : 'Nur Team- oder Vereinsadministratoren dürfen Team-PDF-Templates bearbeiten.',
              },
              403
            );
          }
          if (aktiverScopeTyp === 'team' && kontext.team?.status === 'ARCHIVED') {
            return jsonResponse(
              { fehler: 'Archiviertes Team: Änderungen an PDF-Templates sind gesperrt.' },
              409
            );
          }
          return null;
        };

        if (method === 'GET' && pfad === '/catalog-templates') {
          if (!darfVerwalten) {
            return jsonResponse({ fehler: 'Keine Berechtigung für den Katalog-Browser.' }, 403);
          }
          return jsonResponse({
            templates: sammleKatalogTemplates(),
            sources: quellen.filter((q) => q.enabled).map(zuQuelleDto),
          });
        }

        if (method === 'GET' && (pfad === '/' || pfad === '/templates')) {
          const gefiltert = templates.filter(passtZumScope).map((t) => structuredClone(t));
          return jsonResponse({
            templates: gefiltert,
            isReadOnly,
            canDesign: darfVerwalten && !isReadOnly,
            scopeType: aktiverScopeTyp,
          });
        }

        const renderMatch = pfad.match(/^\/templates\/([^/]+)\/render$/);
        if (method === 'POST' && renderMatch) {
          const id = decodeURIComponent(renderMatch[1]);
          const tpl = templates.find((t) => t.id === id && passtZumScope(t));
          if (!tpl) return jsonResponse({ fehler: 'Template nicht gefunden.' }, 404);

          try {
            const rawInputs = Array.isArray(body.inputs) ? body.inputs : null;
            if (rawInputs && rawInputs.length > 50) {
              return jsonResponse(
                { fehler: 'Maximal 50 Datensätze pro Render-Vorgang zulässig.', code: 'TOO_MANY_INPUTS' },
                400
              );
            }
            const inputs =
              rawInputs && rawInputs.length > 0
                ? rawInputs.map((e) =>
                    fuelleInputDatensatzMitDefaults(
                      tpl.templateJson,
                      e as Record<string, unknown>
                    )
                  )
                : erstelleVorschauInputs(tpl.templateJson, tpl.sampleData);

            const pdfBytes = await generate({
              template: tpl.templateJson,
              inputs,
              plugins: PDFME_SCHEMA_PLUGINS,
            });
            const fileName = baueSicherenPdfDateinamen(
              typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName : tpl.name
            );
            return jsonResponse({
              templateId: tpl.id,
              templateName: tpl.name,
              fileName,
              mimeType: 'application/pdf',
              byteLength: pdfBytes.byteLength,
              pageCount: inputs.length,
              pdfBase64: uint8ArrayZuBase64(pdfBytes),
              generatedAt: new Date().toISOString(),
            });
          } catch (err) {
            return jsonResponse(
              { fehler: err instanceof Error ? err.message : 'PDF-Rendering fehlgeschlagen.' },
              400
            );
          }
        }

        if (method === 'POST' && pfad === '/templates') {
          const sperre = sperrePruefen();
          if (sperre) return sperre;
          try {
            const name = typeof body.name === 'string' ? body.name.trim() : '';
            if (!name) return jsonResponse({ fehler: 'Vorlagenname ist erforderlich.' }, 400);
            const validated = validierePdfmeTemplateJson(body.templateJson);
            const targetModules = bereinigeTargetModules(body.targetModules);
            const kat = GUELTIGE_KATALOG_KATEGORIEN.includes(body.category as KatalogKategorie)
              ? (body.category as KatalogKategorie)
              : 'general';
            const ts = new Date().toISOString();
            const neu: TeamTemplateDto = {
              id: `tpl-preview-${idZaehler++}`,
              scopeType: aktiverScopeTyp,
              ownerUserUuid: aktiverScopeTyp === 'user' ? kontext.user.uuid : null,
              clubId: aktiverScopeTyp === 'user' ? null : kontext.club?.id ?? null,
              teamId: aktiverScopeTyp === 'team' ? expliziteTeamId : null,
              published:
                aktiverScopeTyp === 'user'
                  ? body.published !== undefined
                    ? Boolean(body.published)
                    : true
                  : Boolean(body.published),
              targetModules,
              name,
              description: typeof body.description === 'string' ? body.description.trim() : '',
              category: kat,
              domain: typeof body.domain === 'string' ? body.domain : 'core',
              templateJson: structuredClone(validated),
              sampleData: Array.isArray(body.sampleData)
                ? (structuredClone(body.sampleData) as Record<string, string>[])
                : [],
              basePdfStorageKey: null,
              catalogSourceId: null,
              catalogTemplateId: null,
              catalogVersion: null,
              catalogLatestVersion: null,
              updateVerfuegbar: false,
              createdBy: kontext.user.uuid,
              updatedBy: kontext.user.uuid,
              createdAt: ts,
              updatedAt: ts,
            };
            templates.unshift(neu);
            return jsonResponse({ template: structuredClone(neu) }, 201);
          } catch (err) {
            return jsonResponse(
              { fehler: err instanceof Error ? err.message : 'Ungültiges Template.' },
              400
            );
          }
        }

        if (method === 'POST' && pfad === '/templates/import-catalog') {
          const sperre = sperrePruefen();
          if (sperre) return sperre;

          const sourceId = String(body.sourceId ?? '');
          const catalogTemplateId = String(body.catalogTemplateId ?? '');
          const eintrag = sammleKatalogTemplates().find(
            (t) => t.sourceId === sourceId && t.id === catalogTemplateId
          );
          const asset = STARTER_ASSETS[catalogTemplateId];
          if (!eintrag || !asset) {
            return jsonResponse({ fehler: 'Katalog-Vorlage nicht gefunden.' }, 404);
          }
          const ts = new Date().toISOString();
          const neu: TeamTemplateDto = {
            id: `tpl-preview-${idZaehler++}`,
            scopeType: aktiverScopeTyp,
            ownerUserUuid: aktiverScopeTyp === 'user' ? kontext.user.uuid : null,
            clubId: aktiverScopeTyp === 'user' ? null : kontext.club?.id ?? null,
            teamId: aktiverScopeTyp === 'team' ? expliziteTeamId : null,
            published: aktiverScopeTyp === 'user' ? true : Boolean(body.published),
            targetModules:
              body.targetModules !== undefined
                ? bereinigeTargetModules(body.targetModules)
                : [...(eintrag.targetModules ?? [])],
            name:
              typeof body.name === 'string' && body.name.trim()
                ? body.name.trim()
                : eintrag.name,
            description: eintrag.descriptionDe,
            category: eintrag.category,
            domain: eintrag.domain,
            templateJson: structuredClone(asset.template),
            sampleData: structuredClone(asset.sampleData),
            basePdfStorageKey: null,
            catalogSourceId: sourceId,
            catalogTemplateId: eintrag.id,
            catalogVersion: eintrag.version,
            catalogLatestVersion: eintrag.version,
            updateVerfuegbar: false,
            createdBy: kontext.user.uuid,
            updatedBy: kontext.user.uuid,
            createdAt: ts,
            updatedAt: ts,
          };
          templates.unshift(neu);
          return jsonResponse({ template: structuredClone(neu) }, 201);
        }

        const tplMatch = pfad.match(/^\/templates\/([^/]+)$/);
        if (tplMatch) {
          const id = decodeURIComponent(tplMatch[1]);
          const idx = templates.findIndex((t) => t.id === id && passtZumScope(t));
          if (idx === -1) return jsonResponse({ fehler: 'Template nicht gefunden.' }, 404);

          if (method === 'GET') {
            return jsonResponse({ template: structuredClone(templates[idx]), isReadOnly });
          }

          if (method === 'PATCH' || method === 'PUT') {
            const sperre = sperrePruefen();
            if (sperre) return sperre;
            try {
              const t = templates[idx];
              if (typeof body.name === 'string' && body.name.trim()) t.name = body.name.trim();
              if (typeof body.description === 'string') t.description = body.description.trim();
              if (
                typeof body.category === 'string' &&
                GUELTIGE_KATALOG_KATEGORIEN.includes(body.category as KatalogKategorie)
              ) {
                t.category = body.category as KatalogKategorie;
              }
              if (body.templateJson !== undefined) {
                t.templateJson = structuredClone(validierePdfmeTemplateJson(body.templateJson));
              }
              if (Array.isArray(body.sampleData)) {
                t.sampleData = structuredClone(body.sampleData) as Record<string, string>[];
              }
              if (body.published !== undefined) {
                t.published = Boolean(body.published);
              }
              if (body.targetModules !== undefined) {
                t.targetModules = bereinigeTargetModules(body.targetModules);
              }
              t.updatedBy = kontext.user.uuid;
              t.updatedAt = new Date().toISOString();
              return jsonResponse({ template: structuredClone(t) });
            } catch (err) {
              return jsonResponse(
                { fehler: err instanceof Error ? err.message : 'Ungültiges Template.' },
                400
              );
            }
          }

          if (method === 'DELETE') {
            const sperre = sperrePruefen();
            if (sperre) return sperre;
            templates.splice(idx, 1);
            return jsonResponse({ deleted: true });
          }
        }

        return jsonResponse({ fehler: 'Route nicht gefunden.' }, 404);
      };
    },
  };
}
