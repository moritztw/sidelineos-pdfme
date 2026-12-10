import type {
  PluginBackendAnfrage,
  PluginBackendAntwort,
  PluginBackendKontext,
  PluginManifest,
  SidelineBackendPlugin,
} from '@sidelineos/plugin-sdk';
import sql001 from '../migrations/001_pdfme_schema.sql';
import sql002 from '../migrations/002_user_scope_and_visibility.sql';
import sql003 from '../migrations/003_club_scope_and_module_export.sql';
import manifest from '../plugin.json';
import {
  PdfmeBackendFehler,
  aktualisiereKatalogQuelle,
  erstelleKatalogQuelle,
  holeKatalogTemplatesMitTtl,
  listeKatalogQuellen,
  loescheKatalogQuelle,
  synchronisiereAlleAktivenQuellen,
  synchronisiereKatalogQuelle,
  type PdfmeServerDeps,
} from './server/catalogSync.ts';
import {
  aktualisiereTemplate,
  erstelleExportHandoff,
  erstelleTemplate,
  findeExportTemplateFuerKontext,
  holeExportHandoff,
  holeTemplate,
  importiereKatalogTemplate,
  listeExportTemplatesFuerKontext,
  listeTemplates,
  loescheTemplate,
  type ExportKontextFilter,
  type TemplateScopeZiel,
} from './server/templateRepo.ts';
import {
  rendereTeamTemplatePdf,
  validiereUndNormalisiereRenderInputs,
} from './server/pdfRenderer.ts';
import { UnsichereUrlFehler } from './server/urlGuard.ts';

const MAX_BASE_PDF_BYTES = 10 * 1024 * 1024; // 10 MiB
const MAX_FONT_BYTES = 2 * 1024 * 1024; // 2 MiB
const ERLAUBTE_ASSET_MIME = new Map<string, { ext: string; maxBytes: number }>([
  ['application/pdf', { ext: 'pdf', maxBytes: MAX_BASE_PDF_BYTES }],
  ['font/ttf', { ext: 'ttf', maxBytes: MAX_FONT_BYTES }],
  ['font/otf', { ext: 'otf', maxBytes: MAX_FONT_BYTES }],
  ['font/woff2', { ext: 'woff2', maxBytes: MAX_FONT_BYTES }],
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function fehlerAntwort(err: unknown): PluginBackendAntwort {
  if (err instanceof PdfmeBackendFehler) {
    return { status: err.status, body: { fehler: err.message, code: err.code } };
  }
  if (err instanceof UnsichereUrlFehler) {
    return { status: err.status, body: { fehler: err.message, code: err.code } };
  }
  return {
    status: 500,
    body: {
      fehler: err instanceof Error ? err.message : 'Interner Fehler im PDFme-Plugin.',
      code: 'INTERNAL_ERROR',
    },
  };
}

function hatClubAdminZugriff(ctx: PluginBackendKontext): boolean {
  return ctx.clubRolle === 'CLUB_ADMIN' || Boolean(ctx.user?.istSysadmin);
}

function hatTeamAdminZugriff(ctx: PluginBackendKontext): boolean {
  return (
    ctx.effektiveTeamRolle === 'TEAM_ADMIN' ||
    ctx.clubRolle === 'CLUB_ADMIN' ||
    Boolean(ctx.user?.istSysadmin)
  );
}

function hatTeamNutzungsZugriff(ctx: PluginBackendKontext): boolean {
  return (
    hatTeamAdminZugriff(ctx) ||
    ctx.effektiveTeamRolle === 'STAFF' ||
    ctx.effektiveTeamRolle === 'MEMBER'
  );
}

function hatClubNutzungsZugriff(ctx: PluginBackendKontext): boolean {
  return (
    hatClubAdminZugriff(ctx) ||
    ctx.clubRolle === 'CLUB_MEMBER' ||
    hatTeamNutzungsZugriff(ctx)
  );
}

const TEAM_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;
const HANDOFF_ID_REGEX = /^hof-[a-f0-9-]{36}$/;

function loeseExpliziteTeamIdAuf(
  req: PluginBackendAnfrage,
  ctx: PluginBackendKontext,
  body: Record<string, unknown>
): string | null {
  if (ctx.team?.id) {
    return ctx.team.id;
  }
  const kandidat =
    typeof req.query.teamId === 'string'
      ? req.query.teamId.trim()
      : typeof body.teamId === 'string'
        ? body.teamId.trim()
        : '';
  if (!kandidat || !TEAM_ID_REGEX.test(kandidat)) {
    return null;
  }
  return kandidat;
}

function istArchiviertReadOnly(ctx: PluginBackendKontext): boolean {
  return Boolean(ctx.isReadOnly || ctx.team?.status === 'ARCHIVED');
}

function pruefeSchreibzugriff(
  ctx: PluginBackendKontext,
  scopeType: TemplateScopeZiel['scopeType']
): PluginBackendAntwort | null {
  if (scopeType === 'team' && istArchiviertReadOnly(ctx)) {
    return {
      status: 409,
      body: {
        fehler: 'Archiviertes Team: Änderungen an PDF-Templates sind gesperrt.',
        code: 'TEAM_ARCHIVED_READ_ONLY',
      },
    };
  }
  return null;
}

/**
 * Erstellt den vertrauenswürdigen ebenenübergreifenden Export-Kontext ausschließlich aus
 * vom SidelineOS-Core-Gateway verifizierten Identitäten (`ctx.user`, `ctx.club`, `ctx.team`).
 */
function baueVerifiziertenExportKontext(
  ctx: PluginBackendKontext,
  moduleId?: string | null
): ExportKontextFilter {
  const clubId = ctx.club && hatClubNutzungsZugriff(ctx) ? ctx.club.id : null;
  const teamId = clubId && ctx.team && hatTeamNutzungsZugriff(ctx) ? ctx.team.id : null;
  return {
    userUuid: ctx.user.uuid,
    clubId,
    teamId,
    moduleId: moduleId ?? null,
  };
}

/**
 * Erstellt das SidelineOS-PDFme Backend-Plugin (SDK v2.0, Multi-Scope user/club/team + Cross-Plugin Export-API).
 * Optionale `deps` ermöglichen deterministische Tests ohne echtes Netzwerk.
 */
export function erstellePdfmeBackendPlugin(deps: PdfmeServerDeps = {}): SidelineBackendPlugin {
  const handleRequest = async (
    req: PluginBackendAnfrage,
    ctx: PluginBackendKontext
  ): Promise<PluginBackendAntwort> => {
    try {
      const method = req.method.toUpperCase();
      const pfad = req.path === '/' ? '/' : req.path.replace(/\/+$/, '');
      const body = asRecord(req.body);

      // =====================================================================
      // 1. SYSTEM-SCOPE (/admin/system/pdfme-catalog — exklusiv Sysadmin)
      // =====================================================================
      if (req.scope === 'system') {
        if (!ctx.user?.istSysadmin) {
          return {
            status: 403,
            body: {
              fehler: 'Nur Systemadministratoren dürfen Katalog-Quellen verwalten.',
              code: 'SYSADMIN_REQUIRED',
            },
          };
        }

        if (method === 'GET' && (pfad === '/' || pfad === '/catalog-sources')) {
          const sources = await listeKatalogQuellen(ctx.db, deps);
          return { status: 200, body: { sources } };
        }

        if (method === 'POST' && pfad === '/catalog-sources') {
          const source = await erstelleKatalogQuelle(
            ctx.db,
            {
              label: body.label,
              url: body.url,
              cacheTtlMinutes: body.cacheTtlMinutes,
            },
            deps
          );
          return { status: 201, body: { source } };
        }

        if (method === 'POST' && pfad === '/catalog-sources/sync-all') {
          const ergebnis = await synchronisiereAlleAktivenQuellen(ctx.db, deps);
          const sources = await listeKatalogQuellen(ctx.db, deps);
          return { status: 200, body: { ...ergebnis, sources } };
        }

        const syncMatch = pfad.match(/^\/catalog-sources\/([^/]+)\/sync$/);
        if (method === 'POST' && syncMatch) {
          const sourceId = decodeURIComponent(syncMatch[1]);
          const ergebnis = await synchronisiereKatalogQuelle(ctx.db, sourceId, deps);
          return { status: 200, body: ergebnis };
        }

        const sourceMatch = pfad.match(/^\/catalog-sources\/([^/]+)$/);
        if (sourceMatch) {
          const sourceId = decodeURIComponent(sourceMatch[1]);
          if (method === 'PATCH') {
            const source = await aktualisiereKatalogQuelle(
              ctx.db,
              sourceId,
              {
                label: body.label,
                url: body.url,
                enabled: body.enabled,
                cacheTtlMinutes: body.cacheTtlMinutes,
              },
              deps
            );
            return { status: 200, body: { source } };
          }
          if (method === 'DELETE') {
            const geloescht = await loescheKatalogQuelle(ctx.db, sourceId, deps);
            if (!geloescht) {
              return { status: 404, body: { fehler: 'Katalog-Quelle nicht gefunden.', code: 'SOURCE_NOT_FOUND' } };
            }
            return { status: 200, body: { deleted: true } };
          }
        }

        if (method === 'GET' && pfad === '/catalog-templates') {
          const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
          const ergebnis = await holeKatalogTemplatesMitTtl(ctx.db, deps, { forceRefresh });
          return { status: 200, body: ergebnis };
        }

        return { status: 404, body: { fehler: 'System-Route nicht gefunden.', code: 'NOT_FOUND' } };
      }

      // =====================================================================
      // 2. CROSS-PLUGIN EXPORT-API (ebenenübergreifend: user + club + team)
      //    Erreichbar unter /me/export/*, /clubs/:clubId/export/*, /teams/:teamId/export/*
      // =====================================================================
      if (pfad === '/export/templates' || pfad.startsWith('/export/')) {
        if (!ctx.user?.uuid) {
          return {
            status: 401,
            body: {
              fehler: 'Für die PDF-Export-API ist eine gültige Anmeldung erforderlich.',
              code: 'AUTH_REQUIRED',
            },
          };
        }

        // 2a) GET /export/templates?module=<pluginId>
        if (method === 'GET' && pfad === '/export/templates') {
          const rawModul = typeof req.query.module === 'string' ? req.query.module.trim() : '';
          const exportKontext = baueVerifiziertenExportKontext(ctx, rawModul || null);
          const templates = await listeExportTemplatesFuerKontext(ctx.db, exportKontext);
          return {
            status: 200,
            body: {
              module: rawModul ? rawModul.toLowerCase() : null,
              includedScopes: [
                'user',
                ...(exportKontext.clubId ? ['club'] : []),
                ...(exportKontext.teamId ? ['team'] : []),
              ],
              templates,
            },
          };
        }

        // 2b) POST /export/templates/:id/render (Direkt-PDF-Export über alle sichtbaren Ebenen)
        const exportRenderMatch = pfad.match(/^\/export\/templates\/([^/]+)\/render$/);
        if (method === 'POST' && exportRenderMatch) {
          const templateId = decodeURIComponent(exportRenderMatch[1]);
          const exportKontext = baueVerifiziertenExportKontext(ctx);
          const vorhanden = await findeExportTemplateFuerKontext(ctx.db, exportKontext, templateId);
          if (!vorhanden) {
            return {
              status: 404,
              body: { fehler: 'Export-Template nicht gefunden oder nicht freigegeben.', code: 'TEMPLATE_NOT_FOUND' },
            };
          }

          const inputs = validiereUndNormalisiereRenderInputs(
            body.inputs,
            vorhanden.templateJson,
            vorhanden.sampleData
          );
          const praefix = ctx.team?.slug ?? ctx.club?.slug ?? ctx.user.benutzername ?? 'export';
          const fileNameHint =
            typeof body.fileName === 'string' && body.fileName.trim()
              ? body.fileName.trim()
              : `${praefix}-${vorhanden.name}`;
          const gerendert = await rendereTeamTemplatePdf({
            template: vorhanden.templateJson,
            inputs,
            fileNameHint,
            now: deps.now,
          });

          return {
            status: 200,
            body: {
              templateId: vorhanden.id,
              templateName: vorhanden.name,
              scopeType: vorhanden.scopeType,
              ...gerendert,
            },
          };
        }

        // 2c) POST /export/handoffs (Option C: Vorgefüllter Export-Auftrag zur Nachbearbeitung)
        if (method === 'POST' && pfad === '/export/handoffs') {
          const templateId = typeof body.templateId === 'string' ? body.templateId.trim() : '';
          const sourceModule = typeof body.sourceModule === 'string' ? body.sourceModule.trim() : '';
          if (!templateId || !sourceModule) {
            return {
              status: 400,
              body: {
                fehler: 'templateId und sourceModule sind für einen Export-Handoff erforderlich.',
                code: 'INVALID_HANDOFF_PARAMS',
              },
            };
          }

          const exportKontext = baueVerifiziertenExportKontext(ctx);
          const vorhanden = await findeExportTemplateFuerKontext(ctx.db, exportKontext, templateId);
          if (!vorhanden) {
            return {
              status: 404,
              body: { fehler: 'Export-Template nicht gefunden oder nicht freigegeben.', code: 'TEMPLATE_NOT_FOUND' },
            };
          }

          const inputs = validiereUndNormalisiereRenderInputs(
            body.inputs,
            vorhanden.templateJson,
            vorhanden.sampleData
          );
          const fileName =
            typeof body.fileName === 'string' && body.fileName.trim()
              ? body.fileName.trim()
              : null;

          const handoff = await erstelleExportHandoff(ctx.db, {
            userUuid: ctx.user.uuid,
            templateId: vorhanden.id,
            sourceModule,
            fileName,
            inputs,
            now: deps.now,
          });

          return {
            status: 201,
            body: {
              handoffId: handoff.id,
              templateId: vorhanden.id,
              templateName: vorhanden.name,
              scopeType: vorhanden.scopeType,
              sourceModule: handoff.sourceModule,
              fileName: handoff.fileName,
              expiresAt: handoff.expiresAt,
              openQuery: `?handoff=${encodeURIComponent(handoff.id)}`,
            },
          };
        }

        // 2d) GET /export/handoffs/:handoffId (Handoff laden — strikt nutzergebunden & TTL-geprüft)
        const handoffGetMatch = pfad.match(/^\/export\/handoffs\/([^/]+)$/);
        if (method === 'GET' && handoffGetMatch) {
          const handoffId = decodeURIComponent(handoffGetMatch[1]);
          if (!HANDOFF_ID_REGEX.test(handoffId)) {
            return {
              status: 404,
              body: { fehler: 'Export-Übergabe nicht gefunden oder abgelaufen.', code: 'HANDOFF_NOT_FOUND' },
            };
          }

          const handoff = await holeExportHandoff(ctx.db, {
            userUuid: ctx.user.uuid,
            handoffId,
            now: deps.now,
          });
          if (!handoff) {
            return {
              status: 404,
              body: { fehler: 'Export-Übergabe nicht gefunden oder abgelaufen.', code: 'HANDOFF_NOT_FOUND' },
            };
          }

          const exportKontext = baueVerifiziertenExportKontext(ctx);
          const template = await findeExportTemplateFuerKontext(
            ctx.db,
            exportKontext,
            handoff.templateId
          );
          if (!template) {
            return {
              status: 404,
              body: {
                fehler: 'Zugehörige Vorlage ist nicht mehr verfügbar oder wurde zurückgezogen.',
                code: 'TEMPLATE_NOT_FOUND',
              },
            };
          }

          return {
            status: 200,
            body: {
              handoff,
              template,
            },
          };
        }

        return { status: 404, body: { fehler: 'Export-Route nicht gefunden.', code: 'NOT_FOUND' } };
      }

      // =====================================================================
      // 3. STANDARD-CRUD: USER-SCOPE (/me/*), CLUB-SCOPE (/clubs/:id/*) ODER TEAM-SCOPE
      // =====================================================================
      const istUserScope = req.scope === 'user';

      if (istUserScope && !ctx.user?.uuid) {
        return {
          status: 401,
          body: {
            fehler: 'Für persönliche PDF-Templates ist eine gültige Anmeldung erforderlich.',
            code: 'AUTH_REQUIRED',
          },
        };
      }

      if (!istUserScope && !ctx.club) {
        return {
          status: 400,
          body: {
            fehler: 'Für die Verwaltung von PDF-Templates ist ein aktiver Vereins-Kontext erforderlich.',
            code: 'CLUB_CONTEXT_REQUIRED',
          },
        };
      }

      // Unterscheidung im Club-Scope:
      // - Mit expliziter teamId (z. B. Settings-Panel /admin/club/pdfme-templates) => Team-Scope
      // - Ohne teamId (echte Vereins-Ebene) => Club-Scope
      const expliziteTeamId = istUserScope ? null : loeseExpliziteTeamIdAuf(req, ctx, body);
      const istEchterClubScope = req.scope === 'club' && !expliziteTeamId;

      let ziel: TemplateScopeZiel;
      let dateiPraefix: string;
      let darfVerwalten: boolean;
      let isReadOnly: boolean;

      if (istUserScope) {
        ziel = { scopeType: 'user', ownerUserUuid: ctx.user.uuid };
        dateiPraefix = ctx.user.benutzername || 'mein-dokument';
        darfVerwalten = true;
        isReadOnly = false;
      } else if (istEchterClubScope) {
        if (!hatClubNutzungsZugriff(ctx)) {
          return {
            status: 403,
            body: {
              fehler: 'Keine Berechtigung für den Zugriff auf Vereins-PDF-Templates.',
              code: 'CLUB_ACCESS_REQUIRED',
            },
          };
        }
        ziel = { scopeType: 'club', clubId: ctx.club!.id };
        dateiPraefix = ctx.club!.slug || ctx.club!.id;
        darfVerwalten = hatClubAdminZugriff(ctx);
        isReadOnly = !darfVerwalten;
      } else {
        if (!hatTeamNutzungsZugriff(ctx)) {
          return {
            status: 403,
            body: {
              fehler: 'Keine Berechtigung für den Zugriff auf Team-PDF-Templates.',
              code: 'TEAM_ACCESS_REQUIRED',
            },
          };
        }
        if (!expliziteTeamId) {
          return {
            status: 400,
            body: {
              fehler: 'Für die Verwaltung von PDF-Templates ist ein aktiver Team-Kontext erforderlich.',
              code: 'TEAM_CONTEXT_REQUIRED',
            },
          };
        }
        ziel = { scopeType: 'team', clubId: ctx.club!.id, teamId: expliziteTeamId };
        dateiPraefix = ctx.team?.slug ?? expliziteTeamId;
        darfVerwalten = hatTeamAdminZugriff(ctx);
        isReadOnly = istArchiviertReadOnly(ctx) || !darfVerwalten;
      }

      const nurFreigegebene = !istUserScope && !darfVerwalten;
      const canDesign =
        darfVerwalten && (ziel.scopeType !== 'team' || !istArchiviertReadOnly(ctx));

      // Katalog-Vorlagen durchsuchen: im User-Scope für den Besitzer, im Club/Team-Scope nur für Admins
      if (method === 'GET' && pfad === '/catalog-templates') {
        if (!darfVerwalten) {
          return {
            status: 403,
            body: {
              fehler:
                ziel.scopeType === 'club'
                  ? 'Nur Vereinsadministratoren dürfen Katalog-Vorlagen für den Verein durchsuchen.'
                  : 'Nur Team- oder Vereinsadministratoren dürfen Katalog-Vorlagen durchsuchen.',
              code: ziel.scopeType === 'club' ? 'CLUB_ADMIN_REQUIRED' : 'TEAM_ADMIN_REQUIRED',
            },
          };
        }
        const ergebnis = await holeKatalogTemplatesMitTtl(ctx.db, deps);
        return { status: 200, body: ergebnis };
      }

      // Serverseitiger PDF-Render-Endpunkt im aktiven Scope
      const renderMatch = pfad.match(/^\/templates\/([^/]+)\/render$/);
      if (method === 'POST' && renderMatch) {
        const templateId = decodeURIComponent(renderMatch[1]);
        const vorhanden = await holeTemplate(ctx.db, ziel, templateId, { nurFreigegebene }, deps);
        if (!vorhanden) {
          return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
        }

        const inputs = validiereUndNormalisiereRenderInputs(
          body.inputs,
          vorhanden.templateJson,
          vorhanden.sampleData
        );
        const fileNameHint =
          typeof body.fileName === 'string' && body.fileName.trim()
            ? body.fileName.trim()
            : `${dateiPraefix}-${vorhanden.name}`;
        const gerendert = await rendereTeamTemplatePdf({
          template: vorhanden.templateJson,
          inputs,
          fileNameHint,
          now: deps.now,
        });

        return {
          status: 200,
          body: {
            templateId: vorhanden.id,
            templateName: vorhanden.name,
            ...gerendert,
          },
        };
      }

      // Templates auflisten (Mitglieder erhalten nur freigegebene Club-/Team-Templates)
      if (method === 'GET' && (pfad === '/' || pfad === '/templates')) {
        const templates = await listeTemplates(ctx.db, ziel, { nurFreigegebene }, deps);
        return {
          status: 200,
          body: {
            templates,
            isReadOnly,
            canDesign,
            scopeType: ziel.scopeType,
          },
        };
      }

      // Einzelnes Template lesen
      const getSingleMatch = method === 'GET' ? pfad.match(/^\/templates\/([^/]+)$/) : null;
      if (getSingleMatch) {
        const templateId = decodeURIComponent(getSingleMatch[1]);
        const template = await holeTemplate(ctx.db, ziel, templateId, { nurFreigegebene }, deps);
        if (!template) {
          return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
        }
        return {
          status: 200,
          body: {
            template,
            isReadOnly,
            canDesign,
            scopeType: ziel.scopeType,
          },
        };
      }

      // Ab hier Schreib-/Designer-Endpunkte
      if (!darfVerwalten) {
        return {
          status: 403,
          body: {
            fehler:
              ziel.scopeType === 'club'
                ? 'Nur Vereinsadministratoren dürfen Vereins-PDF-Templates bearbeiten.'
                : 'Nur Team- oder Vereinsadministratoren dürfen Team-PDF-Templates bearbeiten.',
            code: ziel.scopeType === 'club' ? 'CLUB_ADMIN_REQUIRED' : 'TEAM_ADMIN_REQUIRED',
          },
        };
      }

      // Neues Template erstellen (Team- & Club-Templates starten als Entwurf: published = false)
      if (method === 'POST' && pfad === '/templates') {
        const sperre = pruefeSchreibzugriff(ctx, ziel.scopeType);
        if (sperre) return sperre;

        const template = await erstelleTemplate(ctx.db, {
          ziel,
          userUuid: ctx.user.uuid,
          name: body.name,
          description: body.description,
          category: body.category,
          domain: body.domain,
          templateJson: body.templateJson,
          sampleData: body.sampleData,
          basePdfStorageKey: body.basePdfStorageKey,
          published: body.published,
          targetModules: body.targetModules,
        });
        return { status: 201, body: { template } };
      }

      // Copy-on-Import aus dem Katalog
      if (method === 'POST' && pfad === '/templates/import-catalog') {
        const sperre = pruefeSchreibzugriff(ctx, ziel.scopeType);
        if (sperre) return sperre;

        const sourceId = typeof body.sourceId === 'string' ? body.sourceId.trim() : '';
        const catalogTemplateId =
          typeof body.catalogTemplateId === 'string' ? body.catalogTemplateId.trim() : '';
        if (!sourceId || !catalogTemplateId) {
          return {
            status: 400,
            body: {
              fehler: 'sourceId und catalogTemplateId sind für den Katalog-Import erforderlich.',
              code: 'INVALID_IMPORT_PARAMS',
            },
          };
        }

        const template = await importiereKatalogTemplate(
          ctx.db,
          {
            ziel,
            userUuid: ctx.user.uuid,
            sourceId,
            catalogTemplateId,
            customName: body.name,
            published: body.published,
            targetModules: body.targetModules,
          },
          deps
        );
        return { status: 201, body: { template } };
      }

      // Presigned Storage-URL für Base-PDF oder Custom-Fonts (storage:user-rw / storage:club-rw / storage:team-rw)
      const presignMatch = pfad.match(/^\/templates\/([^/]+)\/storage-presign$/);
      if (method === 'POST' && presignMatch) {
        const templateId = decodeURIComponent(presignMatch[1]);
        const modus = body.mode === 'download' ? 'download' : 'upload';

        if (!ctx.storage) {
          return {
            status: 503,
            body: {
              fehler: 'Storage-Broker ist in diesem Scope nicht verfügbar.',
              code: 'STORAGE_UNAVAILABLE',
            },
          };
        }

        const vorhanden = await holeTemplate(ctx.db, ziel, templateId, {}, deps);
        if (!vorhanden) {
          return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
        }

        if (modus === 'download') {
          const objectPath =
            typeof body.objectPath === 'string' && body.objectPath.trim()
              ? body.objectPath.trim()
              : vorhanden.basePdfStorageKey;
          if (!objectPath || objectPath.includes('..') || objectPath.startsWith('/')) {
            return { status: 400, body: { fehler: 'Ungültiger Storage-Pfad.', code: 'INVALID_OBJECT_PATH' } };
          }
          const signed = await ctx.storage.getSignedDownloadUrl({ objectPath });
          return { status: 200, body: signed };
        }

        const sperre = pruefeSchreibzugriff(ctx, ziel.scopeType);
        if (sperre) return sperre;

        const contentType = typeof body.contentType === 'string' ? body.contentType.trim() : '';
        const regel = ERLAUBTE_ASSET_MIME.get(contentType);
        if (!regel) {
          return {
            status: 400,
            body: {
              fehler: 'Nur PDF (application/pdf) oder Schriftarten (ttf/otf/woff2) sind zulässig.',
              code: 'UNSUPPORTED_CONTENT_TYPE',
            },
          };
        }

        const fileSizeBytes = Number(body.fileSizeBytes ?? 0);
        if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > regel.maxBytes) {
          return {
            status: 400,
            body: {
              fehler: `Dateigröße überschreitet das Limit von ${Math.round(regel.maxBytes / (1024 * 1024))} MiB.`,
              code: 'FILE_TOO_LARGE',
            },
          };
        }

        const sichererName =
          typeof body.fileName === 'string'
            ? body.fileName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 48)
            : `asset.${regel.ext}`;
        const objectPath = `templates/${templateId}/${Date.now()}-${sichererName}`;
        const signed = await ctx.storage.getSignedUploadUrl({
          objectPath,
          contentType,
          fileSizeBytes,
        });
        return { status: 200, body: { ...signed, objectPath } };
      }

      // Einzelnes Template aktualisieren / löschen
      const tplMatch = pfad.match(/^\/templates\/([^/]+)$/);
      if (tplMatch) {
        const templateId = decodeURIComponent(tplMatch[1]);

        if (method === 'PUT' || method === 'PATCH') {
          const sperre = pruefeSchreibzugriff(ctx, ziel.scopeType);
          if (sperre) return sperre;

          const template = await aktualisiereTemplate(
            ctx.db,
            {
              ziel,
              templateId,
              userUuid: ctx.user.uuid,
              patch: {
                name: body.name,
                description: body.description,
                category: body.category,
                domain: body.domain,
                templateJson: body.templateJson,
                sampleData: body.sampleData,
                basePdfStorageKey: body.basePdfStorageKey,
                published: body.published,
                targetModules: body.targetModules,
              },
            },
            deps
          );
          if (!template) {
            return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
          }
          return { status: 200, body: { template } };
        }

        if (method === 'DELETE') {
          const sperre = pruefeSchreibzugriff(ctx, ziel.scopeType);
          if (sperre) return sperre;

          const geloescht = await loescheTemplate(ctx.db, ziel, templateId);
          if (!geloescht) {
            return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
          }
          return { status: 200, body: { deleted: true } };
        }
      }

      return { status: 404, body: { fehler: 'Route nicht gefunden.', code: 'NOT_FOUND' } };
    } catch (err) {
      return fehlerAntwort(err);
    }
  };

  return {
    manifest: manifest as PluginManifest,
    migrations: [
      {
        name: '001_pdfme_schema.sql',
        sql: sql001,
      },
      {
        name: '002_user_scope_and_visibility.sql',
        sql: sql002,
      },
      {
        name: '003_club_scope_and_module_export.sql',
        sql: sql003,
      },
    ],
    handleRequest,
  };
}

export const backendPlugin: SidelineBackendPlugin = erstellePdfmeBackendPlugin();
export default backendPlugin;
