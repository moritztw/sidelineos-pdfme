<p align="center">
  <img src="docs/assets/sidelineos-logo.svg" alt="SidelineOS Logo" width="140" />
</p>

# SidelineOS – PDF-Templates (`pdfme`)

> Teil des **[SidelineOS-Ökosystems](https://github.com/moritztw/SidelineOS)** · Kategorie: **`creation`** · SDK: **`v3.0`**

Visueller PDF-Vorlagen-Designer, geschützter Formular-Ausfüllmodus, PDF/AcroForm-Importer und Cross-Plugin-Export auf Basis von `@pdfme/*` v6.2.8. Vereine, Teams und Units gestalten eigene Formulare im Unified Space Model, teilen sie per Principal-Grants und exportieren Daten aus anderen Modulen direkt als fertiges PDF.

---

## Zielgruppen

- **Trainer & Spieler:** Freigegebene Vorlagen (Kaderlisten, Spieltagsbögen, Playbooks) ohne Layout-Kenntnisse ausfüllen, über `⌘K` direkt finden und als PDF exportieren.
- **Space- & Vereins-Admins:** Eigene Vorlagen im Designer gestalten, bestehende PDF-Formulare inkl. AcroForm-Feldern importieren, Entwürfe freigeben und gezielt für andere Spaces teilen.
- **System-Admins / Entwickler:** Kuratierte HTTPS-Katalogquellen zentral pflegen und fremde SidelineOS-Plugins über die v3-Export-API (Direkt-PDF & Handoff) anbinden.

## Abhängigkeiten & Schnittstellen

### Abhängigkeiten
| Abhängigkeit | Version / Typ | Pflicht | Beschreibung |
| --- | --- | --- | --- |
| `SidelineOS-core` | `>= 0.3.0` | Ja | Basis-Laufzeit & Unified Space Model |
| `@sidelineos/plugin-sdk` | `^3.0.0` | Ja | SDK-Vertrag (Types zur Build-Zeit) |
| `@pdfme/common`, `ui`, `generator`, `schemas` | `6.2.8` | Ja | PDF-Designer, Formular-Viewer und PDF-Generator |
| Fremde SidelineOS-Module (z. B. `playbook`, `roster`) | beliebig | Nein | Optionaler Cross-Plugin-Export über `targetModules` |

### Bereitgestellte Endpunkte & Erweiterungspunkte (Ausgehend)
| Typ | Pfad / Slot / URI | Beschreibung |
| --- | --- | --- |
| API (`user`) | `/api/v3/plugins/pdfme/me/*` | Persönliche Vorlagen, geteilte Vorlagen, PDF-Rendering & v3-Export |
| API (`space`) | `/api/v3/plugins/pdfme/spaces/:spaceId/*` | Space-Vorlagen, Principal-Grants, Katalog-Import & Hierarchie-Export |
| API (`system`) | `/api/v3/plugins/pdfme/system/*` | Verwaltung externer HTTPS-Katalogquellen (nur Sysadmins) |
| Entity-URI | `sideline://pdfme/template/<id>` | Deep-Link-Ziel für `⌘K`-Suche (`searchEntities`) |
| Settings-Panels | `pdfme-templates` (`space`), `pdfme-catalog` (`system`) | Verwaltungs-Panels in den Space- und System-Einstellungen |

### Genutzte Core- & Plugin-Schnittstellen (Eingehend)
| Capability / Hook | Pflicht | Zweck |
| --- | --- | --- |
| `db:plugin-schema` | Ja | Eigenes PostgreSQL-Schema `plugin_pdfme` (Migrationen `001`–`004`) |
| `storage:user-rw` / `storage:space-rw` | Ja | Ablage von Vorlagen-Assets im User- und Space-Storage-Pool |
| `grants:manage` | Ja | Lesende Freigaben einzelner Vorlagen über Principals (`user:*`, `space:*`, `group:*`) |
| `metrics:emit` | Ja | Zählmetriken für PDF-Rendering, Vorlagenanlage und Export-Handoffs |
| `ui:space-panel` / `ui:system-panel` | Ja | Einbindung der Einstellungs-Panels im Core |

## Schnellstart

```bash
npm install
npm run lint
npm test
npm run build
```

## Dokumentation

Die vollständige Dokumentation liegt direkt in diesem Repository unter [`docs/`](docs/):

1. [01 – Überblick](docs/01-ueberblick.md)
2. [02 – Nutzer Dokumentation](docs/02-nutzer-dokumentation.md)
3. [03 – Administration](docs/03-administration.md)
4. [04 – Entwicklung](docs/04-entwicklung.md)

## Transparenzhinweis zur Entwicklung

Dieses Repository wurde maßgeblich mit Unterstützung von KI-Werkzeugen entworfen und entwickelt. Der Quellcode wurde bisher nicht vollständig manuell Zeile für Zeile durch Menschen auditiert. Bitte prüfe sicherheitskritische Konfigurationen vor dem produktiven Einsatz und melde Fehler oder Sicherheitslücken gerne als GitHub Issue.

## Lizenz

Veröffentlicht unter der **GNU Affero General Public License v3.0 (AGPL-3.0)** – siehe [`LICENSE`](LICENSE).
