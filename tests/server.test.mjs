import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { erstellePdfmeBackendPlugin } from '../dist/server.js';
import { pruefeSichereHttpsUrl, sichererHttpsAbruf, UnsichereUrlFehler } from '../src/server/urlGuard.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CATALOG_REPO_DIR = path.join(ROOT_DIR, 'catalog-repo');

/**
 * Schlanke In-Memory-Nachbildung von PluginDbScope für die Tabellen
 * `catalog_sources` und `team_templates` (deterministische Unit-Tests ohne Postgres).
 */
function erstelleMockDb() {
  const sources = new Map();
  const templates = new Map();

  return {
    schemaName: 'plugin_pdfme',
    async query(sql, params = []) {
      const norm = sql.replace(/\s+/g, ' ').trim();

      // ---- catalog_sources ----
      if (norm.startsWith('INSERT INTO catalog_sources') && norm.includes('ON CONFLICT (id) DO NOTHING')) {
        const [id, label, url, ttl] = params;
        if (!sources.has(id)) {
          sources.set(id, {
            id,
            label,
            url,
            kind: 'official',
            enabled: true,
            cache_ttl_minutes: ttl,
            etag: null,
            last_fetched_at: null,
            last_error: null,
            cached_catalog_json: null,
            created_at: new Date('2026-12-08T00:00:00.000Z').toISOString(),
          });
        }
        return { rows: [], rowCount: 1 };
      }

      if (norm.startsWith('SELECT id FROM catalog_sources WHERE url = $1')) {
        const treffer = [...sources.values()].filter((s) => s.url === params[0]).map((s) => ({ id: s.id }));
        return { rows: treffer, rowCount: treffer.length };
      }

      if (norm.startsWith('INSERT INTO catalog_sources') && norm.includes('RETURNING')) {
        const [id, label, url, ttl] = params;
        const row = {
          id,
          label,
          url,
          kind: 'custom',
          enabled: true,
          cache_ttl_minutes: ttl,
          etag: null,
          last_fetched_at: null,
          last_error: null,
          cached_catalog_json: null,
          created_at: new Date().toISOString(),
        };
        sources.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources WHERE id = $1 AND enabled = TRUE')) {
        const row = sources.get(params[0]);
        return row && row.enabled ? { rows: [{ ...row }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources WHERE id = $1')) {
        const row = sources.get(params[0]);
        return row ? { rows: [{ ...row }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources WHERE enabled = TRUE')) {
        const rows = [...sources.values()].filter((s) => s.enabled).map((s) => ({ ...s }));
        return { rows, rowCount: rows.length };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources')) {
        const rows = [...sources.values()].map((s) => ({ ...s }));
        return { rows, rowCount: rows.length };
      }

      if (norm.startsWith('UPDATE catalog_sources SET label = $2')) {
        const [id, label, url, enabled, ttl, urlGeaendert] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        row.label = label;
        row.url = url;
        row.enabled = enabled;
        row.cache_ttl_minutes = ttl;
        if (urlGeaendert) {
          row.etag = null;
          row.last_fetched_at = null;
          row.cached_catalog_json = null;
          row.last_error = null;
        }
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE catalog_sources SET last_fetched_at = $2, last_error = NULL, etag = $3')) {
        const [id, lastFetchedAt, etag] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        row.last_fetched_at = lastFetchedAt;
        row.last_error = null;
        row.etag = etag;
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE catalog_sources SET etag = $2, last_fetched_at = $3')) {
        const [id, etag, lastFetchedAt, jsonStr] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        row.etag = etag;
        row.last_fetched_at = lastFetchedAt;
        row.last_error = null;
        row.cached_catalog_json = JSON.parse(jsonStr);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE catalog_sources SET last_error = $2')) {
        const [id, err] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        row.last_error = err;
        return { rows: [], rowCount: 1 };
      }

      if (norm.startsWith('DELETE FROM catalog_sources WHERE id = $1')) {
        const ok = sources.delete(params[0]);
        return { rows: [], rowCount: ok ? 1 : 0 };
      }

      // ---- team_templates (user & team Scope + published) ----
      const passtWhere = (row, normSql, p) => {
        const nurFreigegeben = normSql.includes('AND published = TRUE');
        if (nurFreigegeben && !row.published) return false;
        if (normSql.includes("scope_type = 'user' AND owner_user_uuid = $1")) {
          if (row.scope_type !== 'user' || row.owner_user_uuid !== p[0]) return false;
          if (normSql.includes('AND id = $2')) return row.id === p[1];
          return true;
        }
        if (normSql.includes("scope_type = 'team' AND club_id = $1 AND team_id = $2")) {
          if (row.scope_type !== 'team' || row.club_id !== p[0] || row.team_id !== p[1]) return false;
          if (normSql.includes('AND id = $3')) return row.id === p[2];
          return true;
        }
        return false;
      };

      if (norm.startsWith('SELECT') && norm.includes('FROM team_templates WHERE')) {
        const rows = [...templates.values()]
          .filter((t) => passtWhere(t, norm, params))
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .map((t) => ({ ...t }));
        return { rows, rowCount: rows.length };
      }

      if (norm.startsWith('INSERT INTO team_templates') && norm.includes('catalog_source_id')) {
        const [
          id,
          scope_type,
          owner_user_uuid,
          club_id,
          team_id,
          published,
          name,
          description,
          category,
          domain,
          tplJson,
          sampleJson,
          catalog_source_id,
          catalog_template_id,
          catalog_version,
          userUuid,
        ] = params;
        const now = new Date().toISOString();
        const row = {
          id,
          scope_type,
          owner_user_uuid,
          club_id,
          team_id,
          published: Boolean(published),
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key: null,
          catalog_source_id,
          catalog_template_id,
          catalog_version,
          created_by: userUuid,
          updated_by: userUuid,
          created_at: now,
          updated_at: now,
        };
        templates.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('INSERT INTO team_templates')) {
        const [
          id,
          scope_type,
          owner_user_uuid,
          club_id,
          team_id,
          published,
          name,
          description,
          category,
          domain,
          tplJson,
          sampleJson,
          base_pdf_storage_key,
          userUuid,
        ] = params;
        const now = new Date().toISOString();
        const row = {
          id,
          scope_type,
          owner_user_uuid,
          club_id,
          team_id,
          published: Boolean(published),
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key,
          catalog_source_id: null,
          catalog_template_id: null,
          catalog_version: null,
          created_by: userUuid,
          updated_by: userUuid,
          created_at: now,
          updated_at: now,
        };
        templates.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE team_templates SET name =')) {
        const istUser = norm.includes("scope_type = 'user' AND owner_user_uuid = $1");
        const offset = istUser ? 2 : 3;
        const id = params[offset - 1];
        const row = templates.get(id);
        if (!row || !passtWhere(row, norm, params)) return { rows: [], rowCount: 0 };
        const [name, description, category, domain, tplJson, sampleJson, baseKey, published, userUuid, updatedAt] =
          params.slice(offset);
        Object.assign(row, {
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key: baseKey,
          published: Boolean(published),
          updated_by: userUuid,
          updated_at: updatedAt,
        });
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('DELETE FROM team_templates WHERE')) {
        const istUser = norm.includes("scope_type = 'user' AND owner_user_uuid = $1");
        const id = params[istUser ? 1 : 2];
        const row = templates.get(id);
        if (!row || !passtWhere(row, norm, params)) return { rows: [], rowCount: 0 };
        templates.delete(id);
        return { rows: [], rowCount: 1 };
      }

      throw new Error(`Nicht unterstützte Test-SQL-Abfrage: ${norm}`);
    },
  };
}

function erstelleKontext(db, ueberschreibungen = {}) {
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
    club: {
      id: 'club-1',
      slug: 'lions',
      name: 'Lions',
      speicher: {
        nodeId: 'local',
        quotaBytes: null,
        usedBytes: 0,
        softLimitPercent: 90,
        auslastungProzent: null,
        softLimitErreicht: false,
        hardLimitErreicht: false,
      },
      metadata: {},
      erstelltAm: '2026-01-01T00:00:00.000Z',
    },
    team: {
      id: 'team-a',
      clubId: 'club-1',
      slug: 'seniors',
      name: 'Seniors',
      status: 'ACTIVE',
      akzentFarbe: '#2563eb',
      metadata: {},
      erstelltAm: '2026-01-01T00:00:00.000Z',
    },
    isReadOnly: false,
    clubRolle: 'CLUB_MEMBER',
    effektiveTeamRolle: 'TEAM_ADMIN',
    userGroups: [],
    hasPermission: () => true,
    hasApprovedCapability: () => false,
    ...ueberschreibungen,
  };
}

const PUBLIC_DNS = async () => [{ address: '185.199.108.133', family: 4 }];

test('urlGuard blockiert HTTP, Localhost, private IPv4/IPv6, DNS-Rebinding und unsichere Redirects', async () => {
  assert.throws(() => pruefeSichereHttpsUrl('http://example.com/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://localhost/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://127.0.0.1/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://169.254.169.254/latest'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://192.168.1.5/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://[::1]/catalog.json'), UnsichereUrlFehler);
  assert.throws(() => pruefeSichereHttpsUrl('https://user:pass@example.com/c.json'), UnsichereUrlFehler);

  // DNS löst auf interne IP auf -> blockieren
  await assert.rejects(
    () =>
      sichererHttpsAbruf('https://evil.example.org/catalog.json', {
        maxBytes: 1024,
        dnsLookup: async () => [{ address: '10.0.0.5', family: 4 }],
        fetchFn: async () => new Response('{}', { status: 200 }),
      }),
    UnsichereUrlFehler
  );

  // Redirect auf private IP -> blockieren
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

test('System-Routen erzwingen Sysadmin, unterstützen ETag 304 und TTL-Cache', async () => {
  const db = erstelleMockDb();
  const catalogRaw = await fs.readFile(path.join(CATALOG_REPO_DIR, 'catalog.json'), 'utf8');
  let fetchCount = 0;

  const plugin = erstellePdfmeBackendPlugin({
    dnsLookup: PUBLIC_DNS,
    now: () => new Date('2026-12-08T10:00:00.000Z'),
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

  // Nicht-Sysadmin darf nicht zugreifen
  const verboten = await plugin.handleRequest(
    { method: 'GET', path: '/catalog-sources', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db, { user: { ...erstelleKontext(db).user, istSysadmin: false } })
  );
  assert.equal(verboten.status, 403);

  // Sysadmin synchronisiert Standard-Quelle (200 OK)
  const sync1 = await plugin.handleRequest(
    { method: 'POST', path: '/catalog-sources/official/sync', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(sync1.status, 200);
  assert.equal(sync1.body.notModified, false);
  assert.equal(sync1.body.source.templateCount, 3);
  assert.equal(sync1.body.source.etag, '"v1-etag"');

  // Zweiter Sync liefert 304 Not Modified via If-None-Match
  const sync2 = await plugin.handleRequest(
    { method: 'POST', path: '/catalog-sources/official/sync', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(sync2.status, 200);
  assert.equal(sync2.body.notModified, true);
  assert.equal(fetchCount, 2);

  // Offizielle Quelle darf nicht gelöscht werden
  const delOfficial = await plugin.handleRequest(
    { method: 'DELETE', path: '/catalog-sources/official', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(delOfficial.status, 400);
});

test('Team-Admin CRUD, Mandantentrennung, Archiv-ReadOnly (409) und Copy-on-Import mit SHA-256-Check', async () => {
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

  // Benutzer ohne Team-Rolle (kein MEMBER/STAFF/ADMIN) erhält 403
  const fremdRes = await plugin.handleRequest(
    { method: 'GET', path: '/templates', scope: 'team', params: {}, query: {}, body: {} },
    erstelleKontext(db, {
      user: { ...erstelleKontext(db).user, istSysadmin: false },
      effektiveTeamRolle: null,
      clubRolle: 'CLUB_MEMBER',
    })
  );
  assert.equal(fremdRes.status, 403);

  // Katalog einmal synchronisieren
  await plugin.handleRequest(
    { method: 'POST', path: '/catalog-sources/official/sync', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );

  // Manipulierter SHA-256 wird mit 422 abgewiesen
  manipuliereHash = true;
  const tamperedRes = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates/import-catalog',
      scope: 'team',
      params: {},
      query: {},
      body: { sourceId: 'official', catalogTemplateId: 'roster-default' },
    },
    erstelleKontext(db)
  );
  assert.equal(tamperedRes.status, 422);
  assert.equal(tamperedRes.body.code, 'SHA256_MISMATCH');

  // Korrekter Copy-on-Import für Team A
  manipuliereHash = false;
  const importRes = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates/import-catalog',
      scope: 'team',
      params: {},
      query: {},
      body: { sourceId: 'official', catalogTemplateId: 'roster-default', name: 'Seniors Kader' },
    },
    erstelleKontext(db)
  );
  assert.equal(importRes.status, 201);
  const tplId = importRes.body.template.id;
  assert.equal(importRes.body.template.teamId, 'team-a');
  assert.equal(importRes.body.template.catalogTemplateId, 'roster-default');

  // Mandantentrennung: Team B sieht Template von Team A nicht (404)
  const teamBRes = await plugin.handleRequest(
    { method: 'GET', path: `/templates/${tplId}`, scope: 'team', params: {}, query: {}, body: {} },
    erstelleKontext(db, {
      team: { ...erstelleKontext(db).team, id: 'team-b', name: 'U19' },
    })
  );
  assert.equal(teamBRes.status, 404);

  // SidelineOS-Core Club-Scope SettingsPanel (ctx.team = null + query.teamId): Zugriff für club-1 OK, club-2 isoliert (404)
  const clubScopeOk = await plugin.handleRequest(
    { method: 'GET', path: '/templates', scope: 'club', params: {}, query: { teamId: 'team-a' }, body: {} },
    erstelleKontext(db, { team: null, clubRolle: 'CLUB_ADMIN', effektiveTeamRolle: 'TEAM_ADMIN' })
  );
  assert.equal(clubScopeOk.status, 200);
  assert.equal(clubScopeOk.body.templates.length, 1);

  const fremdClubRes = await plugin.handleRequest(
    { method: 'GET', path: `/templates/${tplId}`, scope: 'club', params: {}, query: { teamId: 'team-a' }, body: {} },
    erstelleKontext(db, {
      team: null,
      club: { ...erstelleKontext(db).club, id: 'club-2', name: 'Fremder Verein' },
      clubRolle: 'CLUB_ADMIN',
      effektiveTeamRolle: 'TEAM_ADMIN',
    })
  );
  assert.equal(fremdClubRes.status, 404);

  // Archiviertes Team: Lesen erlaubt (200), Schreiben blockiert (409)
  const archivCtx = erstelleKontext(db, {
    isReadOnly: true,
    team: { ...erstelleKontext(db).team, status: 'ARCHIVED' },
  });
  const archivRead = await plugin.handleRequest(
    { method: 'GET', path: `/templates/${tplId}`, scope: 'team', params: {}, query: {}, body: {} },
    archivCtx
  );
  assert.equal(archivRead.status, 200);
  assert.equal(archivRead.body.isReadOnly, true);

  const archivWrite = await plugin.handleRequest(
    {
      method: 'PUT',
      path: `/templates/${tplId}`,
      scope: 'team',
      params: {},
      query: {},
      body: { name: 'Verbotene Änderung' },
    },
    archivCtx
  );
  assert.equal(archivWrite.status, 409);
  assert.equal(archivWrite.body.code, 'TEAM_ARCHIVED_READ_ONLY');

  // Aktives Team A kann lokal bearbeiten und löschen
  const updateRes = await plugin.handleRequest(
    {
      method: 'PUT',
      path: `/templates/${tplId}`,
      scope: 'team',
      params: {},
      query: {},
      body: { name: 'Seniors Kader (angepasst)' },
    },
    erstelleKontext(db)
  );
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.body.template.name, 'Seniors Kader (angepasst)');

  const delRes = await plugin.handleRequest(
    { method: 'DELETE', path: `/templates/${tplId}`, scope: 'team', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );
  assert.equal(delRes.status, 200);
  assert.equal(delRes.body.deleted, true);
});

test('Phase 4: POST /templates/:id/render rendert echtes PDF, erlaubt STAFF & Archiv und erzwingt Limits/Isolation', async () => {
  const db = erstelleMockDb();
  const plugin = erstellePdfmeBackendPlugin({ dnsLookup: PUBLIC_DNS });

  const erstellt = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates',
      scope: 'team',
      params: {},
      query: {},
      body: {
        name: 'Playbook Export Vorlage',
        description: 'Testvorlage für Server-Rendering',
        category: 'playbook',
        domain: 'playbook',
        templateJson: {
          basePdf: { width: 210, height: 297, padding: [15, 15, 15, 15] },
          schemas: [
            [
              {
                name: 'spielzug',
                type: 'text',
                position: { x: 20, y: 20 },
                width: 120,
                height: 12,
              },
            ],
          ],
        },
        sampleData: [{ spielzug: 'Trips Right Mesh' }],
      },
    },
    erstelleKontext(db)
  );
  assert.equal(erstellt.status, 201);
  assert.equal(erstellt.body.template.published, false, 'Neue Team-Templates müssen als Entwurf (published = false) starten');
  const tplId = erstellt.body.template.id;

  // 1. Vor Freigabe sehen weder STAFF noch MEMBER den Entwurf (leere Liste + 404 beim Render)
  const staffCtx = erstelleKontext(db, {
    user: { ...erstelleKontext(db).user, istSysadmin: false },
    clubRolle: 'CLUB_MEMBER',
    effektiveTeamRolle: 'STAFF',
  });
  const memberCtx = erstelleKontext(db, {
    user: { ...erstelleKontext(db).user, uuid: 'u-member', istSysadmin: false },
    clubRolle: 'CLUB_MEMBER',
    effektiveTeamRolle: 'MEMBER',
  });

  const memberEntwurfListe = await plugin.handleRequest(
    { method: 'GET', path: '/templates', scope: 'team', params: {}, query: {}, body: {} },
    memberCtx
  );
  assert.equal(memberEntwurfListe.status, 200);
  assert.equal(memberEntwurfListe.body.templates.length, 0);
  assert.equal(memberEntwurfListe.body.canDesign, false);

  const memberEntwurfRender = await plugin.handleRequest(
    { method: 'POST', path: `/templates/${tplId}/render`, scope: 'team', params: {}, query: {}, body: {} },
    memberCtx
  );
  assert.equal(memberEntwurfRender.status, 404);

  // 2. Team-Admin gibt Template frei -> ab jetzt sehen & rendern STAFF und MEMBER das Template
  const freigabeRes = await plugin.handleRequest(
    { method: 'PATCH', path: `/templates/${tplId}`, scope: 'team', params: {}, query: {}, body: { published: true } },
    erstelleKontext(db)
  );
  assert.equal(freigabeRes.status, 200);
  assert.equal(freigabeRes.body.template.published, true);

  const staffList = await plugin.handleRequest(
    { method: 'GET', path: '/templates', scope: 'team', params: {}, query: {}, body: {} },
    staffCtx
  );
  assert.equal(staffList.status, 200);
  assert.equal(staffList.body.templates.length, 1);
  assert.equal(staffList.body.isReadOnly, true);

  const memberRender = await plugin.handleRequest(
    {
      method: 'POST',
      path: `/templates/${tplId}/render`,
      scope: 'team',
      params: {},
      query: {},
      body: { inputs: [{ spielzug: 'Y-Cross' }], fileName: 'Mein Playbook 2026!' },
    },
    memberCtx
  );
  assert.equal(memberRender.status, 200);
  assert.equal(memberRender.body.mimeType, 'application/pdf');
  assert.equal(memberRender.body.pageCount, 1);
  assert.match(memberRender.body.fileName, /^mein-playbook-2026\.pdf$/);
  const pdfBuf = Buffer.from(memberRender.body.pdfBase64, 'base64');
  assert.equal(pdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.equal(pdfBuf.byteLength, memberRender.body.byteLength);

  // MEMBER/STAFF dürfen weder bearbeiten, löschen noch Katalog durchsuchen (403)
  const memberWrite = await plugin.handleRequest(
    { method: 'DELETE', path: `/templates/${tplId}`, scope: 'team', params: {}, query: {}, body: {} },
    memberCtx
  );
  assert.equal(memberWrite.status, 403);
  const memberKatalog = await plugin.handleRequest(
    { method: 'GET', path: '/catalog-templates', scope: 'team', params: {}, query: {}, body: {} },
    memberCtx
  );
  assert.equal(memberKatalog.status, 403);

  // 3. Archiviertes Team darf weiter PDFs exportieren (reine Lese-Operation)
  const archivRender = await plugin.handleRequest(
    { method: 'POST', path: `/templates/${tplId}/render`, scope: 'team', params: {}, query: {}, body: {} },
    erstelleKontext(db, {
      isReadOnly: true,
      team: { ...erstelleKontext(db).team, status: 'ARCHIVED' },
    })
  );
  assert.equal(archivRender.status, 200);
  assert.equal(Buffer.from(archivRender.body.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  // 4. Limit-Schutz: > 50 Datensätze -> 400
  const zuViele = await plugin.handleRequest(
    {
      method: 'POST',
      path: `/templates/${tplId}/render`,
      scope: 'team',
      params: {},
      query: {},
      body: { inputs: Array.from({ length: 51 }, (_, i) => ({ spielzug: `Play ${i}` })) },
    },
    erstelleKontext(db)
  );
  assert.equal(zuViele.status, 400);

  // 5. Mandantenisolation: Fremder Verein erhält 404
  const fremdRender = await plugin.handleRequest(
    { method: 'POST', path: `/templates/${tplId}/render`, scope: 'club', params: {}, query: { teamId: 'team-a' }, body: {} },
    erstelleKontext(db, {
      team: null,
      club: { ...erstelleKontext(db).club, id: 'club-anderer', name: 'Fremd' },
      clubRolle: 'CLUB_ADMIN',
    })
  );
  assert.equal(fremdRender.status, 404);
});

test('Issue #1: Persönlicher User-Scope (/me/*) bietet vollen Designer-/Katalog-/Export-Zugriff mit strikter Nutzer-Isolation', async () => {
  const db = erstelleMockDb();
  const catalogRaw = await fs.readFile(path.join(CATALOG_REPO_DIR, 'catalog.json'), 'utf8');
  const playbookRaw = await fs.readFile(
    path.join(CATALOG_REPO_DIR, 'templates/playbook-page/template.json'),
    'utf8'
  );
  const playbookSample = await fs.readFile(
    path.join(CATALOG_REPO_DIR, 'templates/playbook-page/sample-data.json'),
    'utf8'
  );

  const plugin = erstellePdfmeBackendPlugin({
    dnsLookup: PUBLIC_DNS,
    fetchFn: async (url) => {
      const u = String(url);
      if (u.endsWith('/catalog.json')) return new Response(catalogRaw, { status: 200 });
      if (u.endsWith('/templates/playbook-page/template.json')) return new Response(playbookRaw, { status: 200 });
      if (u.endsWith('/templates/playbook-page/sample-data.json')) return new Response(playbookSample, { status: 200 });
      return new Response('Not Found', { status: 404 });
    },
  });

  // Sysadmin synchronisiert Katalog einmal
  await plugin.handleRequest(
    { method: 'POST', path: '/catalog-sources/official/sync', scope: 'system', params: {}, query: {}, body: {} },
    erstelleKontext(db)
  );

  const userACtx = erstelleKontext(db, {
    club: null,
    team: null,
    clubRolle: null,
    effektiveTeamRolle: null,
    user: { ...erstelleKontext(db).user, uuid: 'user-a', benutzername: 'alice', istSysadmin: false },
  });
  const userBCtx = erstelleKontext(db, {
    club: null,
    team: null,
    clubRolle: null,
    effektiveTeamRolle: null,
    user: { ...erstelleKontext(db).user, uuid: 'user-b', benutzername: 'bob', istSysadmin: false },
  });

  // User A darf ohne Verein/Team Katalog durchsuchen, importieren, bearbeiten & rendern
  const kat = await plugin.handleRequest(
    { method: 'GET', path: '/catalog-templates', scope: 'user', params: {}, query: {}, body: {} },
    userACtx
  );
  assert.equal(kat.status, 200);
  assert.equal(kat.body.templates.length, 3);

  const imp = await plugin.handleRequest(
    {
      method: 'POST',
      path: '/templates/import-catalog',
      scope: 'user',
      params: {},
      query: {},
      body: { sourceId: 'official', catalogTemplateId: 'playbook-page' },
    },
    userACtx
  );
  assert.equal(imp.status, 201);
  assert.equal(imp.body.template.scopeType, 'user');
  assert.equal(imp.body.template.ownerUserUuid, 'user-a');
  assert.equal(imp.body.template.published, true);
  const userTplId = imp.body.template.id;

  const userRender = await plugin.handleRequest(
    { method: 'POST', path: `/templates/${userTplId}/render`, scope: 'user', params: {}, query: {}, body: {} },
    userACtx
  );
  assert.equal(userRender.status, 200);
  assert.equal(Buffer.from(userRender.body.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  // Strikte Nutzer-Isolation: User B sieht/rendert/löscht User A's Vorlage nicht
  const bobList = await plugin.handleRequest(
    { method: 'GET', path: '/templates', scope: 'user', params: {}, query: {}, body: {} },
    userBCtx
  );
  assert.equal(bobList.status, 200);
  assert.equal(bobList.body.templates.length, 0);

  const bobRender = await plugin.handleRequest(
    { method: 'POST', path: `/templates/${userTplId}/render`, scope: 'user', params: {}, query: {}, body: {} },
    userBCtx
  );
  assert.equal(bobRender.status, 404);

  const bobDelete = await plugin.handleRequest(
    { method: 'DELETE', path: `/templates/${userTplId}`, scope: 'user', params: {}, query: {}, body: {} },
    userBCtx
  );
  assert.equal(bobDelete.status, 404);
});

test('dist/server.js enthält eingebettete Migrationen 001 & 002 ohne Runtime-Import auf @sidelineos/plugin-sdk', async () => {
  const serverBundle = await fs.readFile(path.join(ROOT_DIR, 'dist/server.js'), 'utf8');
  assert.doesNotMatch(serverBundle, /from\s*["']@sidelineos\/plugin-sdk["']/);
  assert.match(serverBundle, /CREATE TABLE IF NOT EXISTS catalog_sources/);
  assert.match(serverBundle, /CREATE TABLE IF NOT EXISTS team_templates/);
  assert.match(serverBundle, /owner_user_uuid/);
  assert.match(serverBundle, /chk_team_templates_scope_target/);
  assert.match(serverBundle, /\bbackendPlugin\b/);
  assert.equal(
    crypto.createHash('sha256').update(serverBundle).digest('hex').length,
    64
  );
});
