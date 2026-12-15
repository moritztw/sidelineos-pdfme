---
title: "Administration"
description: "Installation, Berechtigungen, Katalog-Quellen, Space-Verwaltung, Speicher-Quotas und Upgrade-Hinweise für pdfme."
section: administration
order: 10
pluginId: "pdfme"
category: "creation"
audience:
  - admin
---

# Administration

## 1. Installation & Voraussetzungen

- **SidelineOS Core:** mindestens Version **`0.3.0`** (`@sidelineos/plugin-sdk` v3.0).
- **Paket-Installation:** Das Release-Archiv `pdfme.tar.gz` (inkl. SHA-256-Prüfsumme) wird im SidelineOS System-Admin-Bereich unter **Plugins → Installieren** hochgeladen oder aus dem offiziellen Plugin-Katalog bezogen.
- **Datenbank-Migrationen:** Beim Start führt das Plugin automatisch alle eingebetteten Migrationen (`001` bis `004`) im dedizierten PostgreSQL-Schema `plugin_pdfme` aus.

## 2. Aktivierung & Einstellungs-Panels

Nach der globalen Installation steht `pdfme` im persönlichen Bereich (`/me`) sowie in allen Spaces bereit, in denen das Plugin aktiviert wird:

- **System-Admin-Panel (`pdfme-catalog`):** Unter **System-Einstellungen → PDF-Template-Katalog** verwalten Sysadmins HTTPS-Katalogquellen (offizieller Katalog + eigene Vereins-/Verbandskataloge), Caching-Intervalle (TTL 5–1440 Minuten) und ETag-Synchronisation.
- **Space-Admin-Panel (`pdfme-templates`):** Unter **Space-Einstellungen → PDF-Templates** verwalten `SPACE_ADMIN`-Nutzer Vorlagen ihres Spaces, veröffentlichen Entwürfe, importieren PDF/JSON-Dateien und steuern Principal-Freigaben (`Teilen`).

## 3. Erforderliche Berechtigungen (`plugin.json`)

| Permission | Typ | Zweck |
| --- | --- | --- |
| `db:plugin-schema` | Standard | Eigenes Schema `plugin_pdfme` für Vorlagen, Katalog-Cache und Export-Handoffs |
| `storage:user-rw` | Standard | Ablage persönlicher Vorlagen-Assets im User-Storage |
| `storage:space-rw` | Standard | Ablage von Space-Vorlagen-Assets im Space-Storage-Pool (inkl. Quota-Prüfung) |
| `grants:manage` | Standard | Lesende Freigaben einzelner Vorlagen an `user:*`, `space:*`, `group:*` |
| `metrics:emit` | Standard | Anonyme Zählmetriken (`pdf_rendered`, `pdf_export_rendered`, `pdf_handoff_created`, `template_created`, `template_shared`) |
| `ui:space-panel` | Standard | Einbettung des Verwaltungs-Panels in den Space-Einstellungen |
| `ui:system-panel` | **Privilegiert** | Globale Verwaltung externer HTTPS-Katalogquellen (nur Sysadmins) |

## 4. Netzwerksicherheit & Katalog-Quellen

- **HTTPS-Pflicht & SSRF-Schutz:** Katalog-Quellen akzeptieren ausschließlich öffentliche `https://`-URLs. Private IP-Bereiche, Loopback-Adressen, Link-Local-Ziele und `.local`-Hosts werden serverseitig blockiert; DNS-Auflösung und Redirect-Ziele werden vor jedem Abruf geprüft.
- **Größenlimits:** Katalog-Antworten sind auf **2 MiB**, PDF-Hintergrundimporte auf **5 MiB / 25 Seiten** und JSON-Export-Payloads auf **10 MiB** (max. 50 Datensätze pro Render-Vorgang) begrenzt.

## 5. Archivierung, Offline-Locks & Backup

- **Archivierte Spaces (`409 SPACE_ARCHIVED`):** Alle schreibenden Routen (`POST`, `PATCH`, `PUT`, `DELETE`, Grant-Verwaltung) werden blockiert. Lesezugriffe und PDF-Rendering bleiben voll nutzbar.
- **Gesperrte Spaces (`423 SPACE_LOCKED`):** Während eines Offline-Check-outs liefert das Backend `423` inkl. `lockOwnerNode` und `lockExpiresAt`; die Oberfläche blendet einen eindeutigen Hinweis ein.
- **Backup & DSGVO:** Alle Vorlagen liegen im Schema `plugin_pdfme`. Export-Handoffs laufen automatisch nach 30 Minuten ab und werden laufend bereinigt.

## 6. Upgrade von v0.2.x auf v0.3.0

Die Migration **`004_unified_space_scope.sql`** überführt bestehende `club`- und `team`-Vorlagen verlustfrei in das Unified Space Model (`scope_type = 'space'`, `space_id = COALESCE(team_id, club_id)`). Alte Spalten (`club_id`, `team_id`) bleiben zur sicheren Rückverfolgbarkeit erhalten. Vor dem Upgrade empfiehlt sich wie üblich ein regulärer PostgreSQL-Dump von `plugin_pdfme`.
