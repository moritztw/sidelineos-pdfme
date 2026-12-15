import { pt2mm, type Schema, type Template } from '@pdfme/common';
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFOptionList,
  PDFSignature,
  PDFTextField,
} from '@pdfme/pdf-lib';
import { MAX_TEMPLATE_BYTES, validierePdfmeTemplateJson } from './catalogContract.ts';

/** Obergrenze für direkt eingebettete PDF-Hintergründe (basePdf als Data-URI). */
export const MAX_IMPORT_PDF_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_IMPORT_PDF_SEITEN = 25;

export interface PdfImportErgebnis {
  template: Template;
  pageCount: number;
  erkannteFelder: number;
  byteLength: number;
}

function bytesZuBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binaer = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const teil = bytes.subarray(i, i + chunk);
    binaer += String.fromCharCode(...teil);
  }
  return btoa(binaer);
}

function hatPdfMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 5) return false;
  return (
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

function rundeMm(wert: number): number {
  return Math.round(wert * 100) / 100;
}

function bereinigeFeldName(raw: string, gesehen: Set<string>, index: number): string {
  const basis =
    raw
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || `feld_${index + 1}`;
  let kandidat = basis;
  let zaehler = 2;
  while (gesehen.has(kandidat)) {
    kandidat = `${basis}_${zaehler}`;
    zaehler += 1;
  }
  gesehen.add(kandidat);
  return kandidat;
}

/**
 * Importiert ein bestehendes PDF als pixelgenauen `basePdf`-Hintergrund in ein pdfme-Template.
 * Optional werden vorhandene AcroForm-Formularfelder (Text, Checkbox, Dropdown, Signatur)
 * anhand ihrer exakten Seitenkoordinaten als bearbeitbare pdfme-Schemas extrahiert.
 */
export async function konvertierePdfZuTemplate(
  pdfBytes: Uint8Array,
  optionen: {
    acroFormUebernehmen?: boolean;
    bestehendeSchemas?: Schema[][];
  } = {}
): Promise<PdfImportErgebnis> {
  if (!(pdfBytes instanceof Uint8Array) || pdfBytes.byteLength === 0) {
    throw new Error('Die hochgeladene PDF-Datei ist leer.');
  }
  if (pdfBytes.byteLength > MAX_IMPORT_PDF_BYTES) {
    throw new Error(
      `PDF-Datei überschreitet das Limit von ${Math.round(MAX_IMPORT_PDF_BYTES / (1024 * 1024))} MiB.`
    );
  }
  if (!hatPdfMagicBytes(pdfBytes)) {
    throw new Error('Ungültige PDF-Datei (fehlender %PDF-Header).');
  }

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false });
  } catch (err) {
    const nachricht = err instanceof Error ? err.message : String(err);
    throw new Error(`PDF konnte nicht gelesen werden (evtl. passwortgeschützt): ${nachricht}`);
  }

  const seiten = pdfDoc.getPages();
  const pageCount = seiten.length;
  if (pageCount === 0) {
    throw new Error('Die PDF-Datei enthält keine Seiten.');
  }
  if (pageCount > MAX_IMPORT_PDF_SEITEN) {
    throw new Error(
      `PDF hat ${pageCount} Seiten; für Templates sind maximal ${MAX_IMPORT_PDF_SEITEN} Seiten zulässig.`
    );
  }

  const schemas: Schema[][] = Array.from({ length: pageCount }, (_, i) =>
    optionen.bestehendeSchemas?.[i] ? structuredClone(optionen.bestehendeSchemas[i]) : []
  );

  let erkannteFelder = 0;
  let finalesPdfBytes = pdfBytes;

  if (optionen.acroFormUebernehmen) {
    const seitenRefIndex = new Map<string, number>();
    seiten.forEach((seite, idx) => {
      seitenRefIndex.set(seite.ref.toString(), idx);
    });

    const geseheneNamen = new Set<string>();
    for (const seite of schemas) {
      for (const feld of seite) {
        if (feld.name) geseheneNamen.add(feld.name);
      }
    }

    try {
      const form = pdfDoc.getForm();
      const felder = form.getFields();

      for (const feld of felder) {
        const widgets = feld.acroField.getWidgets();
        for (const widget of widgets) {
          const pageRef = widget.P();
          const pageIndex = pageRef ? (seitenRefIndex.get(pageRef.toString()) ?? 0) : 0;
          const seite = seiten[pageIndex] ?? seiten[0];
          const seitenHoeheMm = pt2mm(seite.getHeight());
          const seitenBreiteMm = pt2mm(seite.getWidth());

          const rect = widget.getRectangle();
          const x = Math.max(0, Math.min(seitenBreiteMm - 4, rundeMm(pt2mm(rect.x))));
          const width = Math.max(4, Math.min(seitenBreiteMm - x, rundeMm(pt2mm(rect.width))));
          const height = Math.max(4, Math.min(seitenHoeheMm, rundeMm(pt2mm(rect.height))));
          const y = Math.max(
            0,
            Math.min(seitenHoeheMm - height, rundeMm(seitenHoeheMm - pt2mm(rect.y + rect.height)))
          );

          const name = bereinigeFeldName(feld.getName(), geseheneNamen, erkannteFelder);

          if (feld instanceof PDFCheckBox) {
            schemas[pageIndex].push({
              name,
              type: 'checkbox',
              content: feld.isChecked() ? 'true' : 'false',
              position: { x, y },
              width: Math.max(4, Math.min(width, 12)),
              height: Math.max(4, Math.min(height, 12)),
              color: '#0f172a',
            } as Schema);
            erkannteFelder += 1;
          } else if (feld instanceof PDFDropdown || feld instanceof PDFOptionList) {
            const optionenListe = feld.getOptions().filter(Boolean);
            const ausgewaehlt = feld.getSelected()[0] ?? optionenListe[0] ?? '';
            schemas[pageIndex].push({
              name,
              type: 'select',
              content: ausgewaehlt,
              options: optionenListe.length > 0 ? optionenListe : ['Option 1'],
              position: { x, y },
              width,
              height,
              fontSize: Math.min(13, Math.max(8, Math.round(height * 1.4))),
              fontColor: '#0f172a',
            } as Schema);
            erkannteFelder += 1;
          } else if (feld instanceof PDFSignature) {
            schemas[pageIndex].push({
              name,
              type: 'signature',
              content: '',
              position: { x, y },
              width,
              height,
            } as Schema);
            erkannteFelder += 1;
          } else if (feld instanceof PDFTextField) {
            const textWert = feld.getText() ?? '';
            schemas[pageIndex].push({
              name,
              type: 'text',
              content: textWert,
              position: { x, y },
              width,
              height,
              fontSize: Math.min(14, Math.max(8, Math.round(height * 1.35))),
              fontColor: '#0f172a',
              lineHeight: 1.2,
            } as Schema);
            erkannteFelder += 1;
          }
        }
      }

      // AcroForm-Widgets nach erfolgreicher Übernahme flachrechnen, damit keine doppelten Eingabefelder entstehen
      if (erkannteFelder > 0) {
        try {
          form.flatten();
          finalesPdfBytes = new Uint8Array(await pdfDoc.save());
        } catch {
          // Fallback auf Original-PDF-Bytes, falls ein Spezial-Font nicht geflattet werden kann
          finalesPdfBytes = pdfBytes;
        }
      }
    } catch {
      // PDF hat kein AcroForm-Dictionary — regulärer Hintergrund-Import ohne Fehler
    }
  }

  const basePdf = `data:application/pdf;base64,${bytesZuBase64(finalesPdfBytes)}`;
  const template: Template = {
    basePdf,
    schemas,
  };

  return {
    template,
    pageCount,
    erkannteFelder,
    byteLength: finalesPdfBytes.byteLength,
  };
}

/**
 * Parst und validiert eine hochgeladene pdfme-Template-JSON-Datei strikt.
 */
export function parseTemplateJsonImport(jsonText: string): Template {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    throw new Error('Die JSON-Datei ist leer.');
  }
  const byteLaenge = new TextEncoder().encode(jsonText).byteLength;
  if (byteLaenge > MAX_TEMPLATE_BYTES * 2) {
    throw new Error('Die Template-JSON-Datei überschreitet die zulässige Maximalgröße.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`Ungültiges JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  return validierePdfmeTemplateJson(parsed);
}

/**
 * Serialisiert ein pdfme-Template sauber formatiert für den lokalen JSON-Export.
 */
export function exportiereTemplateAlsJson(template: Template): string {
  return JSON.stringify(template, null, 2);
}
