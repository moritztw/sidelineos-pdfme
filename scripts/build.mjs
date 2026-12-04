import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const CLEAN_DIST = process.argv.includes('--clean');

/** Verbindliche ImportMap-Externals aus SidelineOS-Core (index.html / pluginRuntime.ts). */
const CORE_IMPORTMAP_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'lucide-react',
  '@sidelineos/plugin-sdk',
];

/**
 * Entfernt veraltete Lazy-Chunks (pdfme-*.js), ohne parallele Vite-Vorschaudateien zu löschen.
 */
async function bereinigeAltePluginChunks() {
  try {
    const eintraege = await fs.readdir(DIST_DIR, { withFileTypes: true });
    for (const eintrag of eintraege) {
      if (eintrag.isFile() && /^pdfme-[^/]+\.js$/.test(eintrag.name)) {
        await fs.rm(path.join(DIST_DIR, eintrag.name), { force: true });
      }
    }
  } catch {
    // dist existiert noch nicht
  }
}

/**
 * Kopiert den vorcompilierten ClawPDF-Worker aus @pdfme/converter nach dist/assets/,
 * damit new URL("assets/clawpdf-worker-*.js", import.meta.url) im Core-Bundle-Router auflöst.
 */
async function kopierePdfmeWorkerAssets() {
  const quelle = path.join(ROOT_DIR, 'node_modules/@pdfme/converter/dist/assets');
  const ziel = path.join(DIST_DIR, 'assets');
  await fs.mkdir(ziel, { recursive: true });

  const eintraege = await fs.readdir(quelle, { withFileTypes: true });
  const kopierteDateien = [];

  for (const eintrag of eintraege) {
    if (!eintrag.isFile()) continue;
    if (!eintrag.name.startsWith('clawpdf-worker-') || !eintrag.name.endsWith('.js')) continue;
    const srcPfad = path.join(quelle, eintrag.name);
    const dstPfad = path.join(ziel, eintrag.name);
    await fs.copyFile(srcPfad, dstPfad);
    const stat = await fs.stat(dstPfad);
    kopierteDateien.push({ name: eintrag.name, size: stat.size });
  }

  if (kopierteDateien.length === 0) {
    throw new Error('Kein clawpdf-worker-*.js in @pdfme/converter/dist/assets gefunden.');
  }

  return kopierteDateien;
}

async function runBuild() {
  if (CLEAN_DIST) {
    await fs.rm(DIST_DIR, { recursive: true, force: true });
  } else {
    await bereinigeAltePluginChunks();
  }
  await fs.mkdir(DIST_DIR, { recursive: true });

  /**
   * clawpdf enthält Laufzeit-Fallbacks für Node.js (`await import("node:zlib")` usw.),
   * die im Browser (Web-Worker-Pfad) nie ausgeführt werden, von esbuild aber statisch
   * aufgelöst werden. Im Browser-Bundle genügen leere Stubs.
   */
  const nodeBuiltinBrowserStubPlugin = {
    name: 'node-builtin-browser-stub',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^node:/ }, (args) => ({
        path: args.path,
        namespace: 'node-browser-stub',
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: 'node-browser-stub' }, (args) => ({
        contents: `export default {}; export const deflateSync = () => { throw new Error(${JSON.stringify(args.path + ' im Browser nicht verfügbar')}); }; export const fileURLToPath = () => ''; export const createRequire = () => () => ({});`,
        loader: 'js',
      }));
    },
  };

  /**
   * splitting: true + chunkNames im Root von dist/ (kein Unterordner):
   * - dist/client.js bleibt winzig (nur Panel-Hülle),
   * - pdfme + Schemas werden lazy nachgeladen,
   * - import.meta.url im Lazy-Chunk liegt auf dist/-Ebene, sodass
   *   new URL("assets/clawpdf-worker-*.js", import.meta.url) exakt auflöst.
   */
  await build({
    entryPoints: { client: path.join(ROOT_DIR, 'src/client.tsx') },
    outdir: DIST_DIR,
    entryNames: '[name]',
    chunkNames: 'pdfme-[name]-[hash]',
    splitting: true,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['es2022'],
    jsx: 'automatic',
    sourcemap: false,
    minify: true,
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    external: CORE_IMPORTMAP_EXTERNALS,
    plugins: [nodeBuiltinBrowserStubPlugin],
  });

  const cssQuelle = path.join(ROOT_DIR, 'src/styles.css');
  const cssZiel = path.join(DIST_DIR, 'client.css');
  await fs.copyFile(cssQuelle, cssZiel);

  const workerDateien = await kopierePdfmeWorkerAssets();
  const clientStat = await fs.stat(path.join(DIST_DIR, 'client.js'));
  const cssStat = await fs.stat(cssZiel);
  const distEintraege = await fs.readdir(DIST_DIR, { withFileTypes: true });
  const lazyChunks = [];
  for (const e of distEintraege) {
    if (e.isFile() && /^pdfme-[^/]+\.js$/.test(e.name)) {
      const s = await fs.stat(path.join(DIST_DIR, e.name));
      lazyChunks.push(`${e.name} (${(s.size / (1024 * 1024)).toFixed(2)} MiB)`);
    }
  }
  const workerInfo = workerDateien
    .map((f) => `${f.name} (${(f.size / (1024 * 1024)).toFixed(2)} MiB)`)
    .join(', ');

  console.log(
    `Plugin-Build abgeschlossen: dist/client.js (${(clientStat.size / 1024).toFixed(1)} KiB), Lazy-Chunks: [${lazyChunks.join(', ')}], dist/client.css (${cssStat.size} Bytes), Worker: ${workerInfo}`
  );
}

runBuild().catch((err) => {
  console.error('Plugin-Build fehlgeschlagen:', err);
  process.exitCode = 1;
});
