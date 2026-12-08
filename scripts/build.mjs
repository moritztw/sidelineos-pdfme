import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';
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
 * Entfernt eventuelle Alt-Chunks (pdfme-*.js) aus früheren Splitting-Builds.
 */
async function bereinigeAltChunks() {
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
 * Kompiliert alle im Plugin genutzten Tailwind-v4-Utilities gescopt unter `.sideline-pdfme-root`
 * nach `dist/client.css` (analog zu SidelineOS-plugin-store), damit SidelineOS-Core das Layout
 * unabhängig von Core-eigenen CSS-Klassen und Themes exakt darstellt.
 */
async function buildClientCss() {
  const stylesPath = path.join(ROOT_DIR, 'src/styles.css');
  const cssSource = await fs.readFile(stylesPath, 'utf8');
  const scanner = new Scanner({
    sources: [
      { base: path.join(ROOT_DIR, 'src'), pattern: '**/*.{ts,tsx}', negated: false },
    ],
  });
  const candidates = scanner.scan();
  const compiler = await compile(cssSource, {
    base: ROOT_DIR,
    onDependency() {},
  });

  let output = compiler.build(candidates);
  output = output
    .replaceAll(':root, :host {', '.sideline-pdfme-root {')
    .replaceAll(
      '*, ::before, ::after, ::backdrop {',
      '.sideline-pdfme-root *, .sideline-pdfme-root ::before, .sideline-pdfme-root ::after, .sideline-pdfme-root ::backdrop {'
    );

  const cssZiel = path.join(DIST_DIR, 'client.css');
  await fs.writeFile(cssZiel, output, 'utf8');
  return Buffer.byteLength(output, 'utf8');
}

/**
 * Kopiert den vorcompilierten ClawPDF-Worker aus @pdfme/converter nach dist/assets/,
 * damit PDF-Hintergründe (Base-PDF) im Release-.tar.gz ohne externe Requests rendern.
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
    await bereinigeAltChunks();
  }
  await fs.mkdir(DIST_DIR, { recursive: true });

  /**
   * clawpdf enthält Laufzeit-Fallbacks für Node.js (`await import("node:zlib")` usw.),
   * die im Browser nie ausgeführt werden, von esbuild aber statisch aufgelöst werden.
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
   * Einzelnes, autarkes dist/client.js (kein splitting):
   * SidelineOS-dev-git-tools (tarPacker.ts) paketiert ausschließlich
   * plugin.json, dist/client.js, dist/client.css, dist/server.js und migrations/*.sql.
   */
  await build({
    entryPoints: [path.join(ROOT_DIR, 'src/client.tsx')],
    outfile: path.join(DIST_DIR, 'client.js'),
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

  await build({
    entryPoints: [path.join(ROOT_DIR, 'src/server.ts')],
    outfile: path.join(DIST_DIR, 'server.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: ['node22'],
    sourcemap: false,
    minify: true,
    external: ['@sidelineos/plugin-sdk', 'pg'],
    loader: {
      '.sql': 'text',
    },
    banner: {
      js: "import { createRequire as __slPdfmeCreateRequire } from 'node:module'; const require = __slPdfmeCreateRequire(import.meta.url);",
    },
  });

  const cssBytes = await buildClientCss();
  const workerDateien = await kopierePdfmeWorkerAssets();
  const clientStat = await fs.stat(path.join(DIST_DIR, 'client.js'));
  const serverStat = await fs.stat(path.join(DIST_DIR, 'server.js'));
  const workerInfo = workerDateien
    .map((f) => `${f.name} (${(f.size / (1024 * 1024)).toFixed(2)} MiB)`)
    .join(', ');

  console.log(
    `Plugin-Build abgeschlossen: dist/client.js (${(clientStat.size / (1024 * 1024)).toFixed(2)} MiB), dist/server.js (${(serverStat.size / 1024).toFixed(1)} KiB), dist/client.css (${(cssBytes / 1024).toFixed(1)} KiB), Worker: ${workerInfo}`
  );
}

runBuild().catch((err) => {
  console.error('Plugin-Build fehlgeschlagen:', err);
  process.exitCode = 1;
});
