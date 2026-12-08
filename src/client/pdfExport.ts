import type { Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import {
  PDFME_SCHEMA_PLUGINS,
  baueSicherenPdfDateinamen,
  erstelleVorschauInputs,
} from '../shared/pdfmePlugins.ts';
import { kloneTemplate } from '../shared/spikeTemplate.ts';

export async function renderePdfClient(params: {
  template: Template;
  inputs?: Record<string, string>[];
}): Promise<{ blob: Blob; url: string; byteLength: number }> {
  const geklont = kloneTemplate(params.template);
  const effektiveInputs = erstelleVorschauInputs(geklont, params.inputs);
  const pdfBytes = await generate({
    template: geklont,
    inputs: effektiveInputs,
    plugins: PDFME_SCHEMA_PLUGINS,
  });
  const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
  return {
    blob,
    url: URL.createObjectURL(blob),
    byteLength: blob.size,
  };
}

export function base64ZuPdfBlobUrl(pdfBase64: string): { blob: Blob; url: string } {
  const binary = atob(pdfBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'application/pdf' });
  return { blob, url: URL.createObjectURL(blob) };
}

export function ladePdfUrlHerunter(url: string, basisDateiname: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = basisDateiname.endsWith('.pdf')
    ? basisDateiname
    : baueSicherenPdfDateinamen(basisDateiname);
  document.body.appendChild(link);
  link.click();
  link.remove();
}
