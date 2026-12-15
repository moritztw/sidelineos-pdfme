import type { BlankPdf, GeneratorOptions, Plugin, Template, UIOptions } from '@pdfme/common';
import {
  barcodes,
  checkbox,
  circleMark,
  date,
  dateTime,
  ellipse,
  image,
  line,
  list,
  multiVariableText,
  radioGroup,
  rectangle,
  select,
  signature,
  svg,
  table,
  text,
  time,
} from '@pdfme/schemas';

/**
 * Verbindliche Registry aller unterstützten pdfme-6.2.8-Schema-Plugins.
 * Wird identisch im Browser (Designer, Form, Viewer, Client-Export) und im Node-Server-Renderer genutzt.
 */
export const PDFME_SCHEMA_PLUGINS: Record<string, Plugin<any>> = {
  Text: text,
  'Variablen-Text': multiVariableText,
  Tabelle: table,
  Liste: list,
  Bild: image,
  'Vektor (SVG)': svg,
  Unterschrift: signature,
  'QR-Code': barcodes.qrcode,
  'Barcode (128)': barcodes.code128,
  Checkbox: checkbox,
  Auswahl: select,
  Optionsgruppe: radioGroup,
  Datum: date,
  'Datum & Zeit': dateTime,
  Uhrzeit: time,
  Linie: line,
  Rechteck: rectangle,
  Ellipse: ellipse,
  'Kreis-Markierung': circleMark,
};

export interface SeitenformatVorlage {
  id: 'a4-hoch' | 'a4-quer' | 'a5-hoch' | 'a5-quer' | 'letter-hoch' | 'letter-quer';
  label: string;
  width: number;
  height: number;
  padding: [number, number, number, number];
}

export const SEITENFORMAT_VORLAGEN: readonly SeitenformatVorlage[] = [
  { id: 'a4-hoch', label: 'A4 Hochformat (210 × 297 mm)', width: 210, height: 297, padding: [15, 15, 15, 15] },
  { id: 'a4-quer', label: 'A4 Querformat (297 × 210 mm)', width: 297, height: 210, padding: [12, 12, 12, 12] },
  { id: 'a5-hoch', label: 'A5 Hochformat (148 × 210 mm)', width: 148, height: 210, padding: [12, 12, 12, 12] },
  { id: 'a5-quer', label: 'A5 Querformat (210 × 148 mm)', width: 210, height: 148, padding: [10, 10, 10, 10] },
  { id: 'letter-hoch', label: 'US Letter Hochformat (216 × 279 mm)', width: 215.9, height: 279.4, padding: [15, 15, 15, 15] },
  { id: 'letter-quer', label: 'US Letter Querformat (279 × 216 mm)', width: 279.4, height: 215.9, padding: [12, 12, 12, 12] },
] as const;

export function istBlankBasePdf(basePdf: Template['basePdf']): basePdf is BlankPdf {
  return (
    Boolean(basePdf) &&
    typeof basePdf === 'object' &&
    !Array.isArray(basePdf) &&
    'width' in basePdf &&
    'height' in basePdf
  );
}

export function ermittleSeitenformatInfo(template: Template): {
  istCustomPdf: boolean;
  presetId: SeitenformatVorlage['id'] | 'custom';
  label: string;
} {
  if (!istBlankBasePdf(template.basePdf)) {
    return {
      istCustomPdf: true,
      presetId: 'custom',
      label: `PDF-Hintergrund (${Math.max(1, template.schemas.length)} Seite(n))`,
    };
  }
  const { width, height } = template.basePdf;
  const treffer = SEITENFORMAT_VORLAGEN.find(
    (v) => Math.abs(v.width - width) < 1 && Math.abs(v.height - height) < 1
  );
  if (treffer) {
    return { istCustomPdf: false, presetId: treffer.id, label: treffer.label };
  }
  return {
    istCustomPdf: false,
    presetId: 'custom',
    label: `${Math.round(width)} × ${Math.round(height)} mm`,
  };
}

export function wendeSeitenformatAn(
  template: Template,
  presetId: SeitenformatVorlage['id']
): Template {
  const vorlage = SEITENFORMAT_VORLAGEN.find((v) => v.id === presetId) ?? SEITENFORMAT_VORLAGEN[0];
  const geklont = structuredClone(template);
  const bestehendeStaticSchemas =
    istBlankBasePdf(geklont.basePdf) && geklont.basePdf.staticSchema
      ? geklont.basePdf.staticSchema
      : undefined;

  geklont.basePdf = {
    width: vorlage.width,
    height: vorlage.height,
    padding: [...vorlage.padding] as [number, number, number, number],
    ...(bestehendeStaticSchemas ? { staticSchema: bestehendeStaticSchemas } : {}),
  };
  return geklont;
}

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Erzeugt ein SidelineOS-kompatibles @pdfme/ui Theme-Objekt aus einer Hex-Akzentfarbe.
 */
export function bauePdfmeUiTheme(accentColor?: string | null): UIOptions['theme'] | undefined {
  const farbe = typeof accentColor === 'string' ? accentColor.trim() : '';
  if (!HEX_COLOR_REGEX.test(farbe)) {
    return undefined;
  }
  return {
    token: {
      colorPrimary: farbe,
    },
  };
}

/**
 * Erzeugt standardisierte PDF-Metadaten für @pdfme/generator (Client & Server identisch).
 */
export function bauePdfGeneratorOptionen(meta: {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string[];
}): GeneratorOptions {
  const optionen: GeneratorOptions = {
    creator: 'SidelineOS PDF-Templates (pdfme)',
    producer: 'SidelineOS / pdfme 6.2.8',
  };
  if (meta.title?.trim()) optionen.title = meta.title.trim().slice(0, 140);
  if (meta.author?.trim()) optionen.author = meta.author.trim().slice(0, 120);
  if (meta.subject?.trim()) optionen.subject = meta.subject.trim().slice(0, 200);
  if (meta.keywords && meta.keywords.length > 0) {
    optionen.keywords = meta.keywords.map((k) => k.trim()).filter(Boolean).slice(0, 20);
  }
  return optionen;
}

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
      const name =
        typeof (feld as { name?: unknown }).name === 'string'
          ? (feld as { name: string }).name.trim()
          : '';
      const type =
        typeof (feld as { type?: unknown }).type === 'string'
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
