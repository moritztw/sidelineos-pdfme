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
import { SPIKE_BEISPIEL_DATEN, kloneTemplate } from '../shared/spikeTemplate.ts';

/** Aktive pdfme-Schema-Plugins für den Phase-0-Designer & Generator. */
const PDFME_SCHEMA_PLUGINS: Record<string, Plugin<any>> = {
  Text: text,
  'Variablen-Text': multiVariableText,
  Tabelle: table,
  Bild: image,
  Linie: line,
  Rechteck: rectangle,
  Checkbox: checkbox,
  Datum: date,
};

export interface PdfmeDesignerViewProps {
  initialTemplate: Template;
  readOnly: boolean;
  locale: 'de' | 'en';
  teamName: string;
  onSave?: (template: Template) => void;
}

export function PdfmeDesignerView({
  initialTemplate,
  readOnly,
  locale,
  teamName,
  onSave,
}: PdfmeDesignerViewProps) {
  const editorWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const designerRef = useRef<Designer | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const aktuellesTemplateRef = useRef<Template>(kloneTemplate(initialTemplate));

  const [fehler, setFehler] = useState<string | null>(null);
  const [statusMeldung, setStatusMeldung] = useState<string | null>(null);
  const [feldAnzahl, setFeldAnzahl] = useState<number>(
    initialTemplate.schemas.reduce((sum, seite) => sum + seite.length, 0)
  );
  const [erzeugtPdf, setErzeugtPdf] = useState(false);
  const [vorschauUrl, setVorschauUrl] = useState<string | null>(null);
  const [designerVollbild, setDesignerVollbild] = useState(false);
  const [vorschauVollbild, setVorschauVollbild] = useState(false);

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

  // Browser-Fullscreen-Austritt (z. B. über ESC/Browser-Steuerung) synchronisieren
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) {
        // Overlay bleibt nutzbar, solange nicht explizit beendet; bei Austritt optional schließen
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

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
      // Fallback: CSS-Vollbild-Overlay (fixed inset-0) deckt das SidelineOS-Layout bereits vollständig ab
    }
  }, [designerVollbild]);

  useEffect(() => {
    const domContainer = containerRef.current;
    if (!domContainer) return;

    setFehler(null);
    let abgebrochen = false;

    try {
      const startTemplate = kloneTemplate(aktuellesTemplateRef.current);
      if (readOnly) {
        const viewer = new Viewer({
          domContainer,
          template: startTemplate,
          inputs: SPIKE_BEISPIEL_DATEN,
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
          template: startTemplate,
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
          setFeldAnzahl(neu.schemas.reduce((sum, seite) => sum + seite.length, 0));
        });
        designer.onSaveTemplate((gespeichert) => {
          aktuellesTemplateRef.current = kloneTemplate(gespeichert);
          onSave?.(aktuellesTemplateRef.current);
          setStatusMeldung('Template lokal im Phase-0-State gesichert.');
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
  }, [readOnly, locale, onSave]);

  const handleSpeichern = () => {
    if (readOnly || !designerRef.current) return;
    const aktuell = kloneTemplate(designerRef.current.getTemplate());
    aktuellesTemplateRef.current = aktuell;
    onSave?.(aktuell);
    setStatusMeldung(
      `Template gespeichert (${aktuell.schemas.reduce((s, p) => s + p.length, 0)} Felder).`
    );
  };

  const handleZuruecksetzen = () => {
    if (readOnly || !designerRef.current) return;
    const basis = kloneTemplate(initialTemplate);
    aktuellesTemplateRef.current = basis;
    designerRef.current.updateTemplate(basis);
    setFeldAnzahl(basis.schemas.reduce((sum, seite) => sum + seite.length, 0));
    setStatusMeldung('Standard-Template wiederhergestellt.');
  };

  const handlePdfErzeugen = async (modus: 'vorschau' | 'download') => {
    setFehler(null);
    setErzeugtPdf(true);
    try {
      const quelle = designerRef.current
        ? designerRef.current.getTemplate()
        : aktuellesTemplateRef.current;

      const pdfBytes = await generate({
        template: kloneTemplate(quelle),
        inputs: SPIKE_BEISPIEL_DATEN,
        plugins: PDFME_SCHEMA_PLUGINS,
      });

      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);

      if (modus === 'download') {
        const link = document.createElement('a');
        link.href = url;
        link.download = `sidelineos-${teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`;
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

  return (
    <div className="space-y-4">
      {/* Editor-Wrapper schaltet im Vollbild (4A) per fixed inset-0 über das SidelineOS-Layout */}
      <div
        ref={editorWrapperRef}
        className={
          designerVollbild
            ? 'fixed inset-0 z-50 flex flex-col gap-3 bg-sl-canvas p-3'
            : 'space-y-4'
        }
      >
        {/* Ebene-3 Aktionsleiste */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sl-border bg-sl-surface px-4 py-3 shrink-0">
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <div>
              <span className="text-sl-muted">Modus: </span>
              <span className="font-mono font-medium text-sl-heading">
                {readOnly ? 'Viewer (Archiv / Read-Only)' : 'Designer (Bearbeitbar)'}
              </span>
            </div>
            <div>
              <span className="text-sl-muted">Felder: </span>
              <span className="font-mono tabular-nums font-medium text-sl-primary">
                {feldAnzahl}
              </span>
            </div>
            {designerVollbild && (
              <span className="font-mono text-xs text-sl-muted">
                Team: {teamName} · ESC zum Beenden
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={handleZuruecksetzen}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated"
                >
                  <RotateCcw className="h-4 w-4" />
                  Zurücksetzen
                </button>
                <button
                  type="button"
                  onClick={handleSpeichern}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3 py-1.5 text-sm font-medium text-sl-accent-contrast hover:bg-sl-accent-hover"
                >
                  <Save className="h-4 w-4" />
                  Speichern
                </button>
              </>
            )}
            <button
              type="button"
              disabled={erzeugtPdf}
              onClick={() => void handlePdfErzeugen('vorschau')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50"
            >
              <Eye className="h-4 w-4" />
              {erzeugtPdf ? 'Rendert…' : 'PDF-Vorschau'}
            </button>
            <button
              type="button"
              disabled={erzeugtPdf}
              onClick={() => void handlePdfErzeugen('download')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              PDF laden
            </button>
            <button
              type="button"
              onClick={() => void toggleDesignerVollbild()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated"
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
          <div className="rounded-lg border border-sl-border bg-sl-surface px-4 py-2 text-xs font-mono text-sl-success-text shrink-0">
            {statusMeldung}
          </div>
        )}

        {/* Isolierter @pdfme/ui Mount-Container */}
        <div
          className={`sideline-pdfme-stage ${
            designerVollbild ? 'sideline-pdfme-stage--vollbild' : ''
          }`}
        >
          <div ref={containerRef} className="h-full w-full" />
        </div>
      </div>

      {/* PDF-Vorschau: immer im Vordergrund (z-[60]), auch aus dem Designer-Vollbild heraus */}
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
              <h3 className="text-sm font-semibold text-sl-heading">Generierte PDF-Vorschau</h3>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={vorschauUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs font-medium text-sl-primary hover:bg-sl-elevated"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  In neuem Tab öffnen
                </a>
                <button
                  type="button"
                  onClick={() => setVorschauVollbild((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs font-medium text-sl-primary hover:bg-sl-elevated"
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
                  className="inline-flex items-center gap-1 rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs text-sl-primary hover:bg-sl-elevated"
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
