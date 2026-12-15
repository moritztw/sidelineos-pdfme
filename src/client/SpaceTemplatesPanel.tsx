import { type ChangeEvent, type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import type { Template } from '@pdfme/common';
import type {
  PluginSettingsPanelProps,
  PrincipalRef,
  ResourceGrantRecord,
} from '@sidelineos/plugin-sdk';
import {
  Archive,
  ArrowLeft,
  Copy,
  DownloadCloud,
  EyeOff,
  FileText,
  FileUp,
  Globe,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  GUELTIGE_KATALOG_KATEGORIEN,
  bereinigeTargetModules,
  type KatalogKategorie,
} from '../shared/catalogContract.ts';
import {
  konvertierePdfZuTemplate,
  parseTemplateJsonImport,
} from '../shared/pdfImport.ts';
import {
  SPIKE_BEISPIEL_DATEN,
  SPIKE_STANDARD_TEMPLATE,
  kloneTemplate,
} from '../shared/spikeTemplate.ts';
import { PdfmeDesignerView } from './PdfmeDesignerView.tsx';
import {
  KATEGORIE_LABELS,
  aktualisiereTeamTemplateApi,
  entzieheTemplateGrantApi,
  erstelleTeamTemplateApi,
  erstelleTemplateGrantApi,
  formatiereZeitpunkt,
  importiereKatalogTemplateApi,
  ladeKatalogTemplatesApi,
  ladeTeamTemplatesApi,
  ladeTemplateGrantsApi,
  loescheTeamTemplateApi,
  rendereTemplateUeberServerApi,
  type KatalogTemplateDto,
  type TeamTemplateDto,
} from './pdfmeApi.ts';

type BasisVorlageTyp = 'starter' | 'a4-hoch' | 'a4-quer' | 'a5-hoch';

function erstelleBasisTemplate(typ: BasisVorlageTyp, titel: string): {
  templateJson: Template;
  sampleData: Record<string, string>[];
} {
  if (typ === 'starter') {
    return {
      templateJson: kloneTemplate(SPIKE_STANDARD_TEMPLATE),
      sampleData: structuredClone(SPIKE_BEISPIEL_DATEN),
    };
  }
  const abmessungen =
    typ === 'a4-quer'
      ? { breite: 297, hoehe: 210, rand: 12 }
      : typ === 'a5-hoch'
        ? { breite: 148, hoehe: 210, rand: 12 }
        : { breite: 210, hoehe: 297, rand: 15 };
  return {
    templateJson: {
      basePdf: {
        width: abmessungen.breite,
        height: abmessungen.hoehe,
        padding: [abmessungen.rand, abmessungen.rand, abmessungen.rand, abmessungen.rand],
      },
      schemas: [
        [
          {
            name: 'documentTitle',
            type: 'text',
            content: titel,
            position: { x: abmessungen.rand, y: abmessungen.rand },
            width: abmessungen.breite - abmessungen.rand * 2,
            height: 12,
            fontSize: 16,
            fontColor: '#0f172a',
          },
        ],
      ],
    },
    sampleData: [{ documentTitle: titel }],
  };
}

const MODUL_VORSCHLAEGE = ['playbook', 'attendance', 'calendar', 'video', 'stats'] as const;

export interface SpaceTemplatesPanelProps extends PluginSettingsPanelProps {
  /** 'user' für persönlichen Bereich (/me), 'space' (Default) für Space-Ebene (/spaces/:id). */
  scopeMode?: 'user' | 'space';
  /** Optionaler Direktwechsel in den Ausfüll-/Export-Modus (aus HauptAnsicht). */
  onOpenFillMode?: (tpl: TeamTemplateDto) => void;
}

export function SpaceTemplatesPanel({
  space,
  memberSpaces = [],
  isReadOnly: propReadOnly,
  lockInfo,
  user,
  locale,
  apiFetch,
  scopeMode = 'space',
  onOpenFillMode,
}: SpaceTemplatesPanelProps) {
  const istUserScope = scopeMode === 'user';
  const [ansicht, setAnsicht] = useState<'space' | 'katalog'>('space');
  const [templates, setTemplates] = useState<TeamTemplateDto[]>([]);
  const [katalogTemplates, setKatalogTemplates] = useState<KatalogTemplateDto[]>([]);
  const [backendReadOnly, setBackendReadOnly] = useState(false);

  const [laedtListe, setLaedtListe] = useState(true);
  const [laedtKatalog, setLaedtKatalog] = useState(false);
  const [katalogGeladen, setKatalogGeladen] = useState(false);

  const [fehler, setFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);

  const [suchbegriff, setSuchbegriff] = useState('');
  const [kategorieFilter, setKategorieFilter] = useState<'alle' | KatalogKategorie>('alle');

  // Formular "Neue Vorlage" (inkl. optionalem PDF-/JSON-Direktimport)
  const [neuOffen, setNeuOffen] = useState(false);
  const [neuName, setNeuName] = useState('');
  const [neuBeschreibung, setNeuBeschreibung] = useState('');
  const [neuKategorie, setNeuKategorie] = useState<KatalogKategorie>('general');
  const [neuBasis, setNeuBasis] = useState<BasisVorlageTyp>('starter');
  const [neuTargetModulesText, setNeuTargetModulesText] = useState('');
  const [neuImportTemplate, setNeuImportTemplate] = useState<Template | null>(null);
  const [neuImportHinweis, setNeuImportHinweis] = useState<string | null>(null);
  const [neuAcroForm, setNeuAcroForm] = useState(true);
  const [erstelltGerade, setErstelltGerade] = useState(false);

  // Aktiver Editor
  const [aktivesTemplate, setAktivesTemplate] = useState<TeamTemplateDto | null>(null);
  const [editorName, setEditorName] = useState('');
  const [editorBeschreibung, setEditorBeschreibung] = useState('');
  const [editorKategorie, setEditorKategorie] = useState<KatalogKategorie>('general');
  const [editorPublished, setEditorPublished] = useState(false);
  const [editorTargetModulesText, setEditorTargetModulesText] = useState('');
  const [editorDirty, setEditorDirty] = useState(false);
  const [speichertEditor, setSpeichertEditor] = useState(false);

  // Principal-Grants-Freigabe-Panel (SDK v3.0 `ctx.grants`)
  const [freigabeTemplate, setFreigabeTemplate] = useState<TeamTemplateDto | null>(null);
  const [freigabeGrants, setFreigabeGrants] = useState<ResourceGrantRecord[]>([]);
  const [laedtGrants, setLaedtGrants] = useState(false);
  const [zielPrincipalAuswahl, setZielPrincipalAuswahl] = useState('');
  const [eigenerPrincipalText, setEigenerPrincipalText] = useState('');
  const [speichertGrant, setSpeichertGrant] = useState(false);

  // Aktionen
  const [aktionId, setAktionId] = useState<string | null>(null);
  const [loeschBestaetigungId, setLoeschBestaetigungId] = useState<string | null>(null);

  const istArchiviert = !istUserScope && space?.status === 'ARCHIVED';
  const istGesperrt = !istUserScope && space?.status === 'LOCKED';
  const isReadOnly = istUserScope
    ? false
    : Boolean(propReadOnly || istArchiviert || istGesperrt || backendReadOnly);

  const kontextBereit = istUserScope ? Boolean(user?.uuid) : Boolean(space?.id);
  const kontextLabel = istUserScope ? 'Persönlicher Bereich' : (space?.name ?? 'Space');
  const aktiveLockInfo = lockInfo ?? (
    space?.lockOwnerNode
      ? { ownerNode: space.lockOwnerNode, expiresAt: space.lockExpiresAt ?? null }
      : null
  );

  const ladeTemplates = useCallback(async () => {
    if (!kontextBereit) {
      setTemplates([]);
      setLaedtListe(false);
      return;
    }
    setLaedtListe(true);
    setFehler(null);
    try {
      const daten = await ladeTeamTemplatesApi(apiFetch);
      setTemplates(daten.templates);
      setBackendReadOnly(Boolean(daten.isReadOnly));
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Vorlagen konnten nicht geladen werden.');
    } finally {
      setLaedtListe(false);
    }
  }, [apiFetch, kontextBereit]);

  const ladeKatalog = useCallback(async () => {
    if (!kontextBereit) return;
    setLaedtKatalog(true);
    setFehler(null);
    try {
      const daten = await ladeKatalogTemplatesApi(apiFetch);
      setKatalogTemplates(daten.templates);
      setKatalogGeladen(true);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Katalog konnte nicht geladen werden.');
    } finally {
      setLaedtKatalog(false);
    }
  }, [apiFetch, kontextBereit]);

  const scopeKey = istUserScope ? `user:${user?.uuid ?? ''}` : `space:${space?.id ?? ''}`;
  useEffect(() => {
    setAktivesTemplate(null);
    setFreigabeTemplate(null);
    setLoeschBestaetigungId(null);
    setNeuOffen(false);
    setHinweis(null);
    void ladeTemplates();
  }, [scopeKey, ladeTemplates]);

  useEffect(() => {
    if (ansicht === 'katalog' && !katalogGeladen && kontextBereit) {
      void ladeKatalog();
    }
  }, [ansicht, katalogGeladen, ladeKatalog, kontextBereit]);

  const oeffneEditor = useCallback((tpl: TeamTemplateDto) => {
    setAktivesTemplate(tpl);
    setEditorName(tpl.name);
    setEditorBeschreibung(tpl.description);
    setEditorKategorie(tpl.category);
    setEditorPublished(tpl.published);
    setEditorTargetModulesText(tpl.targetModules.join(', '));
    setEditorDirty(false);
    setFehler(null);
    setHinweis(null);
  }, []);

  const oeffneFreigaben = useCallback(
    async (tpl: TeamTemplateDto) => {
      setFreigabeTemplate(tpl);
      setFreigabeGrants([]);
      setLaedtGrants(true);
      setFehler(null);
      const ersteOption = memberSpaces.find((m) => m.spaceId !== tpl.spaceId);
      setZielPrincipalAuswahl(ersteOption ? `space:${ersteOption.spaceId}` : '');
      setEigenerPrincipalText('');
      try {
        const grants = await ladeTemplateGrantsApi(apiFetch, tpl.id);
        setFreigabeGrants(grants);
      } catch (err) {
        setFehler(err instanceof Error ? err.message : 'Freigaben konnten nicht geladen werden.');
      } finally {
        setLaedtGrants(false);
      }
    },
    [apiFetch, memberSpaces]
  );

  const handleGrantHinzufuegen = async (event: FormEvent) => {
    event.preventDefault();
    if (!freigabeTemplate || isReadOnly) return;
    const rawZiel = (eigenerPrincipalText.trim() || zielPrincipalAuswahl.trim()) as PrincipalRef;
    if (!rawZiel) {
      setFehler('Bitte einen Ziel-Space oder einen Principal (z. B. space:<id>) wählen.');
      return;
    }

    setSpeichertGrant(true);
    setFehler(null);
    try {
      const neu = await erstelleTemplateGrantApi(apiFetch, freigabeTemplate.id, {
        grantee: rawZiel,
        permission: 'read',
      });
      setFreigabeGrants((prev) => [
        neu,
        ...prev.filter((g) => g.granteePrincipal !== neu.granteePrincipal),
      ]);
      setEigenerPrincipalText('');
      setHinweis(`Vorlage „${freigabeTemplate.name}“ lesend für ${rawZiel} freigegeben.`);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Freigabe konnte nicht erteilt werden.');
    } finally {
      setSpeichertGrant(false);
    }
  };

  const handleGrantEntziehen = async (grantee: PrincipalRef) => {
    if (!freigabeTemplate || isReadOnly) return;
    setSpeichertGrant(true);
    setFehler(null);
    try {
      await entzieheTemplateGrantApi(apiFetch, freigabeTemplate.id, grantee);
      setFreigabeGrants((prev) => prev.filter((g) => g.granteePrincipal !== grantee));
      setHinweis(`Freigabe für ${grantee} entzogen.`);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Freigabe konnte nicht entzogen werden.');
    } finally {
      setSpeichertGrant(false);
    }
  };

  const toggleModulInText = (aktuell: string, modulId: string): string => {
    const teile = aktuell
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const existiert = teile.includes(modulId);
    const neu = existiert ? teile.filter((t) => t !== modulId) : [...teile, modulId];
    return neu.join(', ');
  };

  const handleNeuDateiImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const datei = event.target.files?.[0];
    event.target.value = '';
    if (!datei) return;
    setFehler(null);
    try {
      if (datei.name.toLowerCase().endsWith('.json') || datei.type === 'application/json') {
        const text = await datei.text();
        const parsed = parseTemplateJsonImport(text);
        setNeuImportTemplate(parsed);
        const felder = parsed.schemas.reduce((sum, s) => sum + s.length, 0);
        setNeuImportHinweis(`JSON-Import bereit: ${datei.name} (${felder} Felder).`);
      } else {
        const bytes = new Uint8Array(await datei.arrayBuffer());
        const res = await konvertierePdfZuTemplate(bytes, { acroFormUebernehmen: neuAcroForm });
        setNeuImportTemplate(res.template);
        setNeuImportHinweis(
          `PDF-Hintergrund bereit: ${datei.name} (${res.pageCount} Seite(n)` +
            (res.erkannteFelder > 0 ? `, ${res.erkannteFelder} AcroForm-Felder` : '') +
            ').'
        );
      }
      if (!neuName.trim()) {
        setNeuName(datei.name.replace(/\.(pdf|template\.json|json)$/i, '').slice(0, 120));
      }
    } catch (err) {
      setNeuImportTemplate(null);
      setNeuImportHinweis(null);
      setFehler(err instanceof Error ? err.message : 'Datei konnte nicht importiert werden.');
    }
  };

  const handleTemplateErstellen = async (event: FormEvent) => {
    event.preventDefault();
    if (isReadOnly || !kontextBereit) return;
    setErstelltGerade(true);
    setFehler(null);
    setHinweis(null);
    try {
      const name = neuName.trim();
      const targetModules = bereinigeTargetModules(neuTargetModulesText);
      const basis = neuImportTemplate
        ? { templateJson: neuImportTemplate, sampleData: [] }
        : erstelleBasisTemplate(neuBasis, name);
      const erstellt = await erstelleTeamTemplateApi(apiFetch, {
        name,
        description: neuBeschreibung.trim(),
        category: neuKategorie,
        domain: 'core',
        templateJson: basis.templateJson,
        sampleData: basis.sampleData,
        targetModules,
      });
      setTemplates((prev) => [erstellt, ...prev]);
      setNeuName('');
      setNeuBeschreibung('');
      setNeuKategorie('general');
      setNeuBasis('starter');
      setNeuTargetModulesText('');
      setNeuImportTemplate(null);
      setNeuImportHinweis(null);
      setNeuOffen(false);
      oeffneEditor(erstellt);
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Vorlage konnte nicht erstellt werden.');
    } finally {
      setErstelltGerade(false);
    }
  };

  const handleTemplateSpeichern = useCallback(
    async (templateJson: Template, sampleData: Record<string, string>[]) => {
      if (!aktivesTemplate || isReadOnly || !kontextBereit) return;
      setSpeichertEditor(true);
      setFehler(null);
      try {
        const bereinigterName = editorName.trim() || aktivesTemplate.name;
        const targetModules = bereinigeTargetModules(editorTargetModulesText);
        const aktualisiert = await aktualisiereTeamTemplateApi(apiFetch, aktivesTemplate.id, {
          name: bereinigterName,
          description: editorBeschreibung.trim(),
          category: editorKategorie,
          templateJson,
          sampleData,
          targetModules,
          ...(istUserScope ? {} : { published: editorPublished }),
        });
        setAktivesTemplate(aktualisiert);
        setEditorName(aktualisiert.name);
        setEditorBeschreibung(aktualisiert.description);
        setEditorKategorie(aktualisiert.category);
        setEditorPublished(aktualisiert.published);
        setEditorTargetModulesText(aktualisiert.targetModules.join(', '));
        setTemplates((prev) => prev.map((t) => (t.id === aktualisiert.id ? aktualisiert : t)));
      } catch (err) {
        setFehler(err instanceof Error ? err.message : 'Vorlage konnte nicht gespeichert werden.');
        throw err;
      } finally {
        setSpeichertEditor(false);
      }
    },
    [
      aktivesTemplate,
      apiFetch,
      editorBeschreibung,
      editorKategorie,
      editorName,
      editorPublished,
      editorTargetModulesText,
      isReadOnly,
      istUserScope,
      kontextBereit,
    ]
  );

  const handleServerRender = useCallback(
    async (inputs: Record<string, string>[]) => {
      if (!aktivesTemplate || !kontextBereit) {
        throw new Error('Kein aktives Template ausgewählt.');
      }
      return rendereTemplateUeberServerApi(apiFetch, aktivesTemplate.id, { inputs });
    },
    [aktivesTemplate, apiFetch, kontextBereit]
  );

  const handleFreigabeUmschalten = async (tpl: TeamTemplateDto) => {
    if (isReadOnly || istUserScope || !kontextBereit) return;
    setAktionId(tpl.id);
    setFehler(null);
    setHinweis(null);
    try {
      const neuStatus = !tpl.published;
      const aktualisiert = await aktualisiereTeamTemplateApi(apiFetch, tpl.id, {
        published: neuStatus,
      });
      setTemplates((prev) => prev.map((t) => (t.id === aktualisiert.id ? aktualisiert : t)));
      setHinweis(
        neuStatus
          ? `Vorlage „${aktualisiert.name}“ für alle Mitglieder in „${kontextLabel}“ freigegeben.`
          : `Freigabe für „${aktualisiert.name}“ zurückgezogen (nur noch für Space-Admins sichtbar).`
      );
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Freigabe-Status konnte nicht geändert werden.');
    } finally {
      setAktionId(null);
    }
  };

  const handleDuplizieren = async (quelle: TeamTemplateDto) => {
    if (isReadOnly || !kontextBereit) return;
    setAktionId(quelle.id);
    setFehler(null);
    setHinweis(null);
    try {
      const kopie = await erstelleTeamTemplateApi(apiFetch, {
        name: `${quelle.name} (Kopie)`.slice(0, 120),
        description: quelle.description,
        category: quelle.category,
        domain: quelle.domain,
        templateJson: kloneTemplate(quelle.templateJson),
        sampleData: quelle.sampleData,
        targetModules: quelle.targetModules,
      });
      setTemplates((prev) => [kopie, ...prev]);
      setHinweis(
        istUserScope
          ? `Kopie „${kopie.name}“ erstellt.`
          : `Kopie „${kopie.name}“ als Entwurf erstellt (noch nicht freigegeben).`
      );
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Vorlage konnte nicht dupliziert werden.');
    } finally {
      setAktionId(null);
    }
  };

  const handleLoeschen = async (templateId: string) => {
    if (isReadOnly || !kontextBereit) return;
    setAktionId(templateId);
    setFehler(null);
    setHinweis(null);
    try {
      await loescheTeamTemplateApi(apiFetch, templateId);
      setTemplates((prev) => prev.filter((t) => t.id !== templateId));
      setLoeschBestaetigungId(null);
      setHinweis('Vorlage gelöscht.');
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Vorlage konnte nicht gelöscht werden.');
    } finally {
      setAktionId(null);
    }
  };

  const handleKatalogImport = async (
    sourceId: string,
    catalogTemplateId: string,
    customName?: string
  ) => {
    if (isReadOnly || !kontextBereit) return;
    const key = `${sourceId}:${catalogTemplateId}`;
    setAktionId(key);
    setFehler(null);
    setHinweis(null);
    try {
      const importiert = await importiereKatalogTemplateApi(apiFetch, {
        sourceId,
        catalogTemplateId,
        ...(customName ? { name: customName } : {}),
      });
      setTemplates((prev) => [importiert, ...prev]);
      setAnsicht('space');
      oeffneEditor(importiert);
      setHinweis(
        istUserScope
          ? `Vorlage „${importiert.name}“ in deinen persönlichen Bereich importiert.`
          : `Vorlage „${importiert.name}“ als Entwurf importiert — über „Für Space freigegeben“ aktivierbar.`
      );
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Katalog-Import fehlgeschlagen.');
    } finally {
      setAktionId(null);
    }
  };

  const gefilterteTemplates = useMemo(() => {
    const q = suchbegriff.trim().toLowerCase();
    return templates.filter((t) => {
      if (kategorieFilter !== 'alle' && t.category !== kategorieFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.targetModules.some((m) => m.toLowerCase().includes(q)) ||
        KATEGORIE_LABELS[t.category].toLowerCase().includes(q)
      );
    });
  }, [templates, suchbegriff, kategorieFilter]);

  const gefilterteKatalogTemplates = useMemo(() => {
    const q = suchbegriff.trim().toLowerCase();
    return katalogTemplates.filter((t) => {
      if (kategorieFilter !== 'alle' && t.category !== kategorieFilter) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.descriptionDe.toLowerCase().includes(q) ||
        t.descriptionEn.toLowerCase().includes(q) ||
        t.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [katalogTemplates, suchbegriff, kategorieFilter]);

  const beschreibePrincipal = (principal: string): string => {
    if (principal.startsWith('space:')) {
      const sid = principal.slice('space:'.length);
      const fund = memberSpaces.find((m) => m.spaceId === sid);
      return fund ? `Space: ${fund.name} (${fund.kind})` : principal;
    }
    return principal;
  };

  if (!kontextBereit) {
    return (
      <section className="sideline-pdfme-root rounded-xl border border-sl-border bg-sl-surface p-6">
        <h1 className="text-lg font-semibold text-sl-heading">PDF-Templates</h1>
        <p className="mt-2 text-sm text-sl-muted">
          Bitte zuerst im Kontext-Wechsler einen aktiven Space oder deinen persönlichen Bereich
          auswählen.
        </p>
      </section>
    );
  }

  // =========================================================================
  // Editor-Ansicht (aktives Template im @pdfme/ui Designer / Viewer)
  // =========================================================================
  if (aktivesTemplate) {
    const editorModulesNormalisiert = editorTargetModulesText
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .join(',');
    const metaGeaendert =
      editorName.trim() !== aktivesTemplate.name ||
      editorBeschreibung.trim() !== aktivesTemplate.description ||
      editorKategorie !== aktivesTemplate.category ||
      editorModulesNormalisiert !== aktivesTemplate.targetModules.join(',') ||
      (!istUserScope && editorPublished !== aktivesTemplate.published);

    return (
      <section className="sideline-pdfme-root space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-sl-border pb-4">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setAktivesTemplate(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 text-sm font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
              Alle Vorlagen
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold text-sl-heading">
                {aktivesTemplate.name}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
                <span>{kontextLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{KATEGORIE_LABELS[aktivesTemplate.category]}</span>
                {!istUserScope && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={editorPublished ? 'text-sl-success-text' : 'text-sl-warning-text'}>
                      {editorPublished ? 'Für Space freigegeben' : 'Entwurf (nur Space-Admins)'}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Geändert {formatiereZeitpunkt(aktivesTemplate.updatedAt)}
                </span>
              </div>
            </div>
          </div>

          {(editorDirty || metaGeaendert) && !isReadOnly && (
            <span className="text-xs font-medium text-sl-warning-text whitespace-nowrap shrink-0">
              Änderungen im Designer über „Speichern“ sichern
            </span>
          )}
        </header>

        {!isReadOnly && (
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-sl-border bg-sl-surface p-4 md:grid-cols-12">
            <div className="md:col-span-4 space-y-1">
              <label htmlFor="pdfme-edit-name" className="block text-xs text-sl-muted">
                Vorlagenname
              </label>
              <input
                id="pdfme-edit-name"
                type="text"
                maxLength={120}
                value={editorName}
                onChange={(e) => setEditorName(e.target.value)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm text-sl-primary"
              />
            </div>
            <div className="md:col-span-3 space-y-1">
              <label htmlFor="pdfme-edit-cat" className="block text-xs text-sl-muted">
                Kategorie
              </label>
              <select
                id="pdfme-edit-cat"
                value={editorKategorie}
                onChange={(e) => setEditorKategorie(e.target.value as KatalogKategorie)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm text-sl-primary"
              >
                {GUELTIGE_KATALOG_KATEGORIEN.map((kat) => (
                  <option key={kat} value={kat}>
                    {KATEGORIE_LABELS[kat]}
                  </option>
                ))}
              </select>
            </div>
            <div className={istUserScope ? 'md:col-span-5 space-y-1' : 'md:col-span-3 space-y-1'}>
              <label htmlFor="pdfme-edit-desc" className="block text-xs text-sl-muted">
                Kurzbeschreibung
              </label>
              <input
                id="pdfme-edit-desc"
                type="text"
                maxLength={500}
                value={editorBeschreibung}
                onChange={(e) => setEditorBeschreibung(e.target.value)}
                placeholder={
                  istUserScope ? 'Persönliche Notiz…' : 'Verwendungszweck in diesem Space…'
                }
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-sm text-sl-primary"
              />
            </div>
            {!istUserScope && (
              <div className="md:col-span-2 flex items-end pb-1.5">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-sl-primary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={editorPublished}
                    onChange={(e) => setEditorPublished(e.target.checked)}
                    className="h-4 w-4 rounded border-sl-border accent-sl-accent"
                  />
                  Für Space freigegeben
                </label>
              </div>
            )}

            <div className="md:col-span-12 flex flex-col gap-2 border-t border-sl-border pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex-1 space-y-1">
                <label htmlFor="pdfme-edit-modules" className="block text-xs text-sl-muted">
                  Export-Zielmodule (SidelineOS pluginId, kommagetrennt — z. B. playbook, attendance)
                </label>
                <input
                  id="pdfme-edit-modules"
                  type="text"
                  value={editorTargetModulesText}
                  onChange={(e) => setEditorTargetModulesText(e.target.value)}
                  placeholder="z. B. playbook, calendar, attendance"
                  className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 font-mono text-xs text-sl-primary"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 sm:pt-5">
                {MODUL_VORSCHLAEGE.map((mod) => {
                  const aktiv = editorTargetModulesText
                    .split(',')
                    .map((s) => s.trim().toLowerCase())
                    .includes(mod);
                  return (
                    <button
                      key={mod}
                      type="button"
                      onClick={() =>
                        setEditorTargetModulesText((prev) => toggleModulInText(prev, mod))
                      }
                      className={`rounded-md border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                        aktiv
                          ? 'border-sl-accent bg-sl-elevated text-sl-heading font-medium'
                          : 'border-sl-border bg-sl-canvas text-sl-muted hover:text-sl-primary'
                      }`}
                    >
                      {aktiv ? `✓ ${mod}` : `+ ${mod}`}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {fehler && (
          <div
            role="alert"
            className="rounded-lg border border-sl-danger bg-sl-surface px-4 py-3 text-sm text-sl-danger-text"
          >
            {fehler}
          </div>
        )}

        <PdfmeDesignerView
          templateId={aktivesTemplate.id}
          templateName={editorName.trim() || aktivesTemplate.name}
          initialTemplate={aktivesTemplate.templateJson}
          sampleData={aktivesTemplate.sampleData}
          readOnly={isReadOnly}
          locale={locale}
          kontextName={kontextLabel}
          accentColor={space?.accentColor}
          authorName={user?.vollerName || user?.benutzername}
          saving={speichertEditor}
          onSave={handleTemplateSpeichern}
          onServerRender={handleServerRender}
          onDirtyChange={setEditorDirty}
        />
      </section>
    );
  }

  // =========================================================================
  // Übersichts-Ansicht (Vorlagen, Freigaben & Katalog-Browser)
  // =========================================================================
  return (
    <section className="sideline-pdfme-root space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-sl-border pb-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-sl-heading">
            {istUserScope ? 'Meine PDF-Vorlagen' : `PDF-Templates — ${kontextLabel}`}
          </h1>
          <p className="text-sm text-sl-muted">
            {istUserScope
              ? 'Persönliche PDF-Vorlagen gestalten, für Ziel-Module markieren oder ohne Kopie per Principal-Grant für Spaces freigeben.'
              : 'Space-Vorlagen gestalten, bestehende PDFs als Hintergrund importieren, Ziel-Module verknüpfen und nach Prüfung freigeben.'}
          </p>
        </div>

        {!isReadOnly && (
          <button
            type="button"
            onClick={() => {
              setAnsicht('space');
              setNeuOffen((prev) => !prev);
              setFehler(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-4 py-2 text-sm font-medium text-sl-accent-contrast hover:bg-sl-accent-hover whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Neue Vorlage
          </button>
        )}
      </header>

      {/* Read-Only-Banner für ARCHIVED (409) & LOCKED (423) */}
      {istGesperrt && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-sl-border bg-sl-surface px-4 py-3 text-xs text-sl-warning-text"
        >
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Space vorübergehend gesperrt (HTTP 423):</span>{' '}
            Änderungen sind deaktiviert, bestehende Vorlagen können weiterhin angesehen und als PDF
            exportiert werden.
            {aktiveLockInfo?.ownerNode && (
              <span className="ml-1 font-mono text-sl-muted">
                Knoten: {aktiveLockInfo.ownerNode}
                {aktiveLockInfo.expiresAt
                  ? ` · bis ${formatiereZeitpunkt(aktiveLockInfo.expiresAt)}`
                  : ''}
              </span>
            )}
          </div>
        </div>
      )}

      {istArchiviert && !istGesperrt && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-sl-border bg-sl-surface px-4 py-3 text-xs text-sl-warning-text"
        >
          <Archive className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">Archivierter Space (Nur-Lesen):</span> Änderungen an
            Vorlagen sind gesperrt; bestehende PDF-Vorlagen bleiben zum Ansehen und Exportieren
            verfügbar.
          </div>
        </div>
      )}

      {/* Segmented View Switcher + Filterleiste */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-surface p-1">
          <button
            type="button"
            onClick={() => setAnsicht('space')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              ansicht === 'space'
                ? 'bg-sl-elevated text-sl-heading'
                : 'text-sl-muted hover:text-sl-primary'
            }`}
          >
            {istUserScope ? 'Eigene Vorlagen' : 'Space-Vorlagen'} ({templates.length})
          </button>
          <button
            type="button"
            onClick={() => setAnsicht('katalog')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              ansicht === 'katalog'
                ? 'bg-sl-elevated text-sl-heading'
                : 'text-sl-muted hover:text-sl-primary'
            }`}
          >
            Katalog-Vorlagen{katalogGeladen ? ` (${katalogTemplates.length})` : ''}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sl-muted" />
            <input
              type="search"
              value={suchbegriff}
              onChange={(e) => setSuchbegriff(e.target.value)}
              placeholder="Suchen…"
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

          {ansicht === 'katalog' && (
            <button
              type="button"
              disabled={laedtKatalog}
              onClick={() => void ladeKatalog()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${laedtKatalog ? 'animate-spin' : ''}`} />
              Aktualisieren
            </button>
          )}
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

      {/* Principal-Grants-Freigabe-Panel (Inline, ohne Modal-Wildwuchs) */}
      {freigabeTemplate && (
        <div className="rounded-xl border border-sl-border bg-sl-surface p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-sl-heading">
                Vorlage ohne Kopie teilen — „{freigabeTemplate.name}“
              </h2>
              <p className="text-xs text-sl-muted">
                Per Principal-Grant (SDK v3.0) können andere Spaces oder Personen diese Vorlage
                lesend ausfüllen und exportieren; das Original bleibt in deiner Hand.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFreigabeTemplate(null)}
              className="rounded-md p-1 text-sl-muted hover:bg-sl-elevated hover:text-sl-primary"
              aria-label="Freigaben schließen"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {!isReadOnly && (
            <form
              onSubmit={(e) => void handleGrantHinzufuegen(e)}
              className="grid grid-cols-1 gap-3 md:grid-cols-12"
            >
              <div className="md:col-span-5 space-y-1">
                <label htmlFor="pdfme-grant-space" className="block text-xs text-sl-muted">
                  Ziel-Space auswählen
                </label>
                <select
                  id="pdfme-grant-space"
                  value={zielPrincipalAuswahl}
                  onChange={(e) => setZielPrincipalAuswahl(e.target.value)}
                  className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 text-xs text-sl-primary"
                >
                  <option value="">— Space wählen —</option>
                  {memberSpaces
                    .filter((m) => m.spaceId !== freigabeTemplate.spaceId)
                    .map((m) => (
                      <option key={m.spaceId} value={`space:${m.spaceId}`}>
                        {m.name} ({m.kind}, Tiefe {m.depth})
                      </option>
                    ))}
                </select>
              </div>
              <div className="md:col-span-5 space-y-1">
                <label htmlFor="pdfme-grant-custom" className="block text-xs text-sl-muted">
                  Oder Principal direkt (user:&lt;uuid&gt; / space-role:&lt;id&gt;:STAFF)
                </label>
                <input
                  id="pdfme-grant-custom"
                  type="text"
                  value={eigenerPrincipalText}
                  onChange={(e) => setEigenerPrincipalText(e.target.value)}
                  placeholder="Optional: space-role:spc-team:STAFF"
                  className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 font-mono text-xs text-sl-primary"
                />
              </div>
              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={speichertGrant}
                  className="w-full rounded-lg bg-sl-accent px-3 py-2 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap"
                >
                  {speichertGrant ? 'Teilt…' : 'Freigeben'}
                </button>
              </div>
            </form>
          )}

          <div className="border-t border-sl-border pt-3">
            {laedtGrants ? (
              <p className="text-xs text-sl-muted">Aktive Freigaben werden geladen…</p>
            ) : freigabeGrants.length === 0 ? (
              <p className="text-xs text-sl-muted">
                Aktuell gibt es noch keine externen Freigaben für diese Vorlage.
              </p>
            ) : (
              <div className="divide-y divide-sl-border">
                {freigabeGrants.map((grant) => (
                  <div
                    key={grant.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-medium text-sl-primary">
                        {beschreibePrincipal(grant.granteePrincipal)}
                      </div>
                      <div className="font-mono text-sl-muted">
                        {grant.granteePrincipal} · Recht: {grant.permission}
                      </div>
                    </div>
                    {!isReadOnly && (
                      <button
                        type="button"
                        disabled={speichertGrant}
                        onClick={() => void handleGrantEntziehen(grant.granteePrincipal)}
                        className="rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1 text-xs font-medium text-sl-danger-text hover:bg-sl-elevated disabled:opacity-50"
                      >
                        Entziehen
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Formular "Neue Vorlage" inkl. optionalem PDF-/JSON-Import */}
      {neuOffen && !isReadOnly && ansicht === 'space' && (
        <form
          onSubmit={(e) => void handleTemplateErstellen(e)}
          className="rounded-xl border border-sl-border bg-sl-surface p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-sl-heading">
              {istUserScope ? 'Neue persönliche Vorlage anlegen' : 'Neue Space-Vorlage anlegen'}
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
            <div className="md:col-span-5 space-y-1.5">
              <label htmlFor="pdfme-new-name" className="block text-xs font-medium text-sl-muted">
                Name der Vorlage
              </label>
              <input
                id="pdfme-new-name"
                type="text"
                required
                maxLength={120}
                placeholder="z. B. Spieltags-Kader Seniors"
                value={neuName}
                onChange={(e) => setNeuName(e.target.value)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 text-sm text-sl-primary"
              />
            </div>

            <div className="md:col-span-3 space-y-1.5">
              <label htmlFor="pdfme-new-cat" className="block text-xs font-medium text-sl-muted">
                Kategorie
              </label>
              <select
                id="pdfme-new-cat"
                value={neuKategorie}
                onChange={(e) => setNeuKategorie(e.target.value as KatalogKategorie)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 text-sm text-sl-primary"
              >
                {GUELTIGE_KATALOG_KATEGORIEN.map((kat) => (
                  <option key={kat} value={kat}>
                    {KATEGORIE_LABELS[kat]}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4 space-y-1.5">
              <label htmlFor="pdfme-new-base" className="block text-xs font-medium text-sl-muted">
                Start-Layout
              </label>
              <select
                id="pdfme-new-base"
                disabled={Boolean(neuImportTemplate)}
                value={neuBasis}
                onChange={(e) => setNeuBasis(e.target.value as BasisVorlageTyp)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 text-sm text-sl-primary disabled:opacity-50"
              >
                <option value="starter">A4 Hochformat — SidelineOS Starter-Layout</option>
                <option value="a4-hoch">A4 Hochformat — Leer (210 × 297 mm)</option>
                <option value="a4-quer">A4 Querformat — Leer (297 × 210 mm)</option>
                <option value="a5-hoch">A5 Hochformat — Leer (148 × 210 mm)</option>
              </select>
            </div>

            <div className="md:col-span-6 space-y-1.5">
              <label htmlFor="pdfme-new-desc" className="block text-xs font-medium text-sl-muted">
                Beschreibung (optional)
              </label>
              <input
                id="pdfme-new-desc"
                type="text"
                maxLength={500}
                placeholder="Wofür wird diese Vorlage genutzt?"
                value={neuBeschreibung}
                onChange={(e) => setNeuBeschreibung(e.target.value)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 text-sm text-sl-primary"
              />
            </div>

            <div className="md:col-span-6 space-y-1.5">
              <label htmlFor="pdfme-new-modules" className="block text-xs font-medium text-sl-muted">
                Export-Zielmodule (optional, SidelineOS pluginId)
              </label>
              <input
                id="pdfme-new-modules"
                type="text"
                placeholder="z. B. playbook, attendance, calendar"
                value={neuTargetModulesText}
                onChange={(e) => setNeuTargetModulesText(e.target.value)}
                className="w-full rounded-lg border border-sl-border bg-sl-canvas px-3 py-2 font-mono text-xs text-sl-primary"
              />
            </div>

            {/* Optionaler Direkt-Import aus bestehendem PDF (basePdf/AcroForm) oder JSON */}
            <div className="md:col-span-12 rounded-lg border border-sl-border bg-sl-canvas/60 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-sl-border bg-sl-surface px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated">
                    <FileUp className="h-3.5 w-3.5" />
                    PDF oder Template-JSON importieren
                    <input
                      type="file"
                      accept="application/pdf,.pdf,application/json,.json"
                      onChange={(e) => void handleNeuDateiImport(e)}
                      className="hidden"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs text-sl-muted cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={neuAcroForm}
                      onChange={(e) => setNeuAcroForm(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-sl-border accent-sl-accent"
                    />
                    AcroForm-Felder aus PDF übernehmen
                  </label>
                </div>
                {neuImportTemplate && (
                  <button
                    type="button"
                    onClick={() => {
                      setNeuImportTemplate(null);
                      setNeuImportHinweis(null);
                    }}
                    className="text-xs text-sl-danger-text hover:underline"
                  >
                    Import verwerfen
                  </button>
                )}
              </div>
              {neuImportHinweis && (
                <p className="text-xs text-sl-success-text">{neuImportHinweis}</p>
              )}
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
              disabled={erstelltGerade}
              className="rounded-lg bg-sl-accent px-4 py-1.5 text-sm font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {erstelltGerade ? 'Erstellt…' : 'Erstellen & im Designer öffnen'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: Eigene/Space-Vorlagenliste */}
      {ansicht === 'space' ? (
        <div className="rounded-xl border border-sl-border bg-sl-surface overflow-hidden">
          {laedtListe ? (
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
          ) : gefilterteTemplates.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-3">
              <p className="text-sm font-medium text-sl-heading">
                {templates.length === 0
                  ? istUserScope
                    ? 'Noch keine persönlichen PDF-Vorlagen'
                    : `Noch keine PDF-Vorlagen für ${kontextLabel}`
                  : 'Keine Vorlagen entsprechen dem aktuellen Filter'}
              </p>
              <p className="mx-auto max-w-md text-xs text-sl-muted">
                {templates.length === 0
                  ? istUserScope
                    ? 'Lege eine eigene Vorlage an, importiere ein bestehendes PDF als Hintergrund oder übernimm eine Katalog-Vorlage.'
                    : 'Lege eine neue Vorlage an oder übernimm eine Grundstamm-Vorlage aus dem Katalog. Neue Space-Vorlagen starten als Entwurf bis zur Freigabe.'
                  : 'Filter oder Suchbegriff anpassen, um alle Vorlagen zu sehen.'}
              </p>
              {templates.length === 0 && !isReadOnly && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setNeuOffen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3.5 py-2 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Erste Vorlage erstellen
                  </button>
                  <button
                    type="button"
                    onClick={() => setAnsicht('katalog')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3.5 py-2 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                  >
                    <DownloadCloud className="h-3.5 w-3.5" />
                    Aus Katalog importieren
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="divide-y divide-sl-border">
              {gefilterteTemplates.map((tpl) => {
                const feldZahl = tpl.templateJson.schemas.reduce((sum, s) => sum + s.length, 0);
                const beschaeftigt =
                  aktionId === tpl.id ||
                  aktionId === `${tpl.catalogSourceId}:${tpl.catalogTemplateId}`;

                return (
                  <div
                    key={tpl.id}
                    className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between hover:bg-sl-elevated/30 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <button
                        type="button"
                        onClick={() => oeffneEditor(tpl)}
                        className="text-left font-medium text-sl-heading hover:text-sl-accent transition-colors"
                      >
                        {tpl.name}
                      </button>

                      {tpl.description && (
                        <p className="text-xs text-sl-muted">{tpl.description}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
                        <span>{KATEGORIE_LABELS[tpl.category]}</span>
                        {!istUserScope && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                tpl.published
                                  ? 'font-medium text-sl-success-text'
                                  : 'font-medium text-sl-warning-text'
                              }
                            >
                              {tpl.published ? 'Freigegeben' : 'Entwurf (nur Space-Admins)'}
                            </span>
                          </>
                        )}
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
                          Geändert {formatiereZeitpunkt(tpl.updatedAt)}
                        </span>
                        {tpl.catalogTemplateId && tpl.catalogVersion && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">Katalog v{tpl.catalogVersion}</span>
                          </>
                        )}
                      </div>

                      {tpl.updateVerfuegbar && tpl.catalogLatestVersion && (
                        <div className="flex flex-wrap items-center gap-3 pt-0.5 text-xs text-sl-warning-text">
                          <span>
                            Neue Katalog-Version v{tpl.catalogLatestVersion} verfügbar (lokale
                            Änderungen bleiben erhalten)
                          </span>
                          {!isReadOnly && tpl.catalogSourceId && tpl.catalogTemplateId && (
                            <button
                              type="button"
                              disabled={beschaeftigt}
                              onClick={() =>
                                void handleKatalogImport(
                                  tpl.catalogSourceId!,
                                  tpl.catalogTemplateId!,
                                  `${tpl.name} (v${tpl.catalogLatestVersion})`
                                )
                              }
                              className="font-medium underline underline-offset-2 hover:opacity-80 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              Als neue Kopie importieren
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {onOpenFillMode && (
                        <button
                          type="button"
                          onClick={() => onOpenFillMode(tpl)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          Ausfüllen
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => oeffneEditor(tpl)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3 py-1.5 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover whitespace-nowrap shrink-0"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        {isReadOnly ? 'Ansehen' : 'Bearbeiten'}
                      </button>

                      <button
                        type="button"
                        onClick={() => void oeffneFreigaben(tpl)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated whitespace-nowrap shrink-0"
                        title="Vorlage per Principal-Grant für andere Spaces oder Nutzer teilen"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        Teilen
                      </button>

                      {!isReadOnly && !istUserScope && (
                        <button
                          type="button"
                          disabled={beschaeftigt}
                          onClick={() => void handleFreigabeUmschalten(tpl)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {tpl.published ? (
                            <>
                              <EyeOff className="h-3.5 w-3.5" />
                              Zurückziehen
                            </>
                          ) : (
                            <>
                              <Globe className="h-3.5 w-3.5" />
                              Freigeben
                            </>
                          )}
                        </button>
                      )}

                      {!isReadOnly && (
                        <>
                          <button
                            type="button"
                            disabled={beschaeftigt}
                            onClick={() => void handleDuplizieren(tpl)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-sl-border bg-sl-canvas px-3 py-1.5 text-xs font-medium text-sl-primary hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Duplizieren
                          </button>

                          {loeschBestaetigungId === tpl.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={beschaeftigt}
                                onClick={() => void handleLoeschen(tpl.id)}
                                className="rounded-lg bg-sl-danger px-2.5 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                              >
                                Endgültig löschen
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
                              onClick={() => setLoeschBestaetigungId(tpl.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-sl-border bg-sl-canvas px-2.5 py-1.5 text-xs font-medium text-sl-danger-text hover:bg-sl-elevated disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Löschen
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* TAB 2: Katalog-Browser (Copy-on-Import) */
        <div className="rounded-xl border border-sl-border bg-sl-surface overflow-hidden">
          {laedtKatalog ? (
            <div className="divide-y divide-sl-border">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="flex items-center justify-between px-5 py-4">
                  <div className="space-y-2 w-2/3">
                    <div className="h-4 w-56 rounded bg-sl-elevated" />
                    <div className="h-3 w-80 max-w-full rounded bg-sl-elevated" />
                  </div>
                  <div className="h-8 w-36 rounded bg-sl-elevated" />
                </div>
              ))}
            </div>
          ) : gefilterteKatalogTemplates.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-2">
              <p className="text-sm font-medium text-sl-heading">
                {katalogTemplates.length === 0
                  ? 'Keine Katalog-Vorlagen verfügbar'
                  : 'Keine Katalog-Vorlagen entsprechen dem Filter'}
              </p>
              <p className="mx-auto max-w-md text-xs text-sl-muted">
                {katalogTemplates.length === 0
                  ? 'Ein Systemadministrator kann unter System-Administration → PDF-Katalog Quellen synchronisieren.'
                  : 'Suchbegriff oder Kategorie-Filter zurücksetzen.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-sl-border">
              {gefilterteKatalogTemplates.map((katTpl) => {
                const key = `${katTpl.sourceId}:${katTpl.id}`;
                const bereitsImportiert = templates.some(
                  (t) =>
                    t.catalogSourceId === katTpl.sourceId && t.catalogTemplateId === katTpl.id
                );
                const beschaeftigt = aktionId === key;

                return (
                  <div
                    key={key}
                    className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between hover:bg-sl-elevated/30 transition-colors"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="font-medium text-sl-heading">{katTpl.name}</span>
                        <span className="font-mono text-xs text-sl-muted">v{katTpl.version}</span>
                        {bereitsImportiert && (
                          <span className="text-xs text-sl-success-text">
                            · Bereits als Kopie vorhanden
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-sl-muted">
                        {locale === 'en' ? katTpl.descriptionEn : katTpl.descriptionDe}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-sl-muted">
                        <span>{KATEGORIE_LABELS[katTpl.category]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{katTpl.sourceLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {katTpl.placeholders.length} Platzhalter
                        </span>
                        {katTpl.targetModules && katTpl.targetModules.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-sl-primary">
                              Export-Module: {katTpl.targetModules.join(', ')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0">
                      <button
                        type="button"
                        disabled={isReadOnly || beschaeftigt}
                        onClick={() => void handleKatalogImport(katTpl.sourceId, katTpl.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sl-accent px-3.5 py-2 text-xs font-medium text-sl-accent-contrast hover:bg-sl-accent-hover disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <DownloadCloud className="h-3.5 w-3.5" />
                        {beschaeftigt
                          ? 'Importiert…'
                          : bereitsImportiert
                            ? 'Erneut als Kopie importieren'
                            : istUserScope
                              ? 'Persönlich importieren'
                              : 'Für Space importieren'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default SpaceTemplatesPanel;
