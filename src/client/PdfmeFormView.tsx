import { useCallback, useEffect, useRef, useState } from 'react';
import type { Template } from '@pdfme/common';
import { Form } from '@pdfme/ui';
import {
  Download,
  ExternalLink,
  Eye,
  FileDown,
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  PDFME_SCHEMA_PLUGINS,
  bauePdfmeUiTheme,
  baueSicherenPdfDateinamen,
  erstelleVorschauInputs,
} from '../shared/pdfmePlugins.ts';
import { ladePdfUrlHerunter, renderePdfClient } from './pdfExport.ts';

export interface PdfmeFormViewProps {
  templateId: string;
  templateName: string;
  templateJson: Template;
  sampleData?: Record<string, string>[];
  /** Optional vorbefüllte Daten aus einem anderen SidelineOS-Modul (Option C Handoff). */
  initialInputs?: Record<string, string>[];
  initialFileName?: string | null;
  sourceModuleLabel?: string | null;
  locale: 'de' | 'en';
  kontextLabel?: string;
  accentColor?: string;
  authorName?: string;
}

/**
 * Ausfüll- und Export-Modus auf Basis von `@pdfme/ui` `Form`:
 * Nutzer tragen Daten direkt in die freigegebene Vorlage ein und erzeugen fertige PDFs,
 * ohne Struktur, Positionen oder Schriftarten des Templates verändern zu können.
 */
export function PdfmeFormView({
  templateId,
  templateName,
  templateJson,
  sampleData,
  initialInputs,
  initialFileName,
  sourceModuleLabel,
  locale,
  kontextLabel,
  accentColor,
  authorName,
}: PdfmeFormViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<Form | null>(null);

  const [dateiname, setDateiname] = useState(initialFileName?.trim() || templateName);
  const [istVollbild, setIstVollbild] = useState(false);
  const [generiertPdf, setGeneriertPdf] = useState(false);
  const [pdfVorschauUrl, setPdfVorschauUrl] = useState<string | null>(null);
  const [statusMeldung, setStatusMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const schliesseVorschau = useCallback(() => {
    setPdfVorschauUrl((alt) => {
      if (alt) URL.revokeObjectURL(alt);
      return null;
    });
  }, []);

  useEffect(() => {
    setDateiname(initialFileName?.trim() || templateName);
  }, [templateId, templateName, initialFileName]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    setFehler(null);
    setStatusMeldung(
      sourceModuleLabel
        ? `Vorausgefüllt mit Daten aus Modul „${sourceModuleLabel}“ — Werte können vor dem PDF-Export angepasst werden.`
        : null
    );

    const startInputs =
      Array.isArray(initialInputs) && initialInputs.length > 0
        ? initialInputs
        : erstelleVorschauInputs(templateJson, sampleData);
    const uiLang = locale === 'de' ? 'de' : 'en';
    const uiTheme = bauePdfmeUiTheme(accentColor);

    try {
      const form = new Form({
        domContainer: container,
        template: structuredClone(templateJson),
        inputs: structuredClone(startInputs),
        plugins: PDFME_SCHEMA_PLUGINS,
        options: {
          lang: uiLang,
          ...(uiTheme ? { theme: uiTheme } : {}),
        },
      });
      formRef.current = form;
    } catch (err) {
      setFehler(
        err instanceof Error
          ? err.message
          : 'Ausfüll-Formular konnte nicht initialisiert werden.'
      );
    }

    return () => {
      if (formRef.current) {
        try {
          formRef.current.destroy();
        } catch {
          // Aufräumen ignorieren
        }
        formRef.current = null;
      }
      container.innerHTML = '';
    };
  }, [templateId, templateJson, sampleData, initialInputs, sourceModuleLabel, locale, accentColor]);

  useEffect(() => {
    return () => {
      setPdfVorschauUrl((alt) => {
        if (alt) URL.revokeObjectURL(alt);
        return null;
      });
    };
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setIstVollbild(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (pdfVorschauUrl) {
        schliesseVorschau();
      } else if (istVollbild) {
        setIstVollbild(false);
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [istVollbild, pdfVorschauUrl, schliesseVorschau]);

  const toggleVollbild = async () => {
    const naechster = !istVollbild;
    setIstVollbild(naechster);
    try {
      if (naechster && stageRef.current?.requestFullscreen && !document.fullscreenElement) {
        await stageRef.current.requestFullscreen();
      } else if (!naechster && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback bleibt reines CSS-Vollbild-Overlay
    }
  };

  const holeAktuelleInputs = (): Record<string, string>[] => {
    const raw = formRef.current?.getInputs?.();
    if (Array.isArray(raw) && raw.length > 0) {
      return raw.map((eintrag) => {
        const sauber: Record<string, string> = {};
        if (eintrag && typeof eintrag === 'object') {
          for (const [k, v] of Object.entries(eintrag as Record<string, unknown>)) {
            sauber[k] = v === null || v === undefined ? '' : String(v);
          }
        }
        return sauber;
      });
    }
    return erstelleVorschauInputs(templateJson, sampleData);
  };

  const handleZuruecksetzen = () => {
    if (!formRef.current) return;
    const basis =
      Array.isArray(initialInputs) && initialInputs.length > 0
        ? initialInputs
        : erstelleVorschauInputs(templateJson, sampleData);
    formRef.current.setInputs(structuredClone(basis));
    setStatusMeldung(
      sourceModuleLabel
        ? `Eingaben auf die übergebenen Daten aus „${sourceModuleLabel}“ zurückgesetzt.`
        : 'Eingaben auf Standardwerte zurückgesetzt.'
    );
    setFehler(null);
  };

  const handlePdfErzeugen = async (modus: 'vorschau' | 'download') => {
    setGeneriertPdf(true);
    setFehler(null);
    setStatusMeldung(null);
    try {
      const inputs = holeAktuelleInputs();
      const sichererName = baueSicherenPdfDateinamen(dateiname.trim() || templateName);
      const { url: blobUrl } = await renderePdfClient({
        template: templateJson,
        inputs,
        title: dateiname.trim() || templateName,
        author: authorName,
      });

      if (modus === 'download') {
        ladePdfUrlHerunter(blobUrl, sichererName);
        setStatusMeldung(`PDF „${sichererName}“ wurde erstellt und heruntergeladen.`);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
      } else {
        setPdfVorschauUrl((alt) => {
          if (alt) URL.revokeObjectURL(alt);
          return blobUrl;
        });
      }
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'PDF konnte nicht generiert werden.');
    } finally {
      setGeneriertPdf(false);
    }
  };

  const sichererDownloadName = baueSicherenPdfDateinamen(dateiname.trim() || templateName);

  return (
    <div
      ref={stageRef}
      className={
        istVollbild
          ? 'sideline-pdfme-root fixed inset-0 z-50 flex flex-col bg-sl-canvas p-4'
          : 'sideline-pdfme-root flex flex-col gap-3'
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sl-border bg-sl-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-sl-heading">
              {templateName}
            </div>
            <div className="text-xs text-sl-muted">
              {kontextLabel ? `${kontextLabel} · ` : ''}
              {sourceModuleLabel
                ? `Vorausgefüllt aus „${sourceModuleLabel}“ · Layout geschützt`
                : 'Ausfüll- & Export-Modus (Layout geschützt)'}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="pdfme-form-filename" className="text-xs text-sl-muted whitespace-nowrap">
              Dateiname
            </label>
            <input
              id="pdfme-form-filename"
              type="text"
              maxLength={80}
              value={dateiname}
              onChange={(e) => setDateiname(e.target.value)}
              className="w-44 sm:w-56 rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs text-sl-primary"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleZuruecksetzen}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Zurücksetzen
          </button>

          <button
            type="button"
            disabled={generiertPdf}
            onClick={() => void handlePdfErzeugen('vorschau')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Eye className="h-3.5 w-3.5" />
            {generiertPdf ? 'Erstellt…' : 'Vorschau'}
          </button>

          <button
            type="button"
            disabled={generiertPdf}
            onClick={() => void handlePdfErzeugen('download')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3.5 py-1.5 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileDown className="h-3.5 w-3.5" />
            {generiertPdf ? 'Generiert…' : 'PDF erstellen'}
          </button>

          <button
            type="button"
            onClick={() => void toggleVollbild()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            title={istVollbild ? 'Vollbild beenden (ESC)' : 'Im Vollbild ausfüllen'}
          >
            {istVollbild ? (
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

      {fehler && (
        <div
          role="alert"
          className="rounded-lg border border-sl-danger bg-sl-surface px-4 py-2.5 text-xs text-sl-danger-text"
        >
          {fehler}
        </div>
      )}

      {statusMeldung && !fehler && (
        <div className="rounded-lg border border-sl-border bg-sl-surface px-4 py-2 text-xs text-sl-success-text">
          {statusMeldung}
        </div>
      )}

      <div
        className={`sideline-pdfme-stage relative overflow-hidden rounded-xl border border-sl-border bg-sl-surface ${
          istVollbild ? 'flex-1 min-h-0' : 'h-[72vh] min-h-[540px]'
        }`}
      >
        <div ref={hostRef} className="h-full w-full" />
      </div>

      {pdfVorschauUrl && (
        <div
          className="fixed inset-0 z-[60] flex flex-col bg-black/80 p-3 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-label="PDF-Vorschau"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sl-border bg-sl-surface px-4 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-sl-heading">
                PDF-Vorschau — {templateName}
              </div>
              <div className="text-xs text-sl-muted">
                Fertiges Dokument zur Prüfung oder zum Download
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={pdfVorschauUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                In neuem Tab öffnen
              </a>
              <a
                href={pdfVorschauUrl}
                download={sichererDownloadName}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3 py-1.5 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                PDF herunterladen
              </a>
              <button
                type="button"
                onClick={schliesseVorschau}
                className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                aria-label="Vorschau schließen"
              >
                <X className="h-3.5 w-3.5" />
                Schließen
              </button>
            </div>
          </div>

          <iframe
            title={`PDF-Vorschau ${templateName}`}
            src={pdfVorschauUrl}
            className="flex-1 w-full rounded-xl border border-sl-border bg-white"
          />
        </div>
      )}
    </div>
  );
}

export default PdfmeFormView;
