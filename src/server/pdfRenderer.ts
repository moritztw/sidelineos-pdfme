import type { Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import {
  PDFME_SCHEMA_PLUGINS,
  bauePdfGeneratorOptionen,
  baueSicherenPdfDateinamen,
  erstelleVorschauInputs,
  fuelleInputDatensatzMitDefaults,
} from '../shared/pdfmePlugins.ts';
import { PdfmeBackendFehler } from './catalogSync.ts';

export const MAX_RENDER_DATENSAETZE = 50;
export const MAX_RENDER_INPUT_BYTES = 10 * 1024 * 1024; // 10 MiB (inkl. Playbook-Bilder)

export interface ServerPdfRenderErgebnis {
  mimeType: 'application/pdf';
  fileName: string;
  byteLength: number;
  pageCount: number;
  pdfBase64: string;
  generatedAt: string;
}

/**
 * Validiert und normalisiert `inputs` für den serverseitigen PDF-Render- und Handoff-Endpunkt.
 * Erzwingt Obergrenzen für Datensatz-Anzahl (50) und Payload-Größe (10 MiB) und mappt
 * Modul-Daten 1:1 auf die Template-Felder (fehlende Felder nutzen Template-Defaults).
 */
export function validiereUndNormalisiereRenderInputs(
  rawInputs: unknown,
  template: Template,
  fallbackSampleData?: Record<string, string>[]
): Record<string, string>[] {
  if (rawInputs === undefined || rawInputs === null) {
    return erstelleVorschauInputs(template, fallbackSampleData);
  }

  if (!Array.isArray(rawInputs)) {
    throw new PdfmeBackendFehler(
      'Feld "inputs" muss ein Array mit mindestens einem Datensatz-Objekt sein.',
      400,
      'INVALID_RENDER_INPUTS'
    );
  }

  if (rawInputs.length === 0) {
    throw new PdfmeBackendFehler(
      'Feld "inputs" darf nicht leer sein (mindestens 1 Datensatz erforderlich).',
      400,
      'INVALID_RENDER_INPUTS'
    );
  }

  if (rawInputs.length > MAX_RENDER_DATENSAETZE) {
    throw new PdfmeBackendFehler(
      `Maximal ${MAX_RENDER_DATENSAETZE} Datensätze pro Server-Render-Aufruf zulässig.`,
      400,
      'TOO_MANY_RENDER_INPUTS'
    );
  }

  const normalisiert: Record<string, string>[] = [];
  for (let i = 0; i < rawInputs.length; i += 1) {
    const eintrag = rawInputs[i];
    if (!eintrag || typeof eintrag !== 'object' || Array.isArray(eintrag)) {
      throw new PdfmeBackendFehler(
        `Render-Datensatz #${i} muss ein JSON-Objekt sein.`,
        400,
        'INVALID_RENDER_INPUTS'
      );
    }
    normalisiert.push(fuelleInputDatensatzMitDefaults(template, eintrag as Record<string, unknown>));
  }

  const payloadBytes = Buffer.byteLength(JSON.stringify(normalisiert), 'utf8');
  if (payloadBytes > MAX_RENDER_INPUT_BYTES) {
    throw new PdfmeBackendFehler(
      `Render-Daten überschreiten das Limit von ${Math.round(MAX_RENDER_INPUT_BYTES / (1024 * 1024))} MiB.`,
      413,
      'RENDER_PAYLOAD_TOO_LARGE'
    );
  }

  return normalisiert;
}

/**
 * Rendert ein Template serverseitig mit @pdfme/generator zu einem PDF-Dokument inkl. Metadaten.
 */
export async function rendereTeamTemplatePdf(params: {
  template: Template;
  inputs: Record<string, string>[];
  fileNameHint: string;
  title?: string;
  author?: string;
  subject?: string;
  now?: () => Date;
}): Promise<ServerPdfRenderErgebnis> {
  const geklont = structuredClone(params.template);
  const options = bauePdfGeneratorOptionen({
    title: params.title ?? params.fileNameHint,
    author: params.author,
    subject: params.subject,
  });

  const pdfBytes = await generate({
    template: geklont,
    inputs: params.inputs,
    plugins: PDFME_SCHEMA_PLUGINS,
    options,
  });

  const buffer = Buffer.from(pdfBytes);
  const seitenProDatensatz = Math.max(1, geklont.schemas.length);

  return {
    mimeType: 'application/pdf',
    fileName: baueSicherenPdfDateinamen(params.fileNameHint),
    byteLength: buffer.byteLength,
    pageCount: seitenProDatensatz * params.inputs.length,
    pdfBase64: buffer.toString('base64'),
    generatedAt: (params.now ?? (() => new Date()))().toISOString(),
  };
}
