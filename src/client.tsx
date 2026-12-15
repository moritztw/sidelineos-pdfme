import { Component, type ErrorInfo, type ReactNode } from 'react';
import {
  definierePlugin,
  type PluginAnsichtProps,
  type PluginManifest,
  type PluginSettingsPanelProps,
} from '@sidelineos/plugin-sdk';
import manifest from '../plugin.json';
import { PdfmeAppView } from './client/PdfmeAppView.tsx';
import { SpaceTemplatesPanel } from './client/SpaceTemplatesPanel.tsx';
import { SystemCatalogPanel } from './client/SystemCatalogPanel.tsx';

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
          <p className="font-semibold">PDF-Plugin konnte nicht gerendert werden.</p>
          <p className="font-mono text-xs">{this.state.fehlerNachricht}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

function PdfmeHauptAnsicht(props: PluginAnsichtProps) {
  return (
    <PluginFehlerGrenze>
      <PdfmeAppView {...props} />
    </PluginFehlerGrenze>
  );
}

function PdfmeSettingsPanel(props: PluginSettingsPanelProps) {
  return (
    <PluginFehlerGrenze>
      {props.panelId === 'pdfme-catalog' || props.target === 'system' ? (
        <SystemCatalogPanel {...props} />
      ) : (
        <SpaceTemplatesPanel {...props} scopeMode="space" />
      )}
    </PluginFehlerGrenze>
  );
}

export default definierePlugin({
  manifest: manifest as PluginManifest,
  HauptAnsicht: PdfmeHauptAnsicht,
  SettingsPanel: PdfmeSettingsPanel,
});
