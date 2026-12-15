---
title: "Entwicklung"
description: "Architektur, lokales Setup, Datenbankschema, SDK-v3-Hooks, Endpunkte sowie Build-, Test- und Release-Prozess."
section: entwicklung
order: 10
pluginId: "pdfme"
category: "creation"
audience:
  - developer
---

# Entwicklung

## 1. Lokales Setup & Skripte

Voraussetzungen: **Node.js >= 20** und **npm**.

```bash
npm install
npm run dev           # Lokale Host-Vorschau (3-Ebenen-Space-Baum, Archiv/Lock, Export-Simulator)
npm run lint          # TypeScript-Prüfung (tsc --noEmit)
npm test              # Automatisierte Testsuite (node --test)
npm run build         # Produziert dist/client.js, dist/client.css & dist/server.js
npm run check:release # Vollständige Release-Prüfung inkl. build-release/pdfme.tar.gz + SHA-256
```

## 2. Verzeichnisstruktur

```text
├── plugin.json                        # SidelineOS Plugin-Manifest (SDK v3.0, Version 0.3.0)
├── migrations/                        # PostgreSQL-Migrationen 001..004 (Schema plugin_pdfme)
├── src/
│   ├── sdk.d.ts                       # Lokale @sidelineos/plugin-sdk v3.0 Typdefinitionen
│   ├── server.ts                      # Backend-Plugin (Router, Migrationen, searchEntities, Metrics)
│   ├── client.tsx                     # Client-Entrypoint (HauptAnsicht + SettingsPanel)
│   ├── shared/
│   │   ├── pdfmePlugins.ts            # Alle 19 @pdfme/schemas v6.2.8 Plugins, Formate, Theme, Metadaten
│   │   ├── pdfImport.ts               # PDF basePdf + AcroForm-Extraktion (@pdfme/pdf-lib) & JSON-Import
│   │   └── catalogContract.ts         # Schema-Validierung für Templates, Kataloge & Modul-IDs
│   ├── server/
│   │   ├── templateRepo.ts            # Parametrisierte SQL-Queries (Space-Scope, Grants, Suche)
│   │   ├── catalogRepo.ts             # Katalog-Quellen & Cache
│   │   ├── catalogSync.ts             # SSRF-sicherer HTTPS-Sync mit ETag
│   │   ├── handoffRepo.ts             # 30-Minuten-Export-Übergaben
│   │   └── pdfRenderer.ts             # Serverseitiges @pdfme/generator-Rendering
│   └── client/                        # React-UI (Designer, Formular, Space- & System-Panels)
├── docs/                              # Docs-as-Code (4 Hauptsektionen + Plugin-Integration)
└── tests/                             # Manifest-, Katalog-, Server- & Client-Tests
```

## 3. Datenbankschema (`plugin_pdfme`)

| Tabelle | Zweck |
| --- | --- |
| `catalog_sources` | Konfigurierte HTTPS-Katalogquellen inkl. ETag & TTL |
| `catalog_cache` | Validierte Katalog-Snapshots je Quelle |
| `team_templates` | Vorlagen im `user`- oder `space`-Scope (`space_id`, `published`, `target_modules`, `template_json`) |
| `export_handoffs` | Kurzlebige (30 Min.), nutzergebundene Export-Übergaben für Fremd-Module |

Migration `004_unified_space_scope.sql` ergänzt `space_id`, migriert bestehende `club`/`team`-Einträge verlustfrei auf `scope_type = 'space'` und legt den partiellen Index `idx_team_templates_space_published` an. Alle Migrationen sind als Strings in `dist/server.js` eingebettet (kein Runtime-Import von `@sidelineos/plugin-sdk`).

## 4. API-Endpunkte & SDK-v3-Hooks

### Standard-Routen (`/api/v3/plugins/pdfme/me` & `/api/v3/plugins/pdfme/spaces/:spaceId`)

| Methode & Pfad | Beschreibung |
| --- | --- |
| `GET /templates` | Vorlagen des aktiven Scopes (für `MEMBER`/`GUEST` nur `published = true`) |
| `GET /templates/shared` | Vorlagen, die via `ctx.grants` lesend freigegeben wurden |
| `POST /templates` | Neue Vorlage anlegen (`409` archiviert, `423` gesperrt, `403` ohne Admin-Recht) |
| `GET / PATCH / DELETE /templates/:id` | Einzelvorlage laden (inkl. Grant-Prüfung), aktualisieren oder löschen |
| `POST /templates/:id/render` | Serverseitiges PDF-Rendering mit PDF-Metadaten |
| `GET / POST / DELETE /templates/:id/grants` | Principal-Freigaben (`user:*`, `space:*`, `space-role:*:*`) auflisten, erteilen oder entziehen |
| `GET /catalog-templates` & `POST /templates/import-catalog` | Katalog durchsuchen & Copy-on-Import |

### System-Routen (`/api/v3/plugins/pdfme/system`)

- `GET / POST /catalog-sources`, `PATCH / DELETE /catalog-sources/:id`, `POST /catalog-sources/:id/sync`, `POST /catalog-sources/sync-all`, `GET /catalog-templates` (ausschließlich Sysadmins).

### SDK-v3-Hooks

- **`searchEntities(query, ctx)`:** Liefert bis zu 10 Treffer im Format `sideline://pdfme/template/<id>` mit Route `/template/<id>`.
- **`ctx.grants`:** Liest und verwaltet lesende Freigaben über Principals.
- **`ctx.metrics`:** Emittiert nicht-blockierend `pdf_rendered`, `pdf_export_rendered`, `pdf_handoff_created`, `template_created`, `template_imported_catalog` und `template_shared`.

## 5. Cross-Plugin-Export-Integration

Die vollständige Integrationsanleitung inkl. Copy-Paste-TypeScript-Client für andere SidelineOS-Plugins liegt unter:

- **[Plugin-Integration & Export-API (SDK v3.0)](04-entwicklung/plugin-integration.md)**

## 6. Build- & Packaging-Regeln

- `@pdfme/*`-Pakete sind strikt auf **`6.2.8`** gepinnt.
- Das Client-Bundle (`dist/client.js`) ist self-contained; Styles (`dist/client.css`) sind unter `.sideline-pdfme-root` gekapselt.
- `scripts/pack.mjs` erzeugt `build-release/pdfme.tar.gz` (< 50 MiB) inkl. aller Dateien in `migrations/` und `build-release/pdfme.tar.gz.sha256`.
