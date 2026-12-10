import crypto from 'node:crypto';
import type { Template } from '@pdfme/common';
import type { PluginDbScope } from '@sidelineos/plugin-sdk';
import {
  GUELTIGE_KATALOG_KATEGORIEN,
  validierePdfmeTemplateJson,
  type KatalogKategorie,
} from '../shared/catalogContract.ts';
import {
  PdfmeBackendFehler,
  holeKatalogTemplatesMitTtl,
  ladeKatalogTemplateInhalt,
  type PdfmeServerDeps,
} from './catalogSync.ts';

export type TemplateScopeTyp = 'user' | 'team';

export type TemplateScopeZiel =
  | { scopeType: 'user'; ownerUserUuid: string }
  | { scopeType: 'team'; clubId: string; teamId: string };

export interface TeamTemplateDatensatz {
  id: string;
  scopeType: TemplateScopeTyp;
  ownerUserUuid: string | null;
  clubId: string | null;
  teamId: string | null;
  published: boolean;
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
}

interface TeamTemplateDbZeile {
  id: string;
  scope_type: string;
  owner_user_uuid: string | null;
  club_id: string | null;
  team_id: string | null;
  published: boolean;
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

const SELECT_SPALTEN = `id, scope_type, owner_user_uuid, club_id, team_id, published, name,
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

function baueScopeWhere(ziel: TemplateScopeZiel): { klausel: string; params: unknown[] } {
  if (ziel.scopeType === 'user') {
    return {
      klausel: `scope_type = 'user' AND owner_user_uuid = $1`,
      params: [ziel.ownerUserUuid],
    };
  }
  return {
    klausel: `scope_type = 'team' AND club_id = $1 AND team_id = $2`,
    params: [ziel.clubId, ziel.teamId],
  };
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
    scopeType: zeile.scope_type === 'user' ? 'user' : 'team',
    ownerUserUuid: zeile.owner_user_uuid ?? null,
    clubId: zeile.club_id ?? null,
    teamId: zeile.team_id ?? null,
    published: Boolean(zeile.published),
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
  const basePdfStorageKey =
    typeof input.basePdfStorageKey === 'string' && input.basePdfStorageKey.trim()
      ? input.basePdfStorageKey.trim()
      : null;

  // Persönliche Templates sind für den Besitzer direkt nutzbar; neue Team-Templates erfordern explizite Freigabe
  const published =
    input.ziel.scopeType === 'user'
      ? input.published !== undefined
        ? Boolean(input.published)
        : true
      : Boolean(input.published);

  const id = `tpl-${crypto.randomUUID().slice(0, 12)}`;
  const ownerUserUuid = input.ziel.scopeType === 'user' ? input.ziel.ownerUserUuid : null;
  const clubId = input.ziel.scopeType === 'team' ? input.ziel.clubId : null;
  const teamId = input.ziel.scopeType === 'team' ? input.ziel.teamId : null;

  const res = await db.query<TeamTemplateDbZeile>(
    `INSERT INTO team_templates (
       id, scope_type, owner_user_uuid, club_id, team_id, published,
       name, description, category, domain,
       template_json, sample_data_json, base_pdf_storage_key,
       created_by, updated_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $14)
     RETURNING ${SELECT_SPALTEN}`,
    [
      id,
      input.ziel.scopeType,
      ownerUserUuid,
      clubId,
      teamId,
      published,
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
         updated_by = ${p(9)},
         updated_at = ${p(10)}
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
 * Copy-on-Import: Übernimmt ein Katalog-Template als eigenständige Kopie im User- oder Team-Scope.
 * Team-Importe starten standardmäßig als Entwurf (published = false) bis zur Freigabe durch den Ersteller/Admin.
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

  const id = `tpl-${crypto.randomUUID().slice(0, 12)}`;
  const ownerUserUuid = params.ziel.scopeType === 'user' ? params.ziel.ownerUserUuid : null;
  const clubId = params.ziel.scopeType === 'team' ? params.ziel.clubId : null;
  const teamId = params.ziel.scopeType === 'team' ? params.ziel.teamId : null;

  const res = await db.query<TeamTemplateDbZeile>(
    `INSERT INTO team_templates (
       id, scope_type, owner_user_uuid, club_id, team_id, published,
       name, description, category, domain,
       template_json, sample_data_json, catalog_source_id, catalog_template_id,
       catalog_version, created_by, updated_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14, $15, $16, $16)
     RETURNING ${SELECT_SPALTEN}`,
    [
      id,
      params.ziel.scopeType,
      ownerUserUuid,
      clubId,
      teamId,
      published,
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
