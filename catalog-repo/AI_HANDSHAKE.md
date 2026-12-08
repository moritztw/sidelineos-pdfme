# KI-Handshake & Gestaltungsleitfaden — `sidelineos-pdfme-catalog`

Dieses Dokument dient als verbindliches Briefing für KI-Assistenten, die das Repository **`https://github.com/moritztw/sidelineos-pdfme-catalog`** initialisieren oder neue PDF-Vorlagen für das SidelineOS-Plugin **`sidelineos-pdfme`** erstellen und pflegen.

---

## 1. Repository-Auftrag & Dateistruktur

Das Repository stellt einen statischen, per `https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json` abrufbaren Grundstamm an PDF-Vorlagen für **pdfme `6.2.8`** bereit.

```text
sidelineos-pdfme-catalog/
├── .github/workflows/validate.yml   # Pflicht-CI: prüft Schema, Pfade, Platzhalter & SHA-256
├── catalog.json                     # Katalog-Index (schemaVersion: 1)
├── scripts/validate-catalog.mjs     # Zero-Dependency-Prüfskript (--update-hashes)
├── templates/
│   └── <template-id>/
│       ├── template.json            # pdfme 6.2.8 Template-Definition
│       └── sample-data.json         # Array mit mind. 1 realistischem Beispiel-Datensatz
└── README.md
```

---

## 2. Verbindlicher `catalog.json`-Vertrag (`schemaVersion: 1`)

Jeder Eintrag im Array `templates` **muss** diese Felder exakt erfüllen:

| Feld | Regel | Beispiel |
|---|---|---|
| `id` | `^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$`, eindeutig | `"roster-default"` |
| `name` | Anzeigename (Deutsch) | `"Team-Kaderliste (Standard)"` |
| `version` | SemVer `^\d+\.\d+\.\d+$` (bei Änderungen hochzählen!) | `"1.0.0"` |
| `descriptionDe` / `descriptionEn` | Kurze, sachliche Beschreibung DE/EN | `"A4-Kaderliste..."` |
| `category` | Nur: `"roster" \| "gameday" \| "playbook" \| "attendance" \| "general"` | `"roster"` |
| `domain` | Ziel-Plugin (`^[a-z0-9-]+$`), z. B. `"core"`, `"playbook"`, `"attendance"` | `"core"` |
| `author` | GitHub-Handle | `"moritztw"` |
| `pdfmeVersion` | Exakt `"6.2.8"` | `"6.2.8"` |
| `minPluginVersion` | SemVer, aktuell `"0.1.0"` | `"0.1.0"` |
| `templatePath` | Relativer Pfad ohne `..` / `/` am Anfang | `"templates/roster-default/template.json"` |
| `sampleDataPath` | Relativer Pfad zu Beispieldaten | `"templates/roster-default/sample-data.json"` |
| `sha256` | 64-stelliges lowercase SHA-256 der `template.json` | *(per `--update-hashes` erzeugen)* |
| `placeholders` | Liste aller dynamischen Feldnamen (`name`) aus `template.json` | `["clubName", "rosterTable"]` |

---

## 3. Gestaltungsregeln für KI-erstellte `pdfme 6.2.8`-Vorlagen

### Seite & Koordinatensystem (Millimeter!)
* **Immer `BlankPdf` verwenden** (keine großen Base64-PDF-Blobs, außer explizit angefordert):
  * A4 Hochformat: `{ "width": 210, "height": 297, "padding": [15, 15, 15, 15] }` → nutzbare Breite **180 mm** (`x: 15` bis `x + width <= 195`), nutzbare Höhe **267 mm** (`y: 15` bis `y + height <= 282`).
  * A4 Querformat (z. B. Playbook/Taktikboard): `{ "width": 297, "height": 210, "padding": [12, 12, 12, 12] }` → nutzbare Breite **273 mm**.
* **Keine überlappenden Felder** (außer bewusster Text innerhalb eines `rectangle`-Rahmens mit `readOnly: true` auf dem Rahmen und mind. 3–4 mm Innenabstand).
* **Visuelle Hierarchie & Drucktauglichkeit:**
  * Titel: `fontSize: 16–18`, `#0f172a`; Untertitel/Metadaten: `fontSize: 10–12`, `#475569`; Fließtext: `fontSize: 9.5–10.5`, `#1e293b`.
  * Trennlinien (`type: "line"`): `height: 0.5`, `#cbd5e1`, `readOnly: true`.
  * Dezente Akzentfarbe für Tabellenköpfe/Checkboxen: `#1e3a8a` (Dunkelblau) oder `#0f172a` (Anthrazit), gut in Schwarz-Weiß druckbar.

### Erlaubte Schema-Typen (in `sidelineos-pdfme` registriert)
1. **`text`**: Einfache Überschriften, Metadaten, Fließtext. Statische Labels mit `"readOnly": true` markieren (erscheinen dann nicht als Input-Feld).
2. **`multiVariableText`**: Kombinierte Zeilen mit `{platzhalter}`, z. B.:
   * `"text": "Team: {team} | Datum: {date}"`, `"variables": ["team", "date"]`, `"content": "{\"team\":\"Seniors\",\"date\":\"08.12.2026\"}"`
   * **Wichtig:** In `sample-data.json` muss der Wert für `multiVariableText` ein **JSON-String** sein!
3. **`table`**: Listen (Kader, Anwesenheit, Spielplan):
   * Pflichtfelder: `showHead: true`, `repeatHead: true`, `head: [...]`, `headWidthPercentages: [...]` (**Summe exakt 100!**), `tableStyles`, `headStyles`, `bodyStyles`, `columnStyles: {}`.
   * **Wichtig:** `content` und der Wert in `sample-data.json` müssen ein **JSON-String eines 2D-String-Arrays** sein (`"[[\"A\",\"B\"]]"`).
4. **`checkbox`**: Abhakfelder (`width: 6, height: 6`, `content: "true"` oder `"false"` als String!).
5. **`line`** & **`rectangle`**: Struktur-/Rahmenelemente, immer mit `"readOnly": true`.
6. **`image`** & **`date`**: Für Logos/Spielzug-Diagramme (Base64-PNG/JPEG) bzw. Datumsfelder.

### Qualitätssicherung (Pflicht vor jedem Commit)
1. Jeder Name in `catalog.json` → `placeholders` muss exakt als `"name"` in `template.json` existieren.
2. Alle dynamischen Felder aus `placeholders` müssen in `sample-data.json` realistische Sport-/Vereins-Beispieldaten enthalten.
3. Nach jeder Änderung an einer `template.json`:
   ```bash
   node scripts/validate-catalog.mjs --update-hashes
   node scripts/validate-catalog.mjs
   ```
4. Bei inhaltlichen Änderungen an einer bestehenden Vorlage `version` in `catalog.json` hochzählen (SemVer), damit SidelineOS-Teams den Update-Hinweis erhalten, ohne ihre lokalen Kopien zu verlieren.
