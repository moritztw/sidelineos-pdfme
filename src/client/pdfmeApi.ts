import type { Template } from '@pdfme/common';
import type {
  GrantPermission,
  PrincipalRef,
  ResourceGrantRecord,
  SpaceLockInfo,
  SpaceStatus,
} from '@sidelineos/plugin-sdk';
import type { KatalogKategorie, KatalogTemplateEintrag } from '../shared/catalogContract.ts';
import type { TemplateFeldInfo } from '../shared/pdfmePlugins.ts';

export type ApiFetchFn = (subPfad: string, init?: RequestInit) => Promise<Response>;
export type TemplateScopeTypDto = 'user' | 'space';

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
  scopeType: TemplateScopeTypDto;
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
  sharedViaGrant?: boolean;
  grantPermission?: GrantPermission;
}

export interface ExportTemplateDto {
  id: string;
  scopeType: TemplateScopeTypDto;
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

export interface ExportHandoffErgebnisDto {
  handoffId: string;
  templateId: string;
  templateName: string;
  scopeType: TemplateScopeTypDto;
  spaceId: string | null;
  sourceModule: string;
  fileName: string | null;
  expiresAt: string;
  openQuery: string;
}

export interface ExportHandoffDetailDto {
  handoff: {
    id: string;
    userUuid: string;
    templateId: string;
    sourceModule: string;
    fileName: string | null;
    inputs: Record<string, string>[];
    expiresAt: string;
    createdAt: string;
  };
  template: TeamTemplateDto;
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

export const SCOPE_LABELS: Record<TemplateScopeTypDto, string> = {
  user: 'Persönlich',
  space: 'Space',
};

export class PdfmeApiFehler extends Error {
  readonly status: number;
  readonly code: string;
  readonly lockOwnerNode?: string | null;
  readonly lockExpiresAt?: string | null;

  constructor(
    nachricht: string,
    status: number,
    code = 'API_ERROR',
    lockInfo?: { lockOwnerNode?: string | null; lockExpiresAt?: string | null }
  ) {
    super(nachricht);
    this.name = 'PdfmeApiFehler';
    this.status = status;
    this.code = code;
    this.lockOwnerNode = lockInfo?.lockOwnerNode;
    this.lockExpiresAt = lockInfo?.lockExpiresAt;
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
    throw new PdfmeApiFehler(meldung, res.status, code, {
      lockOwnerNode: typeof obj.lockOwnerNode === 'string' ? obj.lockOwnerNode : null,
      lockExpiresAt: typeof obj.lockExpiresAt === 'string' ? obj.lockExpiresAt : null,
    });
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
// User- & Space-Scope API (/api/v3/plugins/pdfme/me/* & /spaces/:spaceId/*)
// =============================================================================

export async function ladeTeamTemplatesApi(apiFetch: ApiFetchFn): Promise<{
  templates: TeamTemplateDto[];
  isReadOnly: boolean;
  canDesign?: boolean;
  scopeType?: TemplateScopeTypDto;
  spaceStatus?: SpaceStatus | null;
  lockInfo?: SpaceLockInfo | null;
}> {
  return apiJson(apiFetch, '/templates');
}

export async function ladeGeteilteTemplatesApi(
  apiFetch: ApiFetchFn
): Promise<TeamTemplateDto[]> {
  const data = await apiJson<{ templates: TeamTemplateDto[] }>(apiFetch, '/templates/shared');
  return data.templates ?? [];
}

export async function ladeTemplateGrantsApi(
  apiFetch: ApiFetchFn,
  templateId: string
): Promise<ResourceGrantRecord[]> {
  const data = await apiJson<{ grants: ResourceGrantRecord[] }>(
    apiFetch,
    `/templates/${encodeURIComponent(templateId)}/grants`
  );
  return data.grants ?? [];
}

export async function erstelleTemplateGrantApi(
  apiFetch: ApiFetchFn,
  templateId: string,
  payload: {
    grantee: PrincipalRef;
    permission?: GrantPermission;
    expiresAt?: string | null;
  }
): Promise<ResourceGrantRecord> {
  const data = await apiJson<{ grant: ResourceGrantRecord }>(
    apiFetch,
    `/templates/${encodeURIComponent(templateId)}/grants`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return data.grant;
}

export async function entzieheTemplateGrantApi(
  apiFetch: ApiFetchFn,
  templateId: string,
  grantee: PrincipalRef
): Promise<boolean> {
  const data = await apiJson<{ revoked: boolean }>(
    apiFetch,
    `/templates/${encodeURIComponent(templateId)}/grants`,
    {
      method: 'DELETE',
      body: JSON.stringify({ grantee }),
    }
  );
  return Boolean(data.revoked);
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
    targetModules?: string[];
  }
): Promise<TeamTemplateDto> {
  const data = await apiJson<{ template: TeamTemplateDto }>(apiFetch, '/templates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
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
    targetModules?: string[];
  }
): Promise<TeamTemplateDto> {
  const data = await apiJson<{ template: TeamTemplateDto }>(
    apiFetch,
    `/templates/${encodeURIComponent(templateId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
  return data.template;
}

export async function loescheTeamTemplateApi(
  apiFetch: ApiFetchFn,
  templateId: string
): Promise<void> {
  await apiJson<{ deleted: boolean }>(
    apiFetch,
    `/templates/${encodeURIComponent(templateId)}`,
    { method: 'DELETE' }
  );
}

export interface RenderErgebnisDto {
  templateId: string;
  templateName: string;
  scopeType?: TemplateScopeTypDto;
  spaceId?: string | null;
  mimeType: 'application/pdf';
  fileName: string;
  byteLength: number;
  pageCount: number;
  pdfBase64: string;
  generatedAt: string;
}

export async function importiereKatalogTemplateApi(
  apiFetch: ApiFetchFn,
  payload: {
    sourceId: string;
    catalogTemplateId: string;
    name?: string;
    targetModules?: string[];
  }
): Promise<TeamTemplateDto> {
  const data = await apiJson<{ template: TeamTemplateDto }>(
    apiFetch,
    '/templates/import-catalog',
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
  payload: { inputs?: Record<string, unknown>[]; fileName?: string } = {}
): Promise<RenderErgebnisDto> {
  return apiJson<RenderErgebnisDto>(
    apiFetch,
    `/templates/${encodeURIComponent(templateId)}/render`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

// =============================================================================
// Cross-Plugin Export-API v3 (ebenenübergreifend: user + Space-Pfad + Grants)
// =============================================================================

export async function ladeExportTemplatesApi(
  apiFetch: ApiFetchFn,
  moduleId?: string
): Promise<{
  module: string | null;
  includedScopes: string[];
  includedSpaceIds: string[];
  templates: ExportTemplateDto[];
}> {
  const query = moduleId ? `?module=${encodeURIComponent(moduleId)}` : '';
  return apiJson(apiFetch, `/export/templates${query}`);
}

export async function rendereExportTemplateApi(
  apiFetch: ApiFetchFn,
  templateId: string,
  payload: { inputs?: Record<string, unknown>[]; fileName?: string } = {}
): Promise<RenderErgebnisDto> {
  return apiJson<RenderErgebnisDto>(
    apiFetch,
    `/export/templates/${encodeURIComponent(templateId)}/render`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function erstelleExportHandoffApi(
  apiFetch: ApiFetchFn,
  payload: {
    templateId: string;
    sourceModule: string;
    inputs: Record<string, unknown>[];
    fileName?: string;
  }
): Promise<ExportHandoffErgebnisDto> {
  return apiJson<ExportHandoffErgebnisDto>(apiFetch, '/export/handoffs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function ladeExportHandoffApi(
  apiFetch: ApiFetchFn,
  handoffId: string
): Promise<ExportHandoffDetailDto> {
  return apiJson<ExportHandoffDetailDto>(
    apiFetch,
    `/export/handoffs/${encodeURIComponent(handoffId)}`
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
