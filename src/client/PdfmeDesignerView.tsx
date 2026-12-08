import { useCallback, useEffect, useRef, useState } from 'react';
import type { Plugin, Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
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
import { Designer, Viewer } from '@pdfme/ui';
import {
  Download,
  ExternalLink,
  Eye,
  Maximize2,
  Minimize2,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import { kloneTemplate } from '../shared/spikeTemplate.ts';

/** Registrierte pdfme-6.2.8-Schema-Plugins für Designer, Viewer und PDF-Generator. */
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

function zaehleFelder(template: Template): number {
  return template.schemas.reduce((sum, seite) => sum + seite.length, 0);
}

/**
 * Stellt sicher, dass @pdfme/generator und Viewer stets ein valides inputs-Array erhalten.
 * Fehlen Beispieldaten, werden Fallback-Werte direkt aus den Schema-Definitionen abgeleitet.
 */
function erstelleVorschauInputs(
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

export interface PdfmeDesignerViewProps {
  templateId: string;
  templateName: string;
  initialTemplate: Template;
  sampleData?: Record<string, string>[];
  readOnly: boolean;
  locale: 'de' | 'en';
  teamName: string;
  saving?: boolean;
  onSave?: (template: Template) => Promise<void> | void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function PdfmeDesignerView({
  templateId,
  templateName,
  initialTemplate,
  sampleData,
  readOnly,
  locale,
  teamName,
  saving = false,
  onSave,
  onDirtyChange,
}: PdfmeDesignerViewProps) {
  const editorWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const designerRef = useRef<Designer | null>(null);
  const viewerRef = useRef<Viewer | null>(null);

  const basisTemplateRef = useRef<Template>(kloneTemplate(initialTemplate));
  const aktuellesTemplateRef = useRef<Template>(kloneTemplate(initialTemplate));
  const sampleDataRef = useRef<Record<string, string>[] | undefined>(sampleData);
  const onSaveRef = useRef(onSave);
  const onDirtyChangeRef = useRef(onDirtyChange);

  onSaveRef.current = onSave;
  onDirtyChangeRef.current = onDirtyChange;
  sampleDataRef.current = sampleData;

  const [fehler, setFehler] = useState<string | null>(null);
  const [statusMeldung, setStatusMeldung] = useState<string | null>(null);
  const [feldAnzahl, setFeldAnzahl] = useState<number>(() => zaehleFelder(initialTemplate));
  const [ungespeichert, setUngespeichert] = useState(false);
  const [speichertLokal, setSpeichertLokal] = useState(false);
  const [erzeugtPdf, setErzeugtPdf] = useState(false);
  const [vorschauUrl, setVorschauUrl] = useState<string | null>(null);
  const [designerVollbild, setDesignerVollbild] = useState(false);
  const [vorschauVollbild, setVorschauVollbild] = useState(false);

  const setzeDirty = useCallback((wert: boolean) => {
    setUngespeichert(wert);
    onDirtyChangeRef.current?.(wert);
  }, []);

  useEffect(() => {
    return () => {
      if (vorschauUrl) {
        URL.revokeObjectURL(vorschauUrl);
      }
    };
  }, [vorschauUrl]);

  // Escape-Taste beendet aktives Vollbild-Overlay (zuerst Vorschau, dann Designer)
  useEffect(() => {
    if (!designerVollbild && !vorschauVollbild) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (vorschauVollbild) {
        setVorschauVollbild(false);
      } else if (designerVollbild) {
        setDesignerVollbild(false);
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [designerVollbild, vorschauVollbild]);

  const toggleDesignerVollbild = useCallback(async () => {
    const naechsterStatus = !designerVollbild;
    setDesignerVollbild(naechsterStatus);

    try {
      if (naechsterStatus) {
        const ziel = editorWrapperRef.current;
        if (ziel && typeof ziel.requestFullscreen === 'function' && !document.fullscreenElement) {
          await ziel.requestFullscreen();
        }
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback: CSS-Vollbild-Overlay (fixed inset-0) deckt das SidelineOS-Layout ab
    }
  }, [designerVollbild]);

  const fuehreSpeichernAus = useCallback(
    async (templateZumSpeichern: Template) => {
      if (readOnly) return;
      setFehler(null);
      setSpeichertLokal(true);
      try {
        const geklont = kloneTemplate(templateZumSpeichern);
        await onSaveRef.current?.(geklont);
        basisTemplateRef.current = geklont;
        aktuellesTemplateRef.current = geklont;
        setzeDirty(false);
        setStatusMeldung(`Gespeichert (${zaehleFelder(geklont)} Felder).`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setFehler(`Speichern fehlgeschlagen: ${msg}`);
      } finally {
        setSpeichertLokal(false);
      }
    },
    [readOnly, setzeDirty]
  );

  // @pdfme/ui Designer oder Read-Only Viewer bei Template-Wechsel, Modus oder Sprache neu mounten
  useEffect(() => {
    const domContainer = containerRef.current;
    if (!domContainer) return;

    const startTemplate = kloneTemplate(initialTemplate);
    basisTemplateRef.current = startTemplate;
    aktuellesTemplateRef.current = startTemplate;
    setFeldAnzahl(zaehleFelder(startTemplate));
    setFehler(null);
    setStatusMeldung(null);
    setzeDirty(false);

    let abgebrochen = false;

    try {
      if (readOnly) {
        const viewer = new Viewer({
          domContainer,
          template: kloneTemplate(startTemplate),
          inputs: erstelleVorschauInputs(startTemplate, sampleDataRef.current),
          plugins: PDFME_SCHEMA_PLUGINS,
          options: { lang: locale },
        });
        if (abgebrochen) {
          viewer.destroy();
          return;
        }
        viewerRef.current = viewer;
      } else {
        const designer = new Designer({
          domContainer,
          template: kloneTemplate(startTemplate),
          plugins: PDFME_SCHEMA_PLUGINS,
          options: {
            lang: locale,
            maxZoom: 200,
          },
        });
        if (abgebrochen) {
          designer.destroy();
          return;
        }
        designer.onChangeTemplate((neu) => {
          aktuellesTemplateRef.current = kloneTemplate(neu);
          setFeldAnzahl(zaehleFelder(neu));
          setzeDirty(true);
        });
        designer.onSaveTemplate((gespeichert) => {
          void fuehreSpeichernAus(gespeichert);
        });
        designerRef.current = designer;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFehler(`@pdfme/ui konnte nicht initialisiert werden: ${msg}`);
    }

    return () => {
      abgebrochen = true;
      designerRef.current?.destroy();
      designerRef.current = null;
      viewerRef.current?.destroy();
      viewerRef.current = null;
    };
    // initialTemplate bewusst nur bei templateId-Wechsel neu übernehmen, damit Parent-Updates den Designer nicht zurücksetzen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId, readOnly, locale, fuehreSpeichernAus, setzeDirty]);

  const handleSpeichernKlick = () => {
    if (readOnly || !designerRef.current) return;
    void fuehreSpeichernAus(designerRef.current.getTemplate());
  };

  const handleZuruecksetzen = () => {
    if (readOnly || !designerRef.current) return;
    const basis = kloneTemplate(basisTemplateRef.current);
    aktuellesTemplateRef.current = basis;
    designerRef.current.updateTemplate(basis);
    setFeldAnzahl(zaehleFelder(basis));
    setzeDirty(false);
    setStatusMeldung('Auf den zuletzt gespeicherten Stand zurückgesetzt.');
  };

  const handlePdfErzeugen = async (modus: 'vorschau' | 'download') => {
    setFehler(null);
    setErzeugtPdf(true);
    try {
      const quelle = designerRef.current
        ? designerRef.current.getTemplate()
        : aktuellesTemplateRef.current;
      const geklont = kloneTemplate(quelle);

      const pdfBytes = await generate({
        template: geklont,
        inputs: erstelleVorschauInputs(geklont, sampleDataRef.current),
        plugins: PDFME_SCHEMA_PLUGINS,
      });

      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);

      if (modus === 'download') {
        const sichererDateiname = `${teamName}-${templateName}`
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 64);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${sichererDateiname || 'sidelineos-template'}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatusMeldung(`PDF erzeugt (${(blob.size / 1024).toFixed(1)} KiB).`);
      } else {
        setVorschauUrl((alt) => {
          if (alt) URL.revokeObjectURL(alt);
          return url;
        });
        setStatusMeldung(`PDF-Vorschau bereit (${(blob.size / 1024).toFixed(1)} KiB).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFehler(`PDF-Generierung fehlgeschlagen: ${msg}`);
    } finally {
      setErzeugtPdf(false);
    }
  };

  const istSpeichernd = saving || speichertLokal;

  return (
    <div className="space-y-4">
      <div
        ref={editorWrapperRef}
        className={
          designerVollbild
            ? 'fixed inset-0 z-50 flex flex-col gap-3 bg-sl-canvas p-3'
            : 'space-y-4'
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sl-border bg-sl-surface px-4 py-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
            <span className="font-medium text-sl-heading">
              {readOnly ? 'Viewer (Read-Only)' : 'Designer'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-sl-primary">{feldAnzahl} Felder</span>
            {ungespeichert && !readOnly && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-sl-warning-text">Ungespeicherte Änderungen</span>
              </>
            )}
            {designerVollbild && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-sl-muted">
                  {templateName} ({teamName}) · ESC zum Beenden
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && (
              <>
                <button
                  type="button"
                  disabled={!ungespeichert || istSpeichernd}
                  onClick={handleZuruecksetzen}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-4 w-4" />
                  Zurücksetzen
                </button>
                <button
                  type="button"
                  disabled={istSpeichernd}
                  onClick={handleSpeichernKlick}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3 py-1.5 text-sm font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Save className="h-4 w-4" />
                  {istSpeichernd ? 'Speichert…' : 'Speichern'}
                </button>
              </>
            )}
            <button
              type="button"
              disabled={erzeugtPdf}
              onClick={() => void handlePdfErzeugen('vorschau')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Eye className="h-4 w-4" />
              {erzeugtPdf ? 'Rendert…' : 'PDF-Vorschau'}
            </button>
            <button
              type="button"
              disabled={erzeugtPdf}
              onClick={() => void handlePdfErzeugen('download')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-4 w-4" />
              PDF laden
            </button>
            <button
              type="button"
              onClick={() => void toggleDesignerVollbild()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              {designerVollbild ? (
                <>
                  <Minimize2 className="h-4 w-4" />
                  Vollbild beenden
                </>
              ) : (
                <>
                  <Maximize2 className="h-4 w-4" />
                  Vollbild
                </>
              )}
            </button>
          </div>
        </div>

        {fehler && (
          <div
            role="alert"
            className="rounded-lg border border-sl-danger bg-sl-surface px-4 py-3 text-sm text-sl-danger-text shrink-0"
          >
            {fehler}
          </div>
        )}

        {statusMeldung && !fehler && (
          <div className="rounded-lg border border-sl-border bg-sl-surface px-4 py-2 text-xs text-sl-success-text shrink-0">
            {statusMeldung}
          </div>
        )}

        <div
          className={`sideline-pdfme-stage ${
            designerVollbild ? 'sideline-pdfme-stage--vollbild' : ''
          }`}
        >
          <div ref={containerRef} className="h-full w-full" />
        </div>
      </div>

      {vorschauUrl && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
          <div
            className={
              vorschauVollbild
                ? 'fixed inset-0 flex flex-col gap-3 bg-sl-canvas p-4'
                : 'flex h-[85vh] w-full max-w-5xl flex-col gap-3 rounded-xl border border-sl-border bg-sl-surface p-4 shadow-2xl'
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
              <h3 className="text-sm font-semibold text-sl-heading">
                PDF-Vorschau — {templateName}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={vorschauUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  In neuem Tab öffnen
                </a>
                <button
                  type="button"
                  onClick={() => setVorschauVollbild((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                >
                  {vorschauVollbild ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      Verkleinern
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      Vollbild
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVorschauVollbild(false);
                    setVorschauUrl(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                  Schließen
                </button>
              </div>
            </div>
            <iframe
              title="PDF-Vorschau"
              src={vorschauUrl}
              className="flex-1 w-full rounded-lg border border-sl-border bg-sl-canvas"
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default PdfmeDesignerView;
