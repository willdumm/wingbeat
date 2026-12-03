import { MAP_VIEW_PICKED, MAP_VIEW_PICKER_ABOUT, MAP_VIEW_PICKER_ZOOM } from '@wingbeat/core/settings/general';
import { sharedMapControlsScripts, sharedMapControlsMarkup } from './map-controls';
import { escapeHtml } from './html';
import { icon } from './icons';

/**
 * "Set from map" picker for the tenant's default map view (#1): a full-screen settings
 * view (same shell as the named-points / regions editors) where the admin pans and zooms
 * to the view everyone should land on, then confirms to copy the center and zoom into
 * the lat / lng / zoom fields of settings' General page. Saving still goes through that
 * form's Save button, so the numeric fields stay the source of truth. Where it starts, its
 * readout and the fields it fills are core's (settings/general: mapViewPickerStart,
 * mapViewReadout, mapViewFields), as in the app.
 *
 * Include mapViewPickerMarkup() inside `.settings-views`, mapViewPickerStyles() with the
 * settings styles, and mapViewPickerScript() inside settingsModalScript() (it uses
 * _settingsNavigateTo / _settingsNavigateBack from there).
 */

export function mapViewPickerMarkup(): string {
  return `
        <div class="settings-view settings-view-detail" id="settings-view-map-view-picker" data-fullscreen-editor>
          <div class="map-editor-body">
            <div class="map-editor-map-wrap">
              <div id="mvp-map"></div>
              <div class="map-view-picker-crosshair">${icon('crosshair', { size: 28 })}</div>
              ${sharedMapControlsMarkup(undefined, 'mvp-')}
            </div>
            <div class="map-editor-panel visible">
              <p class="settings-section-desc">${escapeHtml(MAP_VIEW_PICKER_ABOUT)}</p>
              <p class="settings-msg" id="mvp-readout"></p>
              <div class="settings-add-actions">
                <button id="mvp-use" class="btn-primary">Use this view</button>
                <button id="mvp-cancel" class="btn-secondary">Cancel</button>
              </div>
            </div>
          </div>
        </div>`;
}

export function mapViewPickerStyles(): string {
  return `
    .map-view-picker-crosshair {
      position: absolute;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      z-index: 500;
      pointer-events: none;
      color: var(--accent);
      display: flex;
    }
  `;
}

export function mapViewPickerScript(): string {
  return `
    // ── Default map view picker (#1) ──────────────────────────────────────────

    let _mvpMap = null;

    // The picker's view, as core's MapView.
    function _mvpView() {
      const c = _mvpMap.getCenter();
      return { center: [c.lng, c.lat], zoom: _mvpMap.getZoom() };
    }

    function _mvpUpdateReadout() {
      if (_mvpMap._ftNoMap) return;
      document.getElementById('mvp-readout').textContent = mapViewReadout(_mvpView());
    }

    function _openMapViewPicker() {
      const s = window.APP_SETTINGS;
      const view = mapViewPickerStart({
        lat: document.getElementById('settings-tenant-lat').value,
        lng: document.getElementById('settings-tenant-lng').value,
        zoom: document.getElementById('settings-tenant-zoom').value,
      }, { lat: s.mapDefaultLat, lng: s.mapDefaultLng, zoom: s.mapDefaultZoom });

      _settingsNavigateTo('settings-view-map-view-picker', 'Default map view');
      if (!_mvpMap) {
        // Within the zoom field's range.
        _mvpMap = createMap(document.getElementById('mvp-map'), Object.assign({ minZoom: ${MAP_VIEW_PICKER_ZOOM[0]}, maxZoom: ${MAP_VIEW_PICKER_ZOOM[1]} }, view));
        ${sharedMapControlsScripts('_mvpMap', 'mvp-')}
        _mvpMap.on('move', _mvpUpdateReadout);
      }
      _mvpMap.resize();
      _mvpMap.jumpTo(view);
      _mvpUpdateReadout();
    }

    document.getElementById('settings-tenant-map-pick').addEventListener('click', _openMapViewPicker);
    document.getElementById('mvp-cancel').addEventListener('click', _settingsNavigateBack);
    document.getElementById('mvp-use').addEventListener('click', () => {
      if (_mvpMap._ftNoMap) { _settingsNavigateBack(); return; }
      const fields = mapViewFields(_mvpView());
      document.getElementById('settings-tenant-lat').value = fields.lat;
      document.getElementById('settings-tenant-lng').value = fields.lng;
      document.getElementById('settings-tenant-zoom').value = fields.zoom;
      _settingsNavigateBack();
      const status = document.getElementById('settings-tenant-status');
      status.textContent = ${JSON.stringify(MAP_VIEW_PICKED)};
      status.style.display = '';
    });
  `;
}
