import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { erstellePdfmeBackendPlugin } from '../dist/server.js';
import {
  PdfmeApiFehler,
  aktualisiereKatalogQuelleApi,
  aktualisiereTeamTemplateApi,
  entzieheTemplateGrantApi,
  erstelleExportHandoffApi,
  erstelleKatalogQuelleApi,
  erstelleTeamTemplateApi,
  erstelleTemplateGrantApi,
  importiereKatalogTemplateApi,
  ladeExportHandoffApi,
  ladeExportTemplatesApi,
  ladeGeteilteTemplatesApi,
  ladeKatalogQuellen,
  ladeKatalogTemplatesApi,
  ladeTeamTemplatesApi,
  ladeTemplateGrantsApi,
  loescheKatalogQuelleApi,
  loescheTeamTemplateApi,
  rendereExportTemplateApi,
  rendereTemplateUeberServerApi,
  synchronisiereAlleQuellenApi,
  synchronisiereQuelleApi,
} from '../src/client/pdfmeApi.ts';
import { erstelleVorschauBackendStore } from '../src/dev/previewBackendAdapter.ts';
import { SPIKE_STANDARD_TEMPLATE } from '../src/shared/spikeTemplate.ts';
import {
  erstelleDemoSpace,
  erstelleMockDb,
  erstelleMockGrantsStore,
} from './helpers/mockDb.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CATALOG_REPO_DIR = path.join(ROOT_DIR, 'catalog-repo');
const PUBLIC_DNS = async () => [{ address: '185.199.108.133', family: 4 }];

function baueApiFetchBruecke(plugin, scope, ctx) {
  return async (subPfad, init = {}) => {
    const [pfad, queryStr] = subPfad.split('?');
    const query = Object.fromEntries(new URLSearchParams(queryStr ?? ''));
    const body = typeof init.body === 'string' && init.body ? JSON.parse(init.body) : {};
    const antwort = await plugin.handleRequest(
      { method: init.method ?? 'GET', path: pfad, scope, params: {}, query, body },
      ctx
    );
    return new Response(JSON.stringify(antwort.body), {
      status: antwort.status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

test('pdfmeApi Client-Methoden kommunizieren vertragstreu mit dem echten SDK-v3-Backend', async () => {
  const db = erstelleMockDb();
  const grantsStore = erstelleMockGrantsStore();
  const catalogRaw = await fs.readFile(path.join(CATALOG_REPO_DIR, 'catalog.json'), 'utf8');
  const rosterRaw = await fs.readFile(
    path.join(CATALOG_REPO_DIR, 'templates/roster-default/template.json'),
    'utf8'
  );
  const sampleRaw = await fs.readFile(
    path.join(CATALOG_REPO_DIR, 'templates/roster-default/sample-data.json'),
    'utf8'
  );

  const plugin = erstellePdfmeBackendPlugin({
    dnsLookup: PUBLIC_DNS,
    fetchFn: async (url) => {
      const u = String(url);
      if (u.endsWith('/catalog.json')) {
        return new Response(catalogRaw, { status: 200, headers: { etag: '"e2e-v1"' } });
      }
      if (u.endsWith('/templates/roster-default/template.json')) {
        return new Response(rosterRaw, { status: 200 });
      }
      if (u.endsWith('/templates/roster-default/sample-data.json')) {
        return new Response(sampleRaw, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    },
  });

  const spcHerren = erstelleDemoSpace({ id: 'spc-herren', name: 'Herren Tackle' });
  const basisCtx = {
    pluginId: 'pdfme',
    manifest: { id: 'pdfme' },
    db,
    grants: grantsStore.fuerPrincipals(['user:u-1', 'space:spc-herren'], 'space:spc-herren', 'u-1'),
    user: {
      uuid: 'u-1',
      benutzername: 'admin',
      vollerName: 'Admin',
      email: 'admin@example.org',
      istSysadmin: true,
      preferredLocale: 'de',
      metadata: {},
      erstelltAm: '2026-01-01T00:00:00.000Z',
    },
    locale: 'de',
    activeScope: { type: 'space', id: spcHerren.id },
    space: spcHerren,
    spaceBreadcrumbs: [
      { id: 'spc-verein', name: 'Lions e.V.', slug: 'lions', kind: 'club', depth: 0 },
      { id: spcHerren.id, name: spcHerren.name, slug: spcHerren.slug, kind: 'team', depth: 1 },
    ],
    effectiveRole: 'SPACE_ADMIN',
    userTags: [],
    memberSpaces: [],
    isReadOnly: false,
    lockInfo: null,
    hasPermission: () => true,
    hasApprovedCapability: () => false,
  };

  const sysFetch = baueApiFetchBruecke(plugin, 'system', basisCtx);
  const spaceFetch = baueApiFetchBruecke(plugin, 'space', basisCtx);
  const archivFetch = baueApiFetchBruecke(plugin, 'space', {
    ...basisCtx,
    isReadOnly: true,
    space: erstelleDemoSpace({ id: 'spc-herren', status: 'ARCHIVED' }),
  });
  const lockedFetch = baueApiFetchBruecke(plugin, 'space', {
    ...basisCtx,
    isReadOnly: true,
    space: erstelleDemoSpace({ id: 'spc-herren', status: 'LOCKED', lockOwnerNode: 'camp-node-01' }),
    lockInfo: { ownerNode: 'camp-node-01', expiresAt: '2026-12-31T20:00:00.000Z' },
  });

  // 1. System-Katalog-Flow
  const initialQuellen = await ladeKatalogQuellen(sysFetch);
  assert.equal(initialQuellen.length, 1);
  assert.equal(initialQuellen[0].id, 'official');

  const eigeneQuelle = await erstelleKatalogQuelleApi(sysFetch, {
    label: 'Vereins-Katalog',
    url: 'https://example.org/custom/catalog.json',
    cacheTtlMinutes: 60,
  });
  assert.equal(eigeneQuelle.kind, 'custom');

  const geaendert = await aktualisiereKatalogQuelleApi(sysFetch, eigeneQuelle.id, {
    enabled: false,
    cacheTtlMinutes: 45,
  });
  assert.equal(geaendert.enabled, false);

  const einzelSync = await synchronisiereQuelleApi(sysFetch, 'official');
  assert.equal(einzelSync.source.templateCount, 3);

  const alleSync = await synchronisiereAlleQuellenApi(sysFetch);
  assert.equal(alleSync.results.length, 1);

  await loescheKatalogQuelleApi(sysFetch, eigeneQuelle.id);
  await assert.rejects(() => loescheKatalogQuelleApi(sysFetch, 'official'), PdfmeApiFehler);

  // 2. Space-Flow (Unified Space Model)
  const katalog = await ladeKatalogTemplatesApi(spaceFetch);
  assert.equal(katalog.templates.length, 3);

  const importiert = await importiereKatalogTemplateApi(spaceFetch, {
    sourceId: 'official',
    catalogTemplateId: 'roster-default',
    name: 'Herren Kaderliste',
  });
  assert.equal(importiert.catalogTemplateId, 'roster-default');
  assert.equal(importiert.spaceId, 'spc-herren');

  const eigen = await erstelleTeamTemplateApi(spaceFetch, {
    name: 'Trainingsplan',
    description: 'Wöchentlicher Plan',
    category: 'general',
    templateJson: SPIKE_STANDARD_TEMPLATE,
  });
  assert.equal(eigen.name, 'Trainingsplan');

  const umbenannt = await aktualisiereTeamTemplateApi(spaceFetch, eigen.id, {
    name: 'Trainingsplan 2026',
  });
  assert.equal(umbenannt.name, 'Trainingsplan 2026');

  // 3. Principal-Grants über Client-API
  const grant = await erstelleTemplateGrantApi(spaceFetch, eigen.id, {
    grantee: 'space:spc-offense',
    permission: 'read',
  });
  assert.equal(grant.granteePrincipal, 'space:spc-offense');

  const grantsListe = await ladeTemplateGrantsApi(spaceFetch, eigen.id);
  assert.equal(grantsListe.length, 1);

  const widerrufen = await entzieheTemplateGrantApi(spaceFetch, eigen.id, 'space:spc-offense');
  assert.equal(widerrufen, true);

  // 4. 409 SPACE_ARCHIVED & 423 SPACE_LOCKED prüfen
  await assert.rejects(
    () =>
      erstelleTeamTemplateApi(archivFetch, {
        name: 'Archiviert',
        category: 'general',
        templateJson: SPIKE_STANDARD_TEMPLATE,
      }),
    (err) => err instanceof PdfmeApiFehler && err.status === 409 && err.code === 'SPACE_ARCHIVED'
  );

  await assert.rejects(
    () =>
      erstelleTeamTemplateApi(lockedFetch, {
        name: 'Gesperrt',
        category: 'general',
        templateJson: SPIKE_STANDARD_TEMPLATE,
      }),
    (err) =>
      err instanceof PdfmeApiFehler &&
      err.status === 423 &&
      err.code === 'SPACE_LOCKED' &&
      err.lockOwnerNode === 'camp-node-01'
  );

  // 5. Server-PDF-Render & Löschen
  const renderRes = await rendereTemplateUeberServerApi(spaceFetch, importiert.id, {
    inputs: [{ team_name: 'Lions Herren' }],
    fileName: 'kader-2026',
  });
  assert.equal(renderRes.mimeType, 'application/pdf');
  assert.equal(renderRes.fileName, 'kader-2026.pdf');
  assert.equal(Buffer.from(renderRes.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  await loescheTeamTemplateApi(spaceFetch, eigen.id);
  const nachLoeschen = await ladeTeamTemplatesApi(spaceFetch);
  assert.equal(nachLoeschen.templates.length, 1);
});

test('previewBackendAdapter spiegelt 3-Ebenen-Space-Baum, Grants, Suche und v3-Export für die lokale Vorschau', async () => {
  const store = erstelleVorschauBackendStore();
  const spcVerein = erstelleDemoSpace({ id: 'spc-verein', parentSpaceId: null, depth: 0, kind: 'club', name: 'Lions e.V.' });
  const spcHerren = erstelleDemoSpace({ id: 'spc-herren', parentSpaceId: 'spc-verein', depth: 1, kind: 'team', name: 'Herren' });
  const spcOffense = erstelleDemoSpace({ id: 'spc-offense', parentSpaceId: 'spc-herren', depth: 2, kind: 'unit', name: 'Offense' });

  const breadcrumbsOffense = [
    { id: 'spc-verein', name: 'Lions e.V.', slug: 'lions', kind: 'club', depth: 0 },
    { id: 'spc-herren', name: 'Herren', slug: 'herren', kind: 'team', depth: 1 },
    { id: 'spc-offense', name: 'Offense', slug: 'offense', kind: 'unit', depth: 2 },
  ];
  const memberSpaces = [spcVerein, spcHerren, spcOffense].map((s) => ({
    spaceId: s.id,
    parentSpaceId: s.parentSpaceId,
    rootSpaceId: s.rootSpaceId,
    depth: s.depth,
    slug: s.slug,
    name: s.name,
    kind: s.kind,
    accentColor: s.accentColor,
    status: s.status,
    effectiveRole: 'SPACE_ADMIN',
    tags: [],
  }));

  const user = {
    uuid: 'user-coach-1',
    benutzername: 'coach',
    vollerName: 'Coach',
    email: 'coach@lions.local',
    istSysadmin: true,
    preferredLocale: 'de',
    metadata: {},
    erstelltAm: '',
  };

  const sysFetch = store.erstelleApiFetch({
    scope: 'system',
    space: null,
    spaceBreadcrumbs: [],
    memberSpaces,
    user,
    effectiveRole: null,
  });
  const herrenAdminFetch = store.erstelleApiFetch({
    scope: 'space',
    space: spcHerren,
    spaceBreadcrumbs: breadcrumbsOffense.slice(0, 2),
    memberSpaces,
    user,
    effectiveRole: 'SPACE_ADMIN',
  });
  const herrenMemberFetch = store.erstelleApiFetch({
    scope: 'space',
    space: spcHerren,
    spaceBreadcrumbs: breadcrumbsOffense.slice(0, 2),
    memberSpaces,
    user: { ...user, uuid: 'u-member', istSysadmin: false },
    effectiveRole: 'MEMBER',
  });
  const offenseFetch = store.erstelleApiFetch({
    scope: 'space',
    space: spcOffense,
    spaceBreadcrumbs: breadcrumbsOffense,
    memberSpaces,
    user: { ...user, uuid: 'u-member', istSysadmin: false },
    effectiveRole: 'MEMBER',
  });
  const userFetch = store.erstelleApiFetch({
    scope: 'user',
    space: null,
    spaceBreadcrumbs: [],
    memberSpaces,
    user: { ...user, istSysadmin: false },
    effectiveRole: null,
  });

  const quellen = await ladeKatalogQuellen(sysFetch);
  assert.equal(quellen.length, 1);
  assert.equal(quellen[0].templateCount, 3);

  // Herren-Admin sieht freigegebene Vorlage + Entwurf (2), Member sieht nur freigegebene (1)
  const adminVorher = await ladeTeamTemplatesApi(herrenAdminFetch);
  const memberVorher = await ladeTeamTemplatesApi(herrenMemberFetch);
  assert.equal(adminVorher.templates.length, 2);
  assert.equal(memberVorher.templates.length, 1);

  // Offense-Unit sieht vorbefüllte Principal-Freigabe unter /templates/shared
  const geteilte = await ladeGeteilteTemplatesApi(offenseFetch);
  assert.equal(geteilte.length, 1);
  assert.equal(geteilte[0].id, 'tpl-demo-user-personal');
  assert.equal(geteilte[0].sharedViaGrant, true);

  // Persönlicher Bereich liefert eigene Vorlagen
  const userListe = await ladeTeamTemplatesApi(userFetch);
  assert.equal(userListe.templates.length, 1);
  assert.equal(userListe.templates[0].scopeType, 'user');

  // Cross-Plugin Export v3 in Offense-Unit (Depth 2): erbt Vereins- + Herren- + Offense- + Grant-Vorlagen
  const exportPlaybook = await ladeExportTemplatesApi(offenseFetch, 'playbook');
  assert.ok(exportPlaybook.includedSpaceIds.includes('spc-verein'));
  assert.ok(exportPlaybook.includedSpaceIds.includes('spc-herren'));
  assert.ok(exportPlaybook.includedSpaceIds.includes('spc-offense'));
  assert.ok(exportPlaybook.templates.length >= 4);

  const vereinTpl = exportPlaybook.templates.find((t) => t.spaceId === 'spc-verein');
  assert.ok(vereinTpl);

  const exportPdf = await rendereExportTemplateApi(offenseFetch, vereinTpl.id, {
    inputs: [{ playName: 'Mesh' }, { playName: 'Zone' }],
    fileName: 'export-test',
  });
  assert.equal(exportPdf.pageCount, 2);
  assert.equal(Buffer.from(exportPdf.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  const hof = await erstelleExportHandoffApi(offenseFetch, {
    templateId: vereinTpl.id,
    sourceModule: 'playbook',
    inputs: [{ playName: 'Y-Cross' }],
    fileName: 'handoff-test',
  });
  const hofDetail = await ladeExportHandoffApi(offenseFetch, hof.handoffId);
  assert.equal(hofDetail.handoff.sourceModule, 'playbook');
  assert.equal(hofDetail.handoff.inputs[0].playName, 'Y-Cross');

  // ⌘K-Suche im Preview-Store
  const suchTreffer = store.sucheTemplates('Playbook', {
    scope: 'space',
    space: spcOffense,
    spaceBreadcrumbs: breadcrumbsOffense,
    memberSpaces,
    user,
    effectiveRole: 'SPACE_ADMIN',
  });
  assert.ok(suchTreffer.length >= 1);
  assert.ok(suchTreffer.every((s) => s.uri.startsWith('sideline://pdfme/template/')));
});
