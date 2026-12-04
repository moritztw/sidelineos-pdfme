import { Component, type ErrorInfo, type ReactNode, useState } from 'react';
import {
  definierePlugin,
  type PluginManifest,
  type PluginSettingsPanelProps,
} from '@sidelineos/plugin-sdk';
import { FileText, RefreshCw, ShieldCheck } from 'lucide-react';
import manifest from '../plugin.json';
import { PdfmeDesignerView } from './client/PdfmeDesignerView.tsx';
import { SPIKE_STANDARD_TEMPLATE, kloneTemplate } from './shared/spikeTemplate.ts';

const STANDARD_KATALOG_URL =
  'https://raw.githubusercontent.com/moritztw/sidelineos-pdfme-catalog/main/catalog.json';

class PluginFehlerGrenze extends Component<
  { children: ReactNode },
  { fehlerNachricht: string | null }
> {
  state = { fehlerNachricht: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return {
      fehlerNachricht: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[sidelineos-pdfme] Render-Fehler:', error, info.componentStack);
  }

  render() {
    if (this.state.fehlerNachricht) {
      return (
        <div
          role="alert"
          className="rounded-xl border border-sl-danger bg-sl-surface p-5 text-sm text-sl-danger-text space-y-2"
        >
          <p className="font-semibold">PDF-Editor konnte nicht gerendert werden.</p>
          <p className="font-mono text-xs">{this.state.fehlerNachricht}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

function TeamTemplatesPanel({ team, locale }: PluginSettingsPanelProps) {
  const [gespeichertesTemplate, setGespeichertesTemplate] = useState(() =>
    kloneTemplate(SPIKE_STANDARD_TEMPLATE)
  );
  const isReadOnly = team?.status === 'ARCHIVED';

  if (!team) {
    return (
      <section className="sideline-pdfme-root rounded-xl border border-sl-border bg-sl-surface p-6">
        <h2 className="text-lg font-semibold text-sl-heading">PDF-Templates</h2>
        <p className="mt-2 text-sm text-sl-muted">
          Bitte zuerst im oberen Kontext-Wechsler ein aktives Team auswählen. Templates werden
          team-spezifisch verwaltet.
        </p>
      </section>
    );
  }

  return (
    <section className="sideline-pdfme-root space-y-4">
      <header className="rounded-xl border border-sl-border bg-sl-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded-lg border border-sl-border bg-sl-canvas p-2 text-sl-accent">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-sl-heading">
                PDF-Templates — {team.name}
              </h1>
              <p className="mt-1 text-sm text-sl-muted">
                Team-Admin-Bereich zur Gestaltung team-spezifischer PDF-Vorlagen auf Basis von
                pdfme v6.2.8 (Phase-0-Spike).
              </p>
            </div>
          </div>
          <span className="rounded-md border border-sl-border bg-sl-canvas px-2.5 py-1 font-mono text-xs tabular-nums text-sl-muted">
            v{manifest.version}
          </span>
        </div>
      </header>

      <PluginFehlerGrenze>
        <PdfmeDesignerView
          initialTemplate={gespeichertesTemplate}
          readOnly={isReadOnly}
          locale={locale}
          teamName={team.name}
          onSave={setGespeichertesTemplate}
        />
      </PluginFehlerGrenze>
    </section>
  );
}

function SystemCatalogPanel() {
  const [catalogUrl, setCatalogUrl] = useState(STANDARD_KATALOG_URL);

  return (
    <section className="sideline-pdfme-root space-y-4">
      <header className="rounded-xl border border-sl-border bg-sl-surface p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-lg border border-sl-border bg-sl-canvas p-2 text-sl-accent">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-sl-heading">PDF-Template-Katalog</h1>
            <p className="mt-1 text-sm text-sl-muted">
              Systemweite Katalog-Quelle zum regelmäßigen Nachladen von Grundstamm-Vorlagen
              (strikt HTTPS mit ETag-Cache und SSRF-Prüfung ab Phase 2).
            </p>
          </div>
        </div>
      </header>

      <div className="rounded-xl border border-sl-border bg-sl-surface p-5 space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="pdfme-catalog-url"
            className="block text-xs font-medium uppercase tracking-wide text-sl-muted"
          >
            Standard-Katalog-URL (GitHub Raw)
          </label>
          <input
            id="pdfme-catalog-url"
            type="url"
            value={catalogUrl}
            onChange={(e) => setCatalogUrl(e.target.value)}
            className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 font-mono text-sm text-sl-primary"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sl-border pt-4 text-xs text-sl-muted">
          <span>Sync-Backend und PostgreSQL-Cache folgen in Phase 2.</span>
          <button
            type="button"
            disabled
            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm font-medium text-sl-muted opacity-60"
          >
            <RefreshCw className="h-4 w-4" />
            Jetzt synchronisieren (Phase 2)
          </button>
        </div>
      </div>
    </section>
  );
}

function PdfmeSettingsPanel(props: PluginSettingsPanelProps) {
  if (props.panelId === 'pdfme-catalog' || props.target === 'system') {
    return <SystemCatalogPanel />;
  }
  return <TeamTemplatesPanel {...props} />;
}

export default definierePlugin({
  manifest: manifest as PluginManifest,
  SettingsPanel: PdfmeSettingsPanel,
});
