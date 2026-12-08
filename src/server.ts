import {
  definiereBackendPlugin,
  type PluginBackendAnfrage,
  type PluginBackendAntwort,
  type PluginBackendKontext,
  type PluginManifest,
  type SidelineBackendPlugin,
} from '@sidelineos/plugin-sdk';
import sql001 from '../migrations/001_pdfme_schema.sql';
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
  aktualisiereTeamTemplate,
  erstelleTeamTemplate,
  holeTeamTemplate,
  importiereKatalogTemplateFuerTeam,
  listeTeamTemplates,
  loescheTeamTemplate,
} from './server/templateRepo.ts';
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

function hatTeamAdminZugriff(ctx: PluginBackendKontext): boolean {
  return ctx.effektiveTeamRolle === 'TEAM_ADMIN' || ctx.clubRolle === 'CLUB_ADMIN';
}

function istArchiviertReadOnly(ctx: PluginBackendKontext): boolean {
  return Boolean(ctx.isReadOnly || ctx.team?.status === 'ARCHIVED');
}

function pruefeTeamSchreibzugriff(ctx: PluginBackendKontext): PluginBackendAntwort | null {
  if (istArchiviertReadOnly(ctx)) {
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
 * Erstellt das SidelineOS-PDFme Backend-Plugin (SDK v2.0).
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
      // 2. TEAM-/CLUB-SCOPE (/admin/club/pdfme-templates — TEAM_ADMIN / CLUB_ADMIN)
      // =====================================================================
      if (!ctx.team || !ctx.club) {
        return {
          status: 400,
          body: {
            fehler: 'Für die Verwaltung von PDF-Templates ist ein aktiver Team-Kontext erforderlich.',
            code: 'TEAM_CONTEXT_REQUIRED',
          },
        };
      }

      if (!hatTeamAdminZugriff(ctx)) {
        return {
          status: 403,
          body: {
            fehler: 'Nur Team- oder Vereinsadministratoren dürfen PDF-Templates verwalten.',
            code: 'TEAM_ADMIN_REQUIRED',
          },
        };
      }

      // Katalog-Templates für das Team anzeigen (mit TTL/ETag-Refresh)
      if (method === 'GET' && pfad === '/catalog-templates') {
        const ergebnis = await holeKatalogTemplatesMitTtl(ctx.db, deps);
        return { status: 200, body: ergebnis };
      }

      // Team-Templates auflisten
      if (method === 'GET' && (pfad === '/' || pfad === '/templates')) {
        const templates = await listeTeamTemplates(ctx.db, ctx.team.id, deps);
        return {
          status: 200,
          body: { templates, isReadOnly: istArchiviertReadOnly(ctx) },
        };
      }

      // Neues Team-Template erstellen
      if (method === 'POST' && pfad === '/templates') {
        const sperre = pruefeTeamSchreibzugriff(ctx);
        if (sperre) return sperre;

        const template = await erstelleTeamTemplate(ctx.db, {
          clubId: ctx.club.id,
          teamId: ctx.team.id,
          userUuid: ctx.user.uuid,
          name: body.name,
          description: body.description,
          category: body.category,
          domain: body.domain,
          templateJson: body.templateJson,
          sampleData: body.sampleData,
          basePdfStorageKey: body.basePdfStorageKey,
        });
        return { status: 201, body: { template } };
      }

      // Copy-on-Import aus dem Katalog
      if (method === 'POST' && pfad === '/templates/import-catalog') {
        const sperre = pruefeTeamSchreibzugriff(ctx);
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

        const template = await importiereKatalogTemplateFuerTeam(
          ctx.db,
          {
            clubId: ctx.club.id,
            teamId: ctx.team.id,
            userUuid: ctx.user.uuid,
            sourceId,
            catalogTemplateId,
            customName: body.name,
          },
          deps
        );
        return { status: 201, body: { template } };
      }

      // Presigned Storage-URL für Base-PDF oder Custom-Fonts (storage:team-rw)
      const presignMatch = pfad.match(/^\/templates\/([^/]+)\/storage-presign$/);
      if (method === 'POST' && presignMatch) {
        const templateId = decodeURIComponent(presignMatch[1]);
        const modus = body.mode === 'download' ? 'download' : 'upload';

        if (!ctx.storage) {
          return {
            status: 503,
            body: {
              fehler: 'Team-Storage-Broker ist in dieser Instanz nicht verfügbar.',
              code: 'STORAGE_UNAVAILABLE',
            },
          };
        }

        const vorhanden = await holeTeamTemplate(ctx.db, ctx.team.id, templateId, deps);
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

        const sperre = pruefeTeamSchreibzugriff(ctx);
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

      // Einzelnes Team-Template lesen / aktualisieren / löschen
      const tplMatch = pfad.match(/^\/templates\/([^/]+)$/);
      if (tplMatch) {
        const templateId = decodeURIComponent(tplMatch[1]);

        if (method === 'GET') {
          const template = await holeTeamTemplate(ctx.db, ctx.team.id, templateId, deps);
          if (!template) {
            return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
          }
          return { status: 200, body: { template, isReadOnly: istArchiviertReadOnly(ctx) } };
        }

        if (method === 'PUT' || method === 'PATCH') {
          const sperre = pruefeTeamSchreibzugriff(ctx);
          if (sperre) return sperre;

          const template = await aktualisiereTeamTemplate(
            ctx.db,
            {
              teamId: ctx.team.id,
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
          const sperre = pruefeTeamSchreibzugriff(ctx);
          if (sperre) return sperre;

          const geloescht = await loescheTeamTemplate(ctx.db, ctx.team.id, templateId);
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

  return definiereBackendPlugin({
    manifest: manifest as PluginManifest,
    migrations: [
      {
        name: '001_pdfme_schema.sql',
        sql: sql001,
      },
    ],
    handleRequest,
  });
}

export default erstellePdfmeBackendPlugin();
