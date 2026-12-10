# sidelineos-pdfme

Multi-Scope PDF-Template-Designer, Ausfüll-Modus, Katalog-Synchronisation, Cross-Plugin-Export-API und Server-/Client-PDF-Renderer auf Basis von **pdfme `6.2.8`** für **[SidelineOS-Core (`dev` / SDK 2.0)](https://github.com/moritztw/SidelineOS-core/tree/dev)**.

---

## Überblick & Rollenmodell

- **Persönlicher Bereich (`user:<id>` über `/me/*`):** Voller Zugriff auf **Template-Designer**, **Katalog-Import** (`sidelineos-pdfme-catalog`) und **Dokumenten-Erstellung** für eigene, strikt nutzerisolierte Vorlagen (`storage:user-rw`).
- **Vereins-Bereich (`club:<id>` über `/clubs/:clubId/*`):**
  - **`CLUB_ADMIN` / Sysadmin:** Vereinsweite Vorlagen erstellen, für Ziel-Module markieren und gezielt für alle Vereinsmitglieder freigeben (`storage:club-rw`). Neue Vereins-Vorlagen starten als Entwurf (`published = false`).
  - **`CLUB_MEMBER`:** Sehen ausschließlich freigegebene Vereins-Vorlagen im geschützten Ausfüll-Modus (`@pdfme/ui` `Form`).
- **Team-Bereich (`team:<id>` über `/teams/:teamId/*`):**
  - **`TEAM_ADMIN` / `CLUB_ADMIN` / Sysadmin:** Team-Templates erstellen, aus dem Katalog importieren, für Ziel-Module markieren und explizit freigeben (`published = false` als Standard für neue Vorlagen).
  - **`MEMBER` / `STAFF`:** Sehen ausschließlich freigegebene Team-Templates im geschützten Ausfüll- & Export-Modus — ohne Zugriff auf Designer, Entwürfe oder Katalog-Import.
- **Cross-Plugin Export-API (`v0.4.0`):**
  - Templates lassen sich im Designer und Katalog über **`targetModules`** (`SidelineOS pluginId`, z. B. `["playbook"]`, `["roster"]`, `["attendance"]`) für fremde Module markieren.
  - Andere SidelineOS-Module rufen ebenenübergreifend alle verfügbaren Vorlagen (`user` + freigegebene `club`- + freigegebene `team`-Vorlagen) ab und exportieren entweder **direkt als PDF (Option A)** oder übergeben vorausgefüllte Daten zur Nachbearbeitung in `PdfmeFormView` (**Option C Handoff**).
  - Vollständige Integrations-Referenz mit Copy-Paste-Snippets: **[`docs/PLUGIN_INTEGRATION.md`](./docs/PLUGIN_INTEGRATION.md)**.
- **Exaktes Version-Pinning (`6.2.8`):** `@pdfme/common`, `@pdfme/generator`, `@pdfme/schemas` und `@pdfme/ui` sind ohne `^`/`~` in `package.json` fixiert und autark in `dist/client.js` / `dist/server.js` gebündelt.
- **Gescopte Styles (`dist/client.css`):** Tailwind-Utilities werden beim Build strikt auf `.sideline-pdfme-root` gescopt und nutzen direkt die Theme-Tokens (`--sl-*`) von SidelineOS-Core.

---

## Installation in SidelineOS-Core

### Option A: Über GitHub-Release (`.tar.gz` / Plugin-Store)

1. Release-Tag setzen (z. B. `git tag v0.4.0 && git push origin v0.4.0`).
2. `.github/workflows/release.yml` führt `npm run check:release` aus und veröffentlicht `pdfme.tar.gz`, `pdfme.tar.gz.sha256` und `plugin.json`.
3. Im SidelineOS-System-Admin-Panel installieren und für die gewünschten Vereine/Teams bzw. im persönlichen Bereich aktivieren.

### Option B: Über `SidelineOS-dev-git-tools` (Git-Build)

Repository-URL `https://github.com/moritztw/sidelineos-pdfme` im Core-Modul **Git-Build & Reload** eintragen und bauen lassen (`npm run build:plugin`).

---

## API-Referenz

Routen unter dem Core-Plugin-Prefix:
- Persönlicher Scope: `/api/v2/plugins/pdfme/me/...`
- Vereins-Scope: `/api/v2/plugins/pdfme/clubs/:clubId/...` (optional `?teamId=<TEAM_ID>` für Team-Settings-Panel)
- Team-Scope: `/api/v2/plugins/pdfme/teams/:teamId/...`
- System-Scope: `/api/v2/plugins/pdfme/system/...`

### Cross-Plugin Export-Endpunkte (ebenenübergreifend)

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `GET` | `/export/templates?module=<pluginId>` | Aggregiert alle zugänglichen, für `<pluginId>` markierten Templates (`user` + freigegebene `club` + freigegebene `team`) inkl. extrahierter Feldliste `fields`. |
| `POST` | `/export/templates/:id/render` | Direkt-PDF-Render (Option A) mit 1:1-Feldnamen-Matching, automatischer Tabellen-Serialisierung & Mehrseiten-Support (`max. 50` Datensätze / `10 MiB`). |
| `POST` | `/export/handoffs` | Legt eine nutzergebundene, 30 Min. gültige Export-Übergabe für Option C an (`?handoff=<id>`). |
| `GET` | `/export/handoffs/:handoffId` | Lädt eine Export-Übergabe inkl. aktuellem Template (prüft Nutzerbindung, TTL & aktuelle Freigabe). |

### Scope-CRUD-Endpunkte (`user` / `club` / `team`)

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| `GET` | `/templates` | `user` (eigene) · Club/Team: alle Rollen (Mitglieder nur `published = true`, Admins alle) | Listet Templates inkl. `targetModules`, `isReadOnly`, `canDesign`, `scopeType`. |
| `GET` | `/templates/:id` | wie oben | Lädt ein einzelnes Template inkl. `templateJson` und `sampleData`. |
| `POST` | `/templates/:id/render` | wie oben | Rendert das Template serverseitig als PDF (`application/pdf`, Base64). |
| `POST` | `/templates` | `user` · Club: `CLUB_ADMIN` · Team: `TEAM_ADMIN`/`CLUB_ADMIN` | Legt ein neues Template an (in Club/Team standardmäßig `published: false`). |
| `POST` | `/templates/import-catalog` | wie oben | Copy-on-Import nach SHA-256-Prüfung (übernimmt `targetModules` aus dem Katalog). |
| `PUT` / `PATCH` | `/templates/:id` | wie oben | Aktualisiert Metadaten, Layout, Testdaten, `targetModules` oder `published`-Status. |
| `DELETE` | `/templates/:id` | wie oben | Löscht ein Template. |
| `POST` | `/templates/:id/storage-presign` | wie oben | Signierte Upload-/Download-URLs für Base-PDFs/Fonts (`storage:user-rw` / `storage:club-rw` / `storage:team-rw`). |
| `GET` | `/catalog-templates` | wie oben | Zwischengespeicherte Vorlagen aller aktiven Katalog-Quellen. |

### System-Endpunkte (nur Sysadmin)

| Methode | Pfad | Beschreibung |
| --- | --- | --- |
| `GET` / `POST` | `/catalog-sources` | Katalog-Quellen auflisten oder neue HTTPS-Quelle anlegen. |
| `PATCH` / `DELETE` | `/catalog-sources/:id` | Quelle bearbeiten oder löschen (offizielle Quelle geschützt). |
| `POST` | `/catalog-sources/:id/sync` | Einzelne Quelle abrufen (`If-None-Match` / `304`). |
| `POST` | `/catalog-sources/sync-all` | Alle aktiven Quellen synchronisieren. |
| `GET` | `/catalog-templates` | Alle zwischengespeicherten Katalog-Vorlagen auflisten. |

---

## Externes Katalog-Repository (`sidelineos-pdfme-catalog`)

Im Unterordner `catalog-repo/` liegt ein kopierbares Starter-Repository inkl. `catalog.json` (mit `targetModules`), 3 geprüften Grundstamm-Vorlagen, `scripts/validate-catalog.mjs`, GitHub-CI-Workflow und `AI_HANDSHAKE.md`.

---

## Vorlage für `SidelineOS-plugin-catalog`

```json
{
  "id": "pdfme",
  "name": "PDF-Templates (pdfme)",
  "kurzbeschreibung": "Team-spezifischer PDF-Template-Designer auf Basis von pdfme mit nachladbarem Katalog.",
  "version": "0.4.0",
  "sdkVersion": "2.0",
  "minCoreVersion": "0.2.0",
  "author": "moritztw",
  "repositoryUrl": "https://github.com/moritztw/sidelineos-pdfme",
  "icon": "layers",
  "permissions": [
    "db:plugin-schema",
    "storage:user-rw",
    "storage:club-rw",
    "storage:team-rw",
    "ui:club-panel",
    "ui:system-panel"
  ],
  "downloadUrl": "https://github.com/moritztw/sidelineos-pdfme/releases/download/v0.4.0/pdfme.tar.gz",
  "sha256": "<SHA256_AUS_PDFME_TAR_GZ_SHA256>"
}
```

---

## Lokale Entwicklung & Prüf-Befehle

```bash
npm install --legacy-peer-deps
npm run dev            # Lokale SidelineOS-Host-Vorschau inkl. Multi-Scope, Club-Ebene & Export-Simulator (Port 3000)
npm run lint           # TypeScript-Prüfung (tsc --noEmit)
npm test               # Build + Katalog-Validierung + alle automatisierten Tests
npm run pack:plugin    # Erzeugt build-release/pdfme.tar.gz + .sha256 + plugin.json
npm run check:release  # Vollständiger Release-Check (lint + test + pack:plugin)
```
