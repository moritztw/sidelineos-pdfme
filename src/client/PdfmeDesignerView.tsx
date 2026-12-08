import { useCallback, useEffect, useRef, useState } from 'react';
import type { Template } from '@pdfme/common';
import { Designer, Viewer } from '@pdfme/ui';
import {
  Braces,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  Maximize2,
  Minimize2,
  RotateCcw,
  Save,
  Server,
  X,
} from 'lucide-react';
import {
  PDFME_SCHEMA_PLUGINS,
  baueSicherenPdfDateinamen,
  erstelleVorschauInputs,
  normalisiereInputDatensatz,
} from '../shared/pdfmePlugins.ts';
import { kloneTemplate } from '../shared/spikeTemplate.ts';
import type { RenderErgebnisDto } from './pdfmeApi.ts';
import { base64ZuPdfBlobUrl, ladePdfUrlHerunter, renderePdfClient } from './pdfExport.ts';

function zaehleFelder(template: Template): number {
  return template.schemas.reduce((sum, seite) => sum + seite.length, 0);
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
  onSave?: (template: Template, sampleData: Record<string, string>[]) => Promise<void> | void;
  onServerRender?: (inputs: Record<string, string>[]) => Promise<RenderErgebnisDto>;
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
  onServerRender,
  onDirtyChange,
}: PdfmeDesignerViewProps) {
  const editorWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const designerRef = useRef<Designer | null>(null);
  const viewerRef = useRef<Viewer | null>(null);

  const basisTemplateRef = useRef<Template>(kloneTemplate(initialTemplate));
  const aktuellesTemplateRef = useRef<Template>(kloneTemplate(initialTemplate));
  const aktiveSampleDataRef = useRef<Record<string, string>[]>(
    erstelleVorschauInputs(initialTemplate, sampleData)
  );
  const onSaveRef = useRef(onSave);
  const onDirtyChangeRef = useRef(onDirtyChange);

  onSaveRef.current = onSave;
  onDirtyChangeRef.current = onDirtyChange;

  const [fehler, setFehler] = useState<string | null>(null);
  const [statusMeldung, setStatusMeldung] = useState<string | null>(null);
  const [feldAnzahl, setFeldAnzahl] = useState<number>(() => zaehleFelder(initialTemplate));
  const [ungespeichert, setUngespeichert] = useState(false);
  const [speichertLokal, setSpeichertLokal] = useState(false);
  const [erzeugtPdf, setErzeugtPdf] = useState(false);
  const [serverRendert, setServerRendert] = useState(false);
  const [vorschauUrl, setVorschauUrl] = useState<string | null>(null);
  const [vorschauTitel, setVorschauTitel] = useState<string>('');
  const [designerVollbild, setDesignerVollbild] = useState(false);
  const [vorschauVollbild, setVorschauVollbild] = useState(false);

  // Einklappbarer JSON-Testdaten-Editor (Phase 4)
  const [testdatenOffen, setTestdatenOffen] = useState(false);
  const [testdatenText, setTestdatenText] = useState(() =>
    JSON.stringify(erstelleVorschauInputs(initialTemplate, sampleData), null, 2)
  );
  const [testdatenFehler, setTestdatenFehler] = useState<string | null>(null);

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

  const parseTestdaten = useCallback((): Record<string, string>[] | null => {
    try {
      const parsed = JSON.parse(testdatenText);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        setTestdatenFehler('Testdaten müssen ein nicht-leeres JSON-Array von Objekten sein.');
        return null;
      }
      const normalisiert: Record<string, string>[] = [];
      for (const eintrag of parsed) {
        if (!eintrag || typeof eintrag !== 'object' || Array.isArray(eintrag)) {
          setTestdatenFehler('Jeder Eintrag im Testdaten-Array muss ein JSON-Objekt sein.');
          return null;
        }
        normalisiert.push(normalisiereInputDatensatz(eintrag as Record<string, unknown>));
      }
      setTestdatenFehler(null);
      aktiveSampleDataRef.current = normalisiert;
      return normalisiert;
    } catch (err) {
      setTestdatenFehler(
        `Ungültiges JSON: ${err instanceof Error ? err.message : String(err)}`
      );
      return null;
    }
  }, [testdatenText]);

  const fuehreSpeichernAus = useCallback(
    async (templateZumSpeichern: Template) => {
      if (readOnly) return;
      setFehler(null);
      const aktuelleDaten = testdatenOffen ? parseTestdaten() : aktiveSampleDataRef.current;
      if (!aktuelleDaten) return;

      setSpeichertLokal(true);
      try {
        const geklont = kloneTemplate(templateZumSpeichern);
        await onSaveRef.current?.(geklont, aktuelleDaten);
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
    [parseTestdaten, readOnly, setzeDirty, testdatenOffen]
  );

  // @pdfme/ui Designer oder Read-Only Viewer bei Template-Wechsel, Modus oder Sprache neu mounten
  useEffect(() => {
    const domContainer = containerRef.current;
    if (!domContainer) return;

    const startTemplate = kloneTemplate(initialTemplate);
    const startDaten = erstelleVorschauInputs(startTemplate, sampleData);
    basisTemplateRef.current = startTemplate;
    aktuellesTemplateRef.current = startTemplate;
    aktiveSampleDataRef.current = startDaten;

    setFeldAnzahl(zaehleFelder(startTemplate));
    setTestdatenText(JSON.stringify(startDaten, null, 2));
    setTestdatenFehler(null);
    setFehler(null);
    setStatusMeldung(null);
    setzeDirty(false);

    let abgebrochen = false;

    try {
      if (readOnly) {
        const viewer = new Viewer({
          domContainer,
          template: kloneTemplate(startTemplate),
          inputs: startDaten,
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
    // initialTemplate/sampleData bewusst nur bei templateId-Wechsel neu übernehmen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId, readOnly, locale, setzeDirty]);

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

  const handleTestdatenUebernehmen = () => {
    const parsed = parseTestdaten();
    if (!parsed) return;
    setzeDirty(true);
    if (viewerRef.current) {
      viewerRef.current.setInputs(parsed);
    }
    setStatusMeldung(`Testdaten übernommen (${parsed.length} Datensatz/Datensätze).`);
  };

  const handlePdfErzeugen = async (modus: 'vorschau' | 'download') => {
    setFehler(null);
    const aktuelleDaten = testdatenOffen ? parseTestdaten() : aktiveSampleDataRef.current;
    if (!aktuelleDaten) return;

    setErzeugtPdf(true);
    try {
      const quelle = designerRef.current
        ? designerRef.current.getTemplate()
        : aktuellesTemplateRef.current;

      const { url, byteLength } = await renderePdfClient({
        template: quelle,
        inputs: aktuelleDaten,
      });

      if (modus === 'download') {
        ladePdfUrlHerunter(url, baueSicherenPdfDateinamen(`${teamName}-${templateName}`));
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatusMeldung(`Client-PDF erzeugt (${(byteLength / 1024).toFixed(1)} KiB).`);
      } else {
        setVorschauTitel(`Client-Vorschau — ${templateName}`);
        setVorschauUrl((alt) => {
          if (alt) URL.revokeObjectURL(alt);
          return url;
        });
        setStatusMeldung(`PDF-Vorschau bereit (${(byteLength / 1024).toFixed(1)} KiB).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFehler(`PDF-Generierung fehlgeschlagen: ${msg}`);
    } finally {
      setErzeugtPdf(false);
    }
  };

  const handleServerExportTest = async () => {
    if (!onServerRender) return;
    setFehler(null);
    const aktuelleDaten = testdatenOffen ? parseTestdaten() : aktiveSampleDataRef.current;
    if (!aktuelleDaten) return;

    setServerRendert(true);
    try {
      const ergebnis = await onServerRender(aktuelleDaten);
      const { url } = base64ZuPdfBlobUrl(ergebnis.pdfBase64);
      setVorschauTitel(
        `Server-Export — ${ergebnis.fileName} (${ergebnis.pageCount} Seite(n))`
      );
      setVorschauUrl((alt) => {
        if (alt) URL.revokeObjectURL(alt);
        return url;
      });
      setStatusMeldung(
        `Server-PDF gerendert (${(ergebnis.byteLength / 1024).toFixed(1)} KiB, ${ergebnis.pageCount} Seite(n)).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFehler(`Server-PDF-Export fehlgeschlagen: ${msg}`);
    } finally {
      setServerRendert(false);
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
              onClick={() => setTestdatenOffen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              <Braces className="h-4 w-4" />
              Testdaten
              {testdatenOffen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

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

            {onServerRender && (
              <button
                type="button"
                disabled={serverRendert}
                onClick={() => void handleServerExportTest()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                title="Testet den serverseitigen Endpunkt POST /templates/:id/render mit den gespeicherten Layout-Daten"
              >
                <Server className="h-4 w-4" />
                {serverRendert ? 'Server rendert…' : 'Server-Export'}
              </button>
            )}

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

        {/* Einklappbarer JSON-Testdaten-Editor */}
        {testdatenOffen && (
          <div className="rounded-xl border border-sl-border bg-sl-surface p-4 space-y-3 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-sl-heading">
                  Testdaten für Vorschau & Server-Export (JSON-Array)
                </h3>
                <p className="text-xs text-sl-muted">
                  Wird bei „Speichern“ als Beispieldatensatz mit der Vorlage gesichert.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTestdatenUebernehmen}
                className="rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
              >
                Testdaten prüfen & übernehmen
              </button>
            </div>
            <textarea
              rows={6}
              value={testdatenText}
              onChange={(e) => {
                setTestdatenText(e.target.value);
                setTestdatenFehler(null);
              }}
              spellCheck={false}
              className="w-full rounded-lg border border-sl-border bg-sl-canvas p-3 font-mono text-xs text-sl-primary"
            />
            {testdatenFehler && (
              <p role="alert" className="text-xs text-sl-danger-text">
                {testdatenFehler}
              </p>
            )}
          </div>
        )}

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
                {vorschauTitel || `PDF-Vorschau — ${templateName}`}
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
