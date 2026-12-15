/**
 * Gemeinsame In-Memory-Nachbildung von PluginDbScope & PluginGrantsScope (SDK v3.0)
 * für deterministische Server- und Client-Vertragstests ohne PostgreSQL-Instanz.
 */
export function erstelleMockDb() {
  const sources = new Map();
  const templates = new Map();
  const handoffs = new Map();

  const matchesIlike = (wert, muster) => {
    const raw = String(muster ?? '').replace(/^%|%$/g, '').replace(/\\([%_\\])/g, '$1').toLowerCase();
    return String(wert ?? '').toLowerCase().includes(raw);
  };

  const passtWhere = (row, normSql, p) => {
    // 1. Ebenenübergreifende Export- & Such-Sichtbarkeit: WHERE ((scope_type = 'user' AND owner_user_uuid = $1) ...)
    if (normSql.includes("WHERE ((scope_type = 'user' AND owner_user_uuid = $1)")) {
      let sichtbar = row.scope_type === 'user' && row.owner_user_uuid === p[0];

      const spaceMatch = normSql.match(
        /scope_type = 'space' AND space_id = ANY\(\$(\d+)::text\[\]\) AND published = TRUE/
      );
      if (spaceMatch) {
        const spaceIds = p[Number(spaceMatch[1]) - 1];
        if (
          row.scope_type === 'space' &&
          Array.isArray(spaceIds) &&
          spaceIds.includes(row.space_id) &&
          row.published
        ) {
          sichtbar = true;
        }
      }

      const grantMatch = normSql.match(/\(id = ANY\(\$(\d+)::text\[\]\)\)/);
      if (grantMatch) {
        const grantIds = p[Number(grantMatch[1]) - 1];
        if (Array.isArray(grantIds) && grantIds.includes(row.id)) {
          sichtbar = true;
        }
      }

      if (!sichtbar) return false;

      const modMatch = normSql.match(/target_modules @> \$(\d+)::text\[\]/);
      if (modMatch) {
        const modArr = p[Number(modMatch[1]) - 1];
        const mods = Array.isArray(row.target_modules) ? row.target_modules : [];
        if (!modArr.every((m) => mods.includes(m))) return false;
      }

      const ilikeMatch = normSql.match(/name ILIKE \$(\d+)/);
      if (ilikeMatch) {
        const muster = p[Number(ilikeMatch[1]) - 1];
        if (
          !matchesIlike(row.name, muster) &&
          !matchesIlike(row.description, muster) &&
          !matchesIlike(row.category, muster)
        ) {
          return false;
        }
      }

      const idMatch = normSql.match(/AND id = \$(\d+)/);
      if (idMatch) {
        return row.id === p[Number(idMatch[1]) - 1];
      }
      return true;
    }

    // 2. Direkter ID-Abruf (nach Grant-Prüfung)
    if (normSql.includes('FROM team_templates WHERE id = ANY($1::text[])')) {
      return Array.isArray(p[0]) && p[0].includes(row.id);
    }
    if (normSql.includes('FROM team_templates WHERE id = $1')) {
      return row.id === p[0];
    }

    // 3. Standard-Scope (user oder space)
    if (normSql.includes('AND published = TRUE') && !row.published) return false;
    if (normSql.includes("scope_type = 'user' AND owner_user_uuid = $1")) {
      if (row.scope_type !== 'user' || row.owner_user_uuid !== p[0]) return false;
      if (normSql.includes('AND id = $2')) return row.id === p[1];
      return true;
    }
    if (normSql.includes("scope_type = 'space' AND space_id = $1")) {
      if (row.scope_type !== 'space' || row.space_id !== p[0]) return false;
      if (normSql.includes('AND id = $2')) return row.id === p[1];
      return true;
    }
    return false;
  };

  return {
    schemaName: 'plugin_pdfme',
    async query(sql, params = []) {
      const norm = sql.replace(/\s+/g, ' ').trim();

      // ---- catalog_sources ----
      if (norm.startsWith('INSERT INTO catalog_sources') && norm.includes('ON CONFLICT (id) DO NOTHING')) {
        const [id, label, url, ttl] = params;
        if (!sources.has(id)) {
          sources.set(id, {
            id,
            label,
            url,
            kind: 'official',
            enabled: true,
            cache_ttl_minutes: ttl,
            etag: null,
            last_fetched_at: null,
            last_error: null,
            cached_catalog_json: null,
            created_at: new Date('2026-12-08T00:00:00.000Z').toISOString(),
          });
        }
        return { rows: [], rowCount: 1 };
      }

      if (norm.startsWith('SELECT id FROM catalog_sources WHERE url = $1')) {
        const treffer = [...sources.values()].filter((s) => s.url === params[0]).map((s) => ({ id: s.id }));
        return { rows: treffer, rowCount: treffer.length };
      }

      if (norm.startsWith('INSERT INTO catalog_sources') && norm.includes('RETURNING')) {
        const [id, label, url, ttl] = params;
        const row = {
          id,
          label,
          url,
          kind: 'custom',
          enabled: true,
          cache_ttl_minutes: ttl,
          etag: null,
          last_fetched_at: null,
          last_error: null,
          cached_catalog_json: null,
          created_at: new Date().toISOString(),
        };
        sources.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources WHERE id = $1 AND enabled = TRUE')) {
        const row = sources.get(params[0]);
        return row && row.enabled ? { rows: [{ ...row }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources WHERE id = $1')) {
        const row = sources.get(params[0]);
        return row ? { rows: [{ ...row }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources WHERE enabled = TRUE')) {
        const rows = [...sources.values()].filter((s) => s.enabled).map((s) => ({ ...s }));
        return { rows, rowCount: rows.length };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM catalog_sources')) {
        const rows = [...sources.values()].map((s) => ({ ...s }));
        return { rows, rowCount: rows.length };
      }

      if (norm.startsWith('UPDATE catalog_sources SET label = $2')) {
        const [id, label, url, enabled, ttl, urlGeaendert] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        Object.assign(row, { label, url, enabled, cache_ttl_minutes: ttl });
        if (urlGeaendert) {
          Object.assign(row, { etag: null, last_fetched_at: null, cached_catalog_json: null, last_error: null });
        }
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE catalog_sources SET last_fetched_at = $2')) {
        const [id, lastFetchedAt, etag] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        Object.assign(row, { last_fetched_at: lastFetchedAt, last_error: null, etag });
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE catalog_sources SET etag = $2')) {
        const [id, etag, lastFetchedAt, jsonStr] = params;
        const row = sources.get(id);
        if (!row) return { rows: [], rowCount: 0 };
        Object.assign(row, {
          etag,
          last_fetched_at: lastFetchedAt,
          last_error: null,
          cached_catalog_json: JSON.parse(jsonStr),
        });
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE catalog_sources SET last_error = $2')) {
        const row = sources.get(params[0]);
        if (row) row.last_error = params[1];
        return { rows: [], rowCount: row ? 1 : 0 };
      }

      if (norm.startsWith('DELETE FROM catalog_sources WHERE id = $1')) {
        return { rows: [], rowCount: sources.delete(params[0]) ? 1 : 0 };
      }

      // ---- export_handoffs ----
      if (norm.startsWith('DELETE FROM export_handoffs WHERE user_uuid = $1 AND expires_at <= $2')) {
        const [userUuid, nowIso] = params;
        const nowMs = new Date(nowIso).getTime();
        let count = 0;
        for (const [id, h] of handoffs.entries()) {
          if (h.user_uuid === userUuid && new Date(h.expires_at).getTime() <= nowMs) {
            handoffs.delete(id);
            count += 1;
          }
        }
        return { rows: [], rowCount: count };
      }

      if (norm.startsWith('INSERT INTO export_handoffs')) {
        const [id, user_uuid, template_id, source_module, file_name, inputsJson, expires_at] = params;
        const row = {
          id,
          user_uuid,
          template_id,
          source_module,
          file_name,
          inputs_json: JSON.parse(inputsJson),
          expires_at,
          created_at: new Date().toISOString(),
        };
        handoffs.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('SELECT') && norm.includes('FROM export_handoffs WHERE id = $1 AND user_uuid = $2 AND expires_at > $3')) {
        const [id, userUuid, nowIso] = params;
        const row = handoffs.get(id);
        if (!row || row.user_uuid !== userUuid || new Date(row.expires_at).getTime() <= new Date(nowIso).getTime()) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ ...row }], rowCount: 1 };
      }

      // ---- team_templates (Unified Space Model) ----
      if (norm.startsWith('SELECT') && norm.includes('FROM team_templates WHERE')) {
        let rows = [...templates.values()]
          .filter((t) => passtWhere(t, norm, params))
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .map((t) => ({ ...t }));
        const limitMatch = norm.match(/LIMIT \$(\d+)/);
        if (limitMatch) {
          const lim = Number(params[Number(limitMatch[1]) - 1]);
          rows = rows.slice(0, lim);
        }
        return { rows, rowCount: rows.length };
      }

      if (norm.startsWith('INSERT INTO team_templates') && norm.includes('catalog_source_id')) {
        const [
          id,
          scope_type,
          owner_user_uuid,
          space_id,
          published,
          target_modules,
          name,
          description,
          category,
          domain,
          tplJson,
          sampleJson,
          catalog_source_id,
          catalog_template_id,
          catalog_version,
          userUuid,
        ] = params;
        const now = new Date().toISOString();
        const row = {
          id,
          scope_type,
          owner_user_uuid,
          space_id,
          published: Boolean(published),
          target_modules: [...target_modules],
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key: null,
          catalog_source_id,
          catalog_template_id,
          catalog_version,
          created_by: userUuid,
          updated_by: userUuid,
          created_at: now,
          updated_at: now,
        };
        templates.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('INSERT INTO team_templates')) {
        const [
          id,
          scope_type,
          owner_user_uuid,
          space_id,
          published,
          target_modules,
          name,
          description,
          category,
          domain,
          tplJson,
          sampleJson,
          base_pdf_storage_key,
          userUuid,
        ] = params;
        const now = new Date().toISOString();
        const row = {
          id,
          scope_type,
          owner_user_uuid,
          space_id,
          published: Boolean(published),
          target_modules: [...target_modules],
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key,
          catalog_source_id: null,
          catalog_template_id: null,
          catalog_version: null,
          created_by: userUuid,
          updated_by: userUuid,
          created_at: now,
          updated_at: now,
        };
        templates.set(id, row);
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('UPDATE team_templates SET name =')) {
        const id = params[1];
        const row = templates.get(id);
        if (!row || !passtWhere(row, norm, params)) return { rows: [], rowCount: 0 };
        const [
          name,
          description,
          category,
          domain,
          tplJson,
          sampleJson,
          baseKey,
          published,
          target_modules,
          userUuid,
          updatedAt,
        ] = params.slice(2);
        Object.assign(row, {
          name,
          description,
          category,
          domain,
          template_json: JSON.parse(tplJson),
          sample_data_json: JSON.parse(sampleJson),
          base_pdf_storage_key: baseKey,
          published: Boolean(published),
          target_modules: [...target_modules],
          updated_by: userUuid,
          updated_at: updatedAt,
        });
        return { rows: [{ ...row }], rowCount: 1 };
      }

      if (norm.startsWith('DELETE FROM team_templates WHERE')) {
        const id = params[1];
        const row = templates.get(id);
        if (!row || !passtWhere(row, norm, params)) return { rows: [], rowCount: 0 };
        templates.delete(id);
        return { rows: [], rowCount: 1 };
      }

      throw new Error(`Nicht unterstützte Test-SQL-Abfrage: ${norm}`);
    },
  };
}

/**
 * In-Memory-Nachbildung von PluginGrantsScope (SDK v3.0) für Freigabetests.
 */
export function erstelleMockGrantsStore() {
  const eintraege = [];
  let seq = 1;

  return {
    eintraege,
    fuerPrincipals(aktuellePrincipals, ownerPrincipal = 'space:spc-a', grantedBy = 'u-admin') {
      const principalSet = new Set(aktuellePrincipals);
      return {
        async grant({ resourceType, resourceId, grantee, permission = 'read', expiresAt = null }) {
          const rec = {
            id: `grt-${seq++}`,
            pluginId: 'pdfme',
            resourceType,
            resourceId,
            ownerPrincipal,
            granteePrincipal: grantee,
            permission,
            grantedBy,
            expiresAt,
            createdAt: new Date().toISOString(),
          };
          eintraege.push(rec);
          return rec;
        },
        async revoke({ resourceType, resourceId, grantee }) {
          const idx = eintraege.findIndex(
            (e) =>
              e.resourceType === resourceType &&
              e.resourceId === resourceId &&
              e.granteePrincipal === grantee
          );
          if (idx === -1) return false;
          eintraege.splice(idx, 1);
          return true;
        },
        async listForResource(resourceType, resourceId) {
          return eintraege.filter(
            (e) => e.resourceType === resourceType && e.resourceId === resourceId
          );
        },
        async listAccessibleForCurrentUser(resourceType) {
          return eintraege.filter(
            (e) =>
              (!resourceType || e.resourceType === resourceType) &&
              principalSet.has(e.granteePrincipal)
          );
        },
        async canCurrentUserAccess(resourceType, resourceId) {
          return eintraege.some(
            (e) =>
              e.resourceType === resourceType &&
              e.resourceId === resourceId &&
              principalSet.has(e.granteePrincipal)
          );
        },
      };
    },
  };
}

export function erstelleDemoSpace(ueberschreibungen = {}) {
  return {
    id: 'spc-herren',
    parentSpaceId: 'spc-verein',
    rootSpaceId: 'spc-verein',
    depth: 1,
    slug: 'herren',
    name: 'Herren Tackle',
    kind: 'team',
    description: '',
    accentColor: '#2563eb',
    visibility: 'private',
    joinPolicy: 'invite_only',
    memberListVisibility: 'members',
    status: 'ACTIVE',
    inheritParentAdmins: true,
    storageMode: 'inherit_parent',
    storageNodeId: 'local-default',
    storageQuotaBytes: null,
    storageUsedBytes: 0,
    storageSoftLimitPercent: 90,
    metadata: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    ...ueberschreibungen,
  };
}
