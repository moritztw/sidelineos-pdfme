import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PluginAnsichtProps } from '@sidelineos/plugin-sdk';
import {
  Archive,
  ArrowLeft,
  FileText,
  Lock,
  PencilRuler,
  RefreshCw,
  Search,
  Share2,
} from 'lucide-react';
import {
  GUELTIGE_KATALOG_KATEGORIEN,
  type KatalogKategorie,
} from '../shared/catalogContract.ts';
import { PdfmeFormView } from './PdfmeFormView.tsx';
import { SpaceTemplatesPanel } from './SpaceTemplatesPanel.tsx';
import {
  KATEGORIE_LABELS,
  SCOPE_LABELS,
  formatiereZeitpunkt,
  ladeExportHandoffApi,
  ladeGeteilteTemplatesApi,
  ladeTeamTemplatesApi,
  type ExportHandoffDetailDto,
  type TeamTemplateDto,
  type TemplateScopeTypDto,
} from './pdfmeApi.ts';

const HANDOFF_ID_REGEX = /^hof-[a-f0-9-]{36}$/;

function leseHandoffIdAusUrl(activeView?: string): string | null {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const kandidat = params.get('handoff')?.trim();
    if (kandidat && HANDOFF_ID_REGEX.test(kandidat)) {
      return kandidat;
    }
  }
  if (activeView) {
    const match = activeView.match(/(?:^|[?&])handoff=(hof-[a-f0-9-]{36})/);
    if (match) return match[1];
  }
  return null;
}

function leseDeepLinkTemplateId(activeView?: string): string | null {
  if (!activeView) return null;
  const match = activeView.match(/^\/?template\/([^/?#]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

export interface PdfmeAppViewProps extends PluginAnsichtProps {
  /** Optionale Handoff-ID für direkte Übergabe (z. B. lokale Vorschau / eingebetteter Aufruf). */
  initialHandoffId?: string | null;
  onHandoffClosed?: () => void;
}

/**
 * SDK v3.0 HauptAnsicht (`surface: "app"`, `section: "creation"`, Scopes: `user` & `space`):
 * - Persönlicher Bereich (`/me`): Voller Designer-, Katalog-, Grant- & Export-Zugriff.
 * - Space-Bereich (`/spaces/:id`): SPACE_ADMIN/Sysadmin mit Designer & Freigabe (sofern nicht ARCHIVED/LOCKED);
 *   STAFF/MEMBER/GUEST mit Ausfüll-Modus; zusätzlicher Tab „Geteilt mit diesem Space“ via `ctx.grants`.
 * - Option C Export-Handoff (`?handoff=hof-...`) & `⌘K` Deep-Link (`/template/:id`).
 */
export function PdfmeAppView({
  ctx,
  initialHandoffId,
  onHandoffClosed,
}: PdfmeAppViewProps) {
  const scopeMode: TemplateScopeTypDto =
    ctx.activeScope?.type === 'user' || !ctx.space ? 'user' : 'space';
  const istUserScope = scopeMode === 'user';

  const istArchiviert = !istUserScope && ctx.space?.status === 'ARCHIVED';
  const istGesperrt = !istUserScope && ctx.space?.status === 'LOCKED';
  const istGast = !istUserScope && ctx.effectiveRole === 'GUEST';

  const darfDesignen =
    istUserScope ||
    ctx.effectiveRole === 'SPACE_ADMIN' ||
    Boolean(ctx.user?.istSysadmin);

  const [modus, setModus] = useState<'ausfuellen' | 'designer'>('ausfuellen');
  const [listenTab, setListenTab] = useState<'eigene' | 'geteilt'>('eigene');
  const [templates, setTemplates] = useState<TeamTemplateDto[]>([]);
  const [geteilteTemplates, setGeteilteTemplates] = useState<TeamTemplateDto[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suchbegriff, setSuchbegriff] = useState('');
  const [kategorieFilter, setKategorieFilter] = useState<'alle' | KatalogKategorie>('alle');
  const [gewaehltesTemplate, setGewaehltesTemplate] = useState<TeamTemplateDto | null>(null);
  const [aktiverHandoff, setAktiverHandoff] = useState<ExportHandoffDetailDto['handoff'] | null>(
    null
  );
  const [laedtHandoff, setLaedtHandoff] = useState(false);

  useEffect(() => {
    if (!darfDesignen && modus !== 'ausfuellen') {
      setModus('ausfuellen');
    }
  }, [darfDesignen, modus]);

  const erkannteHandoffId = initialHandoffId ?? leseHandoffIdAusUrl(ctx.activeView);
  const deepLinkTemplateId = leseDeepLinkTemplateId(ctx.activeView);

  // Option C: Vorgefüllten Export-Auftrag aus anderem SidelineOS-Modul automatisch laden
  useEffect(() => {
    if (!erkannteHandoffId) return;
    let abgebrochen = false;
    setLaedtHandoff(true);
    setFehler(null);
    setModus('ausfuellen');

    void ladeExportHandoffApi(ctx.apiFetch, erkannteHandoffId)
      .then((detail) => {
        if (abgebrochen) return;
        setAktiverHandoff(detail.handoff);
        setGewaehltesTemplate(detail.template);
      })
      .catch((err) => {
        if (abgebrochen) return;
        setAktiverHandoff(null);
        setFehler(
          err instanceof Error
            ? err.message
            : 'Die übergebene Export-Vorlage konnte nicht geladen werden.'
        );
      })
      .finally(() => {
        if (!abgebrochen) setLaedtHandoff(false);
      });

    return () => {
      abgebrochen = true;
    };
  }, [ctx.apiFetch, erkannteHandoffId]);

  const ladeVerfuegbareVorlagen = useCallback(async () => {
    if (!istUserScope && !ctx.space) {
      setTemplates([]);
      setGeteilteTemplates([]);
      setLaedt(false);
      return;
    }
    setLaedt(true);
    setFehler(null);
    try {
      const [daten, geteilt] = await Promise.all([
        ladeTeamTemplatesApi(ctx.apiFetch),
        ladeGeteilteTemplatesApi(ctx.apiFetch).catch(() => [] as TeamTemplateDto[]),
      ]);
      setTemplates(daten.templates);
      setGeteilteTemplates(geteilt);

      if (deepLinkTemplateId && !erkannteHandoffId) {
        const treffer =
          daten.templates.find((t) => t.id === deepLinkTemplateId) ??
          geteilt.find((t) => t.id === deepLinkTemplateId);
        if (treffer) {
          setGewaehltesTemplate(treffer);
        }
      }
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Vorlagen konnten nicht geladen werden.');
    } finally {
      setLaedt(false);
    }
  }, [ctx.apiFetch, ctx.space, deepLinkTemplateId, erkannteHandoffId, istUserScope]);

  const scopeSchluessel = istUserScope
    ? `user:${ctx.user.uuid}`
    : `space:${ctx.space?.id ?? ''}:${ctx.space?.status ?? ''}:${ctx.effectiveRole ?? ''}`;

  useEffect(() => {
    if (!erkannteHandoffId) {
      setGewaehltesTemplate(null);
      setAktiverHandoff(null);
    }
    if (modus === 'ausfuellen') {
      void ladeVerfuegbareVorlagen();
    }
  }, [scopeSchluessel, modus, erkannteHandoffId, ladeVerfuegbareVorlagen]);

  const schliesseAuswahl = () => {
    setGewaehltesTemplate(null);
    setAktiverHandoff(null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('handoff')) {
        url.searchParams.delete('handoff');
        window.history.replaceState({}, '', url.toString());
      }
    }
    onHandoffClosed?.();
  };

  const aktiveListe = listenTab === 'geteilt' ? geteilteTemplates : templates;

  const gefilterteVorlagen = useMemo(() => {
    const q = suchbegriff.trim().toLowerCase();
    return aktiveListe.filter((t) => {
      if (kategorieFilter !== 'alle' && t.category !== kategorieFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.targetModules.some((m) => m.toLowerCase().includes(q)) ||
        KATEGORIE_LABELS[t.category].toLowerCase().includes(q)
      );
    });
  }, [aktiveListe, suchbegriff, kategorieFilter]);

  const kontextTitel = istUserScope ? 'Persönlicher Bereich' : (ctx.space?.name ?? 'Space');
  const pfadAnzeige =
    !istUserScope && ctx.spaceBreadcrumbs && ctx.spaceBreadcrumbs.length > 0
      ? ctx.spaceBreadcrumbs.map((b) => b.name).join(' › ')
      : null;

  return (
    <section className="sideline-pdfme-root space-y-5">
      {/* Scope-/Rollen-Umschalter nur sichtbar, wenn Designer-Recht vorhanden */}
      {darfDesignen && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sl-border pb-3">
          <div className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-surface p-1">
            <button
              type="button"
              onClick={() => {
                schliesseAuswahl();
                setModus('ausfuellen');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                modus === 'ausfuellen'
                  ? 'bg-sl-elevated text-sl-heading'
                  : 'text-sl-muted hover:text-sl-primary'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Dokument erstellen
            </button>
            <button
              type="button"
              onClick={() => {
                schliesseAuswahl();
                setModus('designer');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                modus === 'designer'
                  ? 'bg-sl-elevated text-sl-heading'
                  : 'text-sl-muted hover:text-sl-primary'
              }`}
            >
              <PencilRuler className="h-3.5 w-3.5" />
              {istUserScope ? 'Meine Vorlagen & Designer' : 'Space-Vorlagen & Designer'}
            </button>
          </div>

          <span className="text-xs text-sl-muted">
            {istUserScope
              ? 'Persönlicher Bereich · Voller Designer-, Grant- & Export-Zugriff'
              : `${pfadAnzeige ? `${pfadAnzeige} › ` : ''}${kontextTitel} · Space-Admin`}
          </span>
        </div>
      )}

      {/* Status-Banner für LOCKED (423), ARCHIVED (409) & GUEST */}
      {istGesperrt && modus === 'ausfuellen' && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-sl-border bg-sl-surface px-4 py-2.5 text-xs text-sl-warning-text"
        >
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Dieser Space ist aktuell gesperrt (HTTP 423). Du kannst freigegebene Vorlagen weiterhin
            ausfüllen und als PDF exportieren.
          </span>
        </div>
      )}

      {istArchiviert && !istGesperrt && modus === 'ausfuellen' && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-sl-border bg-sl-surface px-4 py-2.5 text-xs text-sl-warning-text"
        >
          <Archive className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Archivierter Space (Nur-Lesen). Vorlagen können weiterhin ausgefüllt und exportiert
            werden.
          </span>
        </div>
      )}

      {istGast && !istArchiviert && !istGesperrt && (
        <div
          role="status"
          className="rounded-xl border border-sl-border bg-sl-surface px-4 py-2.5 text-xs text-sl-muted"
        >
          Gast-Zugang (Nur-Lesen): Du kannst freigegebene PDF-Vorlagen dieses Spaces ausfüllen und
          herunterladen.
        </div>
      )}

      {laedtHandoff ? (
        <div className="rounded-xl border border-sl-border bg-sl-surface px-6 py-10 text-center text-sm text-sl-muted">
          Vorausgefüllte Export-Daten werden geladen…
        </div>
      ) : modus === 'designer' && darfDesignen ? (
        <SpaceTemplatesPanel
          panelId="pdfme-templates"
          target="space"
          space={ctx.space}
          spaceBreadcrumbs={ctx.spaceBreadcrumbs}
          effectiveRole={ctx.effectiveRole}
          memberSpaces={ctx.memberSpaces}
          isReadOnly={ctx.isReadOnly}
          lockInfo={ctx.lockInfo}
          user={ctx.user}
          locale={ctx.locale}
          apiFetch={ctx.apiFetch}
          onContextRefresh={async () => {}}
          scopeMode={scopeMode}
          onOpenFillMode={(tpl) => {
            setAktiverHandoff(null);
            setGewaehltesTemplate(tpl);
            setModus('ausfuellen');
          }}
        />
      ) : gewaehltesTemplate ? (
        /* MODUS B1: Aktives Formular im Ausfüll-/Export-Modus (oder Option-C-Handoff) */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sl-border pb-3">
            <button
              type="button"
              onClick={schliesseAuswahl}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Andere Vorlage wählen
            </button>

            <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
              <span>{SCOPE_LABELS[gewaehltesTemplate.scopeType]}</span>
              {gewaehltesTemplate.sharedViaGrant && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-sl-primary">Per Freigabe geteilt (Schreibgeschützt)</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{KATEGORIE_LABELS[gewaehltesTemplate.category]}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Stand {formatiereZeitpunkt(gewaehltesTemplate.updatedAt)}
              </span>
              {aktiverHandoff && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-sl-primary">
                    Quelle: {aktiverHandoff.sourceModule}
                  </span>
                </>
              )}
              {!istUserScope && !gewaehltesTemplate.published && !gewaehltesTemplate.sharedViaGrant && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-sl-warning-text">
                    Entwurf (noch nicht freigegeben)
                  </span>
                </>
              )}
            </div>
          </div>

          <PdfmeFormView
            templateId={gewaehltesTemplate.id}
            templateName={gewaehltesTemplate.name}
            templateJson={gewaehltesTemplate.templateJson}
            sampleData={gewaehltesTemplate.sampleData}
            initialInputs={aktiverHandoff?.inputs}
            initialFileName={aktiverHandoff?.fileName ?? null}
            sourceModuleLabel={aktiverHandoff?.sourceModule ?? null}
            locale={ctx.locale}
            kontextLabel={kontextTitel}
            accentColor={ctx.space?.accentColor}
            authorName={ctx.user.vollerName || ctx.user.benutzername}
          />
        </div>
      ) : (
        /* MODUS B2: Vorlagen-Auswahl (inkl. Tab „Geteilt mit diesem Space“) */
        <div className="space-y-4">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-sl-border pb-4">
            <div className="space-y-1">
              <h1 className="text-xl font-semibold tracking-tight text-sl-heading">
                PDF-Dokumente — {kontextTitel}
              </h1>
              <p className="text-sm text-sl-muted">
                {istUserScope
                  ? 'Wähle eine deiner persönlichen oder mit dir geteilten Vorlagen aus und erstelle dein fertiges PDF.'
                  : 'Wähle eine freigegebene oder mit diesem Space geteilte Vorlage aus, fülle die Felder aus und lade dein fertiges PDF herunter.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-muted" />
                <input
                  type="search"
                  value={suchbegriff}
                  onChange={(e) => setSuchbegriff(e.target.value)}
                  placeholder="Vorlagen oder Modul filtern…"
                  className="w-full rounded-lg border border-sl-border bg-sl-surface py-1.5 pl-9 pr-3 text-xs text-sl-primary"
                />
              </div>

              <select
                aria-label="Nach Kategorie filtern"
                value={kategorieFilter}
                onChange={(e) => setKategorieFilter(e.target.value as 'alle' | KatalogKategorie)}
                className="rounded-lg border border-sl-border bg-sl-surface px-2.5 py-1.5 text-xs text-sl-primary"
              >
                <option value="alle">Alle Kategorien</option>
                {GUELTIGE_KATALOG_KATEGORIEN.map((kat) => (
                  <option key={kat} value={kat}>
                    {KATEGORIE_LABELS[kat]}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={laedt}
                onClick={() => void ladeVerfuegbareVorlagen()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${laedt ? 'animate-spin' : ''}`} />
                Aktualisieren
              </button>
            </div>
          </header>

          {/* Umschalter zwischen eigenen/Space-Vorlagen und per Grant geteilten Vorlagen */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-surface p-1">
            <button
              type="button"
              onClick={() => setListenTab('eigene')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                listenTab === 'eigene'
                  ? 'bg-sl-elevated text-sl-heading'
                  : 'text-sl-muted hover:text-sl-primary'
              }`}
            >
              {istUserScope ? 'Meine Vorlagen' : 'Vorlagen in diesem Space'} ({templates.length})
            </button>
            <button
              type="button"
              onClick={() => setListenTab('geteilt')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                listenTab === 'geteilt'
                  ? 'bg-sl-elevated text-sl-heading'
                  : 'text-sl-muted hover:text-sl-primary'
              }`}
            >
              <Share2 className="h-3.5 w-3.5" />
              {istUserScope ? 'Mit mir geteilt' : 'Geteilt mit diesem Space'} (
              {geteilteTemplates.length})
            </button>
          </div>

          {fehler && (
            <div
              role="alert"
              className="rounded-lg border border-sl-danger bg-sl-surface px-4 py-3 text-sm text-sl-danger-text"
            >
              {fehler}
            </div>
          )}

          <div className="rounded-xl border border-sl-border bg-sl-surface overflow-hidden">
            {laedt ? (
              <div className="divide-y divide-sl-border">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="flex items-center justify-between px-5 py-4">
                    <div className="space-y-2 w-2/3">
                      <div className="h-4 w-56 rounded bg-sl-elevated" />
                      <div className="h-3 w-80 max-w-full rounded bg-sl-elevated" />
                    </div>
                    <div className="h-8 w-28 rounded bg-sl-elevated" />
                  </div>
                ))}
              </div>
            ) : gefilterteVorlagen.length === 0 ? (
              <div className="px-6 py-12 text-center space-y-3">
                <p className="text-sm font-medium text-sl-heading">
                  {aktiveListe.length === 0
                    ? listenTab === 'geteilt'
                      ? istUserScope
                        ? 'Aktuell wurden keine fremden Vorlagen mit dir geteilt'
                        : `Aktuell wurden keine externen Vorlagen mit „${kontextTitel}“ geteilt`
                      : istUserScope
                        ? 'Noch keine persönlichen PDF-Vorlagen vorhanden'
                        : `Aktuell sind keine freigegebenen Vorlagen für ${kontextTitel} verfügbar`
                    : 'Keine Vorlagen entsprechen dem aktuellen Filter'}
                </p>
                <p className="mx-auto max-w-md text-xs text-sl-muted">
                  {aktiveListe.length === 0
                    ? listenTab === 'geteilt'
                      ? 'Trainer oder Admins können persönliche Vorlagen über „Teilen“ (Principal-Grant) ohne Duplikat für diesen Space freigeben.'
                      : darfDesignen
                        ? 'Wechsle in den Template-Designer, um eine Vorlage anzulegen, ein PDF als Hintergrund zu importieren oder Entwürfe freizugeben.'
                        : 'Sobald ein Space-Admin eine Vorlage freigibt, erscheint sie hier zum Ausfüllen.'
                    : 'Filter oder Suchbegriff anpassen, um alle verfügbaren Vorlagen zu sehen.'}
                </p>
                {listenTab === 'eigene' && templates.length === 0 && darfDesignen && (
                  <button
                    type="button"
                    onClick={() => setModus('designer')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3.5 py-2 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover whitespace-nowrap shrink-0"
                  >
                    <PencilRuler className="h-3.5 w-3.5" />
                    Zum Template-Designer
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-sl-border">
                {gefilterteVorlagen.map((tpl) => {
                  const feldZahl = tpl.templateJson.schemas.reduce((sum, s) => sum + s.length, 0);
                  return (
                    <div
                      key={tpl.id}
                      className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between hover:bg-sl-elevated/30 transition-colors"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setAktiverHandoff(null);
                              setGewaehltesTemplate(tpl);
                            }}
                            className="text-left font-medium text-sl-heading hover:text-sl-accent transition-colors"
                          >
                            {tpl.name}
                          </button>
                          {tpl.sharedViaGrant && (
                            <span className="text-xs text-sl-primary">
                              · Geteilt ({tpl.grantPermission ?? 'read'})
                            </span>
                          )}
                          {!istUserScope && !tpl.published && !tpl.sharedViaGrant && (
                            <span className="text-xs text-sl-warning-text">
                              · Entwurf (nur Space-Admins)
                            </span>
                          )}
                        </div>

                        {tpl.description && (
                          <p className="text-xs text-sl-muted">{tpl.description}</p>
                        )}

                        <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
                          <span>{KATEGORIE_LABELS[tpl.category]}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{feldZahl} Felder</span>
                          {tpl.targetModules.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-sl-primary">
                                Export-Module: {tpl.targetModules.join(', ')}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Stand {formatiereZeitpunkt(tpl.updatedAt)}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setAktiverHandoff(null);
                            setGewaehltesTemplate(tpl);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3.5 py-2 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover whitespace-nowrap shrink-0"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Ausfüllen & PDF erstellen
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default PdfmeAppView;
