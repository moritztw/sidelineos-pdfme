import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PluginAnsichtProps } from '@sidelineos/plugin-sdk';
import { ArrowLeft, FileText, PencilRuler, RefreshCw, Search } from 'lucide-react';
import {
  GUELTIGE_KATALOG_KATEGORIEN,
  type KatalogKategorie,
} from '../shared/catalogContract.ts';
import { PdfmeFormView } from './PdfmeFormView.tsx';
import { TeamTemplatesPanel } from './TeamTemplatesPanel.tsx';
import {
  KATEGORIE_LABELS,
  formatiereZeitpunkt,
  ladeTeamTemplatesApi,
  type TeamTemplateDto,
} from './pdfmeApi.ts';

/**
 * Rollen- und Scope-bewusste HauptAnsicht (`surface: "app"`, SidelineOS-Core dev #31):
 * - Persönlicher Bereich (`user:<id>`): Voller Zugriff auf Dokumenten-Erstellung, Designer & Katalog.
 * - Team-/Vereins-Bereich (`team:<id>` / `club:<id>`):
 *   - TEAM_ADMIN / CLUB_ADMIN / Sysadmin: Dokumenten-Erstellung + Template-Designer & Freigaben.
 *   - Reguläre Team-Mitglieder (MEMBER / STAFF): Ausschließlich Ausfüll-/Export-Modus für freigegebene Vorlagen.
 */
export function PdfmeAppView({ ctx }: PluginAnsichtProps) {
  const istUserScope =
    ctx.activeScope?.type === 'user' || (!ctx.club && !ctx.team);

  const darfDesignen =
    istUserScope ||
    ctx.effektiveTeamRolle === 'TEAM_ADMIN' ||
    ctx.clubRolle === 'CLUB_ADMIN' ||
    Boolean(ctx.user?.istSysadmin);

  const [modus, setModus] = useState<'ausfuellen' | 'designer'>('ausfuellen');
  const [templates, setTemplates] = useState<TeamTemplateDto[]>([]);
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [suchbegriff, setSuchbegriff] = useState('');
  const [kategorieFilter, setKategorieFilter] = useState<'alle' | KatalogKategorie>('alle');
  const [gewaehltesTemplate, setGewaehltesTemplate] = useState<TeamTemplateDto | null>(null);

  // Wenn Rolle keinen Designer erlaubt, strikt im Ausfüll-Modus bleiben
  useEffect(() => {
    if (!darfDesignen && modus !== 'ausfuellen') {
      setModus('ausfuellen');
    }
  }, [darfDesignen, modus]);

  const teamIdFuerQuery =
    !istUserScope && ctx.activeScope?.type === 'club' ? ctx.team?.id : undefined;

  const ladeVerfuegbareVorlagen = useCallback(async () => {
    if (!istUserScope && !ctx.team) {
      setTemplates([]);
      setLaedt(false);
      return;
    }
    setLaedt(true);
    setFehler(null);
    try {
      const daten = await ladeTeamTemplatesApi(ctx.apiFetch, teamIdFuerQuery);
      setTemplates(daten.templates);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Vorlagen konnten nicht geladen werden.');
    } finally {
      setLaedt(false);
    }
  }, [ctx.apiFetch, ctx.team, istUserScope, teamIdFuerQuery]);

  // Bei Scope- oder Team-Wechsel Auswahl zurücksetzen und neu laden
  const scopeSchluessel = istUserScope
    ? `user:${ctx.user.uuid}`
    : `team:${ctx.club?.id ?? ''}:${ctx.team?.id ?? ''}`;

  useEffect(() => {
    setGewaehltesTemplate(null);
    if (modus === 'ausfuellen') {
      void ladeVerfuegbareVorlagen();
    }
  }, [scopeSchluessel, modus, ladeVerfuegbareVorlagen]);

  const gefilterteVorlagen = useMemo(() => {
    const q = suchbegriff.trim().toLowerCase();
    return templates.filter((t) => {
      if (kategorieFilter !== 'alle' && t.category !== kategorieFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        KATEGORIE_LABELS[t.category].toLowerCase().includes(q)
      );
    });
  }, [templates, suchbegriff, kategorieFilter]);

  const kontextTitel = istUserScope
    ? 'Persönlicher Bereich'
    : ctx.team?.name ?? ctx.club?.name ?? 'Team';

  if (!istUserScope && !ctx.team) {
    return (
      <section className="sideline-pdfme-root rounded-xl border border-sl-border bg-sl-surface p-6">
        <h1 className="text-lg font-semibold text-sl-heading">PDF-Dokumente</h1>
        <p className="mt-2 text-sm text-sl-muted">
          Bitte wähle im oberen Kontext-Wechsler ein Team oder deinen persönlichen Bereich aus.
        </p>
      </section>
    );
  }

  return (
    <section className="sideline-pdfme-root space-y-5">
      {/* Scope-/Rollen-Umschalter nur sichtbar, wenn Designer-Recht vorhanden */}
      {darfDesignen && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sl-border pb-3">
          <div className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-surface p-1">
            <button
              type="button"
              onClick={() => {
                setGewaehltesTemplate(null);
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
                setGewaehltesTemplate(null);
                setModus('designer');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                modus === 'designer'
                  ? 'bg-sl-elevated text-sl-heading'
                  : 'text-sl-muted hover:text-sl-primary'
              }`}
            >
              <PencilRuler className="h-3.5 w-3.5" />
              {istUserScope ? 'Meine Vorlagen & Designer' : 'Template-Designer & Katalog'}
            </button>
          </div>

          <span className="text-xs text-sl-muted">
            {istUserScope
              ? 'Persönlicher Bereich · Voller Designer- & Export-Zugriff'
              : `${kontextTitel} · Admin-Zugriff (Entwürfe vor Freigabe nur für Admins sichtbar)`}
          </span>
        </div>
      )}

      {/* MODUS A: Template-Designer & Katalog (nur user-Scope oder TEAM_ADMIN/CLUB_ADMIN) */}
      {modus === 'designer' && darfDesignen ? (
        <TeamTemplatesPanel
          panelId="pdfme-templates"
          target="club"
          club={ctx.club}
          team={ctx.team}
          user={ctx.user}
          locale={ctx.locale}
          apiFetch={ctx.apiFetch}
          onContextRefresh={async () => {}}
          scopeMode={istUserScope ? 'user' : 'team'}
          onOpenFillMode={(tpl) => {
            setGewaehltesTemplate(tpl);
            setModus('ausfuellen');
          }}
        />
      ) : gewaehltesTemplate ? (
        /* MODUS B1: Aktives Formular im Ausfüll-/Export-Modus */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sl-border pb-3">
            <button
              type="button"
              onClick={() => setGewaehltesTemplate(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Andere Vorlage wählen
            </button>

            <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
              <span>{KATEGORIE_LABELS[gewaehltesTemplate.category]}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Stand {formatiereZeitpunkt(gewaehltesTemplate.updatedAt)}
              </span>
              {!istUserScope && !gewaehltesTemplate.published && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-sl-warning-text">Entwurf (noch nicht fürs Team freigegeben)</span>
                </>
              )}
            </div>
          </div>

          <PdfmeFormView
            templateId={gewaehltesTemplate.id}
            templateName={gewaehltesTemplate.name}
            templateJson={gewaehltesTemplate.templateJson}
            sampleData={gewaehltesTemplate.sampleData}
            locale={ctx.locale}
            kontextLabel={kontextTitel}
          />
        </div>
      ) : (
        /* MODUS B2: Vorlagen-Auswahl für die Dokumenten-Erstellung */
        <div className="space-y-4">
          <header className="flex flex-wrap items-start justify-between gap-3 border-b border-sl-border pb-4">
            <div className="space-y-1">
              <h1 className="text-xl font-semibold tracking-tight text-sl-heading">
                PDF-Dokumente — {kontextTitel}
              </h1>
              <p className="text-sm text-sl-muted">
                {istUserScope
                  ? 'Wähle eine deiner persönlichen Vorlagen aus, trage deine Daten ein und exportiere das fertige PDF.'
                  : 'Wähle eine freigegebene Team-Vorlage aus, fülle die Felder aus und lade dein fertiges PDF herunter.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-muted" />
                <input
                  type="search"
                  value={suchbegriff}
                  onChange={(e) => setSuchbegriff(e.target.value)}
                  placeholder="Vorlagen filtern…"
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
                  {templates.length === 0
                    ? istUserScope
                      ? 'Noch keine persönlichen PDF-Vorlagen vorhanden'
                      : `Aktuell sind keine freigegebenen Vorlagen für ${kontextTitel} verfügbar`
                    : 'Keine Vorlagen entsprechen dem aktuellen Filter'}
                </p>
                <p className="mx-auto max-w-md text-xs text-sl-muted">
                  {templates.length === 0
                    ? darfDesignen
                      ? 'Wechsle in den Template-Designer, um eine eigene Vorlage anzulegen, aus dem Katalog zu importieren oder bestehende Entwürfe freizugeben.'
                      : 'Sobald ein Team-Admin eine Vorlage für das Team freigibt, erscheint sie hier zum Ausfüllen.'
                    : 'Filter oder Suchbegriff anpassen, um alle verfügbaren Vorlagen zu sehen.'}
                </p>
                {templates.length === 0 && darfDesignen && (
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
                            onClick={() => setGewaehltesTemplate(tpl)}
                            className="text-left font-medium text-sl-heading hover:text-sl-accent transition-colors"
                          >
                            {tpl.name}
                          </button>
                          {!istUserScope && !tpl.published && (
                            <span className="text-xs text-sl-warning-text">
                              · Entwurf (nur Admins)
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
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Stand {formatiereZeitpunkt(tpl.updatedAt)}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0">
                        <button
                          type="button"
                          onClick={() => setGewaehltesTemplate(tpl)}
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
