---
title: "Nutzer Dokumentation"
description: "Anleitung zum Ausfüllen, Gestalten, Importieren, Teilen und Exportieren von PDF-Vorlagen in SidelineOS."
section: nutzer
order: 10
pluginId: "pdfme"
category: "creation"
audience:
  - user
---

# Nutzer Dokumentation

## 1. Vorlagen finden & ausfüllen

1. Öffne im linken Menü unter **Erstellung** den Eintrag **PDF-Templates** (im persönlichen Bereich oder in einem Space).
2. Wähle eine Vorlage in der Übersicht und klicke auf **Ausfüllen & PDF**.
3. Fülle alle vorgesehenen Felder im geschützten Formular-Modus aus — das Layout der Vorlage bleibt dabei unverändert.
4. Klicke auf **PDF herunterladen**, um das fertige Dokument direkt im Browser zu erzeugen, oder nutze **Server-PDF**, falls die serverseitige Generierung bevorzugt wird.

> **Tipp (`⌘K`):** Über die globale SidelineOS-Suche findest du jede für dich sichtbare Vorlage direkt über ihren Namen oder ihre Beschreibung und springst per Klick unmittelbar hinein.

## 2. Eigene Vorlagen erstellen & gestalten

Im **persönlichen Bereich** darf jeder Nutzer eigene Vorlagen anlegen. In einem **Space** benötigen Nutzer dafür die Rolle **Space-Admin**.

- **Neue Vorlage:** Klicke auf **Neue Vorlage**, vergib einen Namen und wähle eine Kategorie.
- **Katalog-Vorlage übernehmen:** Über **Aus Katalog importieren** kopierst du fertige Standardvorlagen (z. B. Kaderliste, Spieltagsbogen, Playbook-Blatt) in deinen Bereich und passt sie frei an.
- **Seitenformat ändern:** Wähle im Designer oben in der Werkzeugleiste zwischen **A4**, **A5** und **US Letter** (Hoch- oder Querformat).
- **Elemente hinzufügen:** Ziehe Textfelder, Tabellen, Bilder, Unterschriften, QR-Codes, Checkboxen, Auswahlfelder, Datumsfelder oder Formen auf die Seite.

## 3. Bestehende PDFs & JSON-Vorlagen importieren

Öffne im Designer den Bereich **Import / JSON** (oder lade die Datei direkt beim Anlegen einer neuen Vorlage im Space-Admin-Panel hoch):

- **PDF als Hintergrund (`basePdf`):** Wähle eine PDF-Datei (max. 5 MiB, max. 25 Seiten). Das Original-PDF wird als Hintergrund eingebettet, sodass du Felder exakt darüber positionieren kannst.
- **AcroForm-Felder übernehmen:** Aktiviere vor dem Upload das Häkchen **AcroForm-Felder automatisch übernehmen**, damit vorhandene Textfelder, Checkboxen, Dropdowns und Signaturfelder automatisch als editierbare Felder angelegt werden.
- **JSON-Import & -Export:** Exportiere eine Vorlage als `.json`-Datei zur Sicherung oder Weitergabe und importiere sie in einem anderen Bereich wieder.

## 4. Freigabe, Rollen & Teilen (Grants)

| Rolle / Bereich | Entwürfe sehen | Gestalten & Löschen | Freigegebene Vorlagen ausfüllen |
| --- | --- | --- | --- |
| **Persönlicher Bereich (`/me`)** | Ja (eigene) | Ja (eigene) | Ja |
| **Space-Admin (`SPACE_ADMIN`)** | Ja | Ja | Ja |
| **Mitglied (`MEMBER`)** | Nein | Nein | Ja |
| **Gast (`GUEST`)** | Nein | Nein | Ja (nur lesend) |

- **Veröffentlichen:** Neue Space-Vorlagen starten als *Entwurf*. Erst nach Aktivierung von **Freigegeben** erscheinen sie für Mitglieder, Gäste und den Export anderer Module.
- **Gezielt teilen:** Über **Teilen** in der Space-Verwaltung kannst du eine Vorlage zusätzlich lesend für andere Spaces (z. B. eine Trainingsgruppe), einzelne Nutzer (`user:<uuid>`) oder Gruppen (`group:<id>`) freigeben. Geteilte Vorlagen erscheinen dort im Reiter **Geteilt**.
- **Archivierte oder gesperrte Spaces:** Bei archivierten (`ARCHIVED`) oder offline gesperrten (`LOCKED`) Spaces sind Änderungen gesperrt — bestehende Vorlagen lassen sich weiterhin ausfüllen und als PDF exportieren.

## 5. Vorlagen in anderen Modulen nutzen

Trage im Designer unter **Zielmodule für Export** die Modul-IDs ein (z. B. `playbook`, `roster`, `attendance`) und gib die Vorlage frei. Sie steht danach im Export-Menü dieser Module bereit — inklusive automatischer Vererbung aus übergeordneten Spaces (z. B. Verein → Team → Unit).

## Häufige Fragen (FAQ)

- **Warum sehe ich den Button „Designer“ nicht?** In Spaces dürfen nur Space-Admins Vorlagen bearbeiten. Wechsle in deinen persönlichen Bereich (`/me`), wenn du eigene Entwürfe testen möchtest.
- **Warum schlägt ein PDF-Import fehl?** Prüfe, ob die Datei kleiner als 5 MiB ist, höchstens 25 Seiten enthält und nicht passwortgeschützt/verschlüsselt ist.
- **Gehen Änderungen im Katalog verloren?** Katalog-Importe arbeiten nach dem Copy-on-Import-Prinzip: Deine bearbeitete Kopie wird niemals automatisch überschrieben.
