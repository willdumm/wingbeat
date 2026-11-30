import {
  sharedMapControlsScripts,
  tileOverlayLegendMountScript,
  sharedMapControlsMarkup,
  tileOverlayLegendButtonMarkup,
  tileOverlayLegendPanelMarkup,
} from './map-controls';
import { escapeHtml } from './html';
import { REGION_SHARED_HINT } from '@wingbeat/core/region-editor';

export function regionsEditorMarkup(): string {
  return `
        <div class="settings-view settings-view-detail" id="settings-view-regions-editor" data-fullscreen-editor>
          <div class="map-editor-body">
            <div class="map-editor-map-wrap">
              <div id="rg-editor-map"></div>
              <div class="map-tool-overlay">
                <button class="map-tool-btn active" id="rg-mode-select" title="Select &amp; edit regions">&#9998;</button>
                <button class="map-tool-btn" id="rg-mode-add-region" title="Add new region">&#43;</button>
              </div>
              <div class="map-editor-status-overlay">
                <span id="rg-editor-dirty" class="map-editor-dirty" style="display:none">&#9679; Unsaved</span>
                <span id="rg-editor-status" class="settings-msg"></span>
              </div>
              ${tileOverlayLegendPanelMarkup('rg-')}
              ${sharedMapControlsMarkup(tileOverlayLegendButtonMarkup('rg-'), 'rg-')}
            </div>
            <div class="map-editor-panel" id="rg-panel">
              <div class="settings-form-row">
                <div class="settings-form-label">Name</div>
                <input type="text" id="rg-panel-name" autocomplete="off" />
              </div>
              <p id="rg-panel-shared-hint" class="settings-msg" style="display:none">${escapeHtml(REGION_SHARED_HINT)}</p>
              <div class="settings-add-actions">
                <button id="rg-panel-save" class="btn-primary">Save</button>
                <button id="rg-panel-delete" class="btn-danger">Delete region</button>
                <button id="rg-panel-cancel" class="btn-secondary">Close</button>
              </div>
              <p id="rg-panel-status" class="settings-msg" style="display:none"></p>
            </div>
          </div>
        </div>`;
}

export function regionsEditorScript(): string {
  return `
    // ── Regions map editor ────────────────────────────────────────────────────
    // The regions and their shared vertices are core's RegionTopology; this draws them, and
    // turns clicks, drags and the panel into its changes.

    let _rgMap = null;
    let _rgPolygons = null;             // the regions (addMapShape)
    let _rgHints = null;                // the vertex highlights and the new ring's edges (addMapShape)
    let _rgMode = 'select';

    let _rgTopo = new RegionTopology([]);

    // The selected region's draggable markers.
    let _rgVertexHandles = new Map();   // pointId → maplibregl.Marker
    let _rgMidMarkers = [];             // maplibregl.Marker[], one per edge of the ring

    let _rgSelected = null;             // the selected region's lid
    let _rgNewRing = [];                // the point ids of the region being drawn

    // Snap/hover state
    let _rgSnapHoverPid = null;
    let _rgMergeTargetPid = null;
    let _rgFlashPid = null;

    // Context menu element (created once, reused)
    let _rgCtxMenu = null;

    // A status line that clears itself after ms.
    function _rgFlashStatus(msg, isError, ms) {
      _setEditorStatus('rg-editor-status', msg, isError);
      setTimeout(() => { _setEditorStatus('rg-editor-status', '', false); _rgUpdateDirtyIndicator(); }, ms);
    }

    // ── Context menu ──────────────────────────────────────────────────────────

    function _rgEnsureCtxMenu() {
      if (!_rgCtxMenu) {
        _rgCtxMenu = document.createElement('div');
        _rgCtxMenu.className = 'map-editor-ctx-menu';
        document.body.appendChild(_rgCtxMenu);
        document.addEventListener('click', () => _rgCtxMenu.classList.remove('visible'), true);
      }
      return _rgCtxMenu;
    }

    function _rgShowCtxMenu(x, y, pid) {
      const menu = _rgEnsureCtxMenu();
      menu.innerHTML = '';

      function addItem(label, handler) {
        const item = document.createElement('div');
        item.className = 'map-editor-ctx-menu-item danger';
        item.textContent = label;
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          menu.classList.remove('visible');
          handler();
        });
        menu.appendChild(item);
      }

      if (_rgTopo.isShared(pid)) {
        addItem('Remove from this region', () => _rgDeleteVertex(pid));
        addItem('Delete from all regions', () => _rgDeleteVertexFromAll(pid));
      } else {
        addItem('Delete vertex', () => _rgDeleteVertex(pid));
      }

      menu.style.left = x + 'px';
      menu.style.top = y + 'px';
      menu.classList.add('visible');
    }

    // Redraws the regions, and the selected one's markers, after a change to its vertices.
    function _rgRedraw() {
      _rgRenderPolygons();
      if (_rgSelected !== null) {
        _rgRenderVertices(_rgSelected);
        _rgRenderMidpoints(_rgSelected);
      }
      _rgUpdateDirtyIndicator();
    }

    function _rgDeleteVertex(pid) {
      if (_rgSelected === null) return;
      const problem = _rgTopo.deleteVertex(_rgSelected, pid);
      if (problem) { _rgFlashStatus(problem, true, 2500); return; }
      _rgRedraw();
    }

    function _rgDeleteVertexFromAll(pid) {
      const problem = _rgTopo.deleteVertexEverywhere(pid);
      _rgRedraw();
      if (problem) _rgFlashStatus(problem, true, 3000);
    }

    // ── Dirty indicator ───────────────────────────────────────────────────────

    function _rgUpdateDirtyIndicator() {
      const el = document.getElementById('rg-editor-dirty');
      if (el) el.style.display = _rgTopo.dirty.size > 0 ? '' : 'none';
    }

    // ── Point merge helpers ───────────────────────────────────────────────────

    // The vertex nearest a map position within px on screen (other than exceptPid), or null.
    function _rgNearestPoint(lngLat, px, exceptPid) {
      const at = _rgMap.project(lngLat);
      return _rgTopo.nearestPoint((pt) => {
        const p = _rgMap.project([pt.lon, pt.lat]);
        return Math.hypot(at.x - p.x, at.y - p.y);
      }, px, exceptPid ?? null);
    }

    function _rgFindMergeTarget(draggedPid, lngLat) { return _rgNearestPoint(lngLat, REGION_MERGE_REACH, draggedPid); }

    function _rgUpdateMergeHover(draggedPid, lngLat) {
      const target = _rgFindMergeTarget(draggedPid, lngLat);
      if (target === _rgMergeTargetPid) return;
      _rgMergeTargetPid = target;
      _rgDrawHints();
    }

    function _rgOnVertexDragEnd(pid, lngLat) {
      const target = _rgFindMergeTarget(pid, lngLat);
      _rgMergeTargetPid = null;
      _rgDrawHints();
      if (target) {
        const problem = _rgTopo.mergeInto(pid, target);
        if (problem) _rgFlashStatus(problem, true, 4000);
        _rgRedraw();
      }
    }

    // ── Highlights ────────────────────────────────────────────────────────────

    // Redraws what's drawn over the regions: in add mode every vertex (a snap target), the
    // new ring's edges so far and the vertex a click would snap to; the one just snapped
    // to; and the one a dragged vertex would merge into.
    function _rgDrawHints() {
      if (!_rgHints) return;
      const features = [];
      const green = MAP_EDITOR_ADDING;
      function dot(pid, color, radius, opacity, width) {
        const pt = pid === null ? null : _rgTopo.points.get(pid);
        if (pt) features.push(pointFeature(pt, { color, radius, opacity, width }));
      }
      if (_rgMode === 'add-region') {
        for (const pid of _rgTopo.points.keys()) dot(pid, green, 7, 0.25, 2);
        if (_rgNewRing.length > 1) {
          features.push(lineFeature(_rgNewRing.map(pid => _rgTopo.points.get(pid)), { color: green }));
        }
        dot(_rgSnapHoverPid, green, 11, 0.4, 2.5);
      }
      dot(_rgFlashPid, green, 13, 0.55, 3);
      dot(_rgMergeTargetPid, MAP_EDITOR_SELECTED, 11, 0.4, 2.5);
      _rgHints.setFeatures(features);
    }

    function _rgOnMouseMoveAddMode(e) {
      const pid = _rgFindSnapPoint(e.lngLat);
      if (pid === _rgSnapHoverPid) return;
      _rgSnapHoverPid = pid;
      _rgDrawHints();
    }

    function _rgFlashVertex(pid) {
      _rgFlashPid = pid;
      setTimeout(() => {
        if (_rgFlashPid !== pid) return;
        _rgFlashPid = null;
        _rgDrawHints();
      }, 500);
    }

    // Saves the changed regions, or throws why it couldn't.
    async function _rgSaveDirty() {
      const problem = _rgTopo.saveProblem();
      if (problem) throw new Error(problem);
      try {
        await _rgTopo.save({ create: createRegion, update: updateRegion });
      } catch (err) {
        throw new Error(apiErrorMessage(err, 'Save failed'));
      } finally {
        _rgUpdateDirtyIndicator();
      }
    }

    // ── Render ────────────────────────────────────────────────────────────────

    function _rgRenderPolygons() {
      if (_rgPolygons) _rgPolygons.setFeatures(_rgTopo.shapes(_rgSelected, getAccentColor()));
    }

    // The lid of the region at a screen point, or null.
    function _rgRegionAt(point) {
      const hit = _ftFeatureAt(_rgMap, _rgPolygons.id + '-region-fill', point);
      return hit ? hit.properties.lid : null;
    }

    function _rgClearVertexMarkers() {
      for (const h of _rgVertexHandles.values()) h.remove();
      _rgVertexHandles.clear();
    }

    function _rgClearMidMarkers() {
      for (const m of _rgMidMarkers) m.remove();
      _rgMidMarkers = [];
    }

    // A draggable marker; its class is set through classList (MapLibre's own classes are on
    // the same element).
    function _rgAddHandle(lat, lon, className) {
      const el = document.createElement('div');
      el.className = 'rg-handle ' + className;
      return new maplibregl.Marker({ element: el, draggable: true }).setLngLat([lon, lat]).addTo(_rgMap);
    }

    function _rgRenderVertices(lid) {
      _rgClearVertexMarkers();
      for (const pid of new Set(_rgTopo.region(lid).ring)) {
        const { lat, lon } = _rgTopo.points.get(pid);
        _rgWireVertex(pid, _rgAddHandle(lat, lon, _rgTopo.isShared(pid) ? 'rg-shared' : 'rg-own'));
      }
    }

    // Makes a handle the vertex pid's: drag to move, right-click or long-press for its menu.
    function _rgWireVertex(pid, handle) {
      const el = handle.getElement();
      el.addEventListener('contextmenu', e => {
        e.preventDefault();
        _rgShowCtxMenu(e.clientX, e.clientY, pid);
      });

      let _longPressTimer = null;
      let _longPressed = false;
      function cancelLongPress() {
        if (_longPressTimer) { clearTimeout(_longPressTimer); _longPressTimer = null; }
      }
      el.addEventListener('touchstart', e => {
        const { clientX, clientY } = e.touches[0];
        cancelLongPress();
        _longPressed = false;
        _longPressTimer = setTimeout(() => {
          _longPressTimer = null;
          _longPressed = true;
          _rgShowCtxMenu(clientX, clientY, pid);
        }, 500);
      }, { passive: true });
      el.addEventListener('touchend', e => {
        cancelLongPress();
        // No click after a long press: it would close the menu.
        if (_longPressed) e.preventDefault();
      });
      el.addEventListener('touchcancel', cancelLongPress);

      handle.on('drag', () => {
        cancelLongPress();
        const lngLat = handle.getLngLat();
        _rgOnVertexDrag(pid, lngLat);
        _rgUpdateMergeHover(pid, lngLat);
      });
      handle.on('dragend', () => _rgOnVertexDragEnd(pid, handle.getLngLat()));
      _rgVertexHandles.set(pid, handle);
    }

    function _rgRenderMidpoints(lid) {
      _rgClearMidMarkers();
      const ring = _rgTopo.region(lid).ring;
      for (let i = 0; i < ring.length; i++) {
        const mid = _rgTopo.edgeMidpoint(lid, i);
        const m = _rgAddHandle(mid.lat, mid.lon, 'rg-mid');
        // Dragging (or clicking) a midpoint inserts a vertex there, and the midpoint's own
        // marker becomes the vertex's, so a drag carries on with it.
        let inserted = false;
        function insert() {
          if (inserted) return;
          inserted = true;
          _rgMidMarkers.splice(_rgMidMarkers.indexOf(m), 1);
          const pid = _rgTopo.insertVertex(lid, i, mid.lat, mid.lon);
          _rgRenderPolygons();
          _rgUpdateDirtyIndicator();
          m.getElement().classList.remove('rg-mid');
          m.getElement().classList.add(_rgTopo.isShared(pid) ? 'rg-shared' : 'rg-own');
          _rgWireVertex(pid, m);
          _rgRenderMidpoints(lid);
        }
        m.on('dragstart', insert);
        m.getElement().addEventListener('click', insert);
        _rgMidMarkers.push(m);
      }
    }

    function _rgOnVertexDrag(pid, lngLat) {
      _rgTopo.moveVertex(pid, lngLat.lat, lngLat.lng);
      _rgRenderPolygons();
      if (_rgSelected !== null) {
        const ring = _rgTopo.region(_rgSelected).ring;
        _rgMidMarkers.forEach((m, i) => {
          if (ring[i] !== pid && ring[(i + 1) % ring.length] !== pid) return;
          const mid = _rgTopo.edgeMidpoint(_rgSelected, i);
          m.setLngLat([mid.lon, mid.lat]);
        });
      }
      _rgUpdateDirtyIndicator();
    }

    function _rgFindSnapPoint(lngLat) { return _rgNearestPoint(lngLat, REGION_SNAP_REACH); }

    function _rgCancelNewRing() {
      _rgTopo.discardDraft(_rgNewRing);
      _rgNewRing = [];
      _rgDrawHints();
    }

    function _rgCommitNewRegion() {
      const lid = _rgTopo.addRegion(_rgNewRing);
      _rgNewRing = [];
      _rgSetMode('select');
      _rgSelectRegion(lid);
      _rgUpdateDirtyIndicator();
    }

    function _rgOnMapClickAddMode(lngLat) {
      const snapPid = _rgFindSnapPoint(lngLat);
      let pid;
      if (snapPid) {
        pid = snapPid;
        _rgFlashVertex(pid);
      } else {
        pid = _rgTopo.addPoint(lngLat.lat, lngLat.lng);
      }
      if (_rgNewRing.length >= 3 && pid === _rgNewRing[0]) {
        _rgCommitNewRegion();
        return;
      }
      _rgNewRing.push(pid);
      _rgDrawHints();
    }

    // ── Panel ─────────────────────────────────────────────────────────────────

    function _rgShowPanel(lid) {
      const region = _rgTopo.region(lid);
      document.getElementById('rg-panel-name').value = region.name;
      document.getElementById('rg-panel-shared-hint').style.display = _rgTopo.hasShared(lid) ? '' : 'none';
      document.getElementById('rg-panel-status').style.display = 'none';
      document.getElementById('rg-panel-save').disabled = false;
      document.getElementById('rg-panel-delete').disabled = false;
      document.getElementById('rg-panel').classList.add('visible');
      if (!region.name) document.getElementById('rg-panel-name').focus();
    }

    // The panel's name into the selected region, so it isn't lost on deselect.
    function _rgTakeName() {
      if (_rgSelected === null) return;
      // A blank name isn't taken: the field shows the region's again.
      _rgTopo.rename(_rgSelected, document.getElementById('rg-panel-name').value);
      document.getElementById('rg-panel-name').value = _rgTopo.region(_rgSelected).name;
    }

    function _rgHidePanel() {
      _rgTakeName();
      document.getElementById('rg-panel').classList.remove('visible');
      _rgClearVertexMarkers();
      _rgClearMidMarkers();
      _rgMergeTargetPid = null;
      _rgSelected = null;
      _rgDrawHints();
      _rgRenderPolygons();
      _rgUpdateDirtyIndicator();
    }

    function _rgSelectRegion(lid) {
      if (_rgMode !== 'select') return;
      if (!_rgTopo.region(lid).ring) {
        _rgFlashStatus(REGION_MULTIPOLYGON, true, 4000);
        return;
      }
      _rgHidePanel();
      _rgSelected = lid;
      _rgRenderPolygons();
      _rgRenderVertices(lid);
      _rgRenderMidpoints(lid);
      _rgShowPanel(lid);
    }

    function _rgSetMode(mode) {
      _rgMode = mode;
      document.getElementById('rg-mode-select').classList.toggle('active', mode === 'select');
      document.getElementById('rg-mode-add-region').classList.toggle('active', mode === 'add-region');
      if (mode === 'select') {
        _rgMap.getCanvas().style.cursor = '';
        _rgSnapHoverPid = null;
        _rgCancelNewRing();
        _setEditorStatus('rg-editor-status', '', false);
        _rgUpdateDirtyIndicator();
      } else {
        _rgMap.getCanvas().style.cursor = 'crosshair';
        _rgHidePanel();
        _setEditorStatus('rg-editor-status', REGION_DRAW_HINT, false);
      }
    }

    // ── Load / delete ─────────────────────────────────────────────────────────

    async function _rgLoadRegions() {
      _setEditorStatus('rg-editor-status', 'Loading…', false);
      _rgHidePanel();
      try {
        const geojson = await fetchRegions();
        _rgTopo = new RegionTopology(geojson.features);
        _rgRenderPolygons();
        _setEditorStatus('rg-editor-status', '', false);
        _rgUpdateDirtyIndicator();
      } catch (_) {
        _setEditorStatus('rg-editor-status', 'Failed to load regions.', true);
      }
    }

    async function _rgDeleteRegion(lid) {
      const { dbId } = _rgTopo.region(lid);
      _rgSelected = null;
      _rgTopo.removeRegion(lid);
      _rgHidePanel();
      if (dbId !== null) {
        // A refused delete is ignored, as it always was, unless the session has gone.
        await deleteRegion(dbId).catch((err) => {
          if (!err.status || err.status === 401) alert(apiErrorMessage(err, 'Failed to delete region.'));
        });
      }
      _rgUpdateDirtyIndicator();
    }

    // ── Open editor ───────────────────────────────────────────────────────────

    function _openRegionsEditor() {
      _settingsNavigateTo('settings-view-regions-editor', 'Region Editor');

      // Auto-save dirty regions when the user navigates back or closes
      _settingsBeforeBack = async () => {
        _rgTakeName();
        if (_rgTopo.dirty.size === 0) return;
        _setEditorStatus('rg-editor-status', 'Saving…', false);
        try {
          await _rgSaveDirty();
          _setEditorStatus('rg-editor-status', 'Saved.', false);
        } catch (err) {
          _setEditorStatus('rg-editor-status', err.message, true);
        }
      };

      if (!_rgMap) {
        _rgMap = createMap(document.getElementById('rg-editor-map'), _ftDefaultView());
        // Suppress the browser context menu over the map so right-click works for vertex deletion.
        _rgMap.getContainer().addEventListener('contextmenu', e => e.preventDefault());
        ${sharedMapControlsScripts('_rgMap', 'rg-')}
        ${tileOverlayLegendMountScript('_rgMap', 'rg-')}
        _rgPolygons = addMapShape(_rgMap, [], [regionFillLayer(), regionOutlineLayer()]);
        _rgHints = addMapShape(_rgMap, [], [editorDotLayer(), editorDraftLineLayer()], { z: 1 });
        _rgMap.on('click', e => {
          // A click on a marker is the map's too.
          if (e.originalEvent.target.closest('.rg-handle')) return;
          if (_rgMode === 'add-region') { _rgOnMapClickAddMode(e.lngLat); return; }
          const lid = _rgRegionAt(e.point);
          if (lid !== null) _rgSelectRegion(lid);
        });
        _rgMap.on('mousemove', e => {
          if (_rgMode === 'add-region') _rgOnMouseMoveAddMode(e);
          else _rgMap.getCanvas().style.cursor = _rgRegionAt(e.point) !== null ? 'pointer' : '';
        });
      }
      _rgMap.resize();
      // What the last visit left selected goes with its regions.
      _rgHidePanel();
      _rgTopo = new RegionTopology([]);
      _rgSetMode('select');
      _rgLoadRegions();
    }

    document.getElementById('settings-regions-editor-btn').addEventListener('click', _openRegionsEditor);

    document.getElementById('rg-mode-select').addEventListener('click', () => _rgSetMode('select'));
    document.getElementById('rg-mode-add-region').addEventListener('click', () => _rgSetMode('add-region'));
    document.getElementById('rg-panel-cancel').addEventListener('click', _rgHidePanel);

    document.getElementById('rg-panel-save').addEventListener('click', async () => {
      if (_rgSelected === null) return;
      _rgTakeName();
      const statusEl = document.getElementById('rg-panel-status');
      const saveBtn = document.getElementById('rg-panel-save');
      saveBtn.disabled = true;
      statusEl.style.display = 'none';
      try {
        await _rgSaveDirty();
        _rgFlashStatus('Saved.', false, 2000);
        _rgHidePanel();
      } catch (err) {
        statusEl.textContent = err.message;
        statusEl.style.display = '';
      }
      saveBtn.disabled = false;
    });

    document.getElementById('rg-panel-delete').addEventListener('click', async () => {
      if (_rgSelected === null) return;
      if (!confirm(regionDeleteQuestion(_rgTopo.region(_rgSelected)))) return;
      const deleteBtn = document.getElementById('rg-panel-delete');
      deleteBtn.disabled = true;
      try {
        await _rgDeleteRegion(_rgSelected);
        _rgFlashStatus('Deleted.', false, 2000);
      } catch (_) {
        document.getElementById('rg-panel-status').textContent = 'Delete failed.';
        document.getElementById('rg-panel-status').style.display = '';
        deleteBtn.disabled = false;
      }
    });
  `;
}
