import crypto from 'node:crypto';
import type { Template } from '@pdfme/common';
import type { GrantPermission, PluginDbScope } from '@sidelineos/plugin-sdk';
import {
  GUELTIGE_KATALOG_KATEGORIEN,
  bereinigeTargetModules,
  istGueltigeModulId,
  validierePdfmeTemplateJson,
  type KatalogKategorie,
} from '../shared/catalogContract.ts';
import {
  extrahiereTemplateFelder,
  type TemplateFeldInfo,
} from '../shared/pdfmePlugins.ts';
import {
  PdfmeBackendFehler,
  holeKatalogTemplatesMitTtl,
  ladeKatalogTemplateInhalt,
  type PdfmeServerDeps,
} from './catalogSync.ts';

export type TemplateScopeTyp = 'user' | 'space';

export type TemplateScopeZiel =
  | { scopeType: 'user'; ownerUserUuid: string }
  | { scopeType: 'space'; spaceId: string };

export interface TeamTemplateDatensatz {
  id: string;
  scopeType: TemplateScopeTyp;
  ownerUserUuid: string | null;
  spaceId: string | null;
  published: boolean;
  targetModules: string[];
  name: string;
  description: string;
  category: KatalogKategorie;
  domain: string;
  templateJson: Template;
  sampleData: Record<string, string>[];
  basePdfStorageKey: string | null;
  catalogSourceId: string | null;
  catalogTemplateId: string | null;
  catalogVersion: string | null;
  catalogLatestVersion: string | null;
  updateVerfuegbar: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  /** Nur gesetzt, wenn die Vorlage über `ctx.grants` geteilt wurde. */
  sharedViaGrant?: boolean;
  grantPermission?: GrantPermission;
}

export interface ExportTemplateZusammenfassung {
  id: string;
  scopeType: TemplateScopeTyp;
  spaceId: string | null;
  sharedViaGrant: boolean;
  name: string;
  description: string;
  category: KatalogKategorie;
  domain: string;
  targetModules: string[];
  fields: TemplateFeldInfo[];
  pageCount: number;
  updatedAt: string;
}

export interface ExportHandoffDatensatz {
  id: string;
  userUuid: string;
  templateId: string;
  sourceModule: string;
  fileName: string | null;
  inputs: Record<string, string>[];
  expiresAt: string;
  createdAt: string;
}

export interface ExportKontextFilter {
  userUuid: string;
  /** Verifizierte Space-IDs, deren veröffentlichte Vorlagen sichtbar sind (aktueller Space + übergeordnete Breadcrumbs bzw. memberSpaces). */
  spaceIds: string[];
  /** Vorlagen-IDs, die über Core `ctx.grants` für den aktuellen Nutzer freigegeben wurden. */
  grantedTemplateIds?: string[];
  moduleId?: string | null;
}

interface TeamTemplateDbZeile {
  id: string;
  scope_type: string;
  owner_user_uuid: string | null;
  space_id: string | null;
  club_id?: string | null;
  team_id?: string | null;
  published: boolean;
  target_modules: unknown;
  name: string;
  description: string;
  category: string;
  domain: string;
  template_json: unknown;
  sample_data_json: unknown;
  base_pdf_storage_key: string | null;
  catalog_source_id: string | null;
  catalog_template_id: string | null;
  catalog_version: string | null;
  created_by: string;
  updated_by: string;
  created_at: string | Date;
  updated_at: string | Date;
}

interface ExportHandoffDbZeile {
  id: string;
  user_uuid: string;
  template_id: string;
  source_module: string;
  file_name: string | null;
  inputs_json: unknown;
  expires_at: string | Date;
  created_at: string | Date;
}

export const EXPORT_HANDOFF_TTL_MS = 30 * 60 * 1000; // 30 Minuten

const SELECT_SPALTEN = `id, scope_type, owner_user_uuid, space_id, published, target_modules, name,
  description, category, domain, template_json, sample_data_json, base_pdf_storage_key,
  catalog_source_id, catalog_template_id, catalog_version, created_by, updated_by,
  created_at, updated_at`;

const KATEGORIEN_SET = new Set<string>(GUELTIGE_KATALOG_KATEGORIEN);

function formatIso(wert: string | Date): string {
  return wert instanceof Date ? wert.toISOString() : String(wert);
}

function parseJsonWert<T>(wert: unknown, fallback: T): T {
  if (wert === null || wert === undefined) return fallback;
  if (typeof wert === 'string') {
    try {
      return JSON.parse(wert) as T;
    } catch {
      return fallback;
    }
  }
  return wert as T;
}

function parseStringArray(wert: unknown): string[] {
  if (Array.isArray(wert)) {
    return wert.filter((e): e is string => typeof e === 'string' && e.trim().length > 0);
  }
  if (typeof wert === 'string') {
    const getrimmt = wert.trim();
    if (getrimmt.startsWith('{') && getrimmt.endsWith('}')) {
      const innen = getrimmt.slice(1, -1).trim();
      if (!innen) return [];
      return innen
        .split(',')
        .map((s) => s.replace(/^"|"$/g, '').trim())
        .filter(Boolean);
    }
  }
  return [];
}

function parseScopeTyp(wert: string): TemplateScopeTyp {
  if (wert === 'user') return 'user';
  return 'space';
}

function bereinigeKategorie(raw: unknown): KatalogKategorie {
  if (raw === undefined || raw === null || raw === '') return 'general';
  if (typeof raw === 'string' && KATEGORIEN_SET.has(raw)) {
    return raw as KatalogKategorie;
  }
  throw new PdfmeBackendFehler(`Ungültige Template-Kategorie: "${String(raw)}".`, 400, 'INVALID_CATEGORY');
}

function bereinigeDomain(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return 'core';
  if (typeof raw === 'string' && /^[a-z0-9-]+$/.test(raw.trim())) {
    return raw.trim();
  }
  throw new PdfmeBackendFehler(`Ungültige Domain: "${String(raw)}".`, 400, 'INVALID_DOMAIN');
}

function bereinigeSampleData(raw: unknown): Record<string, string>[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new PdfmeBackendFehler('sampleData muss ein Array von Objekten sein.', 400, 'INVALID_SAMPLE_DATA');
  }
  for (const eintrag of raw) {
    if (!eintrag || typeof eintrag !== 'object' || Array.isArray(eintrag)) {
      throw new PdfmeBackendFehler('Jeder Eintrag in sampleData muss ein Objekt sein.', 400, 'INVALID_SAMPLE_DATA');
    }
  }
  return raw as Record<string, string>[];
}

function validiereTargetModulesFehlerfrei(raw: unknown): string[] {
  try {
    return bereinigeTargetModules(raw);
  } catch (err) {
    throw new PdfmeBackendFehler(
      err instanceof Error ? err.message : 'Ungültige targetModules.',
      400,
      'INVALID_TARGET_MODULES'
    );
  }
}

function baueScopeWhere(ziel: TemplateScopeZiel): { klausel: string; params: unknown[] } {
  if (ziel.scopeType === 'user') {
    return {
      klausel: `scope_type = 'user' AND owner_user_uuid = $1`,
      params: [ziel.ownerUserUuid],
    };
  }
  return {
    klausel: `scope_type = 'space' AND space_id = $1`,
    params: [ziel.spaceId],
  };
}

function dedupliziereIds(ids: readonly string[] | undefined): string[] {
  if (!ids || ids.length === 0) return [];
  const gesehen = new Set<string>();
  const ergebnis: string[] = [];
  for (const id of ids) {
    const bereinigt = id.trim();
    if (bereinigt && !gesehen.has(bereinigt)) {
      gesehen.add(bereinigt);
      ergebnis.push(bereinigt);
    }
  }
  return ergebnis;
}

function baueExportSichtbarkeitWhere(kontext: ExportKontextFilter): {
  klausel: string;
  params: unknown[];
} {
  const params: unknown[] = [kontext.userUuid];
  const zweige: string[] = [`(scope_type = 'user' AND owner_user_uuid = $1)`];

  const spaceIds = dedupliziereIds(kontext.spaceIds);
  if (spaceIds.length > 0) {
    params.push(spaceIds);
    zweige.push(`(scope_type = 'space' AND space_id = ANY($${params.length}::text[]) AND published = TRUE)`);
  }

  const grantIds = dedupliziereIds(kontext.grantedTemplateIds);
  if (grantIds.length > 0) {
    params.push(grantIds);
    zweige.push(`(id = ANY($${params.length}::text[]))`);
  }

  let klausel = `(${zweige.join(' OR ')})`;

  if (kontext.moduleId) {
    const modul = kontext.moduleId.trim().toLowerCase();
    if (!istGueltigeModulId(modul)) {
      throw new PdfmeBackendFehler(
        `Ungültige Modul-ID "${kontext.moduleId}".`,
        400,
        'INVALID_MODULE_ID'
      );
    }
    params.push([modul]);
    klausel = `${klausel} AND target_modules @> $${params.length}::text[]`;
  }

  return { klausel, params };
}

function mappeTeamTemplate(
  zeile: TeamTemplateDbZeile,
  katalogVersionen: Map<string, string>
): TeamTemplateDatensatz {
  const key =
    zeile.catalog_source_id && zeile.catalog_template_id
      ? `${zeile.catalog_source_id}:${zeile.catalog_template_id}`
      : null;
  const neueste = key ? katalogVersionen.get(key) ?? null : null;
  const updateVerfuegbar = Boolean(
    neueste && zeile.catalog_version && neueste !== zeile.catalog_version
  );

  return {
    id: zeile.id,
    scopeType: parseScopeTyp(zeile.scope_type),
    ownerUserUuid: zeile.owner_user_uuid ?? null,
    spaceId: zeile.space_id ?? zeile.team_id ?? zeile.club_id ?? null,
    published: Boolean(zeile.published),
    targetModules: parseStringArray(zeile.target_modules),
    name: zeile.name,
    description: zeile.description ?? '',
    category: KATEGORIEN_SET.has(zeile.category)
      ? (zeile.category as KatalogKategorie)
      : 'general',
    domain: zeile.domain || 'core',
    templateJson: parseJsonWert<Template>(zeile.template_json, {
      basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
      schemas: [[]],
    }),
    sampleData: parseJsonWert<Record<string, string>[]>(zeile.sample_data_json, []),
    basePdfStorageKey: zeile.base_pdf_storage_key ?? null,
    catalogSourceId: zeile.catalog_source_id ?? null,
    catalogTemplateId: zeile.catalog_template_id ?? null,
    catalogVersion: zeile.catalog_version ?? null,
    catalogLatestVersion: neueste,
    updateVerfuegbar,
    createdBy: zeile.created_by,
    updatedBy: zeile.updated_by,
    createdAt: formatIso(zeile.created_at),
    updatedAt: formatIso(zeile.updated_at),
  };
}

function mappeExportZusammenfassung(
  tpl: TeamTemplateDatensatz,
  grantIdSet: ReadonlySet<string>,
  direkteSpaceIds: ReadonlySet<string>,
  userUuid: string
): ExportTemplateZusammenfassung {
  const istDirektSichtbar =
    (tpl.scopeType === 'user' && tpl.ownerUserUuid === userUuid) ||
    (tpl.scopeType === 'space' && Boolean(tpl.spaceId && direkteSpaceIds.has(tpl.spaceId) && tpl.published));

  return {
    id: tpl.id,
    scopeType: tpl.scopeType,
    spaceId: tpl.spaceId,
    sharedViaGrant: !istDirektSichtbar && grantIdSet.has(tpl.id),
    name: tpl.name,
    description: tpl.description,
    category: tpl.category,
    domain: tpl.domain,
    targetModules: tpl.targetModules,
    fields: extrahiereTemplateFelder(tpl.templateJson),
    pageCount: Math.max(1, tpl.templateJson.schemas.length),
    updatedAt: tpl.updatedAt,
  };
}

async function ladeKatalogVersionsMap(
  db: PluginDbScope,
  deps: PdfmeServerDeps = {}
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const { templates } = await holeKatalogTemplatesMitTtl(db, deps);
    for (const t of templates) {
      map.set(`${t.sourceId}:${t.id}`, t.version);
    }
  } catch {
    // Katalog-Abgleich ist rein informativ und blockiert niemals gespeicherte Templates
  }
  return map;
}

export async function listeTemplates(
  db: PluginDbScope,
  ziel: TemplateScopeZiel,
  optionen: { nurFreigegebene?: boolean } = {},
  deps: PdfmeServerDeps = {}
): Promise<TeamTemplateDatensatz[]> {
  const scope = baueScopeWhere(ziel);
  const freigabeKlausel = optionen.nurFreigegebene ? ' AND published = TRUE' : '';
  const [res, versionen] = await Promise.all([
    db.query<TeamTemplateDbZeile>(
      `SELECT ${SELECT_SPALTEN}
       FROM team_templates
       WHERE ${scope.klausel}${freigabeKlausel}
       ORDER BY updated_at DESC`,
      scope.params
    ),
    ladeKatalogVersionsMap(db, deps),
  ]);
  return res.rows.map((z) => mappeTeamTemplate(z, versionen));
}

export async function holeTemplate(
  db: PluginDbScope,
  ziel: TemplateScopeZiel,
  templateId: string,
  optionen: { nurFreigegebene?: boolean } = {},
  deps: PdfmeServerDeps = {}
): Promise<TeamTemplateDatensatz | null> {
  const scope = baueScopeWhere(ziel);
  const idParamIndex = scope.params.length + 1;
  const freigabeKlausel = optionen.nurFreigegebene ? ' AND published = TRUE' : '';
  const res = await db.query<TeamTemplateDbZeile>(
    `SELECT ${SELECT_SPALTEN}
     FROM team_templates
     WHERE ${scope.klausel} AND id = $${idParamIndex}${freigabeKlausel}`,
    [...scope.params, templateId]
  );
  if (!res.rows[0]) return null;
  const versionen = await ladeKatalogVersionsMap(db, deps);
  return mappeTeamTemplate(res.rows[0], versionen);
}

/**
 * Lädt beliebige Vorlagen anhand ihrer IDs — ausschließlich nach vorheriger Autorisierung
 * über Core-`ctx.grants.listAccessibleForCurrentUser` / `canCurrentUserAccess`.
 */
export async function listeTemplatesNachIds(
  db: PluginDbScope,
  templateIds: readonly string[],
  grantRechte?: ReadonlyMap<string, GrantPermission>
): Promise<TeamTemplateDatensatz[]> {
  const bereinigt = dedupliziereIds(templateIds);
  if (bereinigt.length === 0) return [];
  const res = await db.query<TeamTemplateDbZeile>(
    `SELECT ${SELECT_SPALTEN}
     FROM team_templates
     WHERE id = ANY($1::text[])
     ORDER BY updated_at DESC`,
    [bereinigt]
  );
  const leer = new Map<string, string>();
  return res.rows.map((z) => {
    const mapped = mappeTeamTemplate(z, leer);
    return {
      ...mapped,
      sharedViaGrant: true,
      grantPermission: grantRechte?.get(mapped.id) ?? 'read',
    };
  });
}

export async function holeTemplateNachId(
  db: PluginDbScope,
  templateId: string
): Promise<TeamTemplateDatensatz | null> {
  const res = await db.query<TeamTemplateDbZeile>(
    `SELECT ${SELECT_SPALTEN}
     FROM team_templates
     WHERE id = $1`,
    [templateId]
  );
  if (!res.rows[0]) return null;
  return mappeTeamTemplate(res.rows[0], new Map());
}

/**
 * Ebenenübergreifende Abfrage aller für den Nutzer im aktuellen Kontext nutzbaren Export-Templates:
 * eigene user-Vorlagen + veröffentlichte Vorlagen aller verifizierten Spaces (aktueller Space +
 * übergeordnete Breadcrumbs bzw. memberSpaces) + per `ctx.grants` freigegebene Vorlagen.
 */
export async function listeExportTemplatesFuerKontext(
  db: PluginDbScope,
  kontext: ExportKontextFilter
): Promise<ExportTemplateZusammenfassung[]> {
  const { klausel, params } = baueExportSichtbarkeitWhere(kontext);
  const res = await db.query<TeamTemplateDbZeile>(
    `SELECT ${SELECT_SPALTEN}
     FROM team_templates
     WHERE ${klausel}
     ORDER BY updated_at DESC`,
    params
  );
  const leer = new Map<string, string>();
  const grantSet = new Set(dedupliziereIds(kontext.grantedTemplateIds));
  const spaceSet = new Set(dedupliziereIds(kontext.spaceIds));
  return res.rows.map((z) =>
    mappeExportZusammenfassung(mappeTeamTemplate(z, leer), grantSet, spaceSet, kontext.userUuid)
  );
}

/**
 * Lädt ein einzelnes Template über alle für den Nutzer im aktuellen Kontext zugelassenen Ebenen & Grants.
 */
export async function findeExportTemplateFuerKontext(
  db: PluginDbScope,
  kontext: ExportKontextFilter,
  templateId: string
): Promise<TeamTemplateDatensatz | null> {
  const { klausel, params } = baueExportSichtbarkeitWhere({
    userUuid: kontext.userUuid,
    spaceIds: kontext.spaceIds,
    grantedTemplateIds: kontext.grantedTemplateIds,
  });
  const idIdx = params.length + 1;
  const res = await db.query<TeamTemplateDbZeile>(
    `SELECT ${SELECT_SPALTEN}
     FROM team_templates
     WHERE ${klausel} AND id = $${idIdx}`,
    [...params, templateId]
  );
  if (!res.rows[0]) return null;
  return mappeTeamTemplate(res.rows[0], new Map());
}

/**
 * Parametrisierte Volltextsuche für die globale SidelineOS-Suche (⌘K / `searchEntities`).
 */
export async function sucheSichtbareTemplates(
  db: PluginDbScope,
  kontext: ExportKontextFilter,
  suchbegriff: string,
  limit = 10
): Promise<TeamTemplateDatensatz[]> {
  const bereinigt = suchbegriff.trim();
  if (!bereinigt) return [];
  const { klausel, params } = baueExportSichtbarkeitWhere({
    userUuid: kontext.userUuid,
    spaceIds: kontext.spaceIds,
    grantedTemplateIds: kontext.grantedTemplateIds,
  });
  const suchMuster = `%${bereinigt.replace(/[%_\\]/g, '\\$&')}%`;
  const suchIdx = params.length + 1;
  const limitIdx = params.length + 2;
  const begrenztesLimit = Math.max(1, Math.min(10, Math.floor(limit)));

  const res = await db.query<TeamTemplateDbZeile>(
    `SELECT ${SELECT_SPALTEN}
     FROM team_templates
     WHERE ${klausel}
       AND (name ILIKE $${suchIdx} OR description ILIKE $${suchIdx} OR category ILIKE $${suchIdx})
     ORDER BY updated_at DESC
     LIMIT $${limitIdx}`,
    [...params, suchMuster, begrenztesLimit]
  );
  const leer = new Map<string, string>();
  return res.rows.map((z) => mappeTeamTemplate(z, leer));
}

export async function erstelleExportHandoff(
  db: PluginDbScope,
  params: {
    userUuid: string;
    templateId: string;
    sourceModule: string;
    fileName?: string | null;
    inputs: Record<string, string>[];
    now?: () => Date;
  }
): Promise<ExportHandoffDatensatz> {
  const sourceModule = params.sourceModule.trim().toLowerCase();
  if (!istGueltigeModulId(sourceModule)) {
    throw new PdfmeBackendFehler(
      `Ungültige Quell-Modul-ID "${params.sourceModule}".`,
      400,
      'INVALID_MODULE_ID'
    );
  }

  const jetzt = (params.now ?? (() => new Date()))();
  const ablauf = new Date(jetzt.getTime() + EXPORT_HANDOFF_TTL_MS);
  const id = `hof-${crypto.randomUUID()}`;
  const fileName =
    typeof params.fileName === 'string' && params.fileName.trim()
      ? params.fileName.trim().slice(0, 120)
      : null;

  await db.query(
    `DELETE FROM export_handoffs WHERE user_uuid = $1 AND expires_at <= $2`,
    [params.userUuid, jetzt.toISOString()]
  );

  const res = await db.query<ExportHandoffDbZeile>(
    `INSERT INTO export_handoffs (
       id, user_uuid, template_id, source_module, file_name, inputs_json, expires_at
     )
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
     RETURNING id, user_uuid, template_id, source_module, file_name, inputs_json, expires_at, created_at`,
    [
      id,
      params.userUuid,
      params.templateId,
      sourceModule,
      fileName,
      JSON.stringify(params.inputs),
      ablauf.toISOString(),
    ]
  );

  const zeile = res.rows[0];
  return {
    id: zeile.id,
    userUuid: zeile.user_uuid,
    templateId: zeile.template_id,
    sourceModule: zeile.source_module,
    fileName: zeile.file_name ?? null,
    inputs: parseJsonWert<Record<string, string>[]>(zeile.inputs_json, []),
    expiresAt: formatIso(zeile.expires_at),
    createdAt: formatIso(zeile.created_at),
  };
}

export async function holeExportHandoff(
  db: PluginDbScope,
  params: {
    userUuid: string;
    handoffId: string;
    now?: () => Date;
  }
): Promise<ExportHandoffDatensatz | null> {
  const jetzt = (params.now ?? (() => new Date()))();
  const res = await db.query<ExportHandoffDbZeile>(
    `SELECT id, user_uuid, template_id, source_module, file_name, inputs_json, expires_at, created_at
     FROM export_handoffs
     WHERE id = $1 AND user_uuid = $2 AND expires_at > $3`,
    [params.handoffId, params.userUuid, jetzt.toISOString()]
  );
  const zeile = res.rows[0];
  if (!zeile) return null;
  return {
    id: zeile.id,
    userUuid: zeile.user_uuid,
    templateId: zeile.template_id,
    sourceModule: zeile.source_module,
    fileName: zeile.file_name ?? null,
    inputs: parseJsonWert<Record<string, string>[]>(zeile.inputs_json, []),
    expiresAt: formatIso(zeile.expires_at),
    createdAt: formatIso(zeile.created_at),
  };
}

export async function erstelleTemplate(
  db: PluginDbScope,
  input: {
    ziel: TemplateScopeZiel;
    userUuid: string;
    name?: unknown;
    description?: unknown;
    category?: unknown;
    domain?: unknown;
    templateJson?: unknown;
    sampleData?: unknown;
    basePdfStorageKey?: unknown;
    published?: unknown;
    targetModules?: unknown;
  }
): Promise<TeamTemplateDatensatz> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120) {
    throw new PdfmeBackendFehler('Template-Name (1–120 Zeichen) ist erforderlich.', 400, 'INVALID_NAME');
  }
  const description = typeof input.description === 'string' ? input.description.trim().slice(0, 500) : '';
  const category = bereinigeKategorie(input.category);
  const domain = bereinigeDomain(input.domain);
  const templateJson = validierePdfmeTemplateJson(input.templateJson);
  const sampleData = bereinigeSampleData(input.sampleData);
  const targetModules = validiereTargetModulesFehlerfrei(input.targetModules);
  const basePdfStorageKey =
    typeof input.basePdfStorageKey === 'string' && input.basePdfStorageKey.trim()
      ? input.basePdfStorageKey.trim()
      : null;

  // Persönliche Vorlagen sind direkt nutzbar; Space-Vorlagen starten standardmäßig als Entwurf bis zur Freigabe
  const published =
    input.ziel.scopeType === 'user'
      ? input.published !== undefined
        ? Boolean(input.published)
        : true
      : Boolean(input.published);

  const id = `tpl-${crypto.randomUUID().slice(0, 12)}`;
  const ownerUserUuid = input.ziel.scopeType === 'user' ? input.ziel.ownerUserUuid : null;
  const spaceId = input.ziel.scopeType === 'space' ? input.ziel.spaceId : null;

  const res = await db.query<TeamTemplateDbZeile>(
    `INSERT INTO team_templates (
       id, scope_type, owner_user_uuid, space_id, published, target_modules,
       name, description, category, domain,
       template_json, sample_data_json, base_pdf_storage_key,
       created_by, updated_by
     )
     VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $14)
     RETURNING ${SELECT_SPALTEN}`,
    [
      id,
      input.ziel.scopeType,
      ownerUserUuid,
      spaceId,
      published,
      targetModules,
      name,
      description,
      category,
      domain,
      JSON.stringify(templateJson),
      JSON.stringify(sampleData),
      basePdfStorageKey,
      input.userUuid,
    ]
  );
  return mappeTeamTemplate(res.rows[0], new Map());
}

export async function aktualisiereTemplate(
  db: PluginDbScope,
  params: {
    ziel: TemplateScopeZiel;
    templateId: string;
    userUuid: string;
    patch: {
      name?: unknown;
      description?: unknown;
      category?: unknown;
      domain?: unknown;
      templateJson?: unknown;
      sampleData?: unknown;
      basePdfStorageKey?: unknown;
      published?: unknown;
      targetModules?: unknown;
    };
  },
  deps: PdfmeServerDeps = {}
): Promise<TeamTemplateDatensatz | null> {
  const scope = baueScopeWhere(params.ziel);
  const idIdx = scope.params.length + 1;
  const bestehend = await db.query<TeamTemplateDbZeile>(
    `SELECT ${SELECT_SPALTEN}
     FROM team_templates
     WHERE ${scope.klausel} AND id = $${idIdx}`,
    [...scope.params, params.templateId]
  );
  const aktuell = bestehend.rows[0];
  if (!aktuell) return null;

  const name =
    params.patch.name !== undefined
      ? typeof params.patch.name === 'string' &&
        params.patch.name.trim().length > 0 &&
        params.patch.name.trim().length <= 120
        ? params.patch.name.trim()
        : (() => {
            throw new PdfmeBackendFehler('Ungültiger Template-Name.', 400, 'INVALID_NAME');
          })()
      : aktuell.name;

  const description =
    params.patch.description !== undefined
      ? typeof params.patch.description === 'string'
        ? params.patch.description.trim().slice(0, 500)
        : ''
      : aktuell.description;

  const category =
    params.patch.category !== undefined
      ? bereinigeKategorie(params.patch.category)
      : bereinigeKategorie(aktuell.category);

  const domain =
    params.patch.domain !== undefined
      ? bereinigeDomain(params.patch.domain)
      : aktuell.domain;

  const templateJson =
    params.patch.templateJson !== undefined
      ? validierePdfmeTemplateJson(params.patch.templateJson)
      : parseJsonWert<Template>(aktuell.template_json, {
          basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
          schemas: [[]],
        });

  const sampleData =
    params.patch.sampleData !== undefined
      ? bereinigeSampleData(params.patch.sampleData)
      : parseJsonWert<Record<string, string>[]>(aktuell.sample_data_json, []);

  const basePdfStorageKey =
    params.patch.basePdfStorageKey !== undefined
      ? typeof params.patch.basePdfStorageKey === 'string' && params.patch.basePdfStorageKey.trim()
        ? params.patch.basePdfStorageKey.trim()
        : null
      : aktuell.base_pdf_storage_key;

  const published =
    params.patch.published !== undefined ? Boolean(params.patch.published) : Boolean(aktuell.published);

  const targetModules =
    params.patch.targetModules !== undefined
      ? validiereTargetModulesFehlerfrei(params.patch.targetModules)
      : parseStringArray(aktuell.target_modules);

  const now = (deps.now ?? (() => new Date()))();
  const baseParamCount = scope.params.length + 1;
  const p = (offset: number) => `$${baseParamCount + offset}`;

  const res = await db.query<TeamTemplateDbZeile>(
    `UPDATE team_templates
     SET name = ${p(1)},
         description = ${p(2)},
         category = ${p(3)},
         domain = ${p(4)},
         template_json = ${p(5)}::jsonb,
         sample_data_json = ${p(6)}::jsonb,
         base_pdf_storage_key = ${p(7)},
         published = ${p(8)},
         target_modules = ${p(9)}::text[],
         updated_by = ${p(10)},
         updated_at = ${p(11)}
     WHERE ${scope.klausel} AND id = $${idIdx}
     RETURNING ${SELECT_SPALTEN}`,
    [
      ...scope.params,
      params.templateId,
      name,
      description,
      category,
      domain,
      JSON.stringify(templateJson),
      JSON.stringify(sampleData),
      basePdfStorageKey,
      published,
      targetModules,
      params.userUuid,
      now.toISOString(),
    ]
  );
  const versionen = await ladeKatalogVersionsMap(db, deps);
  return mappeTeamTemplate(res.rows[0], versionen);
}

export async function loescheTemplate(
  db: PluginDbScope,
  ziel: TemplateScopeZiel,
  templateId: string
): Promise<boolean> {
  const scope = baueScopeWhere(ziel);
  const idIdx = scope.params.length + 1;
  const res = await db.query(
    `DELETE FROM team_templates WHERE ${scope.klausel} AND id = $${idIdx}`,
    [...scope.params, templateId]
  );
  return res.rowCount > 0;
}

/**
 * Copy-on-Import: Übernimmt ein Katalog-Template als eigenständige Kopie im User- oder Space-Scope.
 * Space-Importe starten standardmäßig als Entwurf (published = false) bis zur expliziten Freigabe.
 */
export async function importiereKatalogTemplate(
  db: PluginDbScope,
  params: {
    ziel: TemplateScopeZiel;
    userUuid: string;
    sourceId: string;
    catalogTemplateId: string;
    customName?: unknown;
    published?: unknown;
    targetModules?: unknown;
  },
  deps: PdfmeServerDeps = {}
): Promise<TeamTemplateDatensatz> {
  const { eintrag, templateJson, sampleData } = await ladeKatalogTemplateInhalt(
    db,
    { sourceId: params.sourceId, templateId: params.catalogTemplateId },
    deps
  );

  const name =
    typeof params.customName === 'string' && params.customName.trim()
      ? params.customName.trim().slice(0, 120)
      : eintrag.name;

  const published =
    params.ziel.scopeType === 'user'
      ? params.published !== undefined
        ? Boolean(params.published)
        : true
      : Boolean(params.published);

  const targetModules =
    params.targetModules !== undefined
      ? validiereTargetModulesFehlerfrei(params.targetModules)
      : eintrag.targetModules ?? [];

  const id = `tpl-${crypto.randomUUID().slice(0, 12)}`;
  const ownerUserUuid = params.ziel.scopeType === 'user' ? params.ziel.ownerUserUuid : null;
  const spaceId = params.ziel.scopeType === 'space' ? params.ziel.spaceId : null;

  const res = await db.query<TeamTemplateDbZeile>(
    `INSERT INTO team_templates (
       id, scope_type, owner_user_uuid, space_id, published, target_modules,
       name, description, category, domain,
       template_json, sample_data_json, catalog_source_id, catalog_template_id,
       catalog_version, created_by, updated_by
     )
     VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15, $16, $16)
     RETURNING ${SELECT_SPALTEN}`,
    [
      id,
      params.ziel.scopeType,
      ownerUserUuid,
      spaceId,
      published,
      targetModules,
      name,
      eintrag.descriptionDe,
      eintrag.category,
      eintrag.domain,
      JSON.stringify(templateJson),
      JSON.stringify(sampleData),
      params.sourceId,
      eintrag.id,
      eintrag.version,
      params.userUuid,
    ]
  );

  const versionen = new Map([[`${params.sourceId}:${eintrag.id}`, eintrag.version]]);
  return mappeTeamTemplate(res.rows[0], versionen);
}
