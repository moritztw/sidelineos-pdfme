import type { Template } from '@pdfme/common';

export const KATALOG_SCHEMA_VERSION = 1 as const;
export const PDFME_ZIEL_VERSION = '6.2.8' as const;
export const MAX_KATALOG_BYTES = 1024 * 1024; // 1 MiB für catalog.json
export const MAX_TEMPLATE_BYTES = 5 * 1024 * 1024; // 5 MiB pro template.json

export const GUELTIGE_KATALOG_KATEGORIEN = [
  'roster',
  'gameday',
  'playbook',
  'attendance',
  'general',
] as const;

export type KatalogKategorie = (typeof GUELTIGE_KATALOG_KATEGORIEN)[number];

export interface KatalogTemplateEintrag {
  id: string;
  name: string;
  version: string;
  descriptionDe: string;
  descriptionEn: string;
  category: KatalogKategorie;
  domain: string;
  author: string;
  pdfmeVersion: string;
  minPluginVersion: string;
  templatePath: string;
  sampleDataPath?: string;
  sha256: string;
  placeholders: string[];
  targetModules?: string[];
}

export interface KatalogDokument {
  schemaVersion: typeof KATALOG_SCHEMA_VERSION;
  generatedAt?: string;
  templates: KatalogTemplateEintrag[];
}

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;
export const MODUL_ID_REGEX = /^[a-z0-9][a-z0-9-]{0,47}[a-z0-9]$|^[a-z0-9]$/;
export const MAX_TARGET_MODULES = 20;
const SEMVER_REGEX = /^\d+\.\d+\.\d+$/;
const SHA256_REGEX = /^[a-f0-9]{64}$/;
const REL_PFAD_REGEX = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/;

export function istGueltigeModulId(wert: unknown): wert is string {
  return typeof wert === 'string' && MODUL_ID_REGEX.test(wert.trim());
}

/**
 * Validiert und dedupliziert eine Liste von Ziel-Modul-IDs (SidelineOS pluginId-Slugs).
 */
export function bereinigeTargetModules(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  const liste = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : null;
  if (!liste) {
    throw new Error('targetModules muss ein Array von gültigen SidelineOS-Modul-IDs sein.');
  }
  const ergebnis: string[] = [];
  const gesehen = new Set<string>();
  for (const eintrag of liste) {
    if (typeof eintrag !== 'string') {
      throw new Error('Jede Modul-ID in targetModules muss ein String sein.');
    }
    const bereinigt = eintrag.trim().toLowerCase();
    if (!bereinigt) continue;
    if (!MODUL_ID_REGEX.test(bereinigt)) {
      throw new Error(
        `Ungültige Modul-ID "${bereinigt}" (erlaubt: Kleinbuchstaben, Ziffern und Bindestriche, 1–49 Zeichen).`
      );
    }
    if (!gesehen.has(bereinigt)) {
      gesehen.add(bereinigt);
      ergebnis.push(bereinigt);
    }
  }
  if (ergebnis.length > MAX_TARGET_MODULES) {
    throw new Error(`Maximal ${MAX_TARGET_MODULES} Ziel-Module pro Template zulässig.`);
  }
  return ergebnis;
}

export function istSichererRelativerPfad(pfad: unknown): pfad is string {
  if (typeof pfad !== 'string') return false;
  const bereinigt = pfad.trim();
  if (!bereinigt || bereinigt.startsWith('/') || bereinigt.includes('\\')) return false;
  if (bereinigt.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  return REL_PFAD_REGEX.test(bereinigt);
}

/**
 * Validiert eine catalog.json-Struktur aus sidelineos-pdfme-catalog strikt.
 */
export function validiereKatalogDokument(raw: unknown): KatalogDokument {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Katalog-Dokument muss ein JSON-Objekt sein.');
  }

  const dok = raw as Record<string, unknown>;
  if (dok.schemaVersion !== KATALOG_SCHEMA_VERSION) {
    throw new Error(
      `Nicht unterstützte Katalog-schemaVersion "${String(dok.schemaVersion)}" (erwartet: ${KATALOG_SCHEMA_VERSION}).`
    );
  }

  if (dok.generatedAt !== undefined && typeof dok.generatedAt !== 'string') {
    throw new Error('Feld "generatedAt" muss ein ISO-String sein.');
  }

  if (!Array.isArray(dok.templates)) {
    throw new Error('Katalog-Dokument benötigt ein "templates"-Array.');
  }

  const geseheneIds = new Set<string>();
  const kategorien = new Set<string>(GUELTIGE_KATALOG_KATEGORIEN);
  const templates: KatalogTemplateEintrag[] = [];

  for (let i = 0; i < dok.templates.length; i += 1) {
    const eintragRaw = dok.templates[i];
    if (!eintragRaw || typeof eintragRaw !== 'object' || Array.isArray(eintragRaw)) {
      throw new Error(`Katalog-Eintrag #${i} ist kein gültiges Objekt.`);
    }
    const e = eintragRaw as Record<string, unknown>;

    if (typeof e.id !== 'string' || !SLUG_REGEX.test(e.id)) {
      throw new Error(`Ungültige Template-ID im Katalog: "${String(e.id)}".`);
    }
    if (geseheneIds.has(e.id)) {
      throw new Error(`Doppelte Template-ID im Katalog: "${e.id}".`);
    }
    geseheneIds.add(e.id);

    if (typeof e.name !== 'string' || !e.name.trim()) {
      throw new Error(`Template "${e.id}" benötigt einen Namen.`);
    }
    if (typeof e.version !== 'string' || !SEMVER_REGEX.test(e.version)) {
      throw new Error(`Template "${e.id}" hat eine ungültige SemVer-Version: "${String(e.version)}".`);
    }
    if (typeof e.descriptionDe !== 'string' || !e.descriptionDe.trim()) {
      throw new Error(`Template "${e.id}" benötigt "descriptionDe".`);
    }
    if (typeof e.descriptionEn !== 'string' || !e.descriptionEn.trim()) {
      throw new Error(`Template "${e.id}" benötigt "descriptionEn".`);
    }
    if (typeof e.category !== 'string' || !kategorien.has(e.category)) {
      throw new Error(`Template "${e.id}" hat eine ungültige Kategorie: "${String(e.category)}".`);
    }
    if (typeof e.domain !== 'string' || !/^[a-z0-9-]+$/.test(e.domain)) {
      throw new Error(`Template "${e.id}" hat eine ungültige Domain: "${String(e.domain)}".`);
    }
    if (typeof e.author !== 'string' || !e.author.trim()) {
      throw new Error(`Template "${e.id}" benötigt "author".`);
    }
    if (typeof e.pdfmeVersion !== 'string' || !SEMVER_REGEX.test(e.pdfmeVersion)) {
      throw new Error(`Template "${e.id}" hat eine ungültige pdfmeVersion.`);
    }
    if (typeof e.minPluginVersion !== 'string' || !SEMVER_REGEX.test(e.minPluginVersion)) {
      throw new Error(`Template "${e.id}" hat eine ungültige minPluginVersion.`);
    }
    if (!istSichererRelativerPfad(e.templatePath) || !e.templatePath.endsWith('.json')) {
      throw new Error(`Template "${e.id}" hat einen unsicheren templatePath: "${String(e.templatePath)}".`);
    }
    if (
      e.sampleDataPath !== undefined &&
      (!istSichererRelativerPfad(e.sampleDataPath) || !e.sampleDataPath.endsWith('.json'))
    ) {
      throw new Error(
        `Template "${e.id}" hat einen unsicheren sampleDataPath: "${String(e.sampleDataPath)}".`
      );
    }
    if (typeof e.sha256 !== 'string' || !SHA256_REGEX.test(e.sha256)) {
      throw new Error(`Template "${e.id}" benötigt einen 64-stelligen lowercase SHA-256-Hash.`);
    }
    if (
      !Array.isArray(e.placeholders) ||
      e.placeholders.some((p) => typeof p !== 'string' || !p.trim())
    ) {
      throw new Error(`Template "${e.id}" benötigt ein gültiges "placeholders"-Array.`);
    }

    let targetModules: string[] | undefined;
    if (e.targetModules !== undefined) {
      try {
        targetModules = bereinigeTargetModules(e.targetModules);
      } catch (err) {
        throw new Error(
          `Template "${e.id}": ${err instanceof Error ? err.message : 'Ungültige targetModules.'}`
        );
      }
    }

    templates.push({
      id: e.id,
      name: e.name.trim(),
      version: e.version,
      descriptionDe: e.descriptionDe.trim(),
      descriptionEn: e.descriptionEn.trim(),
      category: e.category as KatalogKategorie,
      domain: e.domain,
      author: e.author.trim(),
      pdfmeVersion: e.pdfmeVersion,
      minPluginVersion: e.minPluginVersion,
      templatePath: e.templatePath,
      ...(e.sampleDataPath ? { sampleDataPath: e.sampleDataPath } : {}),
      sha256: e.sha256,
      placeholders: e.placeholders as string[],
      ...(targetModules && targetModules.length > 0 ? { targetModules } : {}),
    });
  }

  return {
    schemaVersion: KATALOG_SCHEMA_VERSION,
    ...(dok.generatedAt ? { generatedAt: dok.generatedAt } : {}),
    templates,
  };
}

/**
 * Validiert ein geladenes pdfme-Template-JSON (BlankPdf oder Data-URI-PDF + valide Schemas).
 */
export function validierePdfmeTemplateJson(raw: unknown): Template {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('pdfme-Template muss ein JSON-Objekt sein.');
  }
  const t = raw as Record<string, unknown>;

  // basePdf prüfen: entweder BlankPdf-Objekt oder data:application/pdf;base64,...
  const basePdf = t.basePdf;
  if (typeof basePdf === 'string') {
    if (!basePdf.startsWith('data:application/pdf;base64,')) {
      throw new Error('String-basePdf muss mit "data:application/pdf;base64," beginnen.');
    }
  } else if (basePdf && typeof basePdf === 'object' && !Array.isArray(basePdf)) {
    const bp = basePdf as Record<string, unknown>;
    if (
      typeof bp.width !== 'number' ||
      bp.width <= 0 ||
      typeof bp.height !== 'number' ||
      bp.height <= 0 ||
      !Array.isArray(bp.padding) ||
      bp.padding.length !== 4 ||
      bp.padding.some((n) => typeof n !== 'number' || n < 0)
    ) {
      throw new Error('BlankPdf benötigt positive width/height und padding [top, right, bottom, left].');
    }
  } else {
    throw new Error('pdfme-Template benötigt ein gültiges "basePdf".');
  }

  if (!Array.isArray(t.schemas) || t.schemas.length === 0) {
    throw new Error('pdfme-Template benötigt mindestens eine Seite im "schemas"-Array.');
  }

  for (let seiteIdx = 0; seiteIdx < t.schemas.length; seiteIdx += 1) {
    const seite = t.schemas[seiteIdx];
    if (!Array.isArray(seite)) {
      throw new Error(`Template-Seite #${seiteIdx} in "schemas" muss ein Array sein.`);
    }
    for (let feldIdx = 0; feldIdx < seite.length; feldIdx += 1) {
      const feld = seite[feldIdx] as Record<string, unknown> | null;
      if (!feld || typeof feld !== 'object' || Array.isArray(feld)) {
        throw new Error(`Schema-Feld [${seiteIdx}][${feldIdx}] ist kein Objekt.`);
      }
      if (typeof feld.name !== 'string' || !feld.name.trim()) {
        throw new Error(`Schema-Feld [${seiteIdx}][${feldIdx}] benötigt "name".`);
      }
      if (typeof feld.type !== 'string' || !feld.type.trim()) {
        throw new Error(`Schema-Feld "${feld.name}" benötigt "type".`);
      }
      const pos = feld.position as Record<string, unknown> | undefined;
      if (
        !pos ||
        typeof pos.x !== 'number' ||
        typeof pos.y !== 'number' ||
        typeof feld.width !== 'number' ||
        feld.width <= 0 ||
        typeof feld.height !== 'number' ||
        feld.height <= 0
      ) {
        throw new Error(`Schema-Feld "${feld.name}" benötigt gültige position (x/y) sowie width/height.`);
      }
    }
  }

  return raw as Template;
}

/**
 * Löst einen relativen Katalog-Pfad gegen die HTTPS-URL der catalog.json auf
 * und verhindert Pfad-Ausbruch über andere Hosts oder Traversal.
 */
export function loeseKatalogAssetUrlAuf(catalogUrl: string, relPfad: string): string {
  if (!istSichererRelativerPfad(relPfad)) {
    throw new Error(`Unsicherer relativer Katalog-Pfad: "${relPfad}".`);
  }
  const basis = new URL(catalogUrl);
  if (basis.protocol !== 'https:') {
    throw new Error('Katalog-URLs müssen das https://-Protokoll verwenden.');
  }
  const aufgeloest = new URL(relPfad, basis);
  if (aufgeloest.origin !== basis.origin) {
    throw new Error('Katalog-Asset darf den Ursprungs-Host der Katalog-URL nicht verlassen.');
  }
  return aufgeloest.toString();
}
