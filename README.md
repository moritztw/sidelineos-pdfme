# sidelineos-pdfme

Multi-Scope PDF-Template-Designer, Ausfüll-Modus, Katalog-Synchronisation und Server-/Client-PDF-Renderer auf Basis von **pdfme `6.2.8`** für **[SidelineOS-Core (`dev` / SDK 2.0)](https://github.com/moritztw/SidelineOS-core/tree/dev)**.

---

## Überblick & Rollenmodell

- **Persönlicher Bereich (`user:<id>` über `/me/*`):** Voller Zugriff auf **Template-Designer**, **Katalog-Import** (`sidelineos-pdfme-catalog`) und **Dokumenten-Erstellung** für eigene, strikt nutzerisolierte Vorlagen (`storage:user-rw`).
- **Team-/Vereins-Bereich (`team:<id>` / `club:<id>`):**
  - **`TEAM_ADMIN` / `CLUB_ADMIN` / Sysadmin:** Dürfen Team-Templates erstellen, bearbeiten, aus dem Katalog importieren und gezielt freigeben. Neu angelegte oder importierte Team-Templates starten als **Entwurf** (`published = false`) und werden erst nach expliziter Freigabe fürs Team sichtbar.
  - **Reguläre Team-Mitglieder (`MEMBER` / `STAFF`):** Sehen ausschließlich freigegebene Team-Templates im geschützten **Ausfüll- & Export-Modus** (`@pdfme/ui` `Form`) und können fertige PDFs generieren — ohne Zugriff auf Designer, Entwürfe oder Katalog-Import.
- **Exaktes Version-Pinning (`6.2.8`):** `@pdfme/common`, `@pdfme/generator`, `@pdfme/schemas` und `@pdfme/ui` sind ohne `^`/`~` in `package.json` fixiert und autark in `dist/client.js` / `dist/server.js` gebündelt.
- **Gescopte Styles (`dist/client.css`):** Tailwind-Utilities werden beim Build strikt auf `.sideline-pdfme-root` gescopt und nutzen direkt die Theme-Tokens (`--sl-*`) von SidelineOS-Core.
- **Navigation (`surface: "app"`, `scopes: ["user", "club", "team"]`):**
  - **HauptAnsicht (Start-Hub):** Direkt im persönlichen Bereich und in aktivierten Teams/Vereinen verfügbar (rollengesteuert zwischen Ausfüll-Modus und Designer).
  - `/admin/club/pdfme-templates` (`ui:club-panel`, `requiredTeamRoles: ["TEAM_ADMIN"]`) — Direktzugriff auf die Team-Template-Verwaltung.
  - `/admin/system/pdfme-catalog` (`ui:system-panel`) — Systemweite HTTPS-Katalog-Quellen (`ETag`/`304`, TTL-Cache).

---

## Installation in SidelineOS-Core

### Option A: Über GitHub-Release (`.tar.gz` / Plugin-Store)

1. Release-Tag setzen (z. B. `git tag v0.3.0 && git push origin v0.3.0`).
2. `.github/workflows/release.yml` führt `npm run check:release` aus und veröffentlicht `pdfme.tar.gz`, `pdfme.tar.gz.sha256` und `plugin.json`.
3. Im SidelineOS-System-Admin-Panel installieren und für die gewünschten Vereine/Teams bzw. im persönlichen Bereich aktivieren.

### Option B: Über `SidelineOS-dev-git-tools` (Git-Build)

Repository-URL `https://github.com/moritztw/sidelineos-pdfme` im Core-Modul **Git-Build & Reload** eintragen und bauen lassen (`npm run build:plugin`).

---

## API-Referenz (auch für andere Plugins wie `playbook`, `attendance`)

Routen unter dem Core-Plugin-Prefix:
- Persönlicher Scope: `/api/v2/plugins/pdfme/me/...`
- Team-Scope: `/api/v2/plugins/pdfme/teams/:teamId/...`
- Club-Scope: `/api/v2/plugins/pdfme/clubs/:clubId/...?teamId=<TEAM_ID>`
- System-Scope: `/api/v2/plugins/pdfme/system/...`

### User-, Team- & Service-Endpunkte

| Methode | Pfad | Berechtigung | Beschreibung |
| --- | --- | --- | --- |
| `GET` | `/templates` | `user` (eigene) · Team: alle Rollen (`MEMBER`/`STAFF` nur `published = true`, Admins alle) | Listet Templates inkl. `isReadOnly`, `canDesign`, `scopeType`. |
| `GET` | `/templates/:id` | wie oben | Lädt ein einzelnes Template inkl. `templateJson` und `sampleData`. |
| `POST` | `/templates/:id/render` | wie oben | Rendert das Template serverseitig als PDF (`application/pdf`, Base64). |
| `POST` | `/templates` | `user` · Team: nur `TEAM_ADMIN`/`CLUB_ADMIN`/Sysadmin | Legt ein neues Template an (im Team standardmäßig `published: false`). |
| `POST` | `/templates/import-catalog` | `user` · Team: nur Admins | Copy-on-Import nach SHA-256-Prüfung (im Team als Entwurf). |
| `PUT` / `PATCH` | `/templates/:id` | `user` · Team: nur Admins | Aktualisiert Metadaten, Layout, Testdaten oder `published`-Freigabestatus. |
| `DELETE` | `/templates/:id` | `user` · Team: nur Admins | Löscht ein Template. |
| `POST` | `/templates/:id/storage-presign` | `user` · Team: nur Admins | Signierte Upload-/Download-URLs für Base-PDFs/Fonts (`storage:user-rw` / `storage:team-rw`). |
| `GET` | `/catalog-templates` | `user` · Team: nur Admins | Zwischengespeicherte Vorlagen aller aktiven Katalog-Quellen. |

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
- Fehlt `inputs`, nutzt der Server automatisch `sampleData` bzw. Platzhalterwerte.
- **Limits:** Maximal 50 Datensätze pro Aufruf, maximal 2 MiB JSON-Nutzdaten.

**Response (`200 OK`):**
```json
{
  "templateId": "tpl-abc123",
  "templateName": "Playbook-Einzelseite",
  "fileName": "playbook-seniors.pdf",
  "mimeType": "application/pdf",
  "byteLength": 14820,
  "pageCount": 1,
  "pdfBase64": "JVBERi0xLjcK...",
  "generatedAt": "2026-12-10T12:00:00.000Z"
}
```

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

Im Unterordner `catalog-repo/` liegt ein kopierbares Starter-Repository inkl. `catalog.json`, 3 geprüften Grundstamm-Vorlagen, `scripts/validate-catalog.mjs`, GitHub-CI-Workflow und `AI_HANDSHAKE.md`.

---

## Kontrolliertes Update der `pdfme`-Version

1. In `package.json` alle vier Pakete (`@pdfme/common`, `@pdfme/generator`, `@pdfme/schemas`, `@pdfme/ui`) exakt ohne `^`/`~` auf dieselbe Zielversion setzen.
2. In `tests/plugin.test.mjs` die erwartete gepinnte Version anpassen.
3. `npm install --legacy-peer-deps && npm run check:release` ausführen und im Dev-Server (`npm run dev`) prüfen.

---

## Vorlage für `SidelineOS-plugin-catalog`

```json
{
  "id": "pdfme",
  "name": "PDF-Templates (pdfme)",
  "kurzbeschreibung": "Team-spezifischer PDF-Template-Designer auf Basis von pdfme mit nachladbarem Katalog.",
  "version": "0.3.0",
  "sdkVersion": "2.0",
  "minCoreVersion": "0.2.0",
  "author": "moritztw",
  "repositoryUrl": "https://github.com/moritztw/sidelineos-pdfme",
  "icon": "layers",
  "permissions": [
    "db:plugin-schema",
    "storage:user-rw",
    "storage:team-rw",
    "ui:club-panel",
    "ui:system-panel"
  ],
  "downloadUrl": "https://github.com/moritztw/sidelineos-pdfme/releases/download/v0.3.0/pdfme.tar.gz",
  "sha256": "<SHA256_AUS_PDFME_TAR_GZ_SHA256>"
}
```

---

## Lokale Entwicklung & Prüf-Befehle

```bash
npm install --legacy-peer-deps
npm run dev            # Lokale SidelineOS-Host-Vorschau inkl. Multi-Scope & Rollen-Wechsler (Port 3000)
npm run lint           # TypeScript-Prüfung (tsc --noEmit)
npm test               # Build + Katalog-Validierung + alle automatisierten Tests
npm run pack:plugin    # Erzeugt build-release/pdfme.tar.gz + .sha256 + plugin.json
npm run check:release  # Vollständiger Release-Check (lint + test + pack:plugin)
```
