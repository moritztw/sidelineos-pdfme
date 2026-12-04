import { BLANK_A4_PDF, type Template } from '@pdfme/common';

/**
 * Minimales Standard-Template für den Phase-0-Spike (Kader- & Spieltags-Kopf).
 * Nutzt BLANK_A4_PDF ohne eingebettete Base64-PDF-Blobs (KISS).
 */
export const SPIKE_STANDARD_TEMPLATE: Template = {
  basePdf: BLANK_A4_PDF,
  schemas: [
    [
      {
        name: 'vereinName',
        type: 'text',
        content: 'SidelineOS Lions e.V.',
        position: { x: 18, y: 16 },
        width: 110,
        height: 10,
        fontSize: 18,
        fontColor: '#0f172a',
      },
      {
        name: 'dokumentTitel',
        type: 'text',
        content: 'Spieltags-Kaderliste',
        position: { x: 18, y: 27 },
        width: 110,
        height: 8,
        fontSize: 12,
        fontColor: '#475569',
      },
      {
        name: 'datum',
        type: 'text',
        content: '04.12.2026',
        position: { x: 145, y: 18 },
        width: 47,
        height: 8,
        alignment: 'right',
        fontSize: 11,
        fontColor: '#334155',
      },
      {
        name: 'trennlinie',
        type: 'line',
        position: { x: 18, y: 38 },
        width: 174,
        height: 0.5,
        color: '#cbd5e1',
      },
      {
        name: 'teamHinweis',
        type: 'multiVariableText',
        content: '{"team":"Seniors Offense","ort":"Heimstadion"}',
        text: 'Team: {team} — Spielort: {ort}',
        variables: ['team', 'ort'],
        position: { x: 18, y: 44 },
        width: 174,
        height: 10,
        fontSize: 11,
        fontColor: '#0f172a',
      },
      {
        name: 'notizen',
        type: 'text',
        content: 'Treffpunkt 90 Minuten vor Kickoff. Jersey-Check durch Team-Admin.',
        position: { x: 18, y: 60 },
        width: 174,
        height: 20,
        fontSize: 10,
        fontColor: '#334155',
      },
    ],
  ],
};

export const SPIKE_BEISPIEL_DATEN: Record<string, string>[] = [
  {
    vereinName: 'SidelineOS Lions e.V.',
    dokumentTitel: 'Spieltags-Kaderliste (Woche 6)',
    datum: '04.12.2026',
    teamHinweis: JSON.stringify({ team: 'Seniors Offense', ort: 'Sportpark Nord' }),
    notizen: 'Treffpunkt 90 Minuten vor Kickoff. Jersey-Check und Equipment-Kontrolle durch Team-Admin.',
  },
];

export function kloneTemplate(template: Template): Template {
  return structuredClone(template);
}
