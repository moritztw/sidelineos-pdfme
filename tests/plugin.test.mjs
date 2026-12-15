import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { BLANK_A4_PDF } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { text } from '@pdfme/schemas';
import { PDFME_SCHEMA_PLUGINS } from '../src/shared/pdfmePlugins.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

const GUELTIGE_PERMISSIONS_V3 = new Set([
  'db:plugin-schema',
  'storage:user-rw',
  'storage:space-rw',
  'notifications:send',
  'notifications:channel',
  'share:public-links',
  'grants:manage',
  'metrics:emit',
  'theme:presets',
  'ui:home-widget',
  'ui:profile-tab',
  'ui:entity-slot',
  'ui:account-panel',
  'ui:space-panel',
  'ui:system-panel',
  'storage:provider',
  'storage:driver',
  'core:spaces-manage',
  'core:users-manage',
  'core:plugins-manage',
  'core:storage-quota-manage',
  'core:storage-nodes-manage',
  'public:routes',
  'guest:routes',
  'dev:git-install',
]);

const GUELTIGE_ICONS = new Set([
  'film',
  'book-open',
  'clipboard-check',
  'layers',
  'puzzle',
  'users',
  'hard-drive',
  'mail',
  'store',
  'git-branch',
  'shield',
  'calendar',
  'bar-chart-3',
  'activity',
  'share-2',
  'clock',
  'file-text',
  'globe',
]);

const GUELTIGE_SURFACES = new Set(['app', 'headless', 'system']);
const GUELTIGE_SCOPES_V3 = new Set(['user', 'space', 'global']);

test('package.json pinnt alle @pdfme/*-Pakete exakt ohne Caret/Tilde auf 6.2.8', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const pdfmePakete = ['@pdfme/common', '@pdfme/generator', '@pdfme/schemas', '@pdfme/ui'];

  for (const name of pdfmePakete) {
    const version = pkg.dependencies?.[name];
    assert.equal(version, '6.2.8', `${name} muss exakt auf 6.2.8 gepinnt sein (gefunden: ${version})`);
    assert.match(version, /^\d+\.\d+\.\d+$/);
  }
});

test('PDFME_SCHEMA_PLUGINS registriert alle 19 eingebauten @pdfme/schemas v6.2.8 Plugins', () => {
  const registrierteTypen = new Set(
    Object.values(PDFME_SCHEMA_PLUGINS).map((p) => p.propPanel?.defaultSchema?.type)
  );
  const erwarteteTypen = [
    'text',
    'multiVariableText',
    'table',
    'list',
    'image',
    'svg',
    'signature',
    'qrcode',
    'code128',
    'checkbox',
    'select',
    'radioGroup',
    'date',
    'dateTime',
    'time',
    'line',
    'rectangle',
    'ellipse',
    'circleMark',
  ];
  for (const typ of erwarteteTypen) {
    assert.ok(registrierteTypen.has(typ), `Schema-Plugin-Typ "${typ}" fehlt in PDFME_SCHEMA_PLUGINS`);
  }
  assert.equal(Object.keys(PDFME_SCHEMA_PLUGINS).length, 19);
});

test('plugin.json erfüllt alle SDK-v3.0-Regeln (Unified Space Model, creation, Grants, Metrics, entityRoutes)', async () => {
  const raw = await fs.readFile(path.join(ROOT_DIR, 'plugin.json'), 'utf8');
  const manifest = JSON.parse(raw);

  assert.equal(manifest.id, 'pdfme');
  assert.match(manifest.id, /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/);
  assert.ok(manifest.name.trim().length > 0);
  assert.equal(manifest.version, '0.3.0');
  assert.equal(manifest.sdkVersion, '3.0');
  assert.equal(manifest.minCoreVersion, '0.3.0');
  assert.equal(manifest.catalogCategory, 'creation');
  assert.ok(GUELTIGE_ICONS.has(manifest.icon));

  assert.ok(Array.isArray(manifest.permissions));
  for (const perm of manifest.permissions) {
    assert.ok(GUELTIGE_PERMISSIONS_V3.has(perm), `Unbekannte SDK-v3-Permission: ${perm}`);
  }
  assert.ok(manifest.permissions.includes('db:plugin-schema'));
  assert.ok(manifest.permissions.includes('storage:user-rw'));
  assert.ok(manifest.permissions.includes('storage:space-rw'));
  assert.ok(manifest.permissions.includes('grants:manage'));
  assert.ok(manifest.permissions.includes('metrics:emit'));
  assert.ok(manifest.permissions.includes('ui:space-panel'));
  assert.ok(manifest.permissions.includes('ui:system-panel'));

  assert.equal(manifest.navigation.surface, 'app');
  assert.equal(manifest.navigation.section, 'creation');
  assert.ok(GUELTIGE_SURFACES.has(manifest.navigation.surface));
  assert.deepEqual(manifest.navigation.scopes, ['user', 'space']);
  for (const scope of manifest.navigation.scopes) {
    assert.ok(GUELTIGE_SCOPES_V3.has(scope), `Unbekannter Scope: ${scope}`);
  }

  assert.ok(Array.isArray(manifest.navigation.settingsPanels));
  const spacePanel = manifest.navigation.settingsPanels.find((p) => p.id === 'pdfme-templates');
  const sysPanel = manifest.navigation.settingsPanels.find((p) => p.id === 'pdfme-catalog');
  assert.ok(spacePanel, 'Space-Admin-Panel pdfme-templates fehlt');
  assert.equal(spacePanel.target, 'space');
  assert.deepEqual(spacePanel.requiredRoles, ['SPACE_ADMIN']);
  assert.ok(sysPanel, 'System-Panel pdfme-catalog fehlt');
  assert.equal(sysPanel.target, 'system');

  assert.ok(Array.isArray(manifest.entityRoutes));
  const tplRoute = manifest.entityRoutes.find((r) => r.entityType === 'template');
  assert.ok(tplRoute, 'entityRoute für template fehlt');
  assert.equal(tplRoute.routePattern, '/template/:id');
});

test('Docs-as-Code-Standard erfüllt: exakt 4 Hauptsektionen, Pflicht-Frontmatter, Logo, README & sync-docs.yml', async () => {
  const docsEintraege = await fs.readdir(path.join(ROOT_DIR, 'docs'));
  const topLevelMd = docsEintraege.filter((f) => f.endsWith('.md')).sort();
  assert.deepEqual(topLevelMd, [
    '01-ueberblick.md',
    '02-nutzer-dokumentation.md',
    '03-administration.md',
    '04-entwicklung.md',
  ]);

  const pflichtDateien = [
    'docs/assets/sidelineos-logo.svg',
    'docs/04-entwicklung/plugin-integration.md',
    '.github/workflows/sync-docs.yml',
    'README.md',
  ];
  for (const rel of pflichtDateien) {
    const stat = await fs.stat(path.join(ROOT_DIR, rel));
    assert.ok(stat.size > 50, `${rel} ist leer oder fehlt`);
  }

  const dokuDateien = [
    { rel: 'docs/01-ueberblick.md', section: 'ueberblick' },
    { rel: 'docs/02-nutzer-dokumentation.md', section: 'nutzer' },
    { rel: 'docs/03-administration.md', section: 'administration' },
    { rel: 'docs/04-entwicklung.md', section: 'entwicklung' },
    { rel: 'docs/04-entwicklung/plugin-integration.md', section: 'entwicklung' },
  ];
  for (const { rel, section } of dokuDateien) {
    const content = await fs.readFile(path.join(ROOT_DIR, rel), 'utf8');
    assert.match(content, /^---\n[\s\S]+?\n---/, `${rel}: YAML-Frontmatter fehlt`);
    assert.match(content, new RegExp(`section:\\s*${section}\\b`), `${rel}: falsche section`);
    assert.match(content, /pluginId:\s*"pdfme"/, `${rel}: pluginId fehlt`);
    assert.match(content, /category:\s*"creation"/, `${rel}: category fehlt`);
  }

  const readme = await fs.readFile(path.join(ROOT_DIR, 'README.md'), 'utf8');
  assert.match(readme, /docs\/assets\/sidelineos-logo\.svg/);
  assert.match(readme, /SDK:\s*\*\*`v3\.0`\*\*/);
  assert.match(readme, /AGPL-3\.0/);

  const syncWf = await fs.readFile(path.join(ROOT_DIR, '.github/workflows/sync-docs.yml'), 'utf8');
  assert.match(syncWf, /DOC_SLUG:\s*pdfme/);
  assert.match(syncWf, /rsync -a --delete/);
  assert.match(syncWf, /DOCS_SYNC_TOKEN/);
});

test('dist/client.js ist ein autarkes Einzel-Bundle ohne relative Chunk-Imports (dev-git-tools-kompatibel)', async () => {
  const bundleCode = await fs.readFile(path.join(ROOT_DIR, 'dist/client.js'), 'utf8');

  assert.match(bundleCode, /from\s*["']@sidelineos\/plugin-sdk["']/);
  assert.match(bundleCode, /from\s*["']react\/jsx-runtime["']/);
  assert.match(bundleCode, /from\s*["']lucide-react["']/);
  assert.doesNotMatch(bundleCode, /from\s*["']\.\/[^"']+\.js["']/);
  assert.match(bundleCode, /\bbg-sl-surface\b/);
  assert.match(bundleCode, /\bbg-sl-canvas\b/);
  assert.match(bundleCode, /\bborder-sl-border\b/);
  assert.match(bundleCode, /\btext-sl-heading\b/);
  assert.match(bundleCode, /\btext-sl-primary\b/);
  assert.match(bundleCode, /\btext-sl-muted\b/);
  assert.doesNotMatch(bundleCode, /\b(?:bg|text|border)-slate-\d+/);

  const assets = await fs.readdir(path.join(ROOT_DIR, 'dist/assets'));
  const worker = assets.find((f) => /^clawpdf-worker-[^/]+\.js$/.test(f));
  assert.ok(worker, 'ClawPDF-Worker fehlt in dist/assets/');
});

test('dist/client.css enthält kompiliertes, auf .sideline-pdfme-root gescoptes Tailwind-CSS ohne globale Leaks', async () => {
  const css = await fs.readFile(path.join(ROOT_DIR, 'dist/client.css'), 'utf8');
  assert.ok(css.length > 5000, `dist/client.css zu klein (${css.length} Bytes) – Tailwind-Utilities fehlen`);
  assert.match(css, /\.sideline-pdfme-root/);
  assert.match(css, /rounded-lg/);
  assert.match(css, /pl-9/);
  assert.match(css, /lg\\:flex-row/);
  assert.match(css, /top-1\\\/2/);
  assert.doesNotMatch(css, /(?:^|\n):root,\s*:host\s*\{/);
  assert.doesNotMatch(css, /(?:^|\n)\*,\s*::before,\s*::after/);
});

test('Release-Packaging erzeugt valides USTAR .tar.gz unter dem 50-MiB-Core-Limit', async () => {
  const { erzeugeTarGzBuffer } = await import(path.join(ROOT_DIR, 'scripts/pack.mjs'));
  const manifestBuf = await fs.readFile(path.join(ROOT_DIR, 'plugin.json'));
  const clientBuf = await fs.readFile(path.join(ROOT_DIR, 'dist/client.js'));
  const cssBuf = await fs.readFile(path.join(ROOT_DIR, 'dist/client.css'));
  const assets = await fs.readdir(path.join(ROOT_DIR, 'dist/assets'));
  const workerName = assets.find((f) => /^clawpdf-worker-[^/]+\.js$/.test(f));
  assert.ok(workerName);

  const dateien = {
    'plugin.json': manifestBuf,
    'dist/client.js': clientBuf,
    'dist/client.css': cssBuf,
    [`dist/assets/${workerName}`]: await fs.readFile(path.join(ROOT_DIR, 'dist/assets', workerName)),
  };

  const gz = erzeugeTarGzBuffer(dateien);
  assert.ok(gz.length < 50 * 1024 * 1024, `Archiv überschreitet 50 MiB: ${gz.length} Bytes`);
  const sha = crypto.createHash('sha256').update(gz).digest('hex');
  assert.match(sha, /^[a-f0-9]{64}$/);

  const tar = zlib.gunzipSync(gz);
  const eintraege = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const size = Number.parseInt(
      header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim(),
      8
    );
    const typeflag = String.fromCharCode(header[156]);
    assert.equal(typeflag, '0');
    assert.equal(name.includes('..'), false);
    assert.equal(name.startsWith('/'), false);
    eintraege.push(name);
    offset += Math.ceil(size / 512) * 512;
  }

  assert.deepEqual(eintraege, Object.keys(dateien));
});

test('@pdfme/generator erzeugt ein gültiges PDF-Dokument (%PDF-) unter Node.js', async () => {
  const bytes = await generate({
    template: {
      basePdf: BLANK_A4_PDF,
      schemas: [
        [
          {
            name: 'titel',
            type: 'text',
            position: { x: 20, y: 20 },
            width: 100,
            height: 12,
          },
        ],
      ],
    },
    inputs: [{ titel: 'SidelineOS PDFme Smoke-Test' }],
    plugins: { text },
  });

  const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
  assert.equal(header, '%PDF-');
  assert.ok(bytes.length > 500);
});

test('plugin.json und package.json sind auf derselben Release-Version (0.3.0) und check:release ist im Workflow verankert', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'plugin.json'), 'utf8'));
  const workflow = await fs.readFile(
    path.join(ROOT_DIR, '.github/workflows/release.yml'),
    'utf8'
  );
  assert.equal(manifest.version, '0.3.0');
  assert.equal(pkg.version, manifest.version);
  assert.ok(pkg.scripts?.['check:release'], 'Script check:release fehlt in package.json');
  assert.match(workflow, /npm ci --legacy-peer-deps/);
  assert.match(workflow, /npm install --legacy-peer-deps/);
  assert.match(workflow, /npm run check:release/);
  assert.match(workflow, /build-release\/\*\.tar\.gz/);
  assert.match(workflow, /build-release\/plugin\.json/);
});
