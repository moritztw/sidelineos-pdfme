import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { generate } from '@pdfme/generator';
import {
  checkbox,
  date,
  image,
  line,
  multiVariableText,
  rectangle,
  table,
  text,
} from '@pdfme/schemas';
import {
  loeseKatalogAssetUrlAuf,
  validiereKatalogDokument,
  validierePdfmeTemplateJson,
} from '../src/shared/catalogContract.ts';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CATALOG_REPO_DIR = path.join(ROOT_DIR, 'catalog-repo');

const PDFME_TEST_PLUGINS = {
  text,
  multiVariableText,
  table,
  image,
  line,
  rectangle,
  checkbox,
  date,
};

test('validiereKatalogDokument weist ungültige Strukturen, doppelte IDs und Traversal ab', () => {
  assert.throws(() => validiereKatalogDokument(null), /JSON-Objekt/);
  assert.throws(() => validiereKatalogDokument({ schemaVersion: 2, templates: [] }), /schemaVersion/);

  const basisEintrag = {
    id: 'demo-template',
    name: 'Demo',
    version: '1.0.0',
    descriptionDe: 'Kurzbeschreibung',
    descriptionEn: 'Short description',
    category: 'general',
    domain: 'core',
    author: 'moritztw',
    pdfmeVersion: '6.2.8',
    minPluginVersion: '0.1.0',
    templatePath: 'templates/demo/template.json',
    sha256: 'a'.repeat(64),
    placeholders: ['title'],
  };

  const ok = validiereKatalogDokument({ schemaVersion: 1, templates: [basisEintrag] });
  assert.equal(ok.templates.length, 1);

  assert.throws(
    () => validiereKatalogDokument({ schemaVersion: 1, templates: [basisEintrag, basisEintrag] }),
    /Doppelte Template-ID/
  );
  assert.throws(
    () =>
      validiereKatalogDokument({
        schemaVersion: 1,
        templates: [{ ...basisEintrag, templatePath: '../secret.json' }],
      }),
    /unsicheren templatePath/
  );
  assert.throws(
    () =>
      validiereKatalogDokument({
        schemaVersion: 1,
        templates: [{ ...basisEintrag, sha256: 'kein-hash' }],
      }),
    /SHA-256/
  );
});

test('loeseKatalogAssetUrlAuf löst HTTPS-Pfade sicher auf und blockiert HTTP/Traversal', () => {
  const url = loeseKatalogAssetUrlAuf(
    'https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json',
    'templates/roster-default/template.json'
  );
  assert.equal(
    url,
    'https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/templates/roster-default/template.json'
  );

  assert.throws(
    () =>
      loeseKatalogAssetUrlAuf(
        'http://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json',
        'templates/roster-default/template.json'
      ),
    /https:\/\//
  );
  assert.throws(
    () =>
      loeseKatalogAssetUrlAuf(
        'https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json',
        '../../etc/passwd'
      ),
    /Unsicherer relativer/
  );
});

test('catalog-repo erfüllt Schema, SHA-256-Integrität und rendert alle 3 Grundstamm-Templates zu echten PDFs', async () => {
  const catalogRaw = JSON.parse(
    await fs.readFile(path.join(CATALOG_REPO_DIR, 'catalog.json'), 'utf8')
  );
  const catalog = validiereKatalogDokument(catalogRaw);
  assert.equal(catalog.templates.length, 3);

  for (const eintrag of catalog.templates) {
    const templateBuf = await fs.readFile(path.join(CATALOG_REPO_DIR, eintrag.templatePath));
    const istHash = crypto.createHash('sha256').update(templateBuf).digest('hex');
    assert.equal(istHash, eintrag.sha256, `SHA-256-Abweichung bei ${eintrag.id}`);

    const templateJson = validierePdfmeTemplateJson(JSON.parse(templateBuf.toString('utf8')));
    assert.ok(eintrag.sampleDataPath, `sampleDataPath fehlt für ${eintrag.id}`);

    const sampleInputs = JSON.parse(
      await fs.readFile(path.join(CATALOG_REPO_DIR, eintrag.sampleDataPath), 'utf8')
    );

    const pdfBytes = await generate({
      template: templateJson,
      inputs: sampleInputs,
      plugins: PDFME_TEST_PLUGINS,
    });
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
    assert.equal(header, '%PDF-', `Template ${eintrag.id} erzeugte kein gültiges PDF`);
    assert.ok(pdfBytes.length > 500);
  }
});
