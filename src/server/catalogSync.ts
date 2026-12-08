import crypto from 'node:crypto';
import type { Template } from '@pdfme/common';
import type { PluginDbScope } from '@sidelineos/plugin-sdk';
import {
  MAX_KATALOG_BYTES,
  MAX_TEMPLATE_BYTES,
  loeseKatalogAssetUrlAuf,
  validiereKatalogDokument,
  validierePdfmeTemplateJson,
  type KatalogDokument,
  type KatalogTemplateEintrag,
} from '../shared/catalogContract.ts';
import { pruefeSichereHttpsUrl, sichererHttpsAbruf, type DnsLookupFn } from './urlGuard.ts';

export const STANDARD_KATALOG_QUELLE_ID = 'official';
export const STANDARD_KATALOG_LABEL = 'Offizieller SidelineOS PDF-Katalog';
export const STANDARD_KATALOG_URL =
  'https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json';
export const STANDARD_CACHE_TTL_MINUTEN = 30;
export const MIN_CACHE_TTL_MINUTEN = 5;
export const MAX_CACHE_TTL_MINUTEN = 1440;

export class PdfmeBackendFehler extends Error {
  readonly status: number;
  readonly code: string;

  constructor(nachricht: string, status = 400, code = 'BAD_REQUEST') {
    super(nachricht);
    this.name = 'PdfmeBackendFehler';
    this.status = status;
    this.code = code;
  }
}

export interface PdfmeServerDeps {
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  now?: () => Date;
  defaultCatalogUrl?: string;
}

export interface KatalogQuelleDatensatz {
  id: string;
  label: string;
  url: string;
  kind: 'official' | 'custom';
  enabled: boolean;
  cacheTtlMinutes: number;
  etag: string | null;
  lastFetchedAt: string | null;
  lastError: string | null;
  templateCount: number;
  createdAt: string;
}

interface KatalogQuelleDbZeile {
  id: string;
  label: string;
  url: string;
  kind: string;
  enabled: boolean;
  cache_ttl_minutes: number;
  etag: string | null;
  last_fetched_at: string | Date | null;
  last_error: string | null;
  cached_catalog_json: unknown;
  created_at: string | Date;
}

export interface KatalogTemplateMitQuelle extends KatalogTemplateEintrag {
  sourceId: string;
  sourceLabel: string;
}

function formatIso(wert: string | Date | null | undefined): string | null {
  if (!wert) return null;
  return wert instanceof Date ? wert.toISOString() : String(wert);
}

function parseGecachterKatalog(raw: unknown): KatalogDokument | null {
  if (!raw) return null;
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return validiereKatalogDokument(obj);
  } catch {
    return null;
  }
}

function mappeQuelle(zeile: KatalogQuelleDbZeile): KatalogQuelleDatensatz {
  const katalog = parseGecachterKatalog(zeile.cached_catalog_json);
  return {
    id: zeile.id,
    label: zeile.label,
    url: zeile.url,
    kind: zeile.kind === 'official' ? 'official' : 'custom',
    enabled: Boolean(zeile.enabled),
    cacheTtlMinutes: Number(zeile.cache_ttl_minutes) || STANDARD_CACHE_TTL_MINUTEN,
    etag: zeile.etag ?? null,
    lastFetchedAt: formatIso(zeile.last_fetched_at),
    lastError: zeile.last_error ?? null,
    templateCount: katalog?.templates.length ?? 0,
    createdAt: formatIso(zeile.created_at) ?? new Date(0).toISOString(),
  };
}

function bereinigeTtlMinuten(wert: unknown, fallback = STANDARD_CACHE_TTL_MINUTEN): number {
  if (wert === undefined || wert === null || wert === '') return fallback;
  const num = Number(wert);
  if (!Number.isInteger(num) || num < MIN_CACHE_TTL_MINUTEN || num > MAX_CACHE_TTL_MINUTEN) {
    throw new PdfmeBackendFehler(
      `cacheTtlMinutes muss zwischen ${MIN_CACHE_TTL_MINUTEN} und ${MAX_CACHE_TTL_MINUTEN} liegen.`,
      400,
      'INVALID_TTL'
    );
  }
  return num;
}

/**
 * Stellt sicher, dass der offizielle Standard-Katalog idempotent in catalog_sources vorhanden ist.
 */
export async function stelleStandardQuelleSicher(
  db: PluginDbScope,
  deps: PdfmeServerDeps = {}
): Promise<void> {
  const zielUrl = (
    deps.defaultCatalogUrl ??
    process.env.PDFME_DEFAULT_CATALOG_URL ??
    STANDARD_KATALOG_URL
  ).trim();

  const geprueft = pruefeSichereHttpsUrl(zielUrl);
  await db.query(
    `INSERT INTO catalog_sources (id, label, url, kind, enabled, cache_ttl_minutes)
     VALUES ($1, $2, $3, 'official', TRUE, $4)
     ON CONFLICT (id) DO NOTHING`,
    [STANDARD_KATALOG_QUELLE_ID, STANDARD_KATALOG_LABEL, geprueft.toString(), STANDARD_CACHE_TTL_MINUTEN]
  );
}

export async function listeKatalogQuellen(
  db: PluginDbScope,
  deps: PdfmeServerDeps = {}
): Promise<KatalogQuelleDatensatz[]> {
  await stelleStandardQuelleSicher(db, deps);
  const res = await db.query<KatalogQuelleDbZeile>(
    `SELECT id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
            last_error, cached_catalog_json, created_at
     FROM catalog_sources
     ORDER BY CASE WHEN kind = 'official' THEN 0 ELSE 1 END, created_at ASC`
  );
  return res.rows.map(mappeQuelle);
}

export async function erstelleKatalogQuelle(
  db: PluginDbScope,
  input: { label?: unknown; url?: unknown; cacheTtlMinutes?: unknown },
  deps: PdfmeServerDeps = {}
): Promise<KatalogQuelleDatensatz> {
  await stelleStandardQuelleSicher(db, deps);

  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (!label || label.length > 100) {
    throw new PdfmeBackendFehler('Name der Katalog-Quelle (1–100 Zeichen) ist erforderlich.', 400, 'INVALID_LABEL');
  }
  if (typeof input.url !== 'string' || !input.url.trim()) {
    throw new PdfmeBackendFehler('Katalog-URL ist erforderlich.', 400, 'INVALID_URL');
  }

  const gepruefteUrl = pruefeSichereHttpsUrl(input.url).toString();
  const ttl = bereinigeTtlMinuten(input.cacheTtlMinutes);
  const id = `src-${crypto.randomUUID().slice(0, 12)}`;

  const vorhanden = await db.query<{ id: string }>(
    `SELECT id FROM catalog_sources WHERE url = $1`,
    [gepruefteUrl]
  );
  if (vorhanden.rows.length > 0) {
    throw new PdfmeBackendFehler('Diese Katalog-URL ist bereits registriert.', 409, 'DUPLICATE_SOURCE');
  }

  const res = await db.query<KatalogQuelleDbZeile>(
    `INSERT INTO catalog_sources (id, label, url, kind, enabled, cache_ttl_minutes)
     VALUES ($1, $2, $3, 'custom', TRUE, $4)
     RETURNING id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
               last_error, cached_catalog_json, created_at`,
    [id, label, gepruefteUrl, ttl]
  );
  return mappeQuelle(res.rows[0]);
}

export async function aktualisiereKatalogQuelle(
  db: PluginDbScope,
  sourceId: string,
  patch: { label?: unknown; url?: unknown; enabled?: unknown; cacheTtlMinutes?: unknown },
  deps: PdfmeServerDeps = {}
): Promise<KatalogQuelleDatensatz> {
  await stelleStandardQuelleSicher(db, deps);
  const bestehend = await db.query<KatalogQuelleDbZeile>(
    `SELECT id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
            last_error, cached_catalog_json, created_at
     FROM catalog_sources WHERE id = $1`,
    [sourceId]
  );
  const aktuell = bestehend.rows[0];
  if (!aktuell) {
    throw new PdfmeBackendFehler('Katalog-Quelle nicht gefunden.', 404, 'SOURCE_NOT_FOUND');
  }

  const neuesLabel =
    patch.label !== undefined
      ? typeof patch.label === 'string' && patch.label.trim().length > 0 && patch.label.trim().length <= 100
        ? patch.label.trim()
        : (() => {
            throw new PdfmeBackendFehler('Ungültiger Quellen-Name.', 400, 'INVALID_LABEL');
          })()
      : aktuell.label;

  const neueUrl =
    patch.url !== undefined
      ? typeof patch.url === 'string'
        ? pruefeSichereHttpsUrl(patch.url).toString()
        : (() => {
            throw new PdfmeBackendFehler('Ungültige Katalog-URL.', 400, 'INVALID_URL');
          })()
      : aktuell.url;

  const neuerStatus =
    patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(aktuell.enabled);
  const neuerTtl =
    patch.cacheTtlMinutes !== undefined
      ? bereinigeTtlMinuten(patch.cacheTtlMinutes, aktuell.cache_ttl_minutes)
      : aktuell.cache_ttl_minutes;

  const urlGeaendert = neueUrl !== aktuell.url;

  const res = await db.query<KatalogQuelleDbZeile>(
    `UPDATE catalog_sources
     SET label = $2,
         url = $3,
         enabled = $4,
         cache_ttl_minutes = $5,
         etag = CASE WHEN $6 THEN NULL ELSE etag END,
         last_fetched_at = CASE WHEN $6 THEN NULL ELSE last_fetched_at END,
         cached_catalog_json = CASE WHEN $6 THEN NULL ELSE cached_catalog_json END,
         last_error = CASE WHEN $6 THEN NULL ELSE last_error END
     WHERE id = $1
     RETURNING id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
               last_error, cached_catalog_json, created_at`,
    [sourceId, neuesLabel, neueUrl, neuerStatus, neuerTtl, urlGeaendert]
  );
  return mappeQuelle(res.rows[0]);
}

export async function loescheKatalogQuelle(
  db: PluginDbScope,
  sourceId: string,
  deps: PdfmeServerDeps = {}
): Promise<boolean> {
  await stelleStandardQuelleSicher(db, deps);
  if (sourceId === STANDARD_KATALOG_QUELLE_ID) {
    throw new PdfmeBackendFehler(
      'Der offizielle Standard-Katalog kann deaktiviert, aber nicht gelöscht werden.',
      400,
      'OFFICIAL_SOURCE_PROTECTED'
    );
  }
  const res = await db.query(`DELETE FROM catalog_sources WHERE id = $1`, [sourceId]);
  return res.rowCount > 0;
}

/**
 * Synchronisiert eine einzelne Katalog-Quelle per HTTPS + ETag (304 Not Modified)
 * und validiert das JSON strikt gegen catalogContract.ts.
 */
export async function synchronisiereKatalogQuelle(
  db: PluginDbScope,
  sourceId: string,
  deps: PdfmeServerDeps = {}
): Promise<{ source: KatalogQuelleDatensatz; notModified: boolean }> {
  await stelleStandardQuelleSicher(db, deps);
  const now = (deps.now ?? (() => new Date()))();

  const res = await db.query<KatalogQuelleDbZeile>(
    `SELECT id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
            last_error, cached_catalog_json, created_at
     FROM catalog_sources WHERE id = $1`,
    [sourceId]
  );
  const quelle = res.rows[0];
  if (!quelle) {
    throw new PdfmeBackendFehler('Katalog-Quelle nicht gefunden.', 404, 'SOURCE_NOT_FOUND');
  }

  try {
    const antwort = await sichererHttpsAbruf(quelle.url, {
      etag: quelle.etag,
      maxBytes: MAX_KATALOG_BYTES,
      fetchFn: deps.fetchFn,
      dnsLookup: deps.dnsLookup,
    });

    if (antwort.notModified) {
      const updated = await db.query<KatalogQuelleDbZeile>(
        `UPDATE catalog_sources
         SET last_fetched_at = $2, last_error = NULL, etag = $3
         WHERE id = $1
         RETURNING id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
                   last_error, cached_catalog_json, created_at`,
        [sourceId, now.toISOString(), antwort.etag]
      );
      return { source: mappeQuelle(updated.rows[0]), notModified: true };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(antwort.buffer.toString('utf8'));
    } catch {
      throw new PdfmeBackendFehler('Katalog-Antwort enthält ungültiges JSON.', 422, 'INVALID_CATALOG_JSON');
    }

    const katalog = validiereKatalogDokument(parsed);
    const updated = await db.query<KatalogQuelleDbZeile>(
      `UPDATE catalog_sources
       SET etag = $2,
           last_fetched_at = $3,
           last_error = NULL,
           cached_catalog_json = $4::jsonb
       WHERE id = $1
       RETURNING id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
                 last_error, cached_catalog_json, created_at`,
      [sourceId, antwort.etag, now.toISOString(), JSON.stringify(katalog)]
    );
    return { source: mappeQuelle(updated.rows[0]), notModified: false };
  } catch (err) {
    const fehlerText = err instanceof Error ? err.message : 'Unbekannter Sync-Fehler';
    await db.query(
      `UPDATE catalog_sources SET last_error = $2 WHERE id = $1`,
      [sourceId, fehlerText]
    );
    throw err;
  }
}

export async function synchronisiereAlleAktivenQuellen(
  db: PluginDbScope,
  deps: PdfmeServerDeps = {}
): Promise<{
  results: Array<{ sourceId: string; ok: boolean; notModified?: boolean; error?: string }>;
}> {
  await stelleStandardQuelleSicher(db, deps);
  const quellen = await db.query<KatalogQuelleDbZeile>(
    `SELECT id FROM catalog_sources WHERE enabled = TRUE ORDER BY created_at ASC`
  );

  const results: Array<{ sourceId: string; ok: boolean; notModified?: boolean; error?: string }> = [];
  for (const q of quellen.rows) {
    try {
      const r = await synchronisiereKatalogQuelle(db, q.id, deps);
      results.push({ sourceId: q.id, ok: true, notModified: r.notModified });
    } catch (err) {
      results.push({
        sourceId: q.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { results };
}

/**
 * Liefert alle Katalog-Templates aus aktiven Quellen.
 * Quellen mit abgelaufenem Cache-TTL werden automatisch via ETag aufgefrischt;
 * schlägt ein Netzwerkabruf fehl, bleiben bereits gecachte Vorlagen weiter nutzbar.
 */
export async function holeKatalogTemplatesMitTtl(
  db: PluginDbScope,
  deps: PdfmeServerDeps = {},
  optionen: { forceRefresh?: boolean } = {}
): Promise<{
  templates: KatalogTemplateMitQuelle[];
  sources: KatalogQuelleDatensatz[];
}> {
  await stelleStandardQuelleSicher(db, deps);
  const nowMs = (deps.now ?? (() => new Date()))().getTime();

  const initial = await db.query<KatalogQuelleDbZeile>(
    `SELECT id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
            last_error, cached_catalog_json, created_at
     FROM catalog_sources
     WHERE enabled = TRUE
     ORDER BY CASE WHEN kind = 'official' THEN 0 ELSE 1 END, created_at ASC`
  );

  for (const zeile of initial.rows) {
    const ttlMs = (Number(zeile.cache_ttl_minutes) || STANDARD_CACHE_TTL_MINUTEN) * 60_000;
    const letzterAbrufMs = zeile.last_fetched_at ? new Date(zeile.last_fetched_at).getTime() : 0;
    const abgelaufen =
      optionen.forceRefresh || !zeile.cached_catalog_json || nowMs - letzterAbrufMs >= ttlMs;

    if (abgelaufen) {
      try {
        await synchronisiereKatalogQuelle(db, zeile.id, deps);
      } catch {
        // Fehler wird bereits in last_error protokolliert; Fallback auf vorhandenen Cache
      }
    }
  }

  const aktuell = await db.query<KatalogQuelleDbZeile>(
    `SELECT id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
            last_error, cached_catalog_json, created_at
     FROM catalog_sources
     WHERE enabled = TRUE
     ORDER BY CASE WHEN kind = 'official' THEN 0 ELSE 1 END, created_at ASC`
  );

  const templates: KatalogTemplateMitQuelle[] = [];
  for (const zeile of aktuell.rows) {
    const katalog = parseGecachterKatalog(zeile.cached_catalog_json);
    if (!katalog) continue;
    for (const eintrag of katalog.templates) {
      templates.push({
        ...eintrag,
        sourceId: zeile.id,
        sourceLabel: zeile.label,
      });
    }
  }

  return {
    templates,
    sources: aktuell.rows.map(mappeQuelle),
  };
}

/**
 * Lädt template.json + optionale sample-data.json eines Katalog-Eintrags,
 * verifiziert den SHA-256-Hash gegen den Katalog-Index und validiert das pdfme-Schema.
 */
export async function ladeKatalogTemplateInhalt(
  db: PluginDbScope,
  params: { sourceId: string; templateId: string },
  deps: PdfmeServerDeps = {}
): Promise<{
  eintrag: KatalogTemplateEintrag;
  templateJson: Template;
  sampleData: Record<string, string>[];
}> {
  await stelleStandardQuelleSicher(db, deps);
  const res = await db.query<KatalogQuelleDbZeile>(
    `SELECT id, label, url, kind, enabled, cache_ttl_minutes, etag, last_fetched_at,
            last_error, cached_catalog_json, created_at
     FROM catalog_sources WHERE id = $1 AND enabled = TRUE`,
    [params.sourceId]
  );
  const quelle = res.rows[0];
  if (!quelle) {
    throw new PdfmeBackendFehler('Aktive Katalog-Quelle nicht gefunden.', 404, 'SOURCE_NOT_FOUND');
  }

  const katalog = parseGecachterKatalog(quelle.cached_catalog_json);
  if (!katalog) {
    throw new PdfmeBackendFehler(
      'Katalog-Quelle wurde noch nicht synchronisiert.',
      409,
      'CATALOG_NOT_SYNCED'
    );
  }

  const eintrag = katalog.templates.find((t) => t.id === params.templateId);
  if (!eintrag) {
    throw new PdfmeBackendFehler('Template im Katalog nicht gefunden.', 404, 'CATALOG_TEMPLATE_NOT_FOUND');
  }

  const templateUrl = loeseKatalogAssetUrlAuf(quelle.url, eintrag.templatePath);
  const templateAntwort = await sichererHttpsAbruf(templateUrl, {
    maxBytes: MAX_TEMPLATE_BYTES,
    fetchFn: deps.fetchFn,
    dnsLookup: deps.dnsLookup,
  });

  const berechneterHash = crypto
    .createHash('sha256')
    .update(templateAntwort.buffer)
    .digest('hex');
  if (berechneterHash !== eintrag.sha256) {
    throw new PdfmeBackendFehler(
      `Integritätsprüfung fehlgeschlagen: SHA-256 von "${eintrag.id}" stimmt nicht mit dem Katalog überein.`,
      422,
      'SHA256_MISMATCH'
    );
  }

  let rawTemplate: unknown;
  try {
    rawTemplate = JSON.parse(templateAntwort.buffer.toString('utf8'));
  } catch {
    throw new PdfmeBackendFehler('Geladenes Katalog-Template enthält ungültiges JSON.', 422, 'INVALID_TEMPLATE_JSON');
  }

  const templateJson = validierePdfmeTemplateJson(rawTemplate);

  let sampleData: Record<string, string>[] = [];
  if (eintrag.sampleDataPath) {
    try {
      const sampleUrl = loeseKatalogAssetUrlAuf(quelle.url, eintrag.sampleDataPath);
      const sampleAntwort = await sichererHttpsAbruf(sampleUrl, {
        maxBytes: MAX_KATALOG_BYTES,
        fetchFn: deps.fetchFn,
        dnsLookup: deps.dnsLookup,
      });
      const parsedSample = JSON.parse(sampleAntwort.buffer.toString('utf8'));
      if (Array.isArray(parsedSample)) {
        sampleData = parsedSample as Record<string, string>[];
      }
    } catch {
      // Optionale Beispieldaten dürfen den Import nicht blockieren
    }
  }

  return { eintrag, templateJson, sampleData };
}
