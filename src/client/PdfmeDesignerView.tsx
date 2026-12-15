import { type ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { Template } from '@pdfme/common';
import { Designer, Viewer } from '@pdfme/ui';
import {
  Braces,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileUp,
  Maximize2,
  Minimize2,
  RotateCcw,
  Save,
  Server,
  X,
} from 'lucide-react';
import {
  PDFME_SCHEMA_PLUGINS,
  SEITENFORMAT_VORLAGEN,
  bauePdfmeUiTheme,
  baueSicherenPdfDateinamen,
  ermittleSeitenformatInfo,
  erstelleVorschauInputs,
  normalisiereInputDatensatz,
  wendeSeitenformatAn,
  type SeitenformatVorlage,
} from '../shared/pdfmePlugins.ts';
import {
  exportiereTemplateAlsJson,
  konvertierePdfZuTemplate,
  parseTemplateJsonImport,
} from '../shared/pdfImport.ts';
import { kloneTemplate } from '../shared/spikeTemplate.ts';
import type { RenderErgebnisDto } from './pdfmeApi.ts';
import {
  base64ZuPdfBlobUrl,
  ladeJsonTextHerunter,
  ladePdfUrlHerunter,
  renderePdfClient,
} from './pdfExport.ts';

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
  kontextName: string;
  accentColor?: string;
  authorName?: string;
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
  kontextName,
  accentColor,
  authorName,
  saving = false,
  onSave,
  onServerRender,
  onDirtyChange,
}: PdfmeDesignerViewProps) {
  const editorWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const designerRef = useRef<Designer | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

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
  const [formatInfo, setFormatInfo] = useState(() => ermittleSeitenformatInfo(initialTemplate));
  const [ungespeichert, setUngespeichert] = useState(false);
  const [speichertLokal, setSpeichertLokal] = useState(false);
  const [erzeugtPdf, setErzeugtPdf] = useState(false);
  const [serverRendert, setServerRendert] = useState(false);
  const [importiertDatei, setImportiertDatei] = useState(false);
  const [vorschauUrl, setVorschauUrl] = useState<string | null>(null);
  const [vorschauTitel, setVorschauTitel] = useState<string>('');
  const [designerVollbild, setDesignerVollbild] = useState(false);
  const [vorschauVollbild, setVorschauVollbild] = useState(false);

  // Import-Panel (PDF-Hintergrund + AcroForm + JSON-Import/Export)
  const [importOffen, setImportOffen] = useState(false);
  const [acroFormUebernehmen, setAcroFormUebernehmen] = useState(true);

  // Einklappbarer JSON-Testdaten-Editor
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
      // Fallback: CSS-Vollbild-Overlay deckt das Layout ab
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
        setFormatInfo(ermittleSeitenformatInfo(geklont));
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

  // @pdfme/ui Designer oder Read-Only Viewer bei Template-Wechsel, Modus, Sprache oder Akzentfarbe neu mounten
  useEffect(() => {
    const domContainer = containerRef.current;
    if (!domContainer) return;

    const startTemplate = kloneTemplate(initialTemplate);
    const startDaten = erstelleVorschauInputs(startTemplate, sampleData);
    basisTemplateRef.current = startTemplate;
    aktuellesTemplateRef.current = startTemplate;
    aktiveSampleDataRef.current = startDaten;

    setFeldAnzahl(zaehleFelder(startTemplate));
    setFormatInfo(ermittleSeitenformatInfo(startTemplate));
    setTestdatenText(JSON.stringify(startDaten, null, 2));
    setTestdatenFehler(null);
    setFehler(null);
    setStatusMeldung(null);
    setzeDirty(false);

    const uiTheme = bauePdfmeUiTheme(accentColor);
    let abgebrochen = false;

    try {
      if (readOnly) {
        const viewer = new Viewer({
          domContainer,
          template: kloneTemplate(startTemplate),
          inputs: startDaten,
          plugins: PDFME_SCHEMA_PLUGINS,
          options: {
            lang: locale,
            ...(uiTheme ? { theme: uiTheme } : {}),
          },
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
            ...(uiTheme ? { theme: uiTheme } : {}),
          },
        });
        if (abgebrochen) {
          designer.destroy();
          return;
        }
        designer.onChangeTemplate((neu) => {
          aktuellesTemplateRef.current = kloneTemplate(neu);
          setFeldAnzahl(zaehleFelder(neu));
          setFormatInfo(ermittleSeitenformatInfo(neu));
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
  }, [templateId, readOnly, locale, accentColor, setzeDirty]);

  const wendeTemplateImDesignerAn = useCallback(
    (neuesTemplate: Template, hinweisText: string) => {
      const geklont = kloneTemplate(neuesTemplate);
      aktuellesTemplateRef.current = geklont;
      designerRef.current?.updateTemplate(geklont);
      setFeldAnzahl(zaehleFelder(geklont));
      setFormatInfo(ermittleSeitenformatInfo(geklont));
      const vorschau = erstelleVorschauInputs(geklont);
      aktiveSampleDataRef.current = vorschau;
      setTestdatenText(JSON.stringify(vorschau, null, 2));
      setzeDirty(true);
      setStatusMeldung(hinweisText);
      setFehler(null);
    },
    [setzeDirty]
  );

  const handleSeitenformatWechsel = (presetId: SeitenformatVorlage['id']) => {
    if (readOnly || !designerRef.current) return;
    const aktuell = designerRef.current.getTemplate();
    const angepasst = wendeSeitenformatAn(aktuell, presetId);
    const ziel = SEITENFORMAT_VORLAGEN.find((v) => v.id === presetId);
    wendeTemplateImDesignerAn(
      angepasst,
      `Seitenformat auf „${ziel?.label ?? presetId}“ umgestellt — zum Übernehmen speichern.`
    );
  };

  const handlePdfDateiImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const datei = event.target.files?.[0];
    event.target.value = '';
    if (!datei || readOnly || !designerRef.current) return;

    setImportiertDatei(true);
    setFehler(null);
    try {
      const bytes = new Uint8Array(await datei.arrayBuffer());
      const ergebnis = await konvertierePdfZuTemplate(bytes, {
        acroFormUebernehmen,
      });
      const feldText =
        ergebnis.erkannteFelder > 0
          ? `, ${ergebnis.erkannteFelder} Formularfeld(er) automatisch übernommen`
          : '';
      wendeTemplateImDesignerAn(
        ergebnis.template,
        `PDF „${datei.name}“ als Hintergrund importiert (${ergebnis.pageCount} Seite(n)${feldText}).`
      );
      setImportOffen(false);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'PDF-Import fehlgeschlagen.');
    } finally {
      setImportiertDatei(false);
    }
  };

  const handleJsonDateiImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const datei = event.target.files?.[0];
    event.target.value = '';
    if (!datei || readOnly || !designerRef.current) return;

    setImportiertDatei(true);
    setFehler(null);
    try {
      const text = await datei.text();
      const geladen = parseTemplateJsonImport(text);
      wendeTemplateImDesignerAn(
        geladen,
        `Template-JSON „${datei.name}“ importiert (${zaehleFelder(geladen)} Felder).`
      );
      setImportOffen(false);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'JSON-Import fehlgeschlagen.');
    } finally {
      setImportiertDatei(false);
    }
  };

  const handleJsonExport = () => {
    const quelle = designerRef.current
      ? designerRef.current.getTemplate()
      : aktuellesTemplateRef.current;
    const json = exportiereTemplateAlsJson(quelle);
    ladeJsonTextHerunter(json, `${kontextName}-${templateName}`);
    setStatusMeldung('Template als JSON-Datei exportiert.');
  };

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
    setFormatInfo(ermittleSeitenformatInfo(basis));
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
        title: templateName,
        author: authorName,
      });

      if (modus === 'download') {
        ladePdfUrlHerunter(url, baueSicherenPdfDateinamen(`${kontextName}-${templateName}`));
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
            <span aria-hidden="true">·</span>
            <span className="font-mono text-sl-muted">{formatInfo.label}</span>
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
                  {templateName} ({kontextName}) · ESC zum Beenden
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!readOnly && (
              <>
                <select
                  aria-label="Seitenformat wählen"
                  value={formatInfo.istCustomPdf ? 'custom' : formatInfo.presetId}
                  onChange={(e) => {
                    const wert = e.target.value;
                    if (wert !== 'custom') {
                      handleSeitenformatWechsel(wert as SeitenformatVorlage['id']);
                    }
                  }}
                  className="rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1.5 text-xs text-sl-primary"
                  title="Seitenformat umschalten (entfernt ggf. PDF-Hintergrund)"
                >
                  {formatInfo.istCustomPdf && (
                    <option value="custom">PDF-Hintergrund aktiv</option>
                  )}
                  {!formatInfo.istCustomPdf && formatInfo.presetId === 'custom' && (
                    <option value="custom">{formatInfo.label}</option>
                  )}
                  {SEITENFORMAT_VORLAGEN.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setImportOffen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  Import / JSON
                </button>

                <button
                  type="button"
                  disabled={!ungespeichert || istSpeichernd}
                  onClick={handleZuruecksetzen}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Zurücksetzen
                </button>
                <button
                  type="button"
                  disabled={istSpeichernd}
                  onClick={handleSpeichernKlick}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3 py-1.5 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Save className="h-3.5 w-3.5" />
                  {istSpeichernd ? 'Speichert…' : 'Speichern'}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setTestdatenOffen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              <Braces className="h-3.5 w-3.5" />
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Eye className="h-3.5 w-3.5" />
              {erzeugtPdf ? 'Rendert…' : 'PDF-Vorschau'}
            </button>

            <button
              type="button"
              disabled={erzeugtPdf}
              onClick={() => void handlePdfErzeugen('download')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              PDF laden
            </button>

            {onServerRender && (
              <button
                type="button"
                disabled={serverRendert}
                onClick={() => void handleServerExportTest()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                title="Testet den serverseitigen Endpunkt POST /templates/:id/render"
              >
                <Server className="h-3.5 w-3.5" />
                {serverRendert ? 'Server rendert…' : 'Server-Export'}
              </button>
            )}

            <button
              type="button"
              onClick={() => void toggleDesignerVollbild()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              {designerVollbild ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  Beenden
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  Vollbild
                </>
              )}
            </button>
          </div>
        </div>

        {/* Einklappbares Import-/Export-Panel (PDF-Hintergrund, AcroForm, Template-JSON) */}
        {importOffen && !readOnly && (
          <div className="rounded-xl border border-sl-border bg-sl-surface p-4 space-y-3 shrink-0">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-sl-heading">
                  Dokument-Import (PDF-Hintergrund / AcroForm) & Template-JSON
                </h3>
                <p className="text-xs text-sl-muted">
                  Bestehende PDFs (Briefbögen, Verbandsformulare, max. 5 MiB) als exakten
                  Hintergrund laden oder Template-JSONs sichern und importieren.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportOffen(false)}
                className="rounded-md p-1 text-sl-muted hover:bg-sl-elevated hover:text-sl-primary"
                aria-label="Import-Bereich schließen"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sl-border pt-3">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => void handlePdfDateiImport(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importiertDatei}
                  onClick={() => pdfInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3 py-1.5 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  {importiertDatei ? 'Importiert…' : 'PDF als Hintergrund laden'}
                </button>

                <label className="inline-flex items-center gap-2 text-xs text-sl-primary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={acroFormUebernehmen}
                    onChange={(e) => setAcroFormUebernehmen(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-sl-border accent-sl-accent"
                  />
                  PDF-Formularfelder (AcroForm) automatisch erkennen
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={jsonInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleJsonDateiImport(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={importiertDatei}
                  onClick={() => jsonInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  Template-JSON laden
                </button>
                <button
                  type="button"
                  onClick={handleJsonExport}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Template-JSON sichern
                </button>
              </div>
            </div>
          </div>
        )}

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
