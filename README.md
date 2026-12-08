# sidelineos-pdfme

Team-spezifischer PDF-Template-Designer, Katalog-Synchronisation und Server-/Client-PDF-Renderer auf Basis von **pdfme `6.2.8`** für **[SidelineOS-Core v0.2.0](https://github.com/moritztw/SidelineOS-core)** (`@sidelineos/plugin-sdk` 2.0).

---

## Überblick & Architektur

- **Exaktes Version-Pinning (`6.2.8`):** `@pdfme/common`, `@pdfme/generator`, `@pdfme/schemas` und `@pdfme/ui` sind ohne `^`/`~` in `package.json` fixiert und direkt in `dist/client.js` sowie `dist/server.js` gebündelt.
- **Gescopte Styles (`dist/client.css`):** Tailwind-Utilities werden beim Build über `@tailwindcss/node` + `@tailwindcss/oxide` strikt auf `.sideline-pdfme-root` gescopt und nutzen direkt die Theme-Variablen (`--sl-*`) von SidelineOS-Core.
- **Autarkes Einzel-Bundle (`dist/client.js`):** Kein Code-Splitting mit externen Chunks — voll kompatibel mit `.tar.gz`-Releases (`SidelineOS-plugin-store`) und `SidelineOS-dev-git-tools`.
- **Mandantentrennung & Rollen:** Alle Team-Templates sind strikt nach `club_id` + `team_id` getrennt. Archivierte Teams wechseln automatisch in den Schreibschutz (`Viewer`-Modus), behalten aber Export- und Vorschau-Rechte.
- **Navigation (`surface: "system"`):**
  - `/admin/club/pdfme-templates` (`ui:club-panel`, `requiredTeamRoles: ["TEAM_ADMIN"]`) — Team-Templates verwalten, Katalog-Vorlagen per Copy-on-Import übernehmen, visuell bearbeiten (`Designer` / Vollbild / JSON-Testdaten / Client- & Server-PDF-Vorschau).
  - `/admin/system/pdfme-catalog` (`ui:system-panel`) — Systemweite HTTPS-Katalog-Quellen verwalten, manuell synchronisieren (`ETag`/`304`, TTL-Cache).

---

## Installation in SidelineOS-Core

### Option A: Über GitHub-Release (`.tar.gz` / Plugin-Store)

1. Release-Tag setzen (z. B. `git tag v0.2.0 && git push origin v0.2.0`).
2. Der Workflow `.github/workflows/release.yml` führt `npm run check:release` aus und veröffentlicht `pdfme.tar.gz`, `pdfme.tar.gz.sha256` und `plugin.json`.
3. Im SidelineOS-System-Admin-Panel über Plugin-Store oder direkten Release-Upload installieren und für die gewünschten Vereine/Teams aktivieren.

### Option B: Über `SidelineOS-dev-git-tools` (Git-Build)

Repository-URL `https://github.com/moritztw/sidelineos-pdfme` im Core-Modul **Git-Build & Reload** eintragen und bauen lassen (`npm run build:plugin`).

---

## API-Referenz (für andere SidelineOS-Module)

Alle Team-Routen laufen unter dem Plugin-Prefix von SidelineOS-Core:
- Team-Scope: `/api/v2/plugins/pdfme/clubs/:clubId/teams/:teamId/...`
- Club-Scope (z. B. Admin-Panel): `/api/v2/plugins/pdfme/clubs/:clubId/...?teamId=<TEAM_ID>`
- System-Scope: `/api/v2/plugins/pdfme/system/...`

### Team- & Export-Endpunkte

| Methode | Pfad | Rollen | Beschreibung |
| --- | --- | --- | --- |
| `GET` | `/templates` | `TEAM_ADMIN`, `STAFF`, `CLUB_ADMIN`, Sysadmin | Listet alle Templates des Teams inkl. `isReadOnly`. |
| `GET` | `/templates/:id` | `TEAM_ADMIN`, `STAFF`, `CLUB_ADMIN`, Sysadmin | Lädt ein einzelnes Team-Template inkl. `templateJson` und `sampleData`. |
| `POST` | `/templates/:id/render` | `TEAM_ADMIN`, `STAFF`, `CLUB_ADMIN`, Sysadmin | Rendert das Template serverseitig als PDF (`application/pdf`, Base64). Auch bei archivierten Teams erlaubt. |
| `POST` | `/templates` | `TEAM_ADMIN`, `CLUB_ADMIN`, Sysadmin | Legt ein neues Team-Template an (`409` bei archiviertem Team). |
| `POST` | `/templates/import-catalog` | `TEAM_ADMIN`, `CLUB_ADMIN`, Sysadmin | Kopiert eine Katalog-Vorlage nach SHA-256-Prüfung als eigene Team-Vorlage. |
| `PUT` / `PATCH` | `/templates/:id` | `TEAM_ADMIN`, `CLUB_ADMIN`, Sysadmin | Aktualisiert Metadaten, Layout (`templateJson`) oder Testdaten (`sampleData`). |
| `DELETE` | `/templates/:id` | `TEAM_ADMIN`, `CLUB_ADMIN`, Sysadmin | Löscht ein Team-Template. |
| `POST` | `/templates/:id/storage-presign` | `TEAM_ADMIN`, `CLUB_ADMIN`, Sysadmin | Erstellt signierte Upload-/Download-URLs für Base-PDFs oder Custom-Fonts (`storage:team-rw`). |
| `GET` | `/catalog-templates` | `TEAM_ADMIN`, `CLUB_ADMIN`, Sysadmin | Liefert zwischengespeicherte Vorlagen aller aktiven Katalog-Quellen. |

#### Beispiel: Serverseitiges PDF-Rendering (`POST /templates/:id/render`)

**Request:**
```json
{
  "inputs": [
    { "team_name": "Lions Seniors", "spielzug": "Trips Right Mesh" }
  ],
  "fileName": "playbook-seniors"
}
```
- Fehlt `inputs`, nutzt der Server automatisch die gespeicherten `sampleData` bzw. Platzhalterwerte aus dem Template.
- **Limits:** Maximal 50 Datensätze pro Aufruf, maximal 2 MiB JSON-Nutzdaten.

**Response (`200 OK`):**
```json
{
  "fileName": "playbook-seniors.pdf",
  "mimeType": "application/pdf",
  "byteLength": 14820,
  "pageCount": 1,
  "pdfBase64": "JVBERi0xLjcK..."
}
```

### System-Endpunkte (nur Sysadmin)

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `GET` | `/catalog-sources` | Alle registrierten Katalog-Quellen inkl. Sync-Metadaten. |
| `POST` | `/catalog-sources` | Neue eigene HTTPS-Katalog-Quelle anlegen. |
| `PATCH` | `/catalog-sources/:id` | Name, URL, Aktivierungsstatus oder Cache-TTL (`5–1440` Min.) ändern. |
| `DELETE` | `/catalog-sources/:id` | Eigene Quelle entfernen (offizielle Standard-Quelle geschützt). |
| `POST` | `/catalog-sources/:id/sync` | Einzelne Quelle abrufen (`If-None-Match` / `304 Not Modified`). |
| `POST` | `/catalog-sources/sync-all` | Alle aktiven Quellen synchronisieren. |
| `GET` | `/catalog-templates` | Alle zwischengespeicherten Katalog-Vorlagen auflisten. |

---

## Externes Katalog-Repository (`sidelineos-pdfme-catalog`)

Im Unterordner `catalog-repo/` liegt ein direkt kopierbares Starter-Repository inkl.:
- `catalog.json` und drei geprüften Grundstamm-Vorlagen (`roster-default`, `gameday-sheet`, `playbook-page`)
- `scripts/validate-catalog.mjs` (Schema-, SHA-256- und PDF-Render-Prüfung)
- `.github/workflows/validate.yml` (automatische CI-Validierung)
- `AI_HANDSHAKE.md` (Anleitung zur automatisierten Erstellung neuer Vorlagen)

---

## Kontrolliertes Update der `pdfme`-Version

1. In `package.json` alle vier Pakete (`@pdfme/common`, `@pdfme/generator`, `@pdfme/schemas`, `@pdfme/ui`) auf dieselbe exakte Zielversion ohne `^`/`~` setzen.
2. In `tests/plugin.test.mjs` die erwartete gepinnte Version entsprechend anpassen.
3. `npm install --legacy-peer-deps && npm run check:release` ausführen und im lokalen Dev-Server (`npm run dev`) prüfen.
4. Neue Plugin-Version in `plugin.json` + `package.json` setzen und als Git-Tag veröffentlichen.

---

## Vorlage für `SidelineOS-plugin-catalog`

Nach Veröffentlichung des GitHub-Releases `v0.2.0` die `<SHA256>` aus `build-release/pdfme.tar.gz.sha256` übernehmen:

```json
{
  "id": "pdfme",
  "name": "PDF-Templates (pdfme)",
  "kurzbeschreibung": "Team-spezifischer PDF-Template-Designer auf Basis von pdfme mit nachladbarem Katalog.",
  "version": "0.2.0",
  "sdkVersion": "2.0",
  "minCoreVersion": "0.2.0",
  "author": "moritztw",
  "repositoryUrl": "https://github.com/moritztw/sidelineos-pdfme",
  "icon": "layers",
  "permissions": [
    "db:plugin-schema",
    "storage:team-rw",
    "ui:club-panel",
    "ui:system-panel"
  ],
  "downloadUrl": "https://github.com/moritztw/sidelineos-pdfme/releases/download/v0.2.0/pdfme.tar.gz",
  "sha256": "<SHA256_AUS_PDFME_TAR_GZ_SHA256>"
}
```

---

## Lokale Entwicklung & Prüf-Befehle

```bash
npm install --legacy-peer-deps
npm run dev            # Lokale SidelineOS-Host-Vorschau (Port 3000)
npm run lint           # TypeScript-Prüfung (tsc --noEmit)
npm test               # Build + Katalog-Validierung + alle automatisierten Tests
npm run pack:plugin    # Erzeugt build-release/pdfme.tar.gz + .sha256 + plugin.json
npm run check:release  # Vollständiger Release-Check (lint + test + pack:plugin)
```
