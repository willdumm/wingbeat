import { BASEMAP_KIND_CHOICES, basemapUrlLabel, basemapUrlPlaceholder, MAX_NATIVE_ZOOM_RANGE } from '@wingbeat/core/settings';
import { escapeHtml } from './html';
import { icon } from './icons';

// The add form's URL placeholder for each kind.
const urlPlaceholder = (kind: 'raster' | 'vector') => basemapUrlLabel(kind) + ', e.g. ' + basemapUrlPlaceholder(kind);

/**
 * Settings' "Basemaps" section: the tenant's basemaps (the map's base layers, tenant data in
 * the `basemaps` table, docs/tenant-basemaps-plan.md), which admins add, edit, show or hide in
 * the map's picker, reorder and delete, like the overlays below it. Everyone can read the list
 * (the overlay forms' per-basemap defaults use it); the controls are admin-only. The page's
 * maps are redrawn from GET /api/bootstrap after every change, so an edit applies at once.
 * Depends on mapLayersRuntimeScript() (`_ftPresets`, `_ftVectorBasemaps`, `_ftNotifyLayersChanged`,
 * `_ftLookupTileMetadata`) and the page globals `fetchBasemaps`/`createBasemap`/`updateBasemap`/
 * `reorderBasemaps`/`deleteBasemap`/`fetchBootstrap`, and core's form helpers (`basemapRequest`,
 * `basemapMoveRequest`, `tileLayerFields`, …, bound in core-entry.ts).
 */

export function basemapSettingsMarkup(): string {
  return `
    <div id="settings-basemap-list" class="settings-list"></div>
    <details id="settings-add-basemap" class="settings-add-tracker">
      <summary>${icon('plus', { size: 16 })}Add basemap</summary>
      <div class="settings-add-inner">
        <input type="text" id="settings-add-basemap-label" placeholder="Label (e.g. Imagery)" autocomplete="off" />
        <select id="settings-add-basemap-kind" aria-label="Basemap type">
          ${BASEMAP_KIND_CHOICES.map((c) => `<option value="${c.value}">${escapeHtml(c.label)}</option>`).join('')}
        </select>
        <input type="text" id="settings-add-basemap-url" placeholder="${escapeHtml(urlPlaceholder('raster'))}" autocomplete="off" />
        <input type="text" id="settings-add-basemap-attribution" placeholder="Attribution (optional)" autocomplete="off" />
        <input type="number" id="settings-add-basemap-maxzoom" placeholder="Max native zoom (optional)" min="${MAX_NATIVE_ZOOM_RANGE[0]}" max="${MAX_NATIVE_ZOOM_RANGE[1]}" step="1" autocomplete="off" />
        <p id="settings-add-basemap-lookup-status" class="settings-msg" aria-live="polite"></p>
        <div class="settings-add-actions">
          <button id="settings-add-basemap-submit" class="btn-primary">Add</button>
          <button id="settings-add-basemap-lookup" class="btn-secondary">Look up details</button>
          <button id="settings-add-basemap-cancel" class="btn-secondary">Cancel</button>
        </div>
      </div>
    </details>
  `;
}

export function basemapSettingsScript(): string {
  return `
    // ── Basemaps (tenant-wide base layers) ──────────────────────────────────

    let basemapList = [];   // every basemap row from /api/basemaps, hidden ones too

    // Redraws every map from the server's current lists of shown basemaps: raster ones on
    // every map, vector ones on the MapLibre maps.
    async function _syncClientBasemaps() {
      try {
        const d = await fetchBootstrap();
        if (Array.isArray(d.basemaps) && d.basemaps.length > 0) _ftPresets = d.basemaps;
        _ftVectorBasemaps = d.vector_basemaps ?? [];
      } catch (_) {}
      _ftNotifyLayersChanged();
      renderMapLayersSettings();
    }

    async function loadSettingsBasemaps() {
      try {
        basemapList = (await fetchBasemaps()).basemaps;
      } catch (_) {}
      renderSettingsBasemapsList();
      _refreshOverlayBasemapDefaults();
    }

    function _buildBasemapRow(b, i) {
      const row = _settingsRow(b.label, basemapKindName(b));
      const admin = _settingsUser?.role === 'admin';
      _settingsFinishRow(row, {
        chip: b.shown ? null : 'hidden',
        label: b.label,
        open: admin ? () => settingsToggleBasemapEditForm(row, b) : null,
        items: admin ? [
          { label: 'Edit', onSelect: () => settingsToggleBasemapEditForm(row, b) },
          { label: 'Move up', disabled: i === 0, onSelect: () => settingsMoveBasemap(i, -1) },
          { label: 'Move down', disabled: i === basemapList.length - 1, onSelect: () => settingsMoveBasemap(i, 1) },
          { label: b.shown ? 'Hide' : 'Show', onSelect: () => settingsSetBasemapShown(b, !b.shown) },
          { label: 'Delete', danger: true, onSelect: () => settingsDeleteBasemap(b) },
        ] : [],
      });
      return row;
    }

    function renderSettingsBasemapsList() {
      const container = document.getElementById('settings-basemap-list');
      if (!container) return;
      container.innerHTML = '';
      if (basemapList.length === 0) {
        const msg = document.createElement('p');
        msg.className = 'settings-msg';
        msg.textContent = 'No basemaps configured.';
        container.appendChild(msg);
        return;
      }
      basemapList.forEach((b, i) => container.appendChild(_buildBasemapRow(b, i)));
    }

    async function _basemapWrite(fn, failMessage) {
      try {
        await fn();
        await loadSettingsBasemaps();
        await _syncClientBasemaps();
        return true;
      } catch (err) {
        alert(apiErrorMessage(err, failMessage));
        // A 409 means the list here is stale (another admin changed it): show theirs.
        loadSettingsBasemaps();
        return false;
      }
    }

    function settingsMoveBasemap(i, delta) {
      const body = basemapMoveRequest(basemapList, i, delta);
      if (!body) return;
      return _basemapWrite(() => reorderBasemaps(body), 'Failed to reorder basemaps.');
    }

    function settingsSetBasemapShown(b, shown) {
      return _basemapWrite(() => updateBasemap(b.id, { shown }), 'Failed to save basemap.');
    }

    function settingsDeleteBasemap(b) {
      if (!confirm(tileLayerDeleteQuestion(b))) return;
      return _basemapWrite(() => deleteBasemap(b.id), 'Failed to delete basemap.');
    }

    function settingsToggleBasemapEditForm(row, b) {
      const existing = row.querySelector('.settings-edit-form');
      if (existing) {
        _settingsCloseInlineForm(row, existing);
        return;
      }
      _settingsOpenInlineForm(row);

      const form = document.createElement('div');
      form.className = 'settings-edit-form';

      const { labelInput, urlInput, attrInput, maxZoomInput } = _tileLayerInputs(form, tileLayerFields(b), basemapUrlLabel(b.kind));

      const lookupStatus = document.createElement('p');
      lookupStatus.className = 'settings-msg';
      lookupStatus.setAttribute('aria-live', 'polite');
      form.appendChild(lookupStatus);

      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'settings-edit-form-actions';
      const saveBtn = document.createElement('button');
      saveBtn.className = 'settings-action-btn';
      saveBtn.textContent = 'Save';
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'settings-action-btn';
      cancelBtn.textContent = 'Cancel';
      actionsDiv.appendChild(saveBtn);
      if (b.kind === 'raster') {
        const lookupBtn = document.createElement('button');
        lookupBtn.className = 'settings-action-btn';
        lookupBtn.textContent = 'Look up details';
        lookupBtn.addEventListener('click', () => {
          _ftLookupTileMetadata(lookupBtn, lookupStatus, {
            url: urlInput, label: labelInput, attribution: attrInput, maxZoom: maxZoomInput,
          });
        });
        actionsDiv.appendChild(lookupBtn);
      }
      actionsDiv.appendChild(cancelBtn);
      form.appendChild(actionsDiv);

      saveBtn.addEventListener('click', async () => {
        const body = basemapRequest(b.kind, _tileLayerFieldsOf({ label: labelInput, url: urlInput, attribution: attrInput, maxZoom: maxZoomInput }), false);
        if (typeof body === 'string') { alert(body); return; }
        await _basemapWrite(() => updateBasemap(b.id, body), 'Failed to save basemap.');
      });
      cancelBtn.addEventListener('click', () => _settingsCloseInlineForm(row, form));
      row.appendChild(form);
    }

    const _addBasemapKind = document.getElementById('settings-add-basemap-kind');
    if (_addBasemapKind) {
      _addBasemapKind.addEventListener('change', () => {
        const vector = _addBasemapKind.value === 'vector';
        document.getElementById('settings-add-basemap-url').placeholder = vector
          ? ${JSON.stringify(urlPlaceholder('vector'))}
          : ${JSON.stringify(urlPlaceholder('raster'))};
        document.getElementById('settings-add-basemap-lookup').style.display = vector ? 'none' : '';
      });
    }

    const _addBasemapSubmit = document.getElementById('settings-add-basemap-submit');
    if (_addBasemapSubmit) {
      _addBasemapSubmit.addEventListener('click', async () => {
        const body = basemapRequest(_addBasemapKind.value, _tileLayerFieldsOf(_addBasemapInputs()), true);
        if (typeof body === 'string') { alert(body); return; }
        const ok = await _basemapWrite(() => createBasemap(body), 'Failed to add basemap.');
        if (!ok) return;
        for (const f of ['label', 'url', 'attribution', 'maxzoom']) document.getElementById('settings-add-basemap-' + f).value = '';
        document.getElementById('settings-add-basemap-lookup-status').textContent = '';
        document.getElementById('settings-add-basemap').open = false;
      });
    }
    function _addBasemapInputs() {
      return {
        url: document.getElementById('settings-add-basemap-url'),
        label: document.getElementById('settings-add-basemap-label'),
        attribution: document.getElementById('settings-add-basemap-attribution'),
        maxZoom: document.getElementById('settings-add-basemap-maxzoom'),
      };
    }
    const _addBasemapLookup = document.getElementById('settings-add-basemap-lookup');
    if (_addBasemapLookup) {
      _addBasemapLookup.addEventListener('click', () => {
        _ftLookupTileMetadata(_addBasemapLookup, document.getElementById('settings-add-basemap-lookup-status'), _addBasemapInputs());
      });
    }
    const _addBasemapCancel = document.getElementById('settings-add-basemap-cancel');
    if (_addBasemapCancel) {
      _addBasemapCancel.addEventListener('click', () => {
        document.getElementById('settings-add-basemap').open = false;
      });
    }
  `;
}
