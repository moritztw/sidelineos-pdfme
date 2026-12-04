# sidelineos-pdfme

Team-spezifischer PDF-Template-Designer auf Basis von **pdfme `6.2.8`** (exakt gepinnt) für **[SidelineOS-Core v0.2.0](https://github.com/moritztw/SidelineOS-core)** (`@sidelineos/plugin-sdk` 2.0).

## Architektur (Phase 0)

- **Exaktes Version-Pinning (`6.2.8`):** `@pdfme/common`, `@pdfme/generator`, `@pdfme/schemas` und `@pdfme/ui` sind ohne `^`/`~` in `package.json` fixiert; Upgrades erfolgen bewusst und kontrolliert.
- **Autarkes Einzel-Bundle (`dist/client.js`):** Kein Code-Splitting mit externen Chunks, damit das Plugin sowohl über `.tar.gz`-Releases (`pack:plugin` / `SidelineOS-plugin-store`) als auch über `SidelineOS-dev-git-tools` (`tarPacker.ts` packt nur `dist/client.js`) zuverlässig lädt.
- **Navigation (`surface: "system"`):**
  - `/admin/club/pdfme-templates` (`ui:club-panel`, `requiredTeamRoles: ["TEAM_ADMIN"]`) — Team-spezifischer Template-Designer (`Designer` bei aktiven Teams, automatischer `Viewer` bei archivierten Teams), Vollbild-Modus (`4A`) und PDF-Vorschau als Overlay oder in neuem Tab.
  - `/admin/system/pdfme-catalog` (`ui:system-panel`) — Systemweite Katalog-Quelle (`sidelineos-pdfme-catalog`, Backend-Sync ab Phase 2).

## Lokale Befehle

```bash
npm install --legacy-peer-deps
npm run dev          # Lokale SidelineOS-Host-Vorschau (Port 3000)
npm run lint         # TypeScript-Prüfung (tsc --noEmit)
npm test             # Plugin-Build + Contract-/Packaging-/Generator-Tests
npm run pack:plugin  # Erzeugt build-release/pdfme.tar.gz + .sha256 + plugin.json
```
