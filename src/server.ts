import type {
  GrantPermission,
  PluginBackendAnfrage,
  PluginBackendAntwort,
  PluginBackendKontext,
  PluginGrantsScope,
  PluginManifest,
  PluginSearchResultItem,
  PrincipalRef,
  SidelineBackendPlugin,
} from '@sidelineos/plugin-sdk';
import sql001 from '../migrations/001_pdfme_schema.sql';
import sql002 from '../migrations/002_user_scope_and_visibility.sql';
import sql003 from '../migrations/003_club_scope_and_module_export.sql';
import sql004 from '../migrations/004_unified_space_scope.sql';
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
  holeTemplateNachId,
  importiereKatalogTemplate,
  listeExportTemplatesFuerKontext,
  listeTemplates,
  listeTemplatesNachIds,
  loescheTemplate,
  sucheSichtbareTemplates,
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

const HANDOFF_ID_REGEX = /^hof-[a-f0-9-]{36}$/;
const PRINCIPAL_REGEX =
  /^(user:[a-zA-Z0-9._-]{1,128}|space:[a-zA-Z0-9._-]{1,128}|space-role:[a-zA-Z0-9._-]{1,128}:(SPACE_ADMIN|STAFF|MEMBER|GUEST))$/;
const ERLAUBTE_GRANT_RECHTE = new Set<GrantPermission>(['read', 'comment', 'write']);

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

function hatSpaceAdminZugriff(ctx: PluginBackendKontext): boolean {
  return ctx.effectiveRole === 'SPACE_ADMIN' || Boolean(ctx.user?.istSysadmin);
}

function hatSpaceNutzungsZugriff(ctx: PluginBackendKontext): boolean {
  return (
    hatSpaceAdminZugriff(ctx) ||
    ctx.effectiveRole === 'STAFF' ||
    ctx.effectiveRole === 'MEMBER' ||
    ctx.effectiveRole === 'GUEST'
  );
}

function pruefeSchreibzugriff(
  ctx: PluginBackendKontext,
  scopeType: TemplateScopeZiel['scopeType']
): PluginBackendAntwort | null {
  if (scopeType !== 'space') return null;

  if (ctx.space?.status === 'LOCKED') {
    return {
      status: 423,
      body: {
        fehler: 'Space ist vorübergehend gesperrt (ausgecheckt): Änderungen sind aktuell nicht möglich.',
        code: 'SPACE_LOCKED',
        lockOwnerNode: ctx.lockInfo?.ownerNode ?? ctx.space.lockOwnerNode ?? null,
        lockExpiresAt: ctx.lockInfo?.expiresAt ?? ctx.space.lockExpiresAt ?? null,
      },
    };
  }

  if (ctx.space?.status === 'ARCHIVED') {
    return {
      status: 409,
      body: {
        fehler: 'Archivierter Space: Änderungen an PDF-Templates sind gesperrt.',
        code: 'SPACE_ARCHIVED',
      },
    };
  }

  if (ctx.isReadOnly) {
    return {
      status: 403,
      body: {
        fehler: 'Dieser Space befindet sich im Nur-Lesen-Modus.',
        code: 'SPACE_READ_ONLY',
      },
    };
  }

  return null;
}

function meldeMetrik(ctx: PluginBackendKontext, metricKey: string): void {
  if (!ctx.metrics) return;
  void ctx.metrics.increment(metricKey, 1).catch(() => undefined);
}

async function ladeFreigegebeneGrantMap(
  grants?: PluginGrantsScope
): Promise<Map<string, GrantPermission>> {
  const ergebnis = new Map<string, GrantPermission>();
  if (!grants) return ergebnis;
  try {
    const eintraege = await grants.listAccessibleForCurrentUser('template');
    for (const g of eintraege) {
      if (!g.resourceId) continue;
      // Höchstes Recht bevorzugen falls mehrere Grants greifen
      const bisher = ergebnis.get(g.resourceId);
      if (
        !bisher ||
        g.permission === 'write' ||
        (g.permission === 'comment' && bisher === 'read')
      ) {
        ergebnis.set(g.resourceId, g.permission);
      }
    }
  } catch {
    // Grants-Abfrage blockiert niemals reguläre Vorlagen-Ladevorgänge
  }
  return ergebnis;
}

/**
 * Erstellt den vertrauenswürdigen ebenenübergreifenden Export-Kontext ausschließlich aus
 * vom SidelineOS-Core verifizierten Identitäten:
 * - Im `space`-Scope: aktueller Space + alle übergeordneten Breadcrumbs (Variante A) + `user` + `ctx.grants`.
 * - Im `user`-Scope: `user` + alle aktiven `memberSpaces` + `ctx.grants`.
 */
async function baueVerifiziertenExportKontext(
  ctx: Pick<
    PluginBackendKontext,
    'user' | 'space' | 'spaceBreadcrumbs' | 'memberSpaces' | 'effectiveRole' | 'grants'
  >,
  moduleId?: string | null
): Promise<ExportKontextFilter> {
  const spaceIds = new Set<string>();
  const memberSpaceIds = new Set((ctx.memberSpaces ?? []).map((m) => m.spaceId));

  if (ctx.space?.id) {
    // Im Space-Kontext: aktueller Space + alle übergeordneten Parent-Spaces entlang des Baum-Pfads
    spaceIds.add(ctx.space.id);
    for (const crumb of ctx.spaceBreadcrumbs ?? []) {
      if (crumb.id) {
        spaceIds.add(crumb.id);
      }
    }
  } else {
    // Im persönlichen `/me`-Scope: alle Spaces, in denen der Nutzer aktives Mitglied ist
    for (const sid of memberSpaceIds) {
      spaceIds.add(sid);
    }
  }

  const grantMap = await ladeFreigegebeneGrantMap(ctx.grants);

  return {
    userUuid: ctx.user.uuid,
    spaceIds: [...spaceIds],
    grantedTemplateIds: [...grantMap.keys()],
    moduleId: moduleId ?? null,
  };
}

function validierePrincipalRef(raw: unknown): PrincipalRef {
  const wert = typeof raw === 'string' ? raw.trim() : '';
  if (!PRINCIPAL_REGEX.test(wert)) {
    throw new PdfmeBackendFehler(
      'Ungültiger Empfänger-Principal (erwartet user:<uuid>, space:<id> oder space-role:<id>:<rolle>).',
      400,
      'INVALID_PRINCIPAL'
    );
  }
  return wert as PrincipalRef;
}

/**
 * Erstellt das SidelineOS-PDFme Backend-Plugin (SDK v3.0, Unified Space Model + Grants + Search + Cross-Plugin Export-API).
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
      // 2. CROSS-PLUGIN EXPORT-API v3 (ebenenübergreifend: user + Space-Pfad + Grants)
      //    Erreichbar unter /api/v3/plugins/pdfme/me/export/* & /spaces/:spaceId/export/*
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
          const exportKontext = await baueVerifiziertenExportKontext(ctx, rawModul || null);
          const templates = await listeExportTemplatesFuerKontext(ctx.db, exportKontext);
          return {
            status: 200,
            body: {
              module: rawModul ? rawModul.toLowerCase() : null,
              includedScopes: [
                'user',
                ...(exportKontext.spaceIds.length > 0 ? ['space'] : []),
                ...((exportKontext.grantedTemplateIds?.length ?? 0) > 0 ? ['grants'] : []),
              ],
              includedSpaceIds: exportKontext.spaceIds,
              templates,
            },
          };
        }

        // 2b) POST /export/templates/:id/render (Direkt-PDF-Export Option A)
        const exportRenderMatch = pfad.match(/^\/export\/templates\/([^/]+)\/render$/);
        if (method === 'POST' && exportRenderMatch) {
          const templateId = decodeURIComponent(exportRenderMatch[1]);
          const exportKontext = await baueVerifiziertenExportKontext(ctx);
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
          const praefix = ctx.space?.slug ?? ctx.user.benutzername ?? 'export';
          const fileNameHint =
            typeof body.fileName === 'string' && body.fileName.trim()
              ? body.fileName.trim()
              : `${praefix}-${vorhanden.name}`;
          const gerendert = await rendereTeamTemplatePdf({
            template: vorhanden.templateJson,
            inputs,
            fileNameHint,
            title: vorhanden.name,
            author: ctx.user.vollerName || ctx.user.benutzername,
            subject: vorhanden.description || undefined,
            now: deps.now,
          });
          meldeMetrik(ctx, 'pdf_export_rendered');

          return {
            status: 200,
            body: {
              templateId: vorhanden.id,
              templateName: vorhanden.name,
              scopeType: vorhanden.scopeType,
              spaceId: vorhanden.spaceId,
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

          const exportKontext = await baueVerifiziertenExportKontext(ctx);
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
          meldeMetrik(ctx, 'pdf_handoff_created');

          return {
            status: 201,
            body: {
              handoffId: handoff.id,
              templateId: vorhanden.id,
              templateName: vorhanden.name,
              scopeType: vorhanden.scopeType,
              spaceId: vorhanden.spaceId,
              sourceModule: handoff.sourceModule,
              fileName: handoff.fileName,
              expiresAt: handoff.expiresAt,
              openQuery: `?handoff=${encodeURIComponent(handoff.id)}`,
            },
          };
        }

        // 2d) GET /export/handoffs/:handoffId (streng nutzergebunden & TTL-geprüft)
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

          const exportKontext = await baueVerifiziertenExportKontext(ctx);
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
      // 3. STANDARD-CRUD & GRANTS: USER-SCOPE (/me/*) ODER SPACE-SCOPE (/spaces/:id/*)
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

      if (!istUserScope && !ctx.space) {
        return {
          status: 400,
          body: {
            fehler: 'Für die Verwaltung von PDF-Templates ist ein aktiver Space-Kontext erforderlich.',
            code: 'SPACE_CONTEXT_REQUIRED',
          },
        };
      }

      let ziel: TemplateScopeZiel;
      let dateiPraefix: string;
      let darfVerwalten: boolean;
      let isReadOnly: boolean;

      if (istUserScope) {
        ziel = { scopeType: 'user', ownerUserUuid: ctx.user.uuid };
        dateiPraefix = ctx.user.benutzername || 'mein-dokument';
        darfVerwalten = true;
        isReadOnly = false;
      } else {
        if (!hatSpaceNutzungsZugriff(ctx)) {
          return {
            status: 403,
            body: {
              fehler: 'Keine Berechtigung für den Zugriff auf PDF-Templates in diesem Space.',
              code: 'SPACE_ACCESS_REQUIRED',
            },
          };
        }
        ziel = { scopeType: 'space', spaceId: ctx.space!.id };
        dateiPraefix = ctx.space!.slug || ctx.space!.id;
        darfVerwalten = hatSpaceAdminZugriff(ctx);
        isReadOnly =
          Boolean(ctx.isReadOnly) ||
          ctx.space!.status === 'ARCHIVED' ||
          ctx.space!.status === 'LOCKED' ||
          !darfVerwalten;
      }

      const nurFreigegebene = !istUserScope && !darfVerwalten;
      const canDesign =
        darfVerwalten &&
        (ziel.scopeType === 'user' ||
          (!ctx.isReadOnly &&
            ctx.space?.status !== 'ARCHIVED' &&
            ctx.space?.status !== 'LOCKED'));

      // 3a) Geteilte Vorlagen über Core Principal-Grants (`ctx.grants`)
      if (method === 'GET' && pfad === '/templates/shared') {
        const grantMap = await ladeFreigegebeneGrantMap(ctx.grants);
        const alleGeteilt = await listeTemplatesNachIds(ctx.db, [...grantMap.keys()], grantMap);
        // Eigene Vorlagen des aktiven Scopes ausblenden, damit nichts doppelt erscheint
        const gefiltert = alleGeteilt.filter((t) => {
          if (ziel.scopeType === 'user') {
            return !(t.scopeType === 'user' && t.ownerUserUuid === ziel.ownerUserUuid);
          }
          return !(t.scopeType === 'space' && t.spaceId === ziel.spaceId);
        });
        return {
          status: 200,
          body: {
            templates: gefiltert,
          },
        };
      }

      // 3b) Katalog-Vorlagen durchsuchen
      if (method === 'GET' && pfad === '/catalog-templates') {
        if (!darfVerwalten) {
          return {
            status: 403,
            body: {
              fehler: 'Nur Space-Administratoren dürfen Katalog-Vorlagen durchsuchen.',
              code: 'SPACE_ADMIN_REQUIRED',
            },
          };
        }
        const ergebnis = await holeKatalogTemplatesMitTtl(ctx.db, deps);
        return { status: 200, body: ergebnis };
      }

      // 3c) Serverseitiger PDF-Render-Endpunkt (erlaubt auch per Grant geteilte Vorlagen)
      const renderMatch = pfad.match(/^\/templates\/([^/]+)\/render$/);
      if (method === 'POST' && renderMatch) {
        const templateId = decodeURIComponent(renderMatch[1]);
        let vorhanden = await holeTemplate(ctx.db, ziel, templateId, { nurFreigegebene }, deps);
        if (!vorhanden && ctx.grants) {
          const perGrantErlaubt = await ctx.grants.canCurrentUserAccess('template', templateId, 'read');
          if (perGrantErlaubt) {
            vorhanden = await holeTemplateNachId(ctx.db, templateId);
          }
        }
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
          title: vorhanden.name,
          author: ctx.user.vollerName || ctx.user.benutzername,
          subject: vorhanden.description || undefined,
          now: deps.now,
        });
        meldeMetrik(ctx, 'pdf_rendered');

        return {
          status: 200,
          body: {
            templateId: vorhanden.id,
            templateName: vorhanden.name,
            ...gerendert,
          },
        };
      }

      // 3d) Principal-Grants pro Template verwalten (erfordert Besitzer im User-Scope oder SPACE_ADMIN)
      const grantsMatch = pfad.match(/^\/templates\/([^/]+)\/grants$/);
      if (grantsMatch) {
        const templateId = decodeURIComponent(grantsMatch[1]);
        if (!darfVerwalten) {
          return {
            status: 403,
            body: {
              fehler: 'Nur Vorlagen-Besitzer oder Space-Administratoren dürfen Freigaben verwalten.',
              code: 'SPACE_ADMIN_REQUIRED',
            },
          };
        }
        if (!ctx.grants) {
          return {
            status: 503,
            body: {
              fehler: 'Principal-Freigaben (grants:manage) sind vom Core aktuell nicht verfügbar.',
              code: 'GRANTS_UNAVAILABLE',
            },
          };
        }

        const vorhanden = await holeTemplate(ctx.db, ziel, templateId, {}, deps);
        if (!vorhanden) {
          return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
        }

        if (method === 'GET') {
          const grants = await ctx.grants.listForResource('template', templateId);
          return { status: 200, body: { grants } };
        }

        const sperre = pruefeSchreibzugriff(ctx, ziel.scopeType);
        if (sperre) return sperre;

        if (method === 'POST') {
          const grantee = validierePrincipalRef(body.grantee);
          const rawPermission =
            typeof body.permission === 'string' ? (body.permission.trim() as GrantPermission) : 'read';
          if (!ERLAUBTE_GRANT_RECHTE.has(rawPermission)) {
            return {
              status: 400,
              body: { fehler: 'Ungültige Grant-Berechtigung (read/comment/write).', code: 'INVALID_PERMISSION' },
            };
          }
          const expiresAt =
            typeof body.expiresAt === 'string' && body.expiresAt.trim()
              ? body.expiresAt.trim()
              : null;

          const grant = await ctx.grants.grant({
            resourceType: 'template',
            resourceId: templateId,
            grantee,
            permission: rawPermission,
            expiresAt,
          });
          meldeMetrik(ctx, 'template_shared');
          return { status: 201, body: { grant } };
        }

        if (method === 'DELETE') {
          const rawGrantee =
            typeof body.grantee === 'string'
              ? body.grantee
              : typeof req.query.grantee === 'string'
                ? req.query.grantee
                : '';
          const grantee = validierePrincipalRef(rawGrantee);
          const revoked = await ctx.grants.revoke({
            resourceType: 'template',
            resourceId: templateId,
            grantee,
          });
          return { status: 200, body: { revoked } };
        }
      }

      // 3e) Templates auflisten
      if (method === 'GET' && (pfad === '/' || pfad === '/templates')) {
        const templates = await listeTemplates(ctx.db, ziel, { nurFreigegebene }, deps);
        return {
          status: 200,
          body: {
            templates,
            isReadOnly,
            canDesign,
            scopeType: ziel.scopeType,
            spaceStatus: ctx.space?.status ?? null,
            lockInfo: ctx.lockInfo ?? null,
          },
        };
      }

      // 3f) Einzelnes Template lesen (inkl. per Grant geteilte Vorlagen)
      const getSingleMatch = method === 'GET' ? pfad.match(/^\/templates\/([^/]+)$/) : null;
      if (getSingleMatch) {
        const templateId = decodeURIComponent(getSingleMatch[1]);
        let template = await holeTemplate(ctx.db, ziel, templateId, { nurFreigegebene }, deps);
        let sharedViaGrant = false;
        if (!template && ctx.grants) {
          const perGrantErlaubt = await ctx.grants.canCurrentUserAccess('template', templateId, 'read');
          if (perGrantErlaubt) {
            template = await holeTemplateNachId(ctx.db, templateId);
            if (template) {
              template = { ...template, sharedViaGrant: true, grantPermission: 'read' };
              sharedViaGrant = true;
            }
          }
        }
        if (!template) {
          return { status: 404, body: { fehler: 'Template nicht gefunden.', code: 'TEMPLATE_NOT_FOUND' } };
        }
        return {
          status: 200,
          body: {
            template,
            isReadOnly: sharedViaGrant ? true : isReadOnly,
            canDesign: sharedViaGrant ? false : canDesign,
            scopeType: ziel.scopeType,
          },
        };
      }

      // Ab hier Schreib-/Designer-Endpunkte
      if (!darfVerwalten) {
        return {
          status: 403,
          body: {
            fehler: 'Nur Space-Administratoren dürfen PDF-Templates in diesem Space bearbeiten.',
            code: 'SPACE_ADMIN_REQUIRED',
          },
        };
      }

      // 3g) Neues Template erstellen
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
        meldeMetrik(ctx, 'template_created');
        return { status: 201, body: { template } };
      }

      // 3h) Copy-on-Import aus dem Katalog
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
        meldeMetrik(ctx, 'template_imported_catalog');
        return { status: 201, body: { template } };
      }

      // 3i) Presigned Storage-URL für Base-PDF oder Custom-Fonts (`storage:user-rw` / `storage:space-rw`)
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

      // 3j) Einzelnes Template aktualisieren / löschen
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

  const searchEntities: NonNullable<SidelineBackendPlugin['searchEntities']> = async (
    query,
    searchCtx
  ): Promise<readonly PluginSearchResultItem[]> => {
    const bereinigt = query.trim();
    if (!bereinigt) return [];
    const suchSpaceIds = new Set<string>(
      (searchCtx.memberSpaces ?? []).map((m) => m.spaceId).filter(Boolean)
    );
    if (searchCtx.space?.id) {
      suchSpaceIds.add(searchCtx.space.id);
    }
    const grantMap = await ladeFreigegebeneGrantMap(searchCtx.grants);
    const kontext: ExportKontextFilter = {
      userUuid: searchCtx.user.uuid,
      spaceIds: [...suchSpaceIds],
      grantedTemplateIds: [...grantMap.keys()],
      moduleId: null,
    };
    const treffer = await sucheSichtbareTemplates(searchCtx.db, kontext, bereinigt, 10);
    return treffer.map((t) => ({
      id: t.id,
      entityType: 'template',
      title: t.name,
      subtitle: t.description || `Kategorie: ${t.category}`,
      uri: `sideline://pdfme/template/${encodeURIComponent(t.id)}`,
      spaceId: t.spaceId,
      badge: t.scopeType === 'user' ? 'Persönlich' : 'Space',
    }));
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
      {
        name: '004_unified_space_scope.sql',
        sql: sql004,
      },
    ],
    handleRequest,
    searchEntities,
  };
}

export const backendPlugin: SidelineBackendPlugin = erstellePdfmeBackendPlugin();
export default backendPlugin;
