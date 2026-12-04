import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const RELEASE_DIR = path.join(ROOT_DIR, 'build-release');
const MAX_CORE_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MiB Limit aus SidelineOS-core archiveInstaller.ts

/**
 * Erzeugt ein USTAR-konformes .tar.gz-Archiv ohne externe Abhängigkeiten,
 * exakt kompatibel zu `MinimalArchiveInstaller` in SidelineOS-Core v0.2.0.
 */
export function erzeugeTarGzBuffer(dateien) {
  const bloecke = [];

  for (const [pfad, inhaltRoh] of Object.entries(dateien)) {
    const content = typeof inhaltRoh === 'string' ? Buffer.from(inhaltRoh, 'utf8') : inhaltRoh;
    const header = Buffer.alloc(512, 0);
    const nameBytes = Buffer.from(pfad, 'utf8');
    if (nameBytes.length > 100) {
      throw new Error(`TAR-Pfad überschreitet 100 Bytes: ${pfad}`);
    }
    nameBytes.copy(header, 0);
    Buffer.from('0000644\0', 'ascii').copy(header, 100);
    Buffer.from('0000000\0', 'ascii').copy(header, 108);
    Buffer.from('0000000\0', 'ascii').copy(header, 116);
    Buffer.from(content.length.toString(8).padStart(11, '0') + '\0', 'ascii').copy(header, 124);
    Buffer.from('00000000000\0', 'ascii').copy(header, 136);
    Buffer.from('        ', 'ascii').copy(header, 148);
    header[156] = '0'.charCodeAt(0);
    Buffer.from('ustar\0', 'ascii').copy(header, 257);
    Buffer.from('00', 'ascii').copy(header, 263);

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) {
      checksum += header[i];
    }
    Buffer.from(checksum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(header, 148);

    bloecke.push(header);
    if (content.length > 0) {
      bloecke.push(content);
      const rest = content.length % 512;
      if (rest !== 0) {
        bloecke.push(Buffer.alloc(512 - rest, 0));
      }
    }
  }

  bloecke.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(bloecke), { level: 9 });
}

async function sammleDateien(dir, relPrefix, ziel, filterFn = () => true) {
  const eintraege = await fs.readdir(dir, { withFileTypes: true });
  for (const eintrag of eintraege) {
    const vollPfad = path.join(dir, eintrag.name);
    const relPfad = `${relPrefix}/${eintrag.name}`;
    if (eintrag.isDirectory()) {
      await sammleDateien(vollPfad, relPfad, ziel, filterFn);
    } else if (eintrag.isFile() && filterFn(relPfad)) {
      ziel[relPfad] = await fs.readFile(vollPfad);
    }
  }
}

async function packPlugin() {
  const manifestPath = path.join(ROOT_DIR, 'plugin.json');
  const distDir = path.join(ROOT_DIR, 'dist');
  const clientJsPath = path.join(distDir, 'client.js');

  await fs.access(manifestPath);
  await fs.access(clientJsPath);

  const manifestBuf = await fs.readFile(manifestPath);
  const manifest = JSON.parse(manifestBuf.toString('utf8'));
  const bundleName = `${manifest.id}.tar.gz`;

  const dateien = {
    'plugin.json': manifestBuf,
    'dist/client.js': await fs.readFile(clientJsPath),
  };

  for (const optionalDist of ['client.css', 'server.js']) {
    const pfad = path.join(distDir, optionalDist);
    try {
      await fs.access(pfad);
      dateien[`dist/${optionalDist}`] = await fs.readFile(pfad);
    } catch {
      // Optionales Bundle-Artefakt nicht vorhanden
    }
  }

  // Lazy-Chunks (dist/pdfme-*.js) deterministisch sortiert aufnehmen
  const distEintraege = await fs.readdir(distDir, { withFileTypes: true });
  const lazyChunkNamen = distEintraege
    .filter((e) => e.isFile() && /^pdfme-[^/]+\.js$/.test(e.name))
    .map((e) => e.name)
    .sort();
  for (const chunkName of lazyChunkNamen) {
    dateien[`dist/${chunkName}`] = await fs.readFile(path.join(distDir, chunkName));
  }

  const assetsDir = path.join(distDir, 'assets');
  try {
    const stat = await fs.stat(assetsDir);
    if (stat.isDirectory()) {
      await sammleDateien(assetsDir, 'dist/assets', dateien, (rel) =>
        /^dist\/assets\/clawpdf-worker-[^/]+\.js$/.test(rel)
      );
    }
  } catch {
    // Kein dist/assets-Verzeichnis
  }

  const migrationsDir = path.join(ROOT_DIR, 'migrations');
  try {
    const stat = await fs.stat(migrationsDir);
    if (stat.isDirectory()) {
      await sammleDateien(migrationsDir, 'migrations', dateien);
    }
  } catch {
    // In Phase 0 noch keine Migrationen vorhanden
  }

  const tarGzBuffer = erzeugeTarGzBuffer(dateien);
  if (tarGzBuffer.length > MAX_CORE_ARCHIVE_BYTES) {
    throw new Error(
      `Release-Archiv (${(tarGzBuffer.length / (1024 * 1024)).toFixed(2)} MiB) überschreitet das Core-Limit von 50 MiB.`
    );
  }

  const sha256 = crypto.createHash('sha256').update(tarGzBuffer).digest('hex');

  await fs.rm(RELEASE_DIR, { recursive: true, force: true });
  await fs.mkdir(RELEASE_DIR, { recursive: true });
  await fs.writeFile(path.join(RELEASE_DIR, bundleName), tarGzBuffer);
  await fs.writeFile(
    path.join(RELEASE_DIR, `${bundleName}.sha256`),
    `${sha256}  ${bundleName}\n`,
    'utf8'
  );
  await fs.copyFile(manifestPath, path.join(RELEASE_DIR, 'plugin.json'));

  const mib = (tarGzBuffer.length / (1024 * 1024)).toFixed(2);
  console.log(
    `Release-Paket erstellt: build-release/${bundleName} (${mib} MiB, ${Object.keys(dateien).length} Dateien, sha256: ${sha256})`
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  packPlugin().catch((err) => {
    console.error('Plugin-Packaging fehlgeschlagen:', err);
    process.exitCode = 1;
  });
}
