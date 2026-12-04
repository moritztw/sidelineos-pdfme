# sidelineos-pdfme

Team-spezifischer PDF-Template-Designer auf Basis von **pdfme** (`@pdfme/ui`, `@pdfme/generator`, `@pdfme/schemas`, `@pdfme/common`) für **[SidelineOS-Core v0.2.0](https://github.com/moritztw/SidelineOS-core)** (`@sidelineos/plugin-sdk` 2.0).

## Architektur (Phase 0)

- **Kein kopierter `pdfme`-Quellcode im Repo:** Alle `@pdfme/*`-Pakete werden regulär über `package.json` installiert und im CI-Build (`scripts/build.mjs`) in das Release-`.tar.gz` gebündelt.
- **Navigation (`surface: "system"`):**
  - `/admin/club/pdfme-templates` (`ui:club-panel`, `requiredTeamRoles: ["TEAM_ADMIN"]`) — Team-spezifischer Template-Designer (`Designer` bei aktiven Teams, automatischer `Viewer` bei archivierten Teams).
  - `/admin/system/pdfme-catalog` (`ui:system-panel`) — Systemweite Katalog-Quelle (`sidelineos-pdfme-catalog`, Backend-Sync ab Phase 2).
- **ClawPDF-Worker:** `scripts/build.mjs` kopiert `@pdfme/converter/dist/assets/clawpdf-worker-*.js` (inkl. eingebettetem `data:application/wasm`) nach `dist/assets/`, sodass der Core-Bundle-Router keine `.wasm`-MIME-Erweiterung benötigt.

## Lokale Befehle

```bash
npm install --legacy-peer-deps
npm run dev          # Lokale SidelineOS-Host-Vorschau (Port 3000)
npm run lint         # TypeScript-Prüfung (tsc --noEmit)
npm test             # Plugin-Build + Contract-/Packaging-/Generator-Tests
npm run pack:plugin  # Erzeugt build-release/pdfme.tar.gz + .sha256 + plugin.json
```
