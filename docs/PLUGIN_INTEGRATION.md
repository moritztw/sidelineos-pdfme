# Integration anderer SidelineOS-Plugins mit `pdfme` (v0.4.0)

Andere SidelineOS-Plugins (z. B. `playbook`, `attendance`, `roster`) können ohne Core-Änderungen direkt an `pdfme` anknüpfen:
- Templates, die im Designer oder Katalog mit der **SidelineOS-`pluginId`** des Zielmoduls markiert sind (`targetModules: ["playbook"]`), erscheinen dort automatisch im Export-Menü — **ebenenübergreifend** aus allen für den Nutzer zugänglichen Bereichen (`Persönlich` + `Verein` + `Team`).
- Das fremde Plugin übergibt seine erzeugten Daten als JSON-Array (`inputs`) und wählt zwischen:
  - **Option A (Direkt-PDF):** Server rendert das PDF sofort (`POST .../export/templates/:id/render`).
  - **Option C (Vorgefüllt nachbearbeiten):** Server legt eine kurzlebige, nutzergebundene Übergabe an (`POST .../export/handoffs`) und das fremde Modul öffnet `pdfme` mit `?handoff=<handoffId>` direkt im geschützten Ausfüll-Modus (`PdfmeFormView`).

---

## 1. Basis-URL je nach aktivem Scope

Das aufrufende Plugin nutzt im Browser die aktive SidelineOS-Session (`credentials: 'include'`) gegen das zur aktuellen Ebene passende Gateway-Präfix:

| Aktiver Scope im aufrufenden Plugin | Basis-URL für `pdfme` | Aggregierte Ebenen im Export |
| --- | --- | --- |
| Persönlicher Bereich (`user`) | `/api/v2/plugins/pdfme/me` | `user` (eigene) |
| Vereins-Bereich (`club`) | `/api/v2/plugins/pdfme/clubs/<clubId>` | `user` + `club` (freigegeben) |
| Team-Bereich (`team`) | `/api/v2/plugins/pdfme/teams/<teamId>` | `user` + `club` (freigegeben) + `team` (freigegeben) |

> **Hinweis zu archivierten Teams:** Falls SidelineOS-Core `POST`-Aufrufe auf archivierten Teams im Gateway mit `409` blockiert, bleibt `GET .../export/templates` weiter nutzbar; für `POST`-Aufrufe auf persönliche Vorlagen kann im Archiv-Fallback `/api/v2/plugins/pdfme/me/export/...` aufgerufen werden.

---

## 2. Endpunkte im Detail

### A) Verfügbare Export-Vorlagen abrufen
`GET <BASIS_URL>/export/templates?module=<eigenePluginId>`

**Beispiel-Antwort (`200 OK`):**
```json
{
  "module": "playbook",
  "includedScopes": ["user", "club", "team"],
  "templates": [
    {
      "id": "tpl-abc123",
      "scopeType": "club",
      "name": "Lions Vereins-Playbook (Offiziell)",
      "description": "Vereinsweit freigegebene Vorlage",
      "category": "playbook",
      "domain": "playbook",
      "targetModules": ["playbook"],
      "fields": [
        { "name": "playName", "type": "text", "pageIndex": 0, "readOnly": false },
        { "name": "formationTag", "type": "text", "pageIndex": 0, "readOnly": false },
        { "name": "diagramImage", "type": "image", "pageIndex": 0, "readOnly": false },
        { "name": "coachingPoints", "type": "text", "pageIndex": 0, "readOnly": false }
      ],
      "pageCount": 1,
      "updatedAt": "2026-12-10T10:00:00.000Z"
    }
  ]
}
```
- Nicht freigegebene Vereins-/Team-Entwürfe (`published = false`) erscheinen niemals in der Export-Liste.
- Wenn `pdfme` nicht installiert oder nicht aktiviert ist, liefert der Core `404` / `403` — das aufrufende Plugin blendet den PDFme-Export dann einfach sauber aus.

### B) Option A — Direktes PDF-Rendering
`POST <BASIS_URL>/export/templates/<templateId>/render`

**Request-Body:**
```json
{
  "fileName": "lions-playbook-offense",
  "inputs": [
    {
      "playName": "Trips Right — Mesh",
      "formationTag": "11 Personnel · Shotgun",
      "diagramImage": "data:image/png;base64,iVBORw0KGgo...",
      "coachingPoints": "QB liest zuerst Corner gegen Cover 2."
    },
    {
      "playName": "Twins Left — Inside Zone",
      "formationTag": "11 Personnel · Pistol",
      "coachingPoints": "Bei Crashendem DE hält der QB."
    }
  ]
}
```

**Response (`200 OK`):**
```json
{
  "templateId": "tpl-abc123",
  "templateName": "Lions Vereins-Playbook (Offiziell)",
  "scopeType": "club",
  "mimeType": "application/pdf",
  "fileName": "lions-playbook-offense.pdf",
  "byteLength": 42810,
  "pageCount": 2,
  "pdfBase64": "JVBERi0xLjcK...",
  "generatedAt": "2026-12-10T10:05:00.000Z"
}
```

### C) Option C — Vorgefüllt in `pdfme` nachbearbeiten (Handoff)
`POST <BASIS_URL>/export/handoffs`

**Request-Body:**
```json
{
  "templateId": "tpl-abc123",
  "sourceModule": "playbook",
  "fileName": "lions-playbook-offense",
  "inputs": [
    { "playName": "Trips Right — Mesh", "formationTag": "11 Personnel" }
  ]
}
```

**Response (`201 Created`):**
```json
{
  "handoffId": "hof-550e8400-e29b-41d4-a716-446655440000",
  "templateId": "tpl-abc123",
  "templateName": "Lions Vereins-Playbook (Offiziell)",
  "scopeType": "club",
  "sourceModule": "playbook",
  "fileName": "lions-playbook-offense",
  "expiresAt": "2026-12-10T10:35:00.000Z",
  "openQuery": "?handoff=hof-550e8400-e29b-41d4-a716-446655440000"
}
```
Anschließend navigiert das aufrufende Plugin den Nutzer in die `pdfme`-App mit `openQuery` (z. B. `/app/pdfme?handoff=hof-...`).
- Handoffs sind **30 Minuten** gültig, strikt an den anlegenden Nutzer (`user_uuid`) gebunden und prüfen beim Öffnen erneut die aktuelle Sichtbarkeit/Freigabe der Vorlage.

---

## 3. Daten-Mapping-Regeln (1:1-Konvention)

- **Feldnamen-Matching:** Jeder Schlüssel in `inputs[i]` wird 1:1 dem gleichnamigen Feld im pdfme-Template zugeordnet.
- **Fehlende Felder:** Übernimmt `pdfme` automatisch aus den Standardwerten (`content`) des Templates.
- **Unbekannte Zusatzschlüssel:** Werden still ignoriert (abwärts- und vorwärtskompatibel bei neuen Modul-Daten).
- **Tabellen (`table`):** Ein 2D-Array wie `[["7", "Lukas Weber", "QB"], ["24", "Jonas Richter", "RB"]]` wird automatisch als JSON-String für `@pdfme/schemas/table` serialisiert.
- **Bilder (`image`):** Als Base64-Data-URL (`data:image/png;base64,...` oder `data:image/jpeg;base64,...`) übergeben.
- **Mehrseiten-Dokumente:** Jeder Eintrag im `inputs`-Array erzeugt eine eigene Instanz/Seite im resultierenden PDF.
- **Limits:** Maximal **50 Datensätze** pro Aufruf, maximal **10 MiB** JSON-Payload (`413` bei Überschreitung).

---

## 4. Copy-Paste-Beispiel (TypeScript für fremde SidelineOS-Plugins)

```ts
function bauePdfmeExportBasis(ctx: {
  activeScope?: { type: 'user' | 'club' | 'team'; id: string };
  club: { id: string } | null;
  team: { id: string } | null;
}): string {
  if (ctx.activeScope?.type === 'user' || (!ctx.club && !ctx.team)) {
    return '/api/v2/plugins/pdfme/me/export';
  }
  if (ctx.team) {
    return `/api/v2/plugins/pdfme/teams/${encodeURIComponent(ctx.team.id)}/export`;
  }
  return `/api/v2/plugins/pdfme/clubs/${encodeURIComponent(ctx.club!.id)}/export`;
}

// 1. Export-Vorlagen für das eigene Modul laden
export async function ladePdfmeVorlagenFuerModul(
  ctx: Parameters<typeof bauePdfmeExportBasis>[0],
  eigenePluginId: string
) {
  const res = await fetch(
    `${bauePdfmeExportBasis(ctx)}/templates?module=${encodeURIComponent(eigenePluginId)}`,
    { credentials: 'include' }
  );
  if (!res.ok) return []; // pdfme nicht installiert/aktiv -> Export-Menü ausblenden
  const data = await res.json();
  return data.templates ?? [];
}

// 2a. Option A: Direkt als PDF herunterladen
export async function exportiereDirektAlsPdf(
  ctx: Parameters<typeof bauePdfmeExportBasis>[0],
  templateId: string,
  inputs: Record<string, unknown>[],
  fileName: string
) {
  const res = await fetch(
    `${bauePdfmeExportBasis(ctx)}/templates/${encodeURIComponent(templateId)}/render`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs, fileName }),
    }
  );
  if (!res.ok) throw new Error('PDF-Export fehlgeschlagen');
  const { pdfBase64, fileName: sichererName } = await res.json();

  const bin = atob(pdfBase64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = sichererName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// 2b. Option C: Vorausgefüllt zur Nachbearbeitung in pdfme öffnen
export async function oeffneVorgefuelltInPdfme(
  ctx: Parameters<typeof bauePdfmeExportBasis>[0],
  params: {
    templateId: string;
    sourceModule: string;
    inputs: Record<string, unknown>[];
    fileName?: string;
  }
): Promise<string> {
  const res = await fetch(`${bauePdfmeExportBasis(ctx)}/handoffs`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error('Export-Übergabe fehlgeschlagen');
  const { openQuery } = await res.json();
  return openQuery; // z. B. "?handoff=hof-..." an die pdfme-App-Route anhängen
}
```
