import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { PDFDocument } from '@pdfme/pdf-lib';
import { erstellePdfmeBackendPlugin } from '../dist/server.js';
import { pruefeSichereHttpsUrl, sichererHttpsAbruf, UnsichereUrlFehler } from '../src/server/urlGuard.ts';
import {
  exportiereTemplateAlsJson,
  konvertierePdfZuTemplate,
  parseTemplateJsonImport,
} from '../src/shared/pdfImport.ts';
import {
  erstelleDemoSpace,
  erstelleMockDb,
  erstelleMockGrantsStore,
} from './helpers/mockDb.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CATALOG_REPO_DIR = path.join(ROOT_DIR, 'catalog-repo');
const PUBLIC_DNS = async () => [{ address: '185.199.108.133', family: 4 }];

function erstelleKontext(db, ueberschreibungen = {}) {
  const space = ueberschreibungen.space !== undefined ? ueberschreibungen.space : erstelleDemoSpace();
  const activeScope =
    ueberschreibungen.activeScope ??
    (space ? { type: 'space', id: space.id } : { type: 'user', id: 'u-admin' });

  return {
    pluginId: 'pdfme',
    manifest: { id: 'pdfme' },
    db,
    user: {
      uuid: 'u-admin',
      benutzername: 'admin',
      vollerName: 'Admin',
      email: 'admin@example.org',
      istSysadmin: true,
      preferredLocale: 'de',
      metadata: {},
      erstelltAm: '2026-01-01T00:00:00.000Z',
    },
    locale: 'de',
    activeScope,
    space,
    spaceBreadcrumbs: space
      ? [
          { id: 'spc-verein', name: 'Lions e.V.', slug: 'lions', kind: 'club', depth: 0 },
          { id: space.id, name: space.name, slug: space.slug, kind: space.kind, depth: space.depth },
        ]
      : [],
    effectiveRole: space ? 'SPACE_ADMIN' : null,
    userTags: [],
    memberSpaces: [],
    isReadOnly: false,
    lockInfo: null,
    hasPermission: () => true,
    hasApprovedCapability: () => false,
    ...ueberschreibungen,
  };
}

test('urlGuard blockiert HTTP, Localhost, private IPv4/IPv6, DNS-Rebinding und unsichere Redirects', async () => {
  assert.throws(() => pruefeSichereHttpsUrl('http://example.com/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://localhost/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://127.0.0.1/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://169.254.169.254/latest'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://192.168.1.5/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://[::1]/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://user:pass@example.com/c.json'), UnsichereUrlFehler);

  await assert.rejects(
    () =>
      sichererHttpsAbruf('https://evil.example.org/catalog.json', {
        maxBytes: 1024,
        dnsLookup: async () => [{ address: '10.0.0.5', family: 4 }],
        fetchFn: async () => new Response('{}', { status: 200 }),
      }),
    UnsichereUrlFehler
  );

  await assert.rejects(
    () =>
      sichererHttpsAbruf('https://example.org/catalog.json', {
        maxBytes: 1024,
        dnsLookup: PUBLIC_DNS,
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://127.0.0.1/secret' },
          }),
      }),
    UnsichereUrlFehler
  );
});

test('System-Routen erzwingen Sysadmin, unterstützen ETag 304 und schützen die offizielle Quelle', async () => {
  const db = erstelleMockDb();
  const catalogRaw = await fs.readFile(path.join(CATALOG_REPO_DIR, 'catalog.json'), 'utf8');
  let fetchCount = 0;

  const plugin = erstellePdfmeBackendPlugin({
    dnsLookup: PUBLIC_DNS,
    now: () => new Date('2026-12-15T10:00:00.000Z'),
    fetchFn: async (_url, init) => {
      fetchCount += 1;
      const inm = init?.headers?.['If-None-Match'];
      if (inm === '"v1-etag"') {
        return new Response(null, { status: 304, headers: { etag: '"v1-etag"' } });
      }
      return new Response(catalogRaw, {
        status: 200,
        headers: { etag: '"v1-etag"', 'content-type': 'application/json' },
      });
    },
  });

  const verboten = await plugin.handleRequest(
    { method: 'GET', path: '/catalog-sources', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db, { user: { ...erstelleKontext(db).user, istSysadmin: false } })
  );
  assert.equal(verboten.status, 403);

  const sync1 = await plugin.handleRequest(
    { method: 'POST', path: '/catalog-sources/official/sync', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(sync1.status, 200);
  assert.equal(sync1.body.notModified, false);
  assert.equal(sync1.body.source.templateCount, 3);

  const sync2 = await plugin.handleRequest(
    { method: 'POST', path: '/catalog-sources/official/sync', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(sync2.status, 200);
  assert.equal(sync2.body.notModified, true);
  assert.equal(fetchCount, 2);

  const delOfficial = await plugin.handleRequest(
    { method: 'DELETE', path: '/catalog-sources/official', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(delOfficial.status, 400);
});

test('Space-Scope CRUD, Isolation, Copy-on-Import (SHA-256), 409 SPACE_ARCHIVED & 423 SPACE_LOCKED', async () => {
  const db = erstelleMockDb();
  const catalogRaw = await fs.readFile(path.join(CATALOG_REPO_DIR, 'catalog.json'), 'utf8');
  const rosterTplRaw = await fs.readFile(
    path.join(CATALOG_REPO_DIR, 'templates/roster-default/template.json'),
    'utf8'
  );
  const rosterSampleRaw = await fs.readFile(
    path.join(CATALOG_REPO_DIR, 'templates/roster-default/sample-data.json'),
    'utf8'
  );
  let manipuliereHash = false;

  const plugin = erstellePdfmeBackendPlugin({
    dnsLookup: PUBLIC_DNS,
    fetchFn: async (url) => {
      const u = String(url);
      if (u.endsWith('/catalog.json')) {
        return new Response(catalogRaw, { status: 200, headers: { etag: '"cat-1"' } });
      }
      if (u.endsWith('/templates/roster-default/template.json')) {
        return new Response(manipuliereHash ? '{"tampered":true}' : rosterTplRaw, { status: 200 });
      }
      if (u.endsWith('/templates/roster-default/sample-data.json')) {
        return new Response(rosterSampleRaw, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    },
  });

  // Ohne Space-Rolle -> 403
  const fremdRes = await plugin.handleRequest(
    { method: 'GET', path: '/templates', scope: 'space', params: {}, query: {}, body: {} },
    erstelleKontext(db, {
      user: { ...erstelleKontext(db).user, istSysadmin: false },
      effectiveRole: null,
    })
  );
  assert.equal(fremdRes.status, 403);

  await plugin.handleRequest(
    { method: 'POST', path: '/catalog-sources/official/sync', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );

  // Manipulierter SHA-256 -> 422
  manipuliereHash = true;
  const tamperedRes = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates/import-catalog',
      scope: 'space',
      params: {},
      query: {},
      body: { sourceId: 'official', catalogTemplateId: 'roster-default' },
    },
    erstelleKontext(db)
  );
  assert.equal(tamperedRes.status, 422);
  assert.equal(tamperedRes.body.code, 'SHA256_MISMATCH');

  // Korrekter Copy-on-Import im Space spc-herren
  manipuliereHash = false;
  const importRes = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates/import-catalog',
      scope: 'space',
      params: {},
      query: {},
      body: { sourceId: 'official', catalogTemplateId: 'roster-default', name: 'Herren Kader' },
    },
    erstelleKontext(db)
  );
  assert.equal(importRes.status, 201);
  const tplId = importRes.body.template.id;
  assert.equal(importRes.body.template.scopeType, 'space');
  assert.equal(importRes.body.template.spaceId, 'spc-herren');
  assert.equal(importRes.body.template.published, false);

  // Space-Isolation: anderer Space sieht Template nicht (404)
  const andererSpaceRes = await plugin.handleRequest(
    { method: 'GET', path: `/templates/${tplId}`, scope: 'space', params: {}, query: {}, body: {} },
    erstelleKontext(db, { space: erstelleDemoSpace({ id: 'spc-u19', name: 'U19' }) })
  );
  assert.equal(andererSpaceRes.status, 404);

  // Archivierter Space: Lesen erlaubt (200), Schreiben -> 409 SPACE_ARCHIVED
  const archivCtx = erstelleKontext(db, {
    isReadOnly: true,
    space: erstelleDemoSpace({ status: 'ARCHIVED' }),
  });
  const archivRead = await plugin.handleRequest(
    { method: 'GET', path: `/templates/${tplId}`, scope: 'space', params: {}, query: {}, body: {} },
    archivCtx
  );
  assert.equal(archivRead.status, 200);

  const archivWrite = await plugin.handleRequest(
    { method: 'PATCH', path: `/templates/${tplId}`, scope: 'space', params: {}, query: {}, body: { name: 'Verboten' } },
    archivCtx
  );
  assert.equal(archivWrite.status, 409);
  assert.equal(archivWrite.body.code, 'SPACE_ARCHIVED');

  // Offline-gesperrter Space: Schreiben -> 423 SPACE_LOCKED inkl. lockOwnerNode
  const lockedCtx = erstelleKontext(db, {
    isReadOnly: true,
    space: erstelleDemoSpace({
      status: 'LOCKED',
      lockOwnerNode: 'camp-node-01',
      lockExpiresAt: '2026-12-31T20:00:00.000Z',
    }),
    lockInfo: { ownerNode: 'camp-node-01', expiresAt: '2026-12-31T20:00:00.000Z' },
  });
  const lockedWrite = await plugin.handleRequest(
    { method: 'PATCH', path: `/templates/${tplId}`, scope: 'space', params: {}, query: {}, body: { name: 'Gesperrt' } },
    lockedCtx
  );
  assert.equal(lockedWrite.status, 423);
  assert.equal(lockedWrite.body.code, 'SPACE_LOCKED');
  assert.equal(lockedWrite.body.lockOwnerNode, 'camp-node-01');

  // Bearbeiten & Löschen im aktiven Space
  const upd = await plugin.handleRequest(
    { method: 'PATCH', path: `/templates/${tplId}`, scope: 'space', params: {}, query: {}, body: { name: 'Herren Kader 2026' } },
    erstelleKontext(db)
  );
  assert.equal(upd.status, 200);
  assert.equal(upd.body.template.name, 'Herren Kader 2026');

  const del = await plugin.handleRequest(
    { method: 'DELETE', path: `/templates/${tplId}`, scope: 'space', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(del.status, 200);
  assert.equal(del.body.deleted, true);
});

test('Rollen (MEMBER/GUEST), Principal-Grants, Metrics, Cross-Plugin-Export v3 & searchEntities', async () => {
  const db = erstelleMockDb();
  const grantsStore = erstelleMockGrantsStore();
  const metriken = [];
  const metrics = {
    async increment(key, amount = 1) {
      metriken.push({ key, amount });
    },
  };

  let aktuelleZeit = new Date('2026-12-15T10:00:00.000Z');
  const plugin = erstellePdfmeBackendPlugin({
    dnsLookup: PUBLIC_DNS,
    now: () => aktuelleZeit,
  });

  const basisTpl = {
    basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
    schemas: [
      [
        { name: 'playName', type: 'text', content: 'Standard-Spielzug', position: { x: 20, y: 20 }, width: 140, height: 12 },
        { name: 'formationTag', type: 'text', content: '11 Personnel', position: { x: 20, y: 40 }, width: 140, height: 10 },
      ],
    ],
  };

  const spcVerein = erstelleDemoSpace({ id: 'spc-verein', parentSpaceId: null, depth: 0, kind: 'club', name: 'Lions e.V.' });
  const spcHerren = erstelleDemoSpace({ id: 'spc-herren', parentSpaceId: 'spc-verein', depth: 1, kind: 'team', name: 'Herren' });
  const spcOffense = erstelleDemoSpace({ id: 'spc-offense', parentSpaceId: 'spc-herren', depth: 2, kind: 'unit', name: 'Offense' });

  const breadcrumbsOffense = [
    { id: 'spc-verein', name: 'Lions e.V.', slug: 'lions', kind: 'club', depth: 0 },
    { id: 'spc-herren', name: 'Herren', slug: 'herren', kind: 'team', depth: 1 },
    { id: 'spc-offense', name: 'Offense', slug: 'offense', kind: 'unit', depth: 2 },
  ];

  // 1. Vereins-Template (Depth 0, freigegeben) + Herren-Entwurf (Depth 1, nicht freigegeben) + Persönliches Template von Coach (per Grant geteilt)
  const vereinRes = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates',
      scope: 'space',
      params: {},
      query: {},
      body: { name: 'Vereins-Playbook', category: 'playbook', templateJson: basisTpl, targetModules: ['playbook'], published: true },
    },
    erstelleKontext(db, { space: spcVerein, metrics })
  );
  assert.equal(vereinRes.status, 201);
  const vereinTplId = vereinRes.body.template.id;

  const entwurfRes = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates',
      scope: 'space',
      params: {},
      query: {},
      body: { name: 'Herren Entwurf', category: 'playbook', templateJson: basisTpl, targetModules: ['playbook'], published: false },
    },
    erstelleKontext(db, { space: spcHerren, metrics })
  );
  assert.equal(entwurfRes.status, 201);

  const coachUserCtx = erstelleKontext(db, {
    space: null,
    activeScope: { type: 'user', id: 'u-coach' },
    user: { ...erstelleKontext(db).user, uuid: 'u-coach', istSysadmin: false },
    grants: grantsStore.fuerPrincipals(['user:u-coach'], 'user:u-coach', 'u-coach'),
    metrics,
  });
  const privatRes = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates',
      scope: 'user',
      params: {},
      query: {},
      body: { name: 'Coach Spezial-Play', category: 'playbook', templateJson: basisTpl, targetModules: ['playbook'] },
    },
    coachUserCtx
  );
  assert.equal(privatRes.status, 201);
  const privatTplId = privatRes.body.template.id;

  // 2. Principal-Grant: Coach teilt seine persönliche Vorlage lesend mit Offense-Unit (space:spc-offense)
  const badGrant = await plugin.handleRequest(
    {
      method: 'POST',
      path: `/templates/${privatTplId}/grants`,
      scope: 'user',
      params: {},
      query: {},
      body: { grantee: 'invalid-principal' },
    },
    coachUserCtx
  );
  assert.equal(badGrant.status, 400);

  const grantOk = await plugin.handleRequest(
    {
      method: 'POST',
      path: `/templates/${privatTplId}/grants`,
      scope: 'user',
      params: {},
      query: {},
      body: { grantee: 'space:spc-offense', permission: 'read' },
    },
    coachUserCtx
  );
  assert.equal(grantOk.status, 201);
  assert.equal(grantOk.body.grant.granteePrincipal, 'space:spc-offense');

  const grantList = await plugin.handleRequest(
    { method: 'GET', path: `/templates/${privatTplId}/grants`, scope: 'user', params: {}, query: {}, body: {} },
    coachUserCtx
  );
  assert.equal(grantList.status, 200);
  assert.equal(grantList.body.grants.length, 1);

  // 3. GUEST in Offense-Unit: sieht keine Entwürfe, darf nicht schreiben, aber sieht geteilte Vorlage & rendert via Grant
  const guestOffenseCtx = erstelleKontext(db, {
    space: spcOffense,
    spaceBreadcrumbs: breadcrumbsOffense,
    effectiveRole: 'GUEST',
    isReadOnly: true,
    user: { ...erstelleKontext(db).user, uuid: 'u-guest', istSysadmin: false },
    grants: grantsStore.fuerPrincipals(['user:u-guest', 'space:spc-offense']),
    metrics,
  });

  const guestWrite = await plugin.handleRequest(
    { method: 'POST', path: '/templates', scope: 'space', params: {}, query: {}, body: { name: 'X', category: 'general', templateJson: basisTpl } },
    guestOffenseCtx
  );
  assert.equal(guestWrite.status, 403);

  const sharedList = await plugin.handleRequest(
    { method: 'GET', path: '/templates/shared', scope: 'space', params: {}, query: {}, body: {} },
    guestOffenseCtx
  );
  assert.equal(sharedList.status, 200);
  assert.equal(sharedList.body.templates.length, 1);
  assert.equal(sharedList.body.templates[0].id, privatTplId);
  assert.equal(sharedList.body.templates[0].sharedViaGrant, true);

  const grantRender = await plugin.handleRequest(
    { method: 'POST', path: `/templates/${privatTplId}/render`, scope: 'space', params: {}, query: {}, body: {} },
    guestOffenseCtx
  );
  assert.equal(grantRender.status, 200);
  assert.equal(Buffer.from(grantRender.body.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  // 4. Cross-Plugin Export v3 in Offense-Unit (Depth 2):
  //    Aggregiert Vereins-Vorlage (via Breadcrumb!) + geteilte Coach-Vorlage (via Grant!), verbirgt Herren-Entwurf!
  const exportRes = await plugin.handleRequest(
    { method: 'GET', path: '/export/templates', scope: 'space', params: {}, query: { module: 'playbook' }, body: {} },
    guestOffenseCtx
  );
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.body.templates.length, 2);
  const exportIds = new Set(exportRes.body.templates.map((t) => t.id));
  assert.ok(exportIds.has(vereinTplId), 'Übergeordnete Vereins-Vorlage muss via Breadcrumb sichtbar sein');
  assert.ok(exportIds.has(privatTplId), 'Geteilte Vorlage muss via Grant sichtbar sein');

  // Option A: Direkt-PDF auf geerbter Vereins-Vorlage
  const direktPdf = await plugin.handleRequest(
    {
      method: 'POST',
      path: `/export/templates/${vereinTplId}/render`,
      scope: 'space',
      params: {},
      query: {},
      body: { fileName: 'Offense Playbook', inputs: [{ playName: 'Mesh' }, { playName: 'Zone' }] },
    },
    guestOffenseCtx
  );
  assert.equal(direktPdf.status, 200);
  assert.equal(direktPdf.body.pageCount, 2);
  assert.equal(Buffer.from(direktPdf.body.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  // Option C: Handoff anlegen, abrufen und nach 31 Min. ablaufen lassen
  const hofCreate = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/export/handoffs',
      scope: 'space',
      params: {},
      query: {},
      body: { templateId: vereinTplId, sourceModule: 'playbook', inputs: [{ playName: 'Trips Mesh' }] },
    },
    guestOffenseCtx
  );
  assert.equal(hofCreate.status, 201);
  const hofId = hofCreate.body.handoffId;

  const hofLoad = await plugin.handleRequest(
    { method: 'GET', path: `/export/handoffs/${hofId}`, scope: 'space', params: {}, query: {}, body: {} },
    guestOffenseCtx
  );
  assert.equal(hofLoad.status, 200);
  assert.equal(hofLoad.body.handoff.inputs[0].formationTag, '11 Personnel');

  aktuelleZeit = new Date('2026-12-15T10:31:00.000Z');
  const hofExpired = await plugin.handleRequest(
    { method: 'GET', path: `/export/handoffs/${hofId}`, scope: 'space', params: {}, query: {}, body: {} },
    guestOffenseCtx
  );
  assert.equal(hofExpired.status, 404);

  // 5. Globale Suche (searchEntities / ⌘K) liefert sideline://pdfme/template/<id>
  const treffer = await plugin.searchEntities('Play', {
    pluginId: 'pdfme',
    manifest: { id: 'pdfme' },
    db,
    user: guestOffenseCtx.user,
    activeScope: { type: 'space', id: 'spc-offense' },
    space: spcOffense,
    memberSpaces: [
      {
        spaceId: 'spc-verein',
        parentSpaceId: null,
        rootSpaceId: 'spc-verein',
        depth: 0,
        slug: 'lions',
        name: 'Lions e.V.',
        kind: 'club',
        accentColor: '#2563eb',
        status: 'ACTIVE',
        effectiveRole: 'GUEST',
        tags: [],
      },
    ],
    grants: guestOffenseCtx.grants,
  });
  assert.equal(treffer.length, 2);
  assert.ok(treffer.every((item) => item.uri.startsWith('sideline://pdfme/template/')));

  // 6. Grant entziehen -> geteilte Vorlage verschwindet sofort
  const revokeRes = await plugin.handleRequest(
    {
      method: 'DELETE',
      path: `/templates/${privatTplId}/grants`,
      scope: 'user',
      params: {},
      query: {},
      body: { grantee: 'space:spc-offense' },
    },
    coachUserCtx
  );
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.body.revoked, true);

  const sharedAfterRevoke = await plugin.handleRequest(
    { method: 'GET', path: '/templates/shared', scope: 'space', params: {}, query: {}, body: {} },
    guestOffenseCtx
  );
  assert.equal(sharedAfterRevoke.body.templates.length, 0);

  // 7. Metrics wurden nicht-blockierend emittiert
  assert.ok(metriken.some((m) => m.key === 'template_created'));
  assert.ok(metriken.some((m) => m.key === 'template_shared'));
  assert.ok(metriken.some((m) => m.key === 'pdf_rendered'));
  assert.ok(metriken.some((m) => m.key === 'pdf_export_rendered'));
  assert.ok(metriken.some((m) => m.key === 'pdf_handoff_created'));
});

test('pdfImport: PDF basePdf + AcroForm-Extraktion (Textfeld & Checkbox) sowie JSON-Import/-Export', async () => {
  // Echtes PDF mit AcroForm-Feldern im Speicher erzeugen
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4 in pt
  const form = pdfDoc.getForm();

  const nameFeld = form.createTextField('spieler_name');
  nameFeld.setText('Max Mustermann');
  nameFeld.addToPage(page, { x: 50, y: 720, width: 220, height: 24 });

  const aktivBox = form.createCheckBox('ist_aktiv');
  aktivBox.check();
  aktivBox.addToPage(page, { x: 50, y: 660, width: 18, height: 18 });

  const pdfBytes = await pdfDoc.save();

  // 1. Import mit AcroForm-Extraktion
  const res = await konvertierePdfZuTemplate(pdfBytes, {
    acroFormUebernehmen: true,
  });
  assert.equal(res.pageCount, 1);
  assert.equal(res.erkannteFelder, 2);
  assert.equal(typeof res.template.basePdf, 'string');
  assert.ok(res.template.basePdf.startsWith('data:application/pdf;base64,'));
  assert.equal(res.template.schemas.length, 1);

  const feldNamen = res.template.schemas[0].map((s) => s.name);
  assert.ok(feldNamen.includes('spieler_name'));
  assert.ok(feldNamen.includes('ist_aktiv'));
  const textSchema = res.template.schemas[0].find((s) => s.name === 'spieler_name');
  assert.equal(textSchema.type, 'text');
  assert.equal(textSchema.content, 'Max Mustermann');
  const checkSchema = res.template.schemas[0].find((s) => s.name === 'ist_aktiv');
  assert.equal(checkSchema.type, 'checkbox');

  // 2. Ungültige Magic-Bytes werden sauber abgewiesen
  await assert.rejects(
    () => konvertierePdfZuTemplate(new TextEncoder().encode('kein-pdf-inhalt')),
    /%PDF-Header/
  );

  // 3. JSON-Export & validierter Re-Import (Round-Trip)
  const jsonText = exportiereTemplateAlsJson(res.template);
  const geparst = parseTemplateJsonImport(jsonText);
  assert.equal(geparst.schemas[0].length, 2);
  assert.equal(typeof geparst.basePdf, 'string');
});

test('dist/server.js enthält eingebettete Migrationen 001..004 ohne Runtime-Import auf @sidelineos/plugin-sdk', async () => {
  const serverBundle = await fs.readFile(path.join(ROOT_DIR, 'dist/server.js'), 'utf8');
  const sql004 = await fs.readFile(path.join(ROOT_DIR, 'migrations/004_unified_space_scope.sql'), 'utf8');
  assert.doesNotMatch(serverBundle, /from\s*["']@sidelineos\/plugin-sdk["']/);
  assert.match(serverBundle, /CREATE TABLE IF NOT EXISTS catalog_sources/);
  assert.match(serverBundle, /CREATE TABLE IF NOT EXISTS team_templates/);
  assert.match(serverBundle, /owner_user_uuid/);
  assert.match(serverBundle, /target_modules/);
  assert.match(serverBundle, /CREATE TABLE IF NOT EXISTS export_handoffs/);
  assert.match(serverBundle, /ADD COLUMN IF NOT EXISTS space_id/);
  assert.match(serverBundle, /idx_team_templates_space_published/);
  assert.match(serverBundle, /\bbackendPlugin\b/);
  assert.equal(crypto.createHash('sha256').update(serverBundle).digest('hex').length, 64);

  // Regressionstest: Alter Check-Constraint muss VOR dem UPDATE auf scope_type = 'space' gedroppt
  // und erst DANACH mit dem neuen Space-Constraint wieder angelegt werden.
  const dropIdx = sql004.indexOf('DROP CONSTRAINT IF EXISTS chk_team_templates_scope_target');
  const updateIdx = sql004.indexOf("SET scope_type = 'space'");
  const addIdx = sql004.indexOf('ADD CONSTRAINT chk_team_templates_scope_target');
  assert.ok(dropIdx >= 0 && updateIdx > dropIdx && addIdx > updateIdx, 'Migration 004 Reihenfolge fehlerhaft');
  assert.match(sql004, /ALTER COLUMN scope_type SET DEFAULT 'space'/);
});
