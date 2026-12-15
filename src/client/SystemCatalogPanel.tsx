import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import type { PluginSettingsPanelProps } from '@sidelineos/plugin-sdk';
import {
  Check,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  KATEGORIE_LABELS,
  aktualisiereKatalogQuelleApi,
  erstelleKatalogQuelleApi,
  formatiereZeitpunkt,
  ladeKatalogQuellen,
  ladeKatalogTemplatesApi,
  loescheKatalogQuelleApi,
  synchronisiereAlleQuellenApi,
  synchronisiereQuelleApi,
  type KatalogQuelleDto,
  type KatalogTemplateDto,
} from './pdfmeApi.ts';

interface EditState {
  id: string;
  label: string;
  url: string;
  cacheTtlMinutes: string;
}

export function SystemCatalogPanel({ apiFetch, locale }: PluginSettingsPanelProps) {
  const [quellen, setQuellen] = useState<KatalogQuelleDto[]>([]);
  const [katalogTemplates, setKatalogTemplates] = useState<KatalogTemplateDto[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [syncAlleLaeuft, setSyncAlleLaeuft] = useState(false);
  const [aktiveQuelleId, setAktiveQuelleId] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);

  const [neuOffen, setNeuOffen] = useState(false);
  const [neuLabel, setNeuLabel] = useState('');
  const [neuUrl, setNeuUrl] = useState('');
  const [neuTtl, setNeuTtl] = useState('30');
  const [neuSpeichert, setNeuSpeichert] = useState(false);

  const [bearbeitung, setBearbeitung] = useState<EditState | null>(null);
  const [loeschBestaetigungId, setLoeschBestaetigungId] = useState<string | null>(null);
  const [suchbegriff, setSuchbegriff] = useState('');

  const ladeDaten = useCallback(async () => {
    setLaedt(true);
    setFehler(null);
    try {
      const [geladeneQuellen, katalogAntwort] = await Promise.all([
        ladeKatalogQuellen(apiFetch),
        ladeKatalogTemplatesApi(apiFetch).catch(() => ({
          templates: [] as KatalogTemplateDto[],
          sources: [] as KatalogQuelleDto[],
        })),
      ]);
      setQuellen(geladeneQuellen);
      setKatalogTemplates(katalogAntwort.templates);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Katalog-Quellen konnten nicht geladen werden.');
    } finally {
      setLaedt(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void ladeDaten();
  }, [ladeDaten]);

  const handleAlleSynchronisieren = async () => {
    setSyncAlleLaeuft(true);
    setFehler(null);
    setHinweis(null);
    try {
      const ergebnis = await synchronisiereAlleQuellenApi(apiFetch);
      setQuellen(ergebnis.sources);
      const katalog = await ladeKatalogTemplatesApi(apiFetch);
      setKatalogTemplates(katalog.templates);

      const okCount = ergebnis.results.filter((r) => r.ok).length;
      const errCount = ergebnis.results.length - okCount;
      const notModCount = ergebnis.results.filter((r) => r.ok && r.notModified).length;

      if (errCount > 0) {
        setHinweis(
          `Synchronisierung abgeschlossen: ${okCount} erfolgreich, ${errCount} mit Fehler (Details in der Quellenliste).`
        );
      } else if (notModCount === okCount && okCount > 0) {
        setHinweis('Alle aktiven Katalog-Quellen sind bereits aktuell (HTTP 304 unverändert).');
      } else {
        setHinweis(
          `${okCount} Katalog-Quelle(n) synchronisiert — ${katalog.templates.length} Vorlagen verfügbar.`
        );
      }
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Synchronisierung fehlgeschlagen.');
    } finally {
      setSyncAlleLaeuft(false);
    }
  };

  const handleEinzelSync = async (sourceId: string) => {
    setAktiveQuelleId(sourceId);
    setFehler(null);
    setHinweis(null);
    try {
      const ergebnis = await synchronisiereQuelleApi(apiFetch, sourceId);
      setQuellen((prev) => prev.map((q) => (q.id === sourceId ? ergebnis.source : q)));
      const katalog = await ladeKatalogTemplatesApi(apiFetch);
      setKatalogTemplates(katalog.templates);
      setHinweis(
        ergebnis.notModified
          ? `Quelle „${ergebnis.source.label}“ ist unverändert (ETag 304).`
          : `Quelle „${ergebnis.source.label}“ aktualisiert (${ergebnis.source.templateCount} Vorlagen).`
      );
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Quelle konnte nicht synchronisiert werden.');
      // Aktuellen Fehlerstatus aus dem Backend nachladen
      void ladeKatalogQuellen(apiFetch).then(setQuellen).catch(() => undefined);
    } finally {
      setAktiveQuelleId(null);
    }
  };

  const handleToggleAktiv = async (quelle: KatalogQuelleDto) => {
    setAktiveQuelleId(quelle.id);
    setFehler(null);
    setHinweis(null);
    try {
      const aktualisiert = await aktualisiereKatalogQuelleApi(apiFetch, quelle.id, {
        enabled: !quelle.enabled,
      });
      setQuellen((prev) => prev.map((q) => (q.id === quelle.id ? aktualisiert : q)));
      const katalog = await ladeKatalogTemplatesApi(apiFetch);
      setKatalogTemplates(katalog.templates);
      setHinweis(
        `Quelle „${aktualisiert.label}“ wurde ${aktualisiert.enabled ? 'aktiviert' : 'deaktiviert'}.`
      );
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Status konnte nicht geändert werden.');
    } finally {
      setAktiveQuelleId(null);
    }
  };

  const handleQuelleHinzufuegen = async (event: FormEvent) => {
    event.preventDefault();
    setNeuSpeichert(true);
    setFehler(null);
    setHinweis(null);
    try {
      const ttl = Number.parseInt(neuTtl, 10);
      const erstellt = await erstelleKatalogQuelleApi(apiFetch, {
        label: neuLabel.trim(),
        url: neuUrl.trim(),
        cacheTtlMinutes: Number.isFinite(ttl) ? ttl : 30,
      });
      setQuellen((prev) => [...prev, erstellt]);
      setNeuLabel('');
      setNeuUrl('');
      setNeuTtl('30');
      setNeuOffen(false);
      setHinweis(`Katalog-Quelle „${erstellt.label}“ gespeichert. Jetzt synchronisieren, um Vorlagen abzurufen.`);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Quelle konnte nicht angelegt werden.');
    } finally {
      setNeuSpeichert(false);
    }
  };

  const handleBearbeitungSpeichern = async (event: FormEvent) => {
    event.preventDefault();
    if (!bearbeitung) return;
    setAktiveQuelleId(bearbeitung.id);
    setFehler(null);
    setHinweis(null);
    try {
      const ttl = Number.parseInt(bearbeitung.cacheTtlMinutes, 10);
      const aktualisiert = await aktualisiereKatalogQuelleApi(apiFetch, bearbeitung.id, {
        label: bearbeitung.label.trim(),
        url: bearbeitung.url.trim(),
        cacheTtlMinutes: Number.isFinite(ttl) ? ttl : 30,
      });
      setQuellen((prev) => prev.map((q) => (q.id === aktualisiert.id ? aktualisiert : q)));
      setBearbeitung(null);
      setHinweis(`Katalog-Quelle „${aktualisiert.label}“ aktualisiert.`);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Änderungen konnten nicht gespeichert werden.');
    } finally {
      setAktiveQuelleId(null);
    }
  };

  const handleQuelleLoeschen = async (sourceId: string) => {
    setAktiveQuelleId(sourceId);
    setFehler(null);
    setHinweis(null);
    try {
      await loescheKatalogQuelleApi(apiFetch, sourceId);
      setQuellen((prev) => prev.filter((q) => q.id !== sourceId));
      setKatalogTemplates((prev) => prev.filter((t) => t.sourceId !== sourceId));
      setLoeschBestaetigungId(null);
      setHinweis('Eigene Katalog-Quelle entfernt.');
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Quelle konnte nicht gelöscht werden.');
    } finally {
      setAktiveQuelleId(null);
    }
  };

  const aktiveQuellenAnzahl = quellen.filter((q) => q.enabled).length;
  const gefilterteTemplates = useMemo(() => {
    const q = suchbegriff.trim().toLowerCase();
    if (!q) return katalogTemplates;
    return katalogTemplates.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.descriptionDe.toLowerCase().includes(q) ||
        t.sourceLabel.toLowerCase().includes(q) ||
        KATEGORIE_LABELS[t.category].toLowerCase().includes(q)
    );
  }, [katalogTemplates, suchbegriff]);

  return (
    <section className="sideline-pdfme-root space-y-5">
      {/* Kopfzeile mit genau einer primären Aktion */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-sl-border pb-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-sl-heading">
            PDF-Template-Katalog
          </h1>
          <p className="text-sm text-sl-muted">
            Systemweite HTTPS-Katalog-Quellen verwalten und Grundstamm-Vorlagen für alle Spaces und
            persönlichen Bereiche synchronisieren.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setNeuOffen((prev) => !prev);
              setFehler(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-2 text-sm font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Eigene Quelle
          </button>
          <button
            type="button"
            disabled={syncAlleLaeuft || laedt}
            onClick={() => void handleAlleSynchronisieren()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-4 py-2 text-sm font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${syncAlleLaeuft ? 'animate-spin' : ''}`} />
            {syncAlleLaeuft ? 'Synchronisiert…' : 'Alle Quellen synchronisieren'}
          </button>
        </div>
      </header>

      {/* Kompakte Kennzahlenzeile ohne Karten-Schachtelung */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-sl-border bg-sl-surface px-5 py-3.5 sm:grid-cols-3">
        <div>
          <div className="text-xs text-sl-muted">Aktive Katalog-Quellen</div>
          <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-sl-heading">
            {aktiveQuellenAnzahl} / {quellen.length}
          </div>
        </div>
        <div className="sm:border-l sm:border-sl-border sm:pl-5">
          <div className="text-xs text-sl-muted">Zwischengespeicherte Vorlagen</div>
          <div className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-sl-heading">
            {katalogTemplates.length}
          </div>
        </div>
        <div className="sm:border-l sm:border-sl-border sm:pl-5">
          <div className="text-xs text-sl-muted">Letzter erfolgreicher Abruf</div>
          <div className="mt-0.5 font-mono text-sm font-medium tabular-nums text-sl-primary">
            {formatiereZeitpunkt(
              quellen
                .map((q) => q.lastFetchedAt)
                .filter(Boolean)
                .sort()
                .at(-1) ?? null
            )}
          </div>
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

      {hinweis && !fehler && (
        <div className="rounded-lg border border-sl-border bg-sl-surface px-4 py-2.5 text-sm text-sl-success-text">
          {hinweis}
        </div>
      )}

      {/* Aufklappbares Formular für eigene HTTPS-Quelle */}
      {neuOffen && (
        <form
          onSubmit={(e) => void handleQuelleHinzufuegen(e)}
          className="rounded-xl border border-sl-border bg-sl-surface p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-sl-heading">
              Eigene HTTPS-Katalog-Quelle hinzufügen
            </h2>
            <button
              type="button"
              onClick={() => setNeuOffen(false)}
              className="rounded-md p-1 text-sl-muted hover:bg-sl-elevated hover:text-sl-primary"
              aria-label="Formular schließen"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <div className="md:col-span-4 space-y-1.5">
              <label htmlFor="pdfme-src-label" className="block text-xs font-medium text-sl-muted">
                Bezeichnung
              </label>
              <input
                id="pdfme-src-label"
                type="text"
                required
                maxLength={100}
                placeholder="z. B. Vereins-Katalog"
                value={neuLabel}
                onChange={(e) => setNeuLabel(e.target.value)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 text-sm text-sl-primary"
              />
            </div>

            <div className="md:col-span-6 space-y-1.5">
              <label htmlFor="pdfme-src-url" className="block text-xs font-medium text-sl-muted">
                HTTPS-URL zur catalog.json
              </label>
              <input
                id="pdfme-src-url"
                type="url"
                required
                placeholder="https://raw.githubusercontent.com/.../catalog.json"
                value={neuUrl}
                onChange={(e) => setNeuUrl(e.target.value)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 font-mono text-sm text-sl-primary"
              />
            </div>

            <div className="md:col-span-2 space-y-1.5">
              <label htmlFor="pdfme-src-ttl" className="block text-xs font-medium text-sl-muted">
                Cache-TTL (Min.)
              </label>
              <input
                id="pdfme-src-ttl"
                type="number"
                required
                min={5}
                max={1440}
                value={neuTtl}
                onChange={(e) => setNeuTtl(e.target.value)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 font-mono text-sm tabular-nums text-sl-primary"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-sl-border pt-3">
            <button
              type="button"
              onClick={() => setNeuOffen(false)}
              className="rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              Abbrechen
            </button>
            <button
              type="submit"
              disabled={neuSpeichert}
              className="rounded-lg bg-sl-accent px-4 py-1.5 text-sm font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {neuSpeichert ? 'Speichert…' : 'Quelle speichern'}
            </button>
          </div>
        </form>
      )}

      {/* Katalog-Quellen-Tabelle */}
      <div className="rounded-xl border border-sl-border bg-sl-surface overflow-hidden">
        <div className="border-b border-sl-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-sl-heading">Registrierte Katalog-Quellen</h2>
        </div>

        {laedt ? (
          <div className="divide-y divide-sl-border">
            {[0, 1].map((idx) => (
              <div key={idx} className="flex items-center justify-between px-5 py-4">
                <div className="space-y-2 w-2/3">
                  <div className="h-4 w-48 rounded bg-sl-elevated" />
                  <div className="h-3 w-80 max-w-full rounded bg-sl-elevated" />
                </div>
                <div className="h-8 w-28 rounded bg-sl-elevated" />
              </div>
            ))}
          </div>
        ) : quellen.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-sl-muted">
            Keine Katalog-Quellen registriert.
          </div>
        ) : (
          <div className="divide-y divide-sl-border">
            {quellen.map((quelle) => {
              const wirdBearbeitet = bearbeitung?.id === quelle.id;
              const beschaeftigt = aktiveQuelleId === quelle.id || syncAlleLaeuft;

              if (wirdBearbeitet && bearbeitung) {
                return (
                  <form
                    key={quelle.id}
                    onSubmit={(e) => void handleBearbeitungSpeichern(e)}
                    className="p-5 space-y-3 bg-sl-elevated/40"
                  >
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                      <div className="md:col-span-4 space-y-1">
                        <label className="block text-xs text-sl-muted">Bezeichnung</label>
                        <input
                          type="text"
                          required
                          maxLength={100}
                          value={bearbeitung.label}
                          onChange={(e) =>
                            setBearbeitung({ ...bearbeitung, label: e.target.value })
                          }
                          className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm text-sl-primary"
                        />
                      </div>
                      <div className="md:col-span-6 space-y-1">
                        <label className="block text-xs text-sl-muted">HTTPS-URL</label>
                        <input
                          type="url"
                          required
                          value={bearbeitung.url}
                          onChange={(e) => setBearbeitung({ ...bearbeitung, url: e.target.value })}
                          className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 font-mono text-sm text-sl-primary"
                        />
                      </div>
                      <div className="md:col-span-2 space-y-1">
                        <label className="block text-xs text-sl-muted">TTL (Min.)</label>
                        <input
                          type="number"
                          required
                          min={5}
                          max={1440}
                          value={bearbeitung.cacheTtlMinutes}
                          onChange={(e) =>
                            setBearbeitung({ ...bearbeitung, cacheTtlMinutes: e.target.value })
                          }
                          className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 font-mono text-sm tabular-nums text-sl-primary"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setBearbeitung(null)}
                        className="rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                      >
                        Abbrechen
                      </button>
                      <button
                        type="submit"
                        disabled={beschaeftigt}
                        className="inline-flex items-center gap-1 rounded-lg bg-sl-accent px-3 py-1.5 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Speichern
                      </button>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={quelle.id}
                  className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium text-sl-heading">{quelle.label}</span>
                      <span className="text-xs text-sl-muted">
                        {quelle.kind === 'official' ? 'Standard-Katalog' : 'Eigene Quelle'}
                      </span>
                      <span aria-hidden="true" className="text-xs text-sl-subtle">
                        ·
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          quelle.enabled ? 'text-sl-success-text' : 'text-sl-muted'
                        }`}
                      >
                        {quelle.enabled ? 'Aktiv' : 'Deaktiviert'}
                      </span>
                    </div>

                    <div
                      className="truncate font-mono text-xs text-sl-muted"
                      title={quelle.url}
                    >
                      {quelle.url}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
                      <span className="font-mono tabular-nums">
                        {quelle.templateCount} Vorlagen
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        TTL {quelle.cacheTtlMinutes} Min.
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Stand: {formatiereZeitpunkt(quelle.lastFetchedAt)}
                      </span>
                      {quelle.etag && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-sl-subtle">ETag aktiv</span>
                        </>
                      )}
                    </div>

                    {quelle.lastError && (
                      <div className="text-xs text-sl-danger-text">
                        Letzter Fehler: {quelle.lastError}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={beschaeftigt}
                      onClick={() => void handleEinzelSync(quelle.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${aktiveQuelleId === quelle.id ? 'animate-spin' : ''}`}
                      />
                      Sync
                    </button>

                    <button
                      type="button"
                      disabled={beschaeftigt}
                      onClick={() => void handleToggleAktiv(quelle)}
                      className="rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {quelle.enabled ? 'Deaktivieren' : 'Aktivieren'}
                    </button>

                    <button
                      type="button"
                      disabled={beschaeftigt}
                      onClick={() =>
                        setBearbeitung({
                          id: quelle.id,
                          label: quelle.label,
                          url: quelle.url,
                          cacheTtlMinutes: String(quelle.cacheTtlMinutes),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Bearbeiten
                    </button>

                    {quelle.kind !== 'official' &&
                      (loeschBestaetigungId === quelle.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={beschaeftigt}
                            onClick={() => void handleQuelleLoeschen(quelle.id)}
                            className="rounded-lg bg-sl-danger px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            Löschen bestätigen
                          </button>
                          <button
                            type="button"
                            onClick={() => setLoeschBestaetigungId(null)}
                            className="rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1.5 text-xs text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                          >
                            Abbrechen
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={beschaeftigt}
                          onClick={() => setLoeschBestaetigungId(quelle.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1.5 text-xs font-medium text-sl-danger-text hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Entfernen
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Vorschau der geladenen Katalog-Vorlagen */}
      <div className="rounded-xl border border-sl-border bg-sl-surface overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sl-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-sl-heading">
              Verfügbare Katalog-Vorlagen ({gefilterteTemplates.length})
            </h2>
            <p className="text-xs text-sl-muted">
              Diese Vorlagen stehen Space-Admins und persönlichen Bereichen per Copy-on-Import zur Verfügung.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-muted" />
            <input
              type="search"
              value={suchbegriff}
              onChange={(e) => setSuchbegriff(e.target.value)}
              placeholder="Vorlagen filtern…"
              className="w-full rounded-lg border border-sl-border bg-sl-canvas py-1.5 pl-9 pr-3 text-xs text-sl-primary"
            />
          </div>
        </div>

        {gefilterteTemplates.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-sl-muted">
            {katalogTemplates.length === 0
              ? 'Noch keine Katalog-Vorlagen im Cache. Starte oben „Alle Quellen synchronisieren“.'
              : 'Keine Vorlagen passen zum aktuellen Filter.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-sl-border text-xs text-sl-muted">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Vorlage</th>
                  <th className="px-4 py-2.5 font-medium">Kategorie</th>
                  <th className="px-4 py-2.5 font-medium">Quelle</th>
                  <th className="px-4 py-2.5 font-medium text-right">Version</th>
                  <th className="px-5 py-2.5 font-medium text-right">Felder</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sl-border">
                {gefilterteTemplates.map((tpl) => (
                  <tr
                    key={`${tpl.sourceId}:${tpl.id}`}
                    className="hover:bg-sl-elevated/40 transition-colors"
                  >
                    <td className="px-5 py-3">
                      <div className="font-medium text-sl-heading">{tpl.name}</div>
                      <div className="text-xs text-sl-muted">
                        {locale === 'en' ? tpl.descriptionEn : tpl.descriptionDe}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-sl-primary whitespace-nowrap">
                      {KATEGORIE_LABELS[tpl.category]} · {tpl.domain}
                    </td>
                    <td className="px-4 py-3 text-xs text-sl-muted whitespace-nowrap">
                      {tpl.sourceLabel}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-sl-primary whitespace-nowrap">
                      v{tpl.version}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-sl-muted whitespace-nowrap">
                      {tpl.placeholders.length}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

export default SystemCatalogPanel;
