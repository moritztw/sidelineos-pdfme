import { useEffect, useRef, useState } from 'react';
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
import { Download, Eye, RotateCcw, Save, X } from 'lucide-react';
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

  useEffect(() => {
    return () => {
      if (vorschauUrl) {
        URL.revokeObjectURL(vorschauUrl);
      }
    };
  }, [vorschauUrl]);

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
      {/* Ebene-3 Aktionsleiste */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sl-border bg-sl-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <div>
            <span className="text-sl-muted">Modus: </span>
            <span className="font-mono font-medium text-sl-heading">
              {readOnly ? 'Viewer (Archiv / Read-Only)' : 'Designer (Bearbeitbar)'}
            </span>
          </div>
          <div>
            <span className="text-sl-muted">Felder: </span>
            <span className="font-mono tabular-nums font-medium text-sl-primary">{feldAnzahl}</span>
          </div>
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
        </div>
      </div>

      {fehler && (
        <div
          role="alert"
          className="rounded-lg border border-sl-danger bg-sl-surface px-4 py-3 text-sm text-sl-danger-text"
        >
          {fehler}
        </div>
      )}

      {statusMeldung && !fehler && (
        <div className="rounded-lg border border-sl-border bg-sl-surface px-4 py-2 text-xs font-mono text-sl-success-text">
          {statusMeldung}
        </div>
      )}

      {/* Isolierter @pdfme/ui Mount-Container */}
      <div className="sideline-pdfme-stage">
        <div ref={containerRef} className="h-full w-full" />
      </div>

      {/* Inline-PDF-Vorschau ohne window.open */}
      {vorschauUrl && (
        <div className="rounded-xl border border-sl-border bg-sl-surface p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-sl-heading">Generierte PDF-Vorschau</h3>
            <button
              type="button"
              onClick={() => setVorschauUrl(null)}
              className="inline-flex items-center gap-1 rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs text-sl-primary hover:bg-sl-elevated"
            >
              <X className="h-3.5 w-3.5" />
              Schließen
            </button>
          </div>
          <iframe
            title="PDF-Vorschau"
            src={vorschauUrl}
            className="h-[520px] w-full rounded-lg border border-sl-border bg-sl-canvas"
          />
        </div>
      )}
    </div>
  );
}
