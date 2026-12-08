# sidelineos-pdfme-catalog

Offizieller Grundstamm-Katalog an PDF-Templates (`pdfme` `6.2.8`) für das SidelineOS-Plugin **[sidelineos-pdfme](https://github.com/moritztw/sidelineos-pdfme)**.

## Struktur

```text
├── .github/workflows/validate.yml  # Automatische Schema- & SHA-256-Prüfung bei jedem Push/PR
├── catalog.json                    # Katalog-Index (schemaVersion: 1)
├── scripts/
│   └── validate-catalog.mjs        # Zero-Dependency-Prüfskript (--update-hashes zum Aktualisieren)
└── templates/
    ├── roster-default/             # Team-Kaderliste (Tabelle)
    ├── gameday-sheet/              # Spieltags-Checkliste (Checkboxen + Hinweise)
    └── playbook-page/              # Playbook-Einzelseite (Diagramm-Rahmen + Coaching Points)
```

## Neues Template pflegen

1. Ordner `templates/<template-id>/` mit `template.json` und `sample-data.json` anlegen.
2. Eintrag in `catalog.json` ergänzen (`id`, `version`, `category`, `domain`, `placeholders`, `templatePath`, `sampleDataPath`).
3. Hashes aktualisieren und prüfen:

```bash
node scripts/validate-catalog.mjs --update-hashes
node scripts/validate-catalog.mjs
```

## Einbindung in SidelineOS

Standard-Katalog-URL im System-Admin (`/admin/system/pdfme-catalog`):
`https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json`
