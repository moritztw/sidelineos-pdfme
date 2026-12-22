#!/usr/bin/env node
/**
 * Erzeugt produktionsreife Website-Screenshots (1440×900 px, 2x Retina -> sauber skaliert,
 * WebP Q84 + optionale PNG-Kopie) für das SidelineOS-Plugin `pdf-generator` im Theme
 * „Ashe Warm Paper (Hell)“ (`ashe-warm`) gegen die laufende lokale Vorschau auf Port 3000.
 *
 * Aufruf:
 *   node scripts/capture-website-screenshots.mjs
 *
 * Optionale Umgebungsvariablen:
 *   BASE_URL=http://127.0.0.1:3000/
 *   SCREENSHOT_SLUG=pdf-generator
 *   OUT_DIR=screenshots-website
 *   KEEP_PNG=true
 *   CHROMIUM_PATH=/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:3000/';
const SLUG = process.env.SCREENSHOT_SLUG ?? 'pdf-generator';
const OUT_DIR = path.resolve(process.cwd(), process.env.OUT_DIR ?? 'screenshots-website');
const KEEP_PNG = (process.env.KEEP_PNG ?? 'true').toLowerCase() !== 'false';
const WEBP_QUALITY = Number(process.env.WEBP_QUALITY ?? 84);

const VIEWPORT = { width: 1440, height: 900 };
const DEVICE_SCALE_FACTOR = 2;

const CHROMIUM_KANDIDATEN = [
  process.env.CHROMIUM_PATH,
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter(Boolean);

/**
 * Lädt `playwright` oder `playwright-core` aus lokalem node_modules oder globalem Container-Pfad.
 */
async function ladePlaywright() {
  const require = createRequire(import.meta.url);
  for (const pkg of ['playwright', 'playwright-core']) {
    try {
      return require(pkg);
    } catch {
      // Nächsten Kandidaten versuchen
    }
  }
  const globaleKandidaten = [
    '/usr/local/share/bun-global/node_modules/playwright-core/index.mjs',
    '/usr/local/share/bun-global/node_modules/playwright/index.mjs',
  ];
  for (const pfad of globaleKandidaten) {
    if (existsSync(pfad)) {
      return await import(pathToFileURL(pfad).href);
    }
  }
  throw new Error(
    'Playwright wurde nicht gefunden. Bitte `playwright` oder `playwright-core` installieren.'
  );
}

function findeChromiumPfad() {
  for (const kandidat of CHROMIUM_KANDIDATEN) {
    if (kandidat && existsSync(kandidat)) {
      return kandidat;
    }
  }
  return undefined;
}

/**
 * Offizielle Design-Tokens aus `moritztw/SidelineOS-theme-catalog/themes/ashe-warm.json`
 * plus Ausblendung aller reinen Preview-Harness-Leisten (Topbar, Sidebar, Scrollbars, Toasts).
 */
const ASHE_WARM_UND_CHROME_CSS = `
@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=IBM+Plex+Mono:wght@400;500&display=swap');

:root,
:root[data-theme="light"],
:root[data-theme="dark"],
:root[data-sl-theme="ashe-warm"] {
  color-scheme: light !important;
  --sl-color-scheme: light !important;
  --sl-bg-canvas: #FAF7F2 !important;
  --sl-bg-topbar: #F3EDE4 !important;
  --sl-bg-surface: #FFFFFF !important;
  --sl-bg-elevated: #EFE8DC !important;
  --sl-bg-hover: #F5EFE6 !important;
  --sl-bg-active: #EAE1D3 !important;
  --sl-bg-overlay: #FFFDF9 !important;
  --sl-border: #E2D9CB !important;
  --sl-border-strong: #C5B9A5 !important;
  --sl-text-heading: #24201C !important;
  --sl-text-primary: #332E29 !important;
  --sl-text-muted: #595046 !important;
  --sl-text-subtle: #62584E !important;
  --sl-accent: #B45309 !important;
  --sl-accent-hover: #92400E !important;
  --sl-accent-contrast: #FFFFFF !important;
  --sl-accent-soft: #B453091F !important;
  --sl-ring-focus: #B45309 !important;
  --sl-danger: #DC2626 !important;
  --sl-danger-text: #B91C1C !important;
  --sl-success: #16A34A !important;
  --sl-success-text: #15803D !important;
  --sl-warning: #D97706 !important;
  --sl-warning-text: #92400E !important;
  --sl-info: #2563EB !important;
  --sl-info-text: #1D4ED8 !important;
  --sl-radius-sm: 6px !important;
  --sl-radius-md: 10px !important;
  --sl-radius-lg: 14px !important;
  --font-display: "Fraunces", Georgia, ui-serif, serif !important;
  --font-sans: "DM Sans", ui-sans-serif, system-ui, sans-serif !important;
  --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, monospace !important;
}

html, body {
  background-color: #FAF7F2 !important;
  background-image: radial-gradient(rgba(140, 123, 101, 0.14) 1px, transparent 1px) !important;
  background-size: 28px 28px !important;
  color: #332E29 !important;
  font-family: var(--font-sans) !important;
  letter-spacing: 0.005em;
  overflow: hidden !important;
  height: 900px !important;
  max-height: 900px !important;
  -webkit-font-smoothing: antialiased;
}

/* Reine Preview-Harness-Leisten (Sandbox-Topbar, Rollen-Sidebar, Mobile-Switcher) ausblenden */
#root > div > header,
#root > div > div > aside,
#root > div > div > div > div.md\\:hidden {
  display: none !important;
}

#root > div {
  background: transparent !important;
  min-height: 900px !important;
  height: 900px !important;
  max-height: 900px !important;
  overflow: hidden !important;
}

#root > div > div {
  height: 900px !important;
  max-height: 900px !important;
  overflow: hidden !important;
}

main {
  padding: 20px 28px !important;
  height: 900px !important;
  max-height: 900px !important;
  overflow: hidden !important;
  background: transparent !important;
}

/* Ashe-Editorial Serif-Überschriften */
.sideline-pdfme-root h1,
.sideline-pdfme-root h2 {
  font-family: var(--font-display) !important;
  letter-spacing: -0.02em;
}

/* Scrollbars global unsichtbar */
* {
  scrollbar-width: none !important;
}
*::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}

/* Transiente Status-/Toast-Zeilen in Aufnahmen ausblenden */
.sideline-pdfme-root .text-sl-success-text.rounded-lg.border {
  display: none !important;
}

/* Designer- & Form-Bühne sauber an 1440x900 anpassen (ohne Abschneiden am unteren Rand) */
.sideline-pdfme-stage {
  border-color: #E2D9CB !important;
  box-shadow: 0 1px 2px rgba(36, 32, 28, 0.04);
}
`;

/**
 * Realistische, deutschsprachige American-Football-Vorlage #1 (Visueller Designer):
 * Gameday Kader- & Depth-Chart — Herren Tackle (Regionalliga Nord).
 */
const GAMEDAY_KADER_TEMPLATE = {
  basePdf: {
    width: 210,
    height: 297,
    padding: [12, 12, 12, 12],
  },
  pdfmeVersion: '6.2.8',
  schemas: [
    [
      {
        name: 'headerBg',
        type: 'rectangle',
        position: { x: 12, y: 12 },
        width: 186,
        height: 24,
        color: '#24201C',
        borderWidth: 0,
        borderColor: '#24201C',
        radius: 2,
        readOnly: true,
      },
      {
        name: 'headerAccentBar',
        type: 'rectangle',
        position: { x: 12, y: 34 },
        width: 186,
        height: 2,
        color: '#B45309',
        borderWidth: 0,
        borderColor: '#B45309',
        readOnly: true,
      },
      {
        name: 'clubName',
        type: 'text',
        content: 'SIDELINEOS LIONS E.V.  ·  HERREN TACKLE',
        position: { x: 18, y: 15.5 },
        width: 120,
        height: 6,
        fontSize: 9,
        characterSpacing: 0.8,
        fontColor: '#F3EDE4',
      },
      {
        name: 'documentTitle',
        type: 'text',
        content: 'Gameday Kader- & Starter-Liste',
        position: { x: 18, y: 22 },
        width: 124,
        height: 10,
        fontSize: 16,
        fontColor: '#FFFFFF',
      },
      {
        name: 'gamedayBadge',
        type: 'text',
        content: 'Spieltag 6 · Regionalliga Nord\nSo, 17.05.2026 · Kickoff 15:00',
        position: { x: 140, y: 16 },
        width: 53,
        height: 14,
        alignment: 'right',
        fontSize: 8.5,
        lineHeight: 1.35,
        fontColor: '#EFE8DC',
      },
      {
        name: 'matchupSummary',
        type: 'multiVariableText',
        content:
          '{"opponent":"Baltic Falcons","venue":"Sportpark Nord, Platz 1","headCoach":"M. Hartmann"}',
        text: 'Gegner: {opponent}   |   Spielort: {venue}   |   HC: {headCoach}',
        variables: ['opponent', 'venue', 'headCoach'],
        position: { x: 12, y: 41 },
        width: 186,
        height: 8,
        fontSize: 9.5,
        fontColor: '#332E29',
      },
      {
        name: 'dividerTop',
        type: 'line',
        position: { x: 12, y: 50 },
        width: 186,
        height: 0.4,
        color: '#E2D9CB',
        readOnly: true,
      },
      {
        name: 'sectionRosterLabel',
        type: 'text',
        content: 'OFFENSE & DEFENSE KEY STARTERS (AKTIVER SPIELTAGSKADER)',
        position: { x: 12, y: 54 },
        width: 150,
        height: 6,
        fontSize: 8.5,
        characterSpacing: 0.5,
        fontColor: '#92400E',
        readOnly: true,
      },
      {
        name: 'rosterTable',
        type: 'table',
        position: { x: 12, y: 61 },
        width: 186,
        height: 82,
        content: JSON.stringify([
          ['#7', 'Lukas Weber', 'QB · Offense', '11 Personnel', 'Aktiv (C)'],
          ['#24', 'Jonas Richter', 'RB · Offense', 'Inside Zone', 'Aktiv'],
          ['#88', 'Janik Hoffmann', 'WR (X) · Offense', 'Trips Right', 'Aktiv'],
          ['#81', 'Felix Brandt', 'TE (Y) · Offense', '11 / 12 Pers.', 'Aktiv'],
          ['#55', 'Niklas Krause', 'MLB · Defense', '4-2-5 Base', 'Aktiv (C)'],
          ['#21', 'Tobias Lindner', 'FS · Defense', 'Cover 3 Buzz', 'Aktiv'],
        ]),
        showHead: true,
        repeatHead: true,
        head: ['Nr.', 'Spieler', 'Position / Unit', 'Paket / Rolle', 'Status'],
        headWidthPercentages: [10, 29, 25, 20, 16],
        tableStyles: {
          borderColor: '#E2D9CB',
          borderWidth: 0.25,
        },
        headStyles: {
          alignment: 'left',
          verticalAlignment: 'middle',
          fontSize: 9,
          lineHeight: 1,
          characterSpacing: 0,
          fontColor: '#FFFFFF',
          backgroundColor: '#B45309',
          borderColor: '',
          borderWidth: { top: 0, right: 0, bottom: 0, left: 0 },
          padding: { top: 4, right: 5, bottom: 4, left: 5 },
        },
        bodyStyles: {
          alignment: 'left',
          verticalAlignment: 'middle',
          fontSize: 9,
          lineHeight: 1.15,
          characterSpacing: 0,
          fontColor: '#24201C',
          backgroundColor: '#FFFFFF',
          borderColor: '#E2D9CB',
          borderWidth: { top: 0.15, right: 0.15, bottom: 0.15, left: 0.15 },
          padding: { top: 4, right: 5, bottom: 4, left: 5 },
          alternateBackgroundColor: '#FAF7F2',
        },
        columnStyles: {},
      },
      {
        name: 'sectionChecksLabel',
        type: 'text',
        content: 'PRE-GAME CHECKLISTE (AB 13:30 UHR)',
        position: { x: 12, y: 152 },
        width: 120,
        height: 6,
        fontSize: 8.5,
        characterSpacing: 0.5,
        fontColor: '#92400E',
        readOnly: true,
      },
      {
        name: 'checkPasses',
        type: 'checkbox',
        content: 'true',
        position: { x: 12, y: 161 },
        width: 5.5,
        height: 5.5,
        color: '#B45309',
      },
      {
        name: 'labelPasses',
        type: 'text',
        content: 'Spielerpässe, Roster-Sheet & Schiedsrichter-Übergabe geprüft (14:00 Uhr)',
        position: { x: 21, y: 161 },
        width: 134,
        height: 6.5,
        fontSize: 9,
        fontColor: '#332E29',
        readOnly: true,
      },
      {
        name: 'checkMedical',
        type: 'checkbox',
        content: 'true',
        position: { x: 12, y: 170 },
        width: 5.5,
        height: 5.5,
        color: '#B45309',
      },
      {
        name: 'labelMedical',
        type: 'text',
        content: 'Sanitätsdienst, Eisboxen & Sideline-Headsets (Offense / Defense) einsatzbereit',
        position: { x: 21, y: 170 },
        width: 134,
        height: 6.5,
        fontSize: 9,
        fontColor: '#332E29',
        readOnly: true,
      },
      {
        name: 'checkField',
        type: 'checkbox',
        content: 'true',
        position: { x: 12, y: 179 },
        width: 5.5,
        height: 5.5,
        color: '#B45309',
      },
      {
        name: 'labelField',
        type: 'text',
        content: 'Spielbälle eingemessen, Chain Crew & Down-Marker eingewiesen',
        position: { x: 21, y: 179 },
        width: 134,
        height: 6.5,
        fontSize: 9,
        fontColor: '#332E29',
        readOnly: true,
      },
      {
        name: 'gamedayQr',
        type: 'qrcode',
        content: 'https://sidelineos.example/lions/herren/gameday-06',
        position: { x: 168, y: 154 },
        width: 30,
        height: 30,
        backgroundColor: '#FFFFFF',
        barColor: '#24201C',
      },
      {
        name: 'qrLabel',
        type: 'text',
        content: 'Live-Kader & Check-in',
        position: { x: 164, y: 185 },
        width: 38,
        height: 5,
        alignment: 'center',
        fontSize: 7.5,
        fontColor: '#595046',
        readOnly: true,
      },
      {
        name: 'notesBox',
        type: 'rectangle',
        position: { x: 12, y: 196 },
        width: 186,
        height: 36,
        color: '#FAF7F2',
        borderWidth: 0.35,
        borderColor: '#C5B9A5',
        radius: 2,
        readOnly: true,
      },
      {
        name: 'gameplanNotes',
        type: 'text',
        content:
          'Gameplan-Schwerpunkte:\n• 1. Drive Script: Trips Right Mesh, Twins Left Inside Zone Read, PA Boot Right.\n• Redzone (< 15 yds): 12 Personnel Power & Fade-Out-Kombi auf Janik Hoffmann (#88).\n• Warm-up Team komplett: 13:45 Uhr · Captains Coin Toss: 14:50 Uhr.',
        position: { x: 17, y: 200 },
        width: 176,
        height: 29,
        fontSize: 9,
        lineHeight: 1.4,
        fontColor: '#332E29',
      },
    ],
  ],
};

/**
 * Sauberes American-Football-Routen-Diagramm (SVG) für „Trips Right — Mesh Concept“
 * (Offense 11 Personnel, 3×1 Shotgun gegen Cover-3-Look).
 */
const PLAYBOOK_DIAGRAM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 680 340">
  <rect x="0" y="0" width="680" height="340" rx="8" fill="#FAF7F2" stroke="#C5B9A5" stroke-width="2"/>
  <!-- Yard Lines -->
  <line x1="16" y1="68" x2="664" y2="68" stroke="#E2D9CB" stroke-width="1.5" stroke-dasharray="6 6"/>
  <line x1="16" y1="138" x2="664" y2="138" stroke="#E2D9CB" stroke-width="1.5" stroke-dasharray="6 6"/>
  <line x1="16" y1="208" x2="664" y2="208" stroke="#B45309" stroke-width="2.2" stroke-dasharray="10 6"/>
  <text x="654" y="60" font-family="sans-serif" font-size="11" fill="#62584E" text-anchor="end">+15 YDS</text>
  <text x="654" y="130" font-family="sans-serif" font-size="11" fill="#62584E" text-anchor="end">+8 YDS</text>
  <text x="654" y="201" font-family="sans-serif" font-size="11" font-weight="bold" fill="#92400E" text-anchor="end">LOS</text>

  <!-- Defense Shell (sauber platziert ohne Routen-Überlagerung) -->
  <g font-family="sans-serif" font-size="11" font-weight="bold" fill="#7D7266" text-anchor="middle">
    <text x="88" y="130">CB</text>
    <text x="230" y="114">WLB</text>
    <text x="340" y="110">MLB</text>
    <text x="468" y="114">NICKEL</text>
    <text x="556" y="152">CB</text>
    <text x="340" y="48">FS (Cover 3)</text>
  </g>

  <!-- Routes -->
  <defs>
    <marker id="arrowAccent" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#B45309"/>
    </marker>
    <marker id="arrowDark" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#24201C"/>
    </marker>
    <marker id="arrowBlue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#1D4ED8"/>
    </marker>
  </defs>

  <!-- X Shallow Drag (Mesh 1) -->
  <path d="M 88 218 L 88 182 Q 88 164 114 164 L 468 164" fill="none" stroke="#B45309" stroke-width="3.2" marker-end="url(#arrowAccent)"/>
  <text x="210" y="156" font-family="sans-serif" font-size="11" font-weight="bold" fill="#92400E">1. Shallow Drag (5 yds)</text>

  <!-- Y (TE) Sit over Ball -->
  <path d="M 438 218 L 438 148 L 352 148" fill="none" stroke="#24201C" stroke-width="2.6" marker-end="url(#arrowDark)"/>
  <text x="396" y="139" font-family="sans-serif" font-size="10.5" font-weight="bold" fill="#24201C" text-anchor="middle">2. Sit @ 6 yds</text>

  <!-- H (Slot) Shallow Cross (Mesh 2) -->
  <path d="M 505 224 L 505 186 Q 505 174 482 174 L 195 174" fill="none" stroke="#B45309" stroke-width="3.2" stroke-dasharray="7 4" marker-end="url(#arrowAccent)"/>

  <!-- Z Deep Corner -->
  <path d="M 588 218 L 588 112 L 640 60" fill="none" stroke="#1D4ED8" stroke-width="3" marker-end="url(#arrowBlue)"/>
  <text x="580" y="94" font-family="sans-serif" font-size="10.5" font-weight="bold" fill="#1D4ED8" text-anchor="end">Corner (12+)</text>

  <!-- RB Swing / Flat Checkdown -->
  <path d="M 294 282 Q 225 274 165 242 L 108 224" fill="none" stroke="#595046" stroke-width="2.4" stroke-dasharray="5 4" marker-end="url(#arrowDark)"/>
  <text x="165" y="294" font-family="sans-serif" font-size="10.5" fill="#595046" text-anchor="middle">3. Flat Checkdown</text>

  <!-- O-Line (5-Man Full Slide Left) -->
  <g fill="#FFFFFF" stroke="#24201C" stroke-width="2.2">
    <rect x="254" y="218" width="24" height="24" rx="4"/>
    <rect x="291" y="218" width="24" height="24" rx="4"/>
    <rect x="328" y="218" width="24" height="24" rx="2" fill="#EFE8DC"/>
    <rect x="365" y="218" width="24" height="24" rx="4"/>
    <rect x="402" y="218" width="24" height="24" rx="4"/>
  </g>
  <g font-family="sans-serif" font-size="10" font-weight="bold" fill="#24201C" text-anchor="middle">
    <text x="266" y="234">LT</text>
    <text x="303" y="234">LG</text>
    <text x="340" y="234">C</text>
    <text x="377" y="234">RG</text>
    <text x="414" y="234">RT</text>
  </g>

  <!-- Skill Positions -->
  <g font-family="sans-serif" font-size="11" font-weight="bold" text-anchor="middle">
    <circle cx="88" cy="232" r="14" fill="#B45309"/>
    <text x="88" y="236" fill="#FFFFFF">X</text>

    <circle cx="438" cy="232" r="14" fill="#24201C"/>
    <text x="438" y="236" fill="#FFFFFF">Y</text>

    <circle cx="505" cy="238" r="14" fill="#B45309"/>
    <text x="505" y="242" fill="#FFFFFF">H</text>

    <circle cx="588" cy="232" r="14" fill="#1D4ED8"/>
    <text x="588" y="236" fill="#FFFFFF">Z</text>

    <circle cx="340" cy="284" r="15" fill="#24201C"/>
    <text x="340" y="288" fill="#FFFFFF">QB</text>

    <circle cx="294" cy="284" r="13" fill="#FFFFFF" stroke="#24201C" stroke-width="2.2"/>
    <text x="294" y="288" fill="#24201C">RB</text>
  </g>
</svg>`;

/**
 * Realistische, deutschsprachige American-Football-Vorlage #2 (Ausfüll- & Export-Modus):
 * Offense Playbook-Blatt — Trips Right Mesh Concept mit taktischem SVG-Diagramm.
 */
const PLAYBOOK_MESH_TEMPLATE = {
  basePdf: {
    width: 210,
    height: 297,
    padding: [12, 12, 12, 12],
  },
  pdfmeVersion: '6.2.8',
  schemas: [
    [
      {
        name: 'playHeaderBg',
        type: 'rectangle',
        position: { x: 12, y: 12 },
        width: 186,
        height: 24,
        color: '#24201C',
        borderWidth: 0,
        borderColor: '#24201C',
        radius: 2,
        readOnly: true,
      },
      {
        name: 'playHeaderBar',
        type: 'rectangle',
        position: { x: 12, y: 34 },
        width: 186,
        height: 2,
        color: '#B45309',
        borderWidth: 0,
        borderColor: '#B45309',
        readOnly: true,
      },
      {
        name: 'unitLabel',
        type: 'text',
        content: 'SIDELINEOS LIONS  ·  OFFENSE PLAYBOOK 2026',
        position: { x: 18, y: 15.5 },
        width: 120,
        height: 6,
        fontSize: 8.5,
        characterSpacing: 0.8,
        fontColor: '#EFE8DC',
        readOnly: true,
      },
      {
        name: 'playName',
        type: 'text',
        content: 'Trips Right — Mesh Concept',
        position: { x: 18, y: 22 },
        width: 122,
        height: 10,
        fontSize: 16,
        fontColor: '#FFFFFF',
      },
      {
        name: 'formationTag',
        type: 'text',
        content: '11 Personnel · 3x1 Gun\nPass-Konzept · Quick/Dropback',
        position: { x: 140, y: 16 },
        width: 53,
        height: 14,
        alignment: 'right',
        fontSize: 8.5,
        lineHeight: 1.35,
        fontColor: '#F3EDE4',
      },
      {
        name: 'playDiagram',
        type: 'svg',
        content: PLAYBOOK_DIAGRAM_SVG,
        position: { x: 12, y: 40 },
        width: 186,
        height: 93,
        readOnly: true,
      },
      {
        name: 'diagramCaption',
        type: 'text',
        content:
          'X: Shallow Drag (5 yds) · H: Return Mesh · Y: Sit @ 6 yds · Z: Deep Corner (12+ yds) · RB: Flat Checkdown',
        position: { x: 12, y: 135 },
        width: 186,
        height: 7,
        fontSize: 8.5,
        fontColor: '#595046',
      },
      {
        name: 'dividerMid',
        type: 'line',
        position: { x: 12, y: 143 },
        width: 186,
        height: 0.4,
        color: '#E2D9CB',
        readOnly: true,
      },
      {
        name: 'coachingHeading',
        type: 'text',
        content: 'QB-PROGRESSION & COACHING POINTS',
        position: { x: 12, y: 147 },
        width: 120,
        height: 6,
        fontSize: 8.5,
        characterSpacing: 0.5,
        fontColor: '#92400E',
        readOnly: true,
      },
      {
        name: 'coachingPoints',
        type: 'text',
        content:
          '1. Pre-Snap Check: Bei Soft Cover 2 zuerst Z auf der Deep Corner-Route anwerfen.\n2. Gegen Man Coverage: Mesh-Kreuzung (X über H) auf 5 Yards Tiefe — Ball in den Lauf.\n3. Gegen Zone / Cover 3: Y setzt sich im Hook-Fenster @ 6 yds ab; RB bleibt als Sicherheitsventil im Flat.\nO-Line Protection: 5-Man Full Slide Left · RB scannt B-Gap rechts vor Release.',
        position: { x: 12, y: 154 },
        width: 186,
        height: 31,
        fontSize: 9,
        lineHeight: 1.38,
        fontColor: '#24201C',
      },
      {
        name: 'assignmentsTable',
        type: 'table',
        position: { x: 12, y: 189 },
        width: 186,
        height: 44,
        content: JSON.stringify([
          ['X / H (WR)', 'Mesh-Kreuzung auf 5 Yards Tiefe — Abstand eng halten (Rub-Effekt)'],
          ['Y (TE)', '6-Yard Sit über dem Ball — gegen Man nach außen lösen'],
          ['Z (WR)', '12-Yard Deep Corner — zieht Cornerback & Safety tief'],
          ['OL / RB', 'Full Slide Left · RB prüft Blitz im B-Gap, dann Flat links'],
        ]),
        showHead: true,
        repeatHead: false,
        head: ['Position', 'Aufgabe & Schlüssel-Detail'],
        headWidthPercentages: [22, 78],
        tableStyles: {
          borderColor: '#E2D9CB',
          borderWidth: 0.25,
        },
        headStyles: {
          alignment: 'left',
          verticalAlignment: 'middle',
          fontSize: 8.5,
          lineHeight: 1,
          characterSpacing: 0,
          fontColor: '#FFFFFF',
          backgroundColor: '#24201C',
          borderColor: '',
          borderWidth: { top: 0, right: 0, bottom: 0, left: 0 },
          padding: { top: 3.5, right: 5, bottom: 3.5, left: 5 },
        },
        bodyStyles: {
          alignment: 'left',
          verticalAlignment: 'middle',
          fontSize: 8.5,
          lineHeight: 1.15,
          characterSpacing: 0,
          fontColor: '#332E29',
          backgroundColor: '#FFFFFF',
          borderColor: '#E2D9CB',
          borderWidth: { top: 0.15, right: 0.15, bottom: 0.15, left: 0.15 },
          padding: { top: 3.5, right: 5, bottom: 3.5, left: 5 },
          alternateBackgroundColor: '#FAF7F2',
        },
        columnStyles: {},
      },
      {
        name: 'situationBox',
        type: 'rectangle',
        position: { x: 12, y: 241 },
        width: 186,
        height: 21,
        color: '#FAF7F2',
        borderWidth: 0.35,
        borderColor: '#C5B9A5',
        radius: 2,
        readOnly: true,
      },
      {
        name: 'situationalCall',
        type: 'text',
        content:
          'Einsatz-Situation: 2nd & 5–8 · 3rd & Medium (4–7 yds) · Hash: Links oder Mitte\nTrainings-Hinweis: Dienstag-Einheit 19:30 Uhr — 12 Wiederholungen 7-on-7 gegen Man & Cover 3.',
        position: { x: 17, y: 245 },
        width: 176,
        height: 14,
        fontSize: 8.5,
        lineHeight: 1.45,
        fontColor: '#332E29',
      },
    ],
  ],
};

function skaliereUndKonvertiere(rawPngPfad, zielBasePfad) {
  const webpPfad = `${zielBasePfad}.webp`;
  const pngPfad = `${zielBasePfad}.png`;

  execFileSync('convert', [
    rawPngPfad,
    '-filter',
    'Lanczos',
    '-resize',
    `${VIEWPORT.width}x${VIEWPORT.height}!`,
    '-strip',
    '-quality',
    String(WEBP_QUALITY),
    '-define',
    'webp:method=6',
    webpPfad,
  ]);

  if (KEEP_PNG) {
    execFileSync('convert', [
      rawPngPfad,
      '-filter',
      'Lanczos',
      '-resize',
      `${VIEWPORT.width}x${VIEWPORT.height}!`,
      '-strip',
      pngPfad,
    ]);
  }

  rmSync(rawPngPfad, { force: true });

  const webpInfo = execFileSync('identify', ['-format', '%wx%h', webpPfad], {
    encoding: 'utf8',
  }).trim();
  const webpBytes = statSync(webpPfad).size;
  const pngBytes = KEEP_PNG && existsSync(pngPfad) ? statSync(pngPfad).size : null;

  return {
    webpPfad,
    pngPfad: KEEP_PNG ? pngPfad : null,
    abmessungen: webpInfo,
    webpKb: (webpBytes / 1024).toFixed(1),
    pngKb: pngBytes !== null ? (pngBytes / 1024).toFixed(1) : null,
  };
}

async function warteAufRendern(page, extraMs = 700) {
  await page.evaluate(async () => {
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    );
  });
  await page.waitForTimeout(extraMs);
}

async function erstelleVorlageUeberUi(
  page,
  { name, kategorie, beschreibung, zielModule, templateObj, freigeben = true }
) {
  await page.getByRole('button', { name: 'Neue Vorlage' }).click();
  await page.locator('#pdfme-new-name').fill(name);
  await page.locator('#pdfme-new-cat').selectOption(kategorie);
  await page.locator('#pdfme-new-desc').fill(beschreibung);
  await page.locator('#pdfme-new-modules').fill(zielModule);

  const dateiInput = page.locator('form input[type="file"]');
  await dateiInput.setInputFiles({
    name: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.template.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(templateObj), 'utf8'),
  });
  await page.waitForTimeout(250);

  await page.getByRole('button', { name: 'Erstellen & im Designer öffnen' }).click();
  await page.locator('.sideline-pdfme-stage').waitFor({ state: 'visible', timeout: 15_000 });
  await warteAufRendern(page, 1200);

  if (freigeben) {
    const freigabeCheckbox = page.locator('label', { hasText: 'Für Space freigegeben' }).locator('input[type="checkbox"]');
    if (!(await freigabeCheckbox.isChecked())) {
      await freigabeCheckbox.check();
    }
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await warteAufRendern(page, 800);
  }
}

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  const playwright = await ladePlaywright();
  const chromium = playwright.chromium;
  const executablePath = findeChromiumPfad();

  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--font-render-hinting=none',
    ],
  });

  const ergebnisse = [];

  try {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      deviceScaleFactor: DEVICE_SCALE_FACTOR,
      locale: 'de-DE',
      colorScheme: 'light',
    });

    const page = await context.newPage();

    // 1. Vorschau öffnen & erst über Harness-Controls den Ziel-Space „Herren Tackle“ + Hell-Modus wählen
    await page.goto(BASE_URL, { waitUntil: 'networkidle', timeout: 30_000 });
    await page.waitForSelector('.sideline-pdfme-root', { timeout: 15_000 });

    // Auf helles Theme umschalten (App-State) & Space „Herren Tackle“ wählen
    const hellButton = page.locator('header button', { hasText: 'Hell' });
    if (await hellButton.isVisible()) {
      await hellButton.click();
    }
    await page.locator('select[aria-label="Aktiven Space wählen"]').selectOption('spc-herren');
    await warteAufRendern(page, 400);

    // 2. Ashe Warm Paper Theme + sauberes Endnutzer-Framing (ohne Dev-Harness) injizieren
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
      document.documentElement.dataset.slTheme = 'ashe-warm';
    });
    await page.addStyleTag({ content: ASHE_WARM_UND_CHROME_CSS });
    await warteAufRendern(page, 600);

    // In den Designer-Modus wechseln
    await page.getByRole('button', { name: 'Space-Vorlagen & Designer' }).click();
    await warteAufRendern(page, 500);

    // =========================================================================
    // SCREENSHOT 1 (Hauptansicht): Visueller PDF-Designer
    // =========================================================================
    await erstelleVorlageUeberUi(page, {
      name: 'Gameday Kader- & Starter-Liste — Herren Tackle',
      kategorie: 'roster',
      beschreibung: 'Offizieller Spieltagskader (Regionalliga Nord)',
      zielModule: 'roster, gameday, playbook',
      templateObj: GAMEDAY_KADER_TEMPLATE,
      freigeben: true,
    });

    // Bühnenhöhe für Shot 1 exakt auf den restlichen 900px-Viewport abstimmen
    await page.evaluate(() => {
      const stage = document.querySelector('.sideline-pdfme-stage');
      if (stage) {
        const rect = stage.getBoundingClientRect();
        const verbleibend = Math.max(460, Math.floor(880 - rect.top));
        stage.style.height = `${verbleibend}px`;
        stage.style.minHeight = `${verbleibend}px`;
      }
      window.dispatchEvent(new Event('resize'));
    });
    await warteAufRendern(page, 1200);

    // Im Designer-Canvas einmal auf die Kader-Tabelle klicken, damit rechts echte Feld-Eigenschaften sichtbar sind
    const tabellenFeld = page.locator('.sideline-pdfme-stage').locator('text=Lukas Weber').first();
    if (await tabellenFeld.isVisible().catch(() => false)) {
      await tabellenFeld.click({ force: true });
      await warteAufRendern(page, 700);
    }

    const raw1 = path.join(OUT_DIR, `.tmp-${SLUG}-1.png`);
    await page.screenshot({ path: raw1, type: 'png', fullPage: false });
    ergebnisse.push({
      nr: 1,
      titel: 'Visueller PDF-Designer (Gameday Kader- & Starter-Liste)',
      ...skaliereUndKonvertiere(raw1, path.join(OUT_DIR, SLUG)),
    });

    // Zurück zur Vorlagenliste & Playbook-Blatt mit SVG-Routen-Diagramm anlegen
    await page.getByRole('button', { name: 'Alle Vorlagen' }).click();
    await warteAufRendern(page, 500);

    await erstelleVorlageUeberUi(page, {
      name: 'Playbook-Blatt — Trips Right Mesh Concept',
      kategorie: 'playbook',
      beschreibung:
        'Offense-Spielzug (11 Personnel · 3x1 Gun) mit Routen-Diagramm, QB-Progression & Protection',
      zielModule: 'playbook',
      templateObj: PLAYBOOK_MESH_TEMPLATE,
      freigeben: true,
    });

    // =========================================================================
    // SCREENSHOT 2 (Detailansicht): Geschützter Ausfüll- & Export-Modus (Form)
    // =========================================================================
    await page.getByRole('button', { name: 'Dokument erstellen' }).click();
    await warteAufRendern(page, 600);

    const playbookZeile = page
      .locator('.divide-y > div')
      .filter({ hasText: 'Playbook-Blatt — Trips Right Mesh Concept' })
      .first();
    await playbookZeile.getByRole('button', { name: 'Ausfüllen & PDF erstellen' }).click();
    await page.locator('.sideline-pdfme-stage').waitFor({ state: 'visible', timeout: 15_000 });
    await warteAufRendern(page, 1400);

    // Dateiname sprechend setzen & Fokus-Ring entfernen, Form-Bühne sauber auf 900px einpassen
    const dateinameInput = page.locator('#pdfme-form-filename');
    if (await dateinameInput.isVisible()) {
      await dateinameInput.fill('lions-trips-right-mesh');
      await dateinameInput.blur();
    }
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      const stage = document.querySelector('.sideline-pdfme-stage');
      if (stage) {
        const rect = stage.getBoundingClientRect();
        const verbleibend = Math.max(540, Math.floor(880 - rect.top));
        stage.style.height = `${verbleibend}px`;
        stage.style.minHeight = `${verbleibend}px`;
      }
      window.dispatchEvent(new Event('resize'));
    });
    await warteAufRendern(page, 1000);

    const raw2 = path.join(OUT_DIR, `.tmp-${SLUG}-2.png`);
    await page.screenshot({ path: raw2, type: 'png', fullPage: false });
    ergebnisse.push({
      nr: 2,
      titel: 'Geschützter Ausfüll- & Export-Modus (Playbook-Blatt)',
      ...skaliereUndKonvertiere(raw2, path.join(OUT_DIR, `${SLUG}-2`)),
    });

    // =========================================================================
    // SCREENSHOT 3 (Zusatzansicht): Vorlagen-Verwaltung & Space-Freigaben
    // =========================================================================
    await page.getByRole('button', { name: 'Space-Vorlagen & Designer' }).click();
    await warteAufRendern(page, 600);

    // Doppelte generische Demo-Kaderliste entfernen, damit alle 3 Fach-Vorlagen + Freigabe-Panel
    // unbeschnitten in 1440x900 passen
    const alteKaderZeile = page
      .locator('.divide-y > div')
      .filter({ hasText: 'Kaderliste Herren-Team (Saison 2026)' })
      .first();
    if (await alteKaderZeile.isVisible().catch(() => false)) {
      await alteKaderZeile.getByRole('button', { name: 'Löschen' }).click();
      await alteKaderZeile.getByRole('button', { name: 'Endgültig löschen' }).click();
      await warteAufRendern(page, 400);
    }

    // Inline Principal-Grant-Freigabe-Panel für das Playbook-Blatt öffnen & Offense-Unit freigeben
    const zeileFuerTeilen = page
      .locator('.divide-y > div')
      .filter({ hasText: 'Playbook-Blatt — Trips Right Mesh Concept' })
      .first();
    await zeileFuerTeilen.getByRole('button', { name: 'Teilen' }).click();
    await page.locator('#pdfme-grant-space').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('#pdfme-grant-space').selectOption('space:spc-offense');
    await page.locator('form button[type="submit"]', { hasText: 'Freigeben' }).click();
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
    await warteAufRendern(page, 800);

    const raw3 = path.join(OUT_DIR, `.tmp-${SLUG}-3.png`);
    await page.screenshot({ path: raw3, type: 'png', fullPage: false });
    ergebnisse.push({
      nr: 3,
      titel: 'Vorlagen-Verwaltung, Export-Module & Principal-Freigaben',
      ...skaliereUndKonvertiere(raw3, path.join(OUT_DIR, `${SLUG}-3`)),
    });
  } finally {
    await browser.close();
  }

  console.log('\nErzeugte Website-Screenshots:');
  for (const item of ergebnisse) {
    const relWebp = path.relative(process.cwd(), item.webpPfad);
    const relPng = item.pngPfad ? path.relative(process.cwd(), item.pngPfad) : null;
    console.log(
      `  [${item.nr}] ${relWebp} — ${item.abmessungen}, ${item.webpKb} KB` +
        (relPng ? ` (PNG: ${relPng}, ${item.pngKb} KB)` : '') +
        ` — ${item.titel}`
    );
  }
}

main().catch((err) => {
  console.error('Screenshot-Aufnahme fehlgeschlagen:', err);
  process.exit(1);
});
