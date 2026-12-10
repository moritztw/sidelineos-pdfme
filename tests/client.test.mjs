import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { erstellePdfmeBackendPlugin } from '../dist/server.js';
import {
  PdfmeApiFehler,
  aktualisiereKatalogQuelleApi,
  aktualisiereTeamTemplateApi,
  erstelleExportHandoffApi,
  erstelleKatalogQuelleApi,
  erstelleTeamTemplateApi,
  importiereKatalogTemplateApi,
  ladeExportHandoffApi,
  ladeExportTemplatesApi,
  ladeKatalogQuellen,
  ladeKatalogTemplatesApi,
  ladeTeamTemplatesApi,
  loescheKatalogQuelleApi,
  loescheTeamTemplateApi,
  rendereExportTemplateApi,
  rendereTemplateUeberServerApi,
  synchronisiereAlleQuellenApi,
  synchronisiereQuelleApi,
} from '../src/client/pdfmeApi.ts';
import { erstelleVorschauBackendStore } from '../src/dev/previewBackendAdapter.ts';
import { SPIKE_STANDARD_TEMPLATE } from '../src/shared/spikeTemplate.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CATALOG_REPO_DIR = path.join(ROOT_DIR, 'catalog-repo');
const PUBLIC_DNS = async () => [{ address: '185.199.108.133', family: 4 }];

function erstelleInMemoryDb() {
  const sources = new Map();
  const templates = new Map();
  const handoffs = new Map();

  return {
    schemaName: 'plugin_pdfme',
    async query(sql, params = []) {
      const norm = sql.replace(/\s+/g, ' ').trim();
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
        const rows = [...sources.values()].filter((s) => s.url === params[0]).map((s) => ({ id: s.id }));
        return { rows, rowCount: rows.length };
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
        Object.assign(row, { label, url, enabled, cache_ttl_minutes: ttl });
        if (urlGeaendert) {
          Object.assign(row, { etag: null, last_fetched_at: null, cached_catalog_json: null, last_error: null });
        }
        return { rows: [{ ...row }], rowCount: 1 };
      }
      if (norm.startsWith('UPDATE catalog_sources SET last_fetched_at = $2')) {
        const [id, lastFetchedAt, etag] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        Object.assign(row, { last_fetched_at: lastFetchedAt, last_error: null, etag });
        return { rows: [{ ...row }], rowCount: 1 };
      }
      if (norm.startsWith('UPDATE catalog_sources SET etag = $2')) {
        const [id, etag, lastFetchedAt, jsonStr] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        Object.assign(row, {
          etag,
          last_fetched_at: lastFetchedAt,
          last_error: null,
          cached_catalog_json: JSON.parse(jsonStr),
        });
        return { rows: [{ ...row }], rowCount: 1 };
      }
      if (norm.startsWith('UPDATE catalog_sources SET last_error = $2')) {
        const row = sources.get(params[0]);
        if (row) row.last_error = params[1];
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      if (norm.startsWith('DELETE FROM catalog_sources WHERE id = $1')) {
        return { rows: [], rowCount: sources.delete(params[0]) ? 1 : 0 };
      }
      if (norm.startsWith('DELETE FROM export_handoffs WHERE user_uuid = $1 AND expires_at <= $2')) {
        return { rows: [], rowCount: 0 };
      }
      if (norm.startsWith('INSERT INTO export_handoffs')) {
        const [id, user_uuid, template_id, source_module, file_name, inputsJson, expires_at] = params;
        const row = {
          id,
          user_uuid,
          template_id,
          source_module,
          file_name,
          inputs_json: JSON.parse(inputsJson),
          expires_at,
          created_at: new Date().toISOString(),
        };
        handoffs.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }
      if (norm.startsWith('SELECT') && norm.includes('FROM export_handoffs WHERE id = $1 AND user_uuid = $2 AND expires_at > $3')) {
        const [id, userUuid, nowIso] = params;
        const row = handoffs.get(id);
        if (!row || row.user_uuid !== userUuid || new Date(row.expires_at).getTime() <= new Date(nowIso).getTime()) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ ...row }], rowCount: 1 };
      }
      const passtWhere = (row, normSql, p) => {
        if (normSql.includes("WHERE ((scope_type = 'user' AND owner_user_uuid = $1)")) {
          let sichtbar = row.scope_type === 'user' && row.owner_user_uuid === p[0];
          if (normSql.includes("scope_type = 'club' AND club_id = $2") && row.scope_type === 'club' && row.club_id === p[1] && row.team_id === null && row.published) {
            sichtbar = true;
          }
          if (normSql.includes("scope_type = 'team' AND club_id = $2 AND team_id = $3") && row.scope_type === 'team' && row.club_id === p[1] && row.team_id === p[2] && row.published) {
            sichtbar = true;
          }
          if (!sichtbar) return false;
          const modMatch = normSql.match(/target_modules @> \$(\d+)::text\[\]/);
          if (modMatch) {
            const modArr = p[Number(modMatch[1]) - 1];
            const mods = Array.isArray(row.target_modules) ? row.target_modules : [];
            if (!modArr.every((m) => mods.includes(m))) return false;
          }
          const idMatch = normSql.match(/AND id = \$(\d+)/);
          if (idMatch) return row.id === p[Number(idMatch[1]) - 1];
          return true;
        }
        if (normSql.includes('AND published = TRUE') && !row.published) return false;
        if (normSql.includes("scope_type = 'user' AND owner_user_uuid = $1")) {
          if (row.scope_type !== 'user' || row.owner_user_uuid !== p[0]) return false;
          if (normSql.includes('AND id = $2')) return row.id === p[1];
          return true;
        }
        if (normSql.includes("scope_type = 'club' AND club_id = $1 AND team_id IS NULL")) {
          if (row.scope_type !== 'club' || row.club_id !== p[0] || row.team_id !== null) return false;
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
          .map((t) => ({ ...t }));
        return { rows, rowCount: rows.length };
      }
      if (norm.startsWith('INSERT INTO team_templates') && norm.includes('catalog_source_id')) {
        const [id, scope_type, owner_user_uuid, club_id, team_id, published, target_modules, name, description, category, domain, tplJson, sampleJson, cs, ct, cv, userUuid] =
          params;
        const now = new Date().toISOString();
        const row = {
          id,
          scope_type,
          owner_user_uuid,
          club_id,
          team_id,
          published: Boolean(published),
          target_modules: [...target_modules],
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key: null,
          catalog_source_id: cs,
          catalog_template_id: ct,
          catalog_version: cv,
          created_by: userUuid,
          updated_by: userUuid,
          created_at: now,
          updated_at: now,
        };
        templates.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }
      if (norm.startsWith('INSERT INTO team_templates')) {
        const [id, scope_type, owner_user_uuid, club_id, team_id, published, target_modules, name, description, category, domain, tplJson, sampleJson, baseKey, userUuid] =
          params;
        const now = new Date().toISOString();
        const row = {
          id,
          scope_type,
          owner_user_uuid,
          club_id,
          team_id,
          published: Boolean(published),
          target_modules: [...target_modules],
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key: baseKey,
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
        const einParamScope =
          norm.includes("scope_type = 'user' AND owner_user_uuid = $1") ||
          norm.includes("scope_type = 'club' AND club_id = $1 AND team_id IS NULL");
        const offset = einParamScope ? 2 : 3;
        const id = params[offset - 1];
        const row = templates.get(id);
        if (!row || !passtWhere(row, norm, params)) return { rows: [], rowCount: 0 };
        const [name, description, category, domain, tplJson, sampleJson, baseKey, published, target_modules, userUuid, updatedAt] =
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
          target_modules: [...target_modules],
          updated_by: userUuid,
          updated_at: updatedAt,
        });
        return { rows: [{ ...row }], rowCount: 1 };
      }
      if (norm.startsWith('DELETE FROM team_templates WHERE')) {
        const einParamScope =
          norm.includes("scope_type = 'user' AND owner_user_uuid = $1") ||
          norm.includes("scope_type = 'club' AND club_id = $1 AND team_id IS NULL");
        const id = params[einParamScope ? 1 : 2];
        const row = templates.get(id);
        if (!row || !passtWhere(row, norm, params)) return { rows: [], rowCount: 0 };
        templates.delete(id);
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unbekannte Test-SQL: ${norm}`);
    },
  };
}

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

test('pdfmeApi Client-Methoden kommunizieren vertragstreu mit dem echten Phase-2-Backend', async () => {
  const db = erstelleInMemoryDb();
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

  const basisCtx = {
    pluginId: 'pdfme',
    manifest: { id: 'pdfme' },
    db,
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
    club: { id: 'club-1', slug: 'lions', name: 'Lions', metadata: {}, erstelltAm: '2026-01-01T00:00:00.000Z' },
    team: {
      id: 'team-1',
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
  };

  // Exakt wie SidelineOS-Core SettingsPanel (target: 'club'): scope === 'club' und ctx.team === null!
  const sysFetch = baueApiFetchBruecke(plugin, 'system', basisCtx);
  const clubPanelFetch = baueApiFetchBruecke(plugin, 'club', {
    ...basisCtx,
    team: null,
    clubRolle: 'CLUB_ADMIN',
    effektiveTeamRolle: 'TEAM_ADMIN',
  });
  const archivFetch = baueApiFetchBruecke(plugin, 'team', {
    ...basisCtx,
    isReadOnly: true,
    team: { ...basisCtx.team, status: 'ARCHIVED' },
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
  assert.equal(geaendert.cacheTtlMinutes, 45);

  const einzelSync = await synchronisiereQuelleApi(sysFetch, 'official');
  assert.equal(einzelSync.source.templateCount, 3);

  const alleSync = await synchronisiereAlleQuellenApi(sysFetch);
  assert.equal(alleSync.results.length, 1); // nur aktive Quellen

  await loescheKatalogQuelleApi(sysFetch, eigeneQuelle.id);
  await assert.rejects(() => loescheKatalogQuelleApi(sysFetch, 'official'), PdfmeApiFehler);

  // 2. Team-Flow über Club-Scope SettingsPanel (ctx.team === null, teamId per Query-Parameter)
  const katalog = await ladeKatalogTemplatesApi(clubPanelFetch);
  assert.equal(katalog.templates.length, 3);

  const importiert = await importiereKatalogTemplateApi(
    clubPanelFetch,
    {
      sourceId: 'official',
      catalogTemplateId: 'roster-default',
      name: 'Seniors Kaderliste',
    },
    'team-1'
  );
  assert.equal(importiert.catalogTemplateId, 'roster-default');
  assert.equal(importiert.teamId, 'team-1');

  const eigen = await erstelleTeamTemplateApi(
    clubPanelFetch,
    {
      name: 'Trainingsplan',
      description: 'Wöchentlicher Plan',
      category: 'general',
      templateJson: SPIKE_STANDARD_TEMPLATE,
    },
    'team-1'
  );
  assert.equal(eigen.name, 'Trainingsplan');

  const umbenannt = await aktualisiereTeamTemplateApi(
    clubPanelFetch,
    eigen.id,
    { name: 'Trainingsplan 2026' },
    'team-1'
  );
  assert.equal(umbenannt.name, 'Trainingsplan 2026');

  const teamListe = await ladeTeamTemplatesApi(clubPanelFetch, 'team-1');
  assert.equal(teamListe.templates.length, 2);
  assert.equal(teamListe.isReadOnly, false);

  await assert.rejects(
    () =>
      erstelleTeamTemplateApi(
        archivFetch,
        {
          name: 'Gesperrt',
          category: 'general',
          templateJson: SPIKE_STANDARD_TEMPLATE,
        },
        'team-1'
      ),
    (err) => err instanceof PdfmeApiFehler && err.status === 409
  );

  const renderRes = await rendereTemplateUeberServerApi(
    clubPanelFetch,
    importiert.id,
    { inputs: [{ team_name: 'Lions Seniors' }], fileName: 'kader-2026' },
    'team-1'
  );
  assert.equal(renderRes.mimeType, 'application/pdf');
  assert.equal(renderRes.fileName, 'kader-2026.pdf');
  assert.equal(Buffer.from(renderRes.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  await loescheTeamTemplateApi(clubPanelFetch, eigen.id, 'team-1');
  const nachLoeschen = await ladeTeamTemplatesApi(clubPanelFetch, 'team-1');
  assert.equal(nachLoeschen.templates.length, 1);
});

test('previewBackendAdapter liefert vollständigen System- und Team-Flow für die lokale Vorschau', async () => {
  const store = erstelleVorschauBackendStore();
  const club = { id: 'club-lions', slug: 'lions', name: 'Lions', metadata: {}, erstelltAm: '' };
  const team = {
    id: 'team-seniors',
    clubId: 'club-lions',
    slug: 'seniors',
    name: 'Seniors Tackle',
    status: 'ACTIVE',
    akzentFarbe: '#2563eb',
    metadata: {},
    erstelltAm: '',
  };
  const user = {
    uuid: 'u-1',
    benutzername: 'coach',
    vollerName: 'Coach',
    email: 'coach@lions.local',
    istSysadmin: true,
    preferredLocale: 'de',
    metadata: {},
    erstelltAm: '',
  };

  const sysFetch = store.erstelleApiFetch({ scope: 'system', club, team, user });
  const teamAdminFetch = store.erstelleApiFetch({
    scope: 'team',
    club,
    team,
    user,
    clubRolle: 'CLUB_ADMIN',
    effektiveTeamRolle: 'TEAM_ADMIN',
  });
  const teamMemberFetch = store.erstelleApiFetch({
    scope: 'team',
    club,
    team,
    user: { ...user, uuid: 'u-member', istSysadmin: false },
    clubRolle: 'CLUB_MEMBER',
    effektiveTeamRolle: 'MEMBER',
  });
  const userFetch = store.erstelleApiFetch({
    scope: 'user',
    club: null,
    team: null,
    user: { ...user, uuid: 'user-coach-1', istSysadmin: false },
  });

  const quellen = await ladeKatalogQuellen(sysFetch);
  assert.equal(quellen.length, 1);
  assert.equal(quellen[0].templateCount, 3);

  // Team-Admin sieht freigegebene Vorlage + Entwurf (2), Member sieht nur freigegebene (1)
  const adminVorher = await ladeTeamTemplatesApi(teamAdminFetch);
  const memberVorher = await ladeTeamTemplatesApi(teamMemberFetch);
  assert.equal(adminVorher.templates.length, 2);
  assert.equal(memberVorher.templates.length, 1);

  const importiert = await importiereKatalogTemplateApi(teamAdminFetch, {
    sourceId: 'official',
    catalogTemplateId: 'playbook-page',
  });
  assert.equal(importiert.category, 'playbook');
  assert.equal(importiert.published, false);

  // Nach Freigabe sieht Member auch die neu importierte Vorlage
  await aktualisiereTeamTemplateApi(teamAdminFetch, importiert.id, { published: true });
  const memberNachher = await ladeTeamTemplatesApi(teamMemberFetch);
  assert.equal(memberNachher.templates.length, 2);

  // Persönlicher Bereich liefert eigene Vorlagen unabhängig vom Team
  const userListe = await ladeTeamTemplatesApi(userFetch);
  assert.equal(userListe.templates.length, 1);
  assert.equal(userListe.templates[0].scopeType, 'user');

  const previewRender = await rendereTemplateUeberServerApi(teamMemberFetch, importiert.id, {
    fileName: 'playbook-vorschau',
  });
  assert.equal(previewRender.mimeType, 'application/pdf');
  assert.equal(previewRender.fileName, 'playbook-vorschau.pdf');
  assert.equal(
    Buffer.from(previewRender.pdfBase64, 'base64').subarray(0, 5).toString('ascii'),
    '%PDF-'
  );

  // Echte Club-Ebene & ebenenübergreifender Cross-Plugin Export (Option A & C)
  const clubAdminFetch = store.erstelleApiFetch({
    scope: 'club',
    club,
    team: null,
    user: { ...user, uuid: 'user-coach-1' },
    clubRolle: 'CLUB_ADMIN',
    effektiveTeamRolle: null,
  });
  const clubListe = await ladeTeamTemplatesApi(clubAdminFetch);
  assert.equal(clubListe.scopeType, 'club');
  assert.equal(clubListe.templates.length, 2); // 1 freigegeben + 1 Entwurf

  const coachTeamFetch = store.erstelleApiFetch({
    scope: 'team',
    club,
    team,
    user: { ...user, uuid: 'user-coach-1' },
    clubRolle: 'CLUB_ADMIN',
    effektiveTeamRolle: 'TEAM_ADMIN',
  });
  const exportPlaybook = await ladeExportTemplatesApi(coachTeamFetch, 'playbook');
  assert.deepEqual(exportPlaybook.includedScopes, ['user', 'club', 'team']);
  assert.ok(exportPlaybook.templates.length >= 3);

  const clubPlaybookTpl = exportPlaybook.templates.find((t) => t.scopeType === 'club');
  assert.ok(clubPlaybookTpl);

  const exportPdf = await rendereExportTemplateApi(coachTeamFetch, clubPlaybookTpl.id, {
    inputs: [{ playName: 'Mesh' }, { playName: 'Zone' }],
    fileName: 'export-test',
  });
  assert.equal(exportPdf.pageCount, 2);
  assert.equal(Buffer.from(exportPdf.pdfBase64, 'base64').subarray(0, 5).toString('ascii'), '%PDF-');

  const hof = await erstelleExportHandoffApi(coachTeamFetch, {
    templateId: clubPlaybookTpl.id,
    sourceModule: 'playbook',
    inputs: [{ playName: 'Y-Cross' }],
    fileName: 'handoff-test',
  });
  const hofDetail = await ladeExportHandoffApi(coachTeamFetch, hof.handoffId);
  assert.equal(hofDetail.handoff.sourceModule, 'playbook');
  assert.equal(hofDetail.handoff.inputs[0].playName, 'Y-Cross');
  assert.equal(hofDetail.template.id, clubPlaybookTpl.id);
});
