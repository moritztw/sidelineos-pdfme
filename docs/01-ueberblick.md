---
title: "Überblick"
description: "Visueller PDF-Vorlagen-Designer, Formular-Generator, PDF/AcroForm-Importer und Cross-Plugin-Export für SidelineOS."
section: ueberblick
order: 10
pluginId: "pdfme"
category: "creation"
audience:
  - user
  - admin
  - developer
---

# SidelineOS – PDF-Templates (`pdfme`)

Das Plugin **`pdfme`** bringt einen vollständigen, rein webbasierten PDF-Vorlagen-Designer und -Generator auf Basis von **`@pdfme/*` v6.2.8** direkt in **SidelineOS Core v0.3.0** (`@sidelineos/plugin-sdk` v3.0).

## Kernfunktionen

- **Visueller Designer & Ausfüllmodus:** Space-Administratoren und Nutzer im persönlichen Bereich (`/me`) gestalten PDF-Vorlagen per Drag & Drop. Mitglieder und Gäste füllen freigegebene Vorlagen geschützt im Formular-Modus aus, ohne das Layout zu verändern.
- **Alle 19 `@pdfme/schemas` v6.2.8 Elemente:** Text, Platzhalter-Text (`multiVariableText`), Tabellen, Listen, Bilder, SVGs, Unterschriften, QR-Codes, Code128-Barcodes, Checkboxen, Auswahlfelder (`select`), Radio-Gruppen, Datum/Zeit-Felder sowie Linien und geometrische Formen.
- **PDF-, AcroForm- & JSON-Import:** Bestehende PDF-Briefbögen und Formulare (bis 5 MiB / 25 Seiten) lassen sich direkt als Hintergrund (`basePdf`) importieren — auf Wunsch mit automatischer Umwandlung vorhandener AcroForm-Felder in editierbare pdfme-Felder. Vorlagen können zudem als validiertes JSON gesichert und wieder eingelesen werden.
- **Seitenformate & Metadaten:** Umschaltung zwischen A4, A5 und US Letter (Hoch- und Querformat) sowie automatische Einbettung von PDF-Metadaten (Titel, Autor, Beschreibung).
- **Unified Space Model & Principal-Grants:** Unterstützung für persönliche Bereiche (`/me`) und beliebig tief verschachtelte Spaces (`club`, `team`, `unit`, `group`, `event`, `custom`). Einzelne Vorlagen lassen sich gezielt lesend für andere Nutzer, Spaces oder Gruppen freigeben.
- **Cross-Plugin-Export:** Fremde SidelineOS-Module (z. B. `playbook`, `roster`, `attendance`) erkennen über `targetModules` markierte Vorlagen automatisch über die gesamte Space-Hierarchie und befüllen sie per Direkt-PDF (Option A) oder interaktiver Übergabe (Option C).
- **Globale Suche (`⌘K`) & Katalog-System:** Alle sichtbaren Vorlagen sind über `sideline://pdfme/template/<id>` durchsuchbar; System-Admins verwalten kuratierte HTTPS-Katalogquellen mit Copy-on-Import.

## Unterstützte Scopes & Voraussetzungen

| Eigenschaft | Wert |
| --- | --- |
| **Plugin-ID** | `pdfme` |
| **Katalog-Kategorie** | `creation` |
| **Unterstützte Scopes** | `user` (`/me`), `space` (`/spaces/:spaceId`), `system` (Katalog-Verwaltung) |
| **Mindestversion Core** | `SidelineOS-core >= 0.3.0` (`SDK v3.0`) |
| **PDF-Engine** | `@pdfme/common`, `@pdfme/ui`, `@pdfme/generator`, `@pdfme/schemas` (`6.2.8`) |

## Typische Einsatzszenarien

1. **Vereins- & Team-Dokumente:** Offizielle Kaderlisten, Spieltagsbögen, Anwesenheitslisten oder Trainingslager-Checklisten im Vereins-Space gestalten und an alle untergeordneten Teams/Units vererben.
2. **Bestehende Formulare digitalisieren:** Einen vorhandenen Verbandsbogen als PDF hochladen, Formularfelder automatisch erkennen lassen und sofort im Verein nutzbar machen.
3. **Automatischer Modul-Export:** Playbooks oder Kaderdaten direkt aus einem anderen SidelineOS-Modul in das eigene Vereins-Layout exportieren.
