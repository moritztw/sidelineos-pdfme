import type { Template } from '@pdfme/common';
import type { KatalogKategorie, KatalogTemplateEintrag } from '../shared/catalogContract.ts';

export type ApiFetchFn = (subPfad: string, init?: RequestInit) => Promise<Response>;

export interface KatalogQuelleDto {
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

export interface KatalogTemplateDto extends KatalogTemplateEintrag {
  sourceId: string;
  sourceLabel: string;
}

export interface TeamTemplateDto {
  id: string;
  scopeType: 'user' | 'team';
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

export interface SyncEinzelErgebnisDto {
  sourceId: string;
  ok: boolean;
  notModified?: boolean;
  error?: string;
}

export const KATEGORIE_LABELS: Record<KatalogKategorie, string> = {
  roster: 'Kader',
  gameday: 'Spieltag',
  playbook: 'Playbook',
  attendance: 'Anwesenheit',
  general: 'Allgemein',
};

export class PdfmeApiFehler extends Error {
  readonly status: number;
  readonly code: string;

  constructor(nachricht: string, status: number, code = 'API_ERROR') {
    super(nachricht);
    this.name = 'PdfmeApiFehler';
    this.status = status;
    this.code = code;
  }
}

async function apiJson<T>(
  apiFetch: ApiFetchFn,
  pfad: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await apiFetch(pfad, { ...init, headers });
  let payload: unknown = null;
  try {
    const text = await res.text();
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }

  if (!res.ok) {
    const obj =
      payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    const meldung =
      typeof obj.fehler === 'string'
        ? obj.fehler
        : typeof obj.error === 'string'
          ? obj.error
          : `Anfrage fehlgeschlagen (HTTP ${res.status}).`;
    const code = typeof obj.code === 'string' ? obj.code : 'HTTP_ERROR';
    throw new PdfmeApiFehler(meldung, res.status, code);
  }

  return payload as T;
}

// =============================================================================
// System-Scope API (/admin/system/pdfme-catalog)
// =============================================================================

export async function ladeKatalogQuellen(apiFetch: ApiFetchFn): Promise<KatalogQuelleDto[]> {
  const data = await apiJson<{ sources: KatalogQuelleDto[] }>(apiFetch, '/catalog-sources');
  return data.sources ?? [];
}

export async function erstelleKatalogQuelleApi(
  apiFetch: ApiFetchFn,
  input: { label: string; url: string; cacheTtlMinutes: number }
): Promise<KatalogQuelleDto> {
  const data = await apiJson<{ source: KatalogQuelleDto }>(apiFetch, '/catalog-sources', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.source;
}

export async function aktualisiereKatalogQuelleApi(
  apiFetch: ApiFetchFn,
  sourceId: string,
  patch: { label?: string; url?: string; enabled?: boolean; cacheTtlMinutes?: number }
): Promise<KatalogQuelleDto> {
  const data = await apiJson<{ source: KatalogQuelleDto }>(
    apiFetch,
    `/catalog-sources/${encodeURIComponent(sourceId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
  return data.source;
}

export async function loescheKatalogQuelleApi(
  apiFetch: ApiFetchFn,
  sourceId: string
): Promise<void> {
  await apiJson<{ deleted: boolean }>(
    apiFetch,
    `/catalog-sources/${encodeURIComponent(sourceId)}`,
    { method: 'DELETE' }
  );
}

export async function synchronisiereQuelleApi(
  apiFetch: ApiFetchFn,
  sourceId: string
): Promise<{ source: KatalogQuelleDto; notModified: boolean }> {
  return apiJson<{ source: KatalogQuelleDto; notModified: boolean }>(
    apiFetch,
    `/catalog-sources/${encodeURIComponent(sourceId)}/sync`,
    { method: 'POST' }
  );
}

export async function synchronisiereAlleQuellenApi(
  apiFetch: ApiFetchFn
): Promise<{ results: SyncEinzelErgebnisDto[]; sources: KatalogQuelleDto[] }> {
  return apiJson<{ results: SyncEinzelErgebnisDto[]; sources: KatalogQuelleDto[] }>(
    apiFetch,
    '/catalog-sources/sync-all',
    { method: 'POST' }
  );
}

export async function ladeKatalogTemplatesApi(
  apiFetch: ApiFetchFn,
  optionen: { forceRefresh?: boolean } = {}
): Promise<{ templates: KatalogTemplateDto[]; sources: KatalogQuelleDto[] }> {
  const query = optionen.forceRefresh ? '?refresh=1' : '';
  return apiJson<{ templates: KatalogTemplateDto[]; sources: KatalogQuelleDto[] }>(
    apiFetch,
    `/catalog-templates${query}`
  );
}

// =============================================================================
// Team-/Club-Scope API (/admin/club/pdfme-templates)
// =============================================================================

function mitTeamQuery(pfad: string, teamId?: string): string {
  if (!teamId) return pfad;
  const sep = pfad.includes('?') ? '&' : '?';
  return `${pfad}${sep}teamId=${encodeURIComponent(teamId)}`;
}

export async function ladeTeamTemplatesApi(
  apiFetch: ApiFetchFn,
  teamId?: string
): Promise<{
  templates: TeamTemplateDto[];
  isReadOnly: boolean;
  canDesign?: boolean;
  scopeType?: 'user' | 'team';
}> {
  return apiJson<{
    templates: TeamTemplateDto[];
    isReadOnly: boolean;
    canDesign?: boolean;
    scopeType?: 'user' | 'team';
  }>(apiFetch, mitTeamQuery('/templates', teamId));
}

export async function erstelleTeamTemplateApi(
  apiFetch: ApiFetchFn,
  payload: {
    name: string;
    description?: string;
    category: KatalogKategorie;
    domain?: string;
    templateJson: Template;
    sampleData?: Record<string, string>[];
    published?: boolean;
  },
  teamId?: string
): Promise<TeamTemplateDto> {
  const data = await apiJson<{ template: TeamTemplateDto }>(
    apiFetch,
    mitTeamQuery('/templates', teamId),
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return data.template;
}

export async function aktualisiereTeamTemplateApi(
  apiFetch: ApiFetchFn,
  templateId: string,
  patch: {
    name?: string;
    description?: string;
    category?: KatalogKategorie;
    domain?: string;
    templateJson?: Template;
    sampleData?: Record<string, string>[];
    published?: boolean;
  },
  teamId?: string
): Promise<TeamTemplateDto> {
  const data = await apiJson<{ template: TeamTemplateDto }>(
    apiFetch,
    mitTeamQuery(`/templates/${encodeURIComponent(templateId)}`, teamId),
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
  return data.template;
}

export async function loescheTeamTemplateApi(
  apiFetch: ApiFetchFn,
  templateId: string,
  teamId?: string
): Promise<void> {
  await apiJson<{ deleted: boolean }>(
    apiFetch,
    mitTeamQuery(`/templates/${encodeURIComponent(templateId)}`, teamId),
    { method: 'DELETE' }
  );
}

export interface RenderErgebnisDto {
  templateId: string;
  templateName: string;
  mimeType: 'application/pdf';
  fileName: string;
  byteLength: number;
  pageCount: number;
  pdfBase64: string;
  generatedAt: string;
}

export async function importiereKatalogTemplateApi(
  apiFetch: ApiFetchFn,
  payload: { sourceId: string; catalogTemplateId: string; name?: string },
  teamId?: string
): Promise<TeamTemplateDto> {
  const data = await apiJson<{ template: TeamTemplateDto }>(
    apiFetch,
    mitTeamQuery('/templates/import-catalog', teamId),
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return data.template;
}

export async function rendereTemplateUeberServerApi(
  apiFetch: ApiFetchFn,
  templateId: string,
  payload: { inputs?: Record<string, unknown>[]; fileName?: string } = {},
  teamId?: string
): Promise<RenderErgebnisDto> {
  return apiJson<RenderErgebnisDto>(
    apiFetch,
    mitTeamQuery(`/templates/${encodeURIComponent(templateId)}/render`, teamId),
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export function formatiereZeitpunkt(iso: string | null | undefined): string {
  if (!iso) return 'Noch nie';
  const datum = new Date(iso);
  if (Number.isNaN(datum.getTime())) return 'Unbekannt';
  return new Intl.DateTimeFormat('de-DE', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(datum);
}
