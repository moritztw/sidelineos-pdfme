import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { BLANK_A4_PDF } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { text } from '@pdfme/schemas';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

const GUELTIGE_PERMISSIONS = new Set([
  'db:plugin-schema',
  'storage:team-rw',
  'storage:club-rw',
  'notifications:send',
  'notifications:channel',
  'share:public-links',
  'theme:presets',
  'ui:account-panel',
  'ui:club-panel',
  'ui:system-panel',
  'storage:provider',
  'core:org-manage',
  'core:users-manage',
  'core:plugins-manage',
  'core:storage-quota-manage',
  'core:storage-nodes-manage',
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
]);

const GUELTIGE_SURFACES = new Set(['app', 'headless', 'system']);
const GUELTIGE_SCOPES = new Set(['club', 'team', 'global']);

test('package.json pinnt alle @pdfme/*-Pakete exakt ohne Caret/Tilde auf 6.2.8', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const pdfmePakete = ['@pdfme/common', '@pdfme/generator', '@pdfme/schemas', '@pdfme/ui'];

  for (const name of pdfmePakete) {
    const version = pkg.dependencies?.[name];
    assert.equal(version, '6.2.8', `${name} muss exakt auf 6.2.8 gepinnt sein (gefunden: ${version})`);
    assert.match(version, /^\d+\.\d+\.\d+$/);
  }
});

test('plugin.json erfüllt alle SDK-v2.0-Regeln (surface: system, Team-Admin & System-Panel)', async () => {
  const raw = await fs.readFile(path.join(ROOT_DIR, 'plugin.json'), 'utf8');
  const manifest = JSON.parse(raw);

  assert.equal(manifest.id, 'pdfme');
  assert.match(manifest.id, /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/);
  assert.ok(manifest.name.trim().length > 0);
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.equal(manifest.sdkVersion, '2.0');
  assert.equal(manifest.minCoreVersion, '0.2.0');
  assert.ok(GUELTIGE_ICONS.has(manifest.icon));

  assert.ok(Array.isArray(manifest.permissions));
  for (const perm of manifest.permissions) {
    assert.ok(GUELTIGE_PERMISSIONS.has(perm), `Unbekannte SDK-v2-Permission: ${perm}`);
  }
  assert.ok(manifest.permissions.includes('ui:club-panel'));
  assert.ok(manifest.permissions.includes('ui:system-panel'));

  assert.equal(manifest.navigation.surface, 'system');
  assert.ok(GUELTIGE_SURFACES.has(manifest.navigation.surface));
  assert.ok(Array.isArray(manifest.navigation.scopes) && manifest.navigation.scopes.length > 0);
  for (const scope of manifest.navigation.scopes) {
    assert.ok(GUELTIGE_SCOPES.has(scope), `Unbekannter Scope: ${scope}`);
  }

  assert.ok(Array.isArray(manifest.navigation.settingsPanels));
  const teamPanel = manifest.navigation.settingsPanels.find((p) => p.id === 'pdfme-templates');
  const sysPanel = manifest.navigation.settingsPanels.find((p) => p.id === 'pdfme-catalog');
  assert.ok(teamPanel, 'Team-Admin-Panel pdfme-templates fehlt');
  assert.equal(teamPanel.target, 'club');
  assert.deepEqual(teamPanel.requiredTeamRoles, ['TEAM_ADMIN']);
  assert.ok(sysPanel, 'System-Panel pdfme-catalog fehlt');
  assert.equal(sysPanel.target, 'system');
});

test('dist/client.js ist schlank (Code-Splitting), nutzt Core-Externals und lädt pdfme-Chunk lazy', async () => {
  const clientPfad = path.join(ROOT_DIR, 'dist/client.js');
  const bundleCode = await fs.readFile(clientPfad, 'utf8');
  const clientStat = await fs.stat(clientPfad);

  // Entry-Bundle darf kein schweres pdfme enthalten (< 100 KiB)
  assert.ok(
    clientStat.size < 100 * 1024,
    `dist/client.js ist zu groß (${clientStat.size} Bytes) — Code-Splitting greift nicht`
  );

  assert.match(bundleCode, /from\s*["']@sidelineos\/plugin-sdk["']/);
  assert.match(bundleCode, /from\s*["']react\/jsx-runtime["']/);
  assert.match(bundleCode, /from\s*["']lucide-react["']/);
  assert.match(bundleCode, /import\(["']\.\/pdfme-[^"']+\.js["']\)/);
  assert.match(bundleCode, /\bbg-sl-surface\b/);
  assert.match(bundleCode, /\bbg-sl-canvas\b/);
  assert.match(bundleCode, /\bborder-sl-border\b/);
  assert.match(bundleCode, /\btext-sl-heading\b/);
  assert.match(bundleCode, /\btext-sl-primary\b/);
  assert.match(bundleCode, /\btext-sl-muted\b/);
  assert.doesNotMatch(bundleCode, /\b(?:bg|text|border)-slate-\d+/);

  // Mindestens ein Lazy-Chunk auf dist/-Ebene + ClawPDF-Worker in dist/assets/
  const distEintraege = await fs.readdir(path.join(ROOT_DIR, 'dist'));
  const lazyChunks = distEintraege.filter((f) => /^pdfme-[^/]+\.js$/.test(f));
  assert.ok(lazyChunks.length >= 1, 'Lazy pdfme-Chunk fehlt in dist/');

  const assets = await fs.readdir(path.join(ROOT_DIR, 'dist/assets'));
  const worker = assets.find((f) => /^clawpdf-worker-[^/]+\.js$/.test(f));
  assert.ok(worker, 'ClawPDF-Worker fehlt in dist/assets/');
});

test('Release-Packaging erzeugt valides USTAR .tar.gz inkl. Lazy-Chunks unter 50 MiB', async () => {
  const { erzeugeTarGzBuffer } = await import(path.join(ROOT_DIR, 'scripts/pack.mjs'));
  const manifestBuf = await fs.readFile(path.join(ROOT_DIR, 'plugin.json'));
  const clientBuf = await fs.readFile(path.join(ROOT_DIR, 'dist/client.js'));
  const cssBuf = await fs.readFile(path.join(ROOT_DIR, 'dist/client.css'));

  const distEintraege = await fs.readdir(path.join(ROOT_DIR, 'dist'));
  const lazyChunks = distEintraege.filter((f) => /^pdfme-[^/]+\.js$/.test(f)).sort();
  assert.ok(lazyChunks.length >= 1);

  const assets = await fs.readdir(path.join(ROOT_DIR, 'dist/assets'));
  const workerName = assets.find((f) => /^clawpdf-worker-[^/]+\.js$/.test(f));
  assert.ok(workerName);

  const dateien = {
    'plugin.json': manifestBuf,
    'dist/client.js': clientBuf,
    'dist/client.css': cssBuf,
  };
  for (const chunk of lazyChunks) {
    dateien[`dist/${chunk}`] = await fs.readFile(path.join(ROOT_DIR, 'dist', chunk));
  }
  dateien[`dist/assets/${workerName}`] = await fs.readFile(
    path.join(ROOT_DIR, 'dist/assets', workerName)
  );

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

test('Release-Workflow installiert mit --legacy-peer-deps und veröffentlicht plugin.json + .tar.gz', async () => {
  const workflow = await fs.readFile(
    path.join(ROOT_DIR, '.github/workflows/release.yml'),
    'utf8'
  );
  assert.match(workflow, /npm ci --legacy-peer-deps/);
  assert.match(workflow, /npm install --legacy-peer-deps/);
  assert.match(workflow, /build-release\/\*\.tar\.gz/);
  assert.match(workflow, /build-release\/plugin\.json/);
});
