import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const CATALOG_ROOT = path.resolve(import.meta.dirname, '..');
const CATALOG_PATH = path.join(CATALOG_ROOT, 'catalog.json');
const UPDATE_HASHES = process.argv.includes('--update-hashes');

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
const SEMVER_REGEX = /^\d+\.\d+\.\d+$/;
const SHA256_REGEX = /^[a-f0-9]{64}$/;
const KATEGORIEN = new Set(['roster', 'gameday', 'playbook', 'attendance', 'general']);

function pruefeRelativenPfad(pfad, feldname) {
  if (typeof pfad !== 'string' || !pfad || pfad.startsWith('/') || pfad.includes('\\')) {
    throw new Error(`Ungültiger Pfad in ${feldname}: ${String(pfad)}`);
  }
  const voll = path.resolve(CATALOG_ROOT, pfad);
  if (!voll.startsWith(CATALOG_ROOT + path.sep)) {
    throw new Error(`Path-Traversal blockiert in ${feldname}: ${pfad}`);
  }
  return voll;
}

async function run() {
  const raw = await fs.readFile(CATALOG_PATH, 'utf8');
  const catalog = JSON.parse(raw);

  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.templates)) {
    throw new Error('catalog.json benötigt schemaVersion=1 und ein templates-Array.');
  }

  const ids = new Set();
  let geaendert = false;

  for (const eintrag of catalog.templates) {
    if (!SLUG_REGEX.test(eintrag.id)) {
      throw new Error(`Ungültige Template-ID: ${eintrag.id}`);
    }
    if (ids.has(eintrag.id)) {
      throw new Error(`Doppelte Template-ID: ${eintrag.id}`);
    }
    ids.add(eintrag.id);

    if (!SEMVER_REGEX.test(eintrag.version)) {
      throw new Error(`Ungültige Version bei ${eintrag.id}: ${eintrag.version}`);
    }
    if (!KATEGORIEN.has(eintrag.category)) {
      throw new Error(`Ungültige Kategorie bei ${eintrag.id}: ${eintrag.category}`);
    }

    const templatePfad = pruefeRelativenPfad(eintrag.templatePath, `${eintrag.id}.templatePath`);
    const templateBuf = await fs.readFile(templatePfad);
    const sha256 = crypto.createHash('sha256').update(templateBuf).digest('hex');

    if (UPDATE_HASHES) {
      if (eintrag.sha256 !== sha256) {
        eintrag.sha256 = sha256;
        geaendert = true;
      }
    } else {
      if (!SHA256_REGEX.test(eintrag.sha256)) {
        throw new Error(`Ungültiges SHA-256-Format bei ${eintrag.id}`);
      }
      if (eintrag.sha256 !== sha256) {
        throw new Error(
          `SHA-256-Mismatch bei ${eintrag.id}: catalog.json=${eintrag.sha256}, tatsächlich=${sha256}`
        );
      }
    }

    const templateJson = JSON.parse(templateBuf.toString('utf8'));
    if (!templateJson.basePdf || !Array.isArray(templateJson.schemas) || templateJson.schemas.length === 0) {
      throw new Error(`Ungültiges pdfme-Template in ${eintrag.templatePath}`);
    }

    const schemaFeldNamen = new Set(
      templateJson.schemas.flat().map((feld) => feld.name).filter(Boolean)
    );
    for (const platzhalter of eintrag.placeholders ?? []) {
      if (!schemaFeldNamen.has(platzhalter)) {
        throw new Error(
          `Platzhalter "${platzhalter}" in ${eintrag.id} fehlt in ${eintrag.templatePath}`
        );
      }
    }

    if (eintrag.sampleDataPath) {
      const samplePfad = pruefeRelativenPfad(eintrag.sampleDataPath, `${eintrag.id}.sampleDataPath`);
      const sampleJson = JSON.parse(await fs.readFile(samplePfad, 'utf8'));
      if (!Array.isArray(sampleJson) || sampleJson.length === 0) {
        throw new Error(`sample-data.json für ${eintrag.id} muss ein nicht-leeres Array sein.`);
      }
    }
  }

  if (UPDATE_HASHES && geaendert) {
    await fs.writeFile(CATALOG_PATH, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8');
    console.log('catalog.json SHA-256-Hashes aktualisiert.');
  }

  console.log(`Katalog valide: ${catalog.templates.length} Templates geprüft.`);
}

run().catch((err) => {
  console.error('Katalog-Validierung fehlgeschlagen:', err.message);
  process.exitCode = 1;
});
