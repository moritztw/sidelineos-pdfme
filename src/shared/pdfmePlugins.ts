import type { Plugin, Template } from '@pdfme/common';
import {
  checkbox,
  date,
  image,
  line,
  multiVariableText,
  rectangle,
  table,
  text,
} from '@pdfme/schemas';

/**
 * Verbindliche Registry aller unterstützten pdfme-6.2.8-Schema-Plugins.
 * Wird identisch im Browser (Designer, Viewer, Client-Export) und im Node-Server-Renderer genutzt.
 */
export const PDFME_SCHEMA_PLUGINS: Record<string, Plugin<any>> = {
  Text: text,
  'Variablen-Text': multiVariableText,
  Tabelle: table,
  Bild: image,
  Linie: line,
  Rechteck: rectangle,
  Checkbox: checkbox,
  Datum: date,
};

export interface TemplateFeldInfo {
  name: string;
  type: string;
  pageIndex: number;
  readOnly: boolean;
}

/**
 * Extrahiert alle benannten Schema-Felder eines pdfme-Templates als kompakte Metadatenliste
 * für fremde SidelineOS-Module (GET /export/templates).
 */
export function extrahiereTemplateFelder(template: Template): TemplateFeldInfo[] {
  const felder: TemplateFeldInfo[] = [];
  const gesehen = new Set<string>();
  for (let pageIndex = 0; pageIndex < template.schemas.length; pageIndex += 1) {
    const seite = template.schemas[pageIndex] ?? [];
    for (const feld of seite) {
      if (!feld || typeof feld !== 'object') continue;
      const name = typeof (feld as { name?: unknown }).name === 'string'
        ? (feld as { name: string }).name.trim()
        : '';
      const type = typeof (feld as { type?: unknown }).type === 'string'
        ? (feld as { type: string }).type.trim()
        : 'text';
      if (!name || gesehen.has(name)) continue;
      gesehen.add(name);
      felder.push({
        name,
        type,
        pageIndex,
        readOnly: Boolean((feld as { readOnly?: unknown }).readOnly),
      });
    }
  }
  return felder;
}

/**
 * Leitet für ein Template immer ein gültiges nicht-leeres inputs-Array ab.
 * Sind explizite Beispieldaten vorhanden, werden diese genutzt; andernfalls
 * werden alle bearbeitbaren Schema-Felder aus dem Template extrahiert.
 */
export function erstelleVorschauInputs(
  template: Template,
  sampleData?: Record<string, string>[]
): Record<string, string>[] {
  if (Array.isArray(sampleData) && sampleData.length > 0) {
    return sampleData;
  }

  const fallback: Record<string, string> = {};
  for (const seite of template.schemas) {
    for (const feld of seite) {
      if (!feld || typeof feld !== 'object') continue;
      if ((feld as { readOnly?: boolean }).readOnly) continue;
      const name = (feld as { name?: string }).name;
      if (!name) continue;
      const content = (feld as { content?: unknown }).content;
      fallback[name] = typeof content === 'string' ? content : '';
    }
  }
  return [fallback];
}

/**
 * Normalisiert beliebige Datensatz-Werte (z. B. Arrays/Objekte aus anderen Plugins)
 * in die von pdfme erwarteten String-Werte.
 */
export function normalisiereInputDatensatz(
  raw: Record<string, unknown>
): Record<string, string> {
  const ergebnis: Record<string, string> = {};
  for (const [schluessel, wert] of Object.entries(raw)) {
    if (wert === null || wert === undefined) {
      ergebnis[schluessel] = '';
    } else if (typeof wert === 'string') {
      ergebnis[schluessel] = wert;
    } else if (typeof wert === 'number' || typeof wert === 'boolean') {
      ergebnis[schluessel] = String(wert);
    } else {
      ergebnis[schluessel] = JSON.stringify(wert);
    }
  }
  return ergebnis;
}

/**
 * Verknüpft Daten eines fremden Moduls (1:1-Feldnamen-Matching) mit den Template-Feldern:
 * - Vorhandene Schlüssel aus dem Modul überschreiben Standardwerte (Tabellen-Arrays werden zu JSON-Strings).
 * - Fehlende Template-Felder fallen auf Template-Defaults zurück.
 * - Unbekannte Modul-Schlüssel außerhalb des Templates werden ignoriert.
 */
export function fuelleInputDatensatzMitDefaults(
  template: Template,
  raw: Record<string, unknown>
): Record<string, string> {
  const normalisiert = normalisiereInputDatensatz(raw);
  const basis = erstelleVorschauInputs(template)[0] ?? {};
  const ergebnis: Record<string, string> = { ...basis };

  const erlaubteFelder = new Set(Object.keys(basis));
  for (const feld of extrahiereTemplateFelder(template)) {
    if (!feld.readOnly) {
      erlaubteFelder.add(feld.name);
    }
  }

  // Wenn das Template bearbeitbare Felder hat, 1:1 mappen; zusätzliche unbekannte Schlüssel ignorieren
  if (erlaubteFelder.size > 0) {
    for (const feldName of erlaubteFelder) {
      if (Object.prototype.hasOwnProperty.call(normalisiert, feldName)) {
        ergebnis[feldName] = normalisiert[feldName];
      }
    }
    return ergebnis;
  }

  return normalisiert;
}

export function baueSicherenPdfDateinamen(basis: string, fallback = 'sidelineos-dokument'): string {
  const bereinigt = basis
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return `${bereinigt || fallback}.pdf`;
}
