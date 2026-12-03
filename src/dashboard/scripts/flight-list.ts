import { icon } from '../../shared/icons';

/**
 * Flight list rows: groups flights into months and days and builds the month headings, day
 * headings and flight rows (appendFlightMonths). Takes its data as arguments rather than
 * reading dashboard state, so the docs-site showcase (src/showcase/) renders the same list
 * from sample data. Needs dayKey/fmtDay/fmtTime from helpers.ts, escHtml (shared/html.ts),
 * the flight-edits.ts helpers (flights are effective flights: corrections marked †, manual
 * flights chipped) and core's flight-list globals (which months and days are open).
 */
export function dashboardScriptsFlightListRender(): string {
  const chevronIconHtml = icon('chevron-right', { size: 14 });
  return `
    const FLIGHT_LIST_CHEVRON_HTML = ${JSON.stringify(chevronIconHtml)};
    const FLIGHT_LIST_EDIT_HTML = ${JSON.stringify(icon('pencil', { size: 14 }))};

    // Groups flights (newest first, as the store gives them; sorted here if not) into
    // [{ label, dayKey, flights }] by operator day, so a date is always one day.
    function groupFlightsByDay(flights) {
      const sorted = flights.every((f, i) => i === 0 || flights[i - 1].start_time >= f.start_time)
        ? flights : [...flights].sort((a, b) => b.start_time - a.start_time);
      const dayGroups = [];
      let currentGroup = null;
      for (const f of sorted) {
        const dk = dayKey(f.start_time);
        if (!currentGroup || currentGroup.dayKey !== dk) {
          currentGroup = { label: fmtDay(f.start_time), dayKey: dk, flights: [] };
          dayGroups.push(currentGroup);
        }
        currentGroup.flights.push(f);
      }
      return dayGroups;
    }

    // A disclosure chevron for a heading: a real button, so the heading toggles from the
    // keyboard (its click bubbles to the heading's handler, which flips data-open);
    // aria-expanded follows data-open.
    function buildHeadingChevron(label, expanded) {
      const chevron = document.createElement('button');
      chevron.type = 'button';
      chevron.className = 'chevron';
      chevron.innerHTML = FLIGHT_LIST_CHEVRON_HTML;
      chevron.setAttribute('aria-label', label);
      const syncExpanded = () => chevron.setAttribute('aria-expanded', chevron.getAttribute('data-open') === 'true' ? 'true' : 'false');
      new MutationObserver(syncExpanded).observe(chevron, { attributes: true, attributeFilter: ['data-open'] });
      chevron.setAttribute('data-open', expanded ? 'true' : 'false');
      syncExpanded();
      return chevron;
    }

    // Collapsible month heading: "November 2026" and its flights and hours.
    // Returns { heading, chevron } so the caller can wire expand/collapse.
    function buildFlightMonthHeading(month, { expanded }) {
      const heading = document.createElement('div');
      heading.className = 'flight-month-heading';
      heading.dataset.monthKey = month.monthKey;
      const chevron = buildHeadingChevron(month.label, expanded);
      heading.appendChild(chevron);
      const label = document.createElement('span');
      label.className = 'month-label';
      label.textContent = month.label;
      heading.appendChild(label);
      const summary = document.createElement('span');
      summary.className = 'month-summary';
      summary.textContent = monthSummary(month.flights);
      heading.appendChild(summary);
      return { heading, chevron };
    }

    // Collapsible day heading with a flight count and a "Map all" button.
    // Returns { heading, chevron } so the caller can wire expand/collapse.
    function buildFlightDayHeading(group, { expanded, onMapAll }) {
      const heading = document.createElement('div');
      heading.className = 'flight-day-heading';
      heading.dataset.dayKey = group.dayKey;

      const chevron = buildHeadingChevron(group.label, expanded);
      heading.appendChild(chevron);

      const dayLabel = document.createElement('span');
      dayLabel.className = 'day-label';
      dayLabel.textContent = group.label;
      heading.appendChild(dayLabel);

      const countBadge = document.createElement('span');
      countBadge.className = 'day-count';
      const n = group.flights.length;
      countBadge.textContent = n + (n === 1 ? ' flight' : ' flights');
      heading.appendChild(countBadge);

      const btn = document.createElement('button');
      btn.className = 'day-view-btn btn-secondary';
      btn.textContent = 'Map all';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onMapAll();
      });
      heading.appendChild(btn);

      return { heading, chevron };
    }

    // One flight row: start time, duration, route, aircraft/pilot assignment and remarks.
    // hasAircraft/hasPilots: whether any are configured, which decides whether a missing
    // assignment reads "Unknown Aircraft"/"Unknown Pilot" or is left out. With onEdit, the
    // row gets an edit (pencil) button, shown while it's selected, that calls onEdit(f).
    function buildFlightItem(f, { active, hasAircraft, hasPilots, onEdit = null }) {
      const el = document.createElement('div');
      el.className = 'flight-item' + (active ? ' active' : '');
      el.dataset.id = f.id;
      // Focusable and Enter/Space-activated, so the caller's click handler works from the keyboard.
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
      });

      const dur = f.end_time ? ((f.end_time - f.start_time) / 3600).toFixed(1) : null;

      const manual = !!(f.edit && f.edit.manual);
      let routeHtml = '';
      if (f.origin_label || f.destination_label || manual) {
        const origin = escHtml(f.origin_label || '?') + flightEditedMark(f, ['origin_label']);
        const dest = f.destination_label || (f.end_time ? '?' : '');
        routeHtml = '<div class="flight-route">' + origin + ' →' +
          (dest ? ' ' + escHtml(dest) + flightEditedMark(f, ['destination_label']) : '') +
          (manual ? FLIGHT_CHIP_MANUAL : '') + '</div>';
      }

      const assignParts = [];
      if (f.aircraft_tail) assignParts.push(escHtml(f.aircraft_tail));
      else if (hasAircraft) assignParts.push('Unknown Aircraft');
      if (f.pilot_name) assignParts.push(escHtml(f.pilot_name));
      else if (f.pilot_id != null) assignParts.push('Unknown Pilot');
      else if (hasPilots) assignParts.push('Unknown Pilot');
      const assignHtml = assignParts.length > 0
        ? '<div class="flight-assign">' + assignParts.join(' · ') + '</div>'
        : '';

      el.innerHTML =
        '<div class="flight-item-header">' +
          '<div class="flight-date">' + fmtTime(f.start_time) + flightEditedMark(f, ['start_time', 'end_time']) +
            (dur != null ? ' <span class="flight-dur">(' + dur + ' hr)</span>' : '') + '</div>' +
          (onEdit ? '<button type="button" class="flight-edit-btn btn-icon" aria-label="Edit flight" title="Edit flight">' + FLIGHT_LIST_EDIT_HTML + '</button>' : '') +
        '</div>' +
        routeHtml + assignHtml + flightRemarksHtml(f) +
        // Shown while selected: a manual flight has nothing to draw.
        (manual ? '<div class="flight-no-track">No track recorded</div>' : '');
      if (onEdit) {
        el.querySelector('.flight-edit-btn').addEventListener('click', e => { e.stopPropagation(); onEdit(f); });
      }
      return el;
    }

    // Groups day groups (newest first) into [{ monthKey, label, days, flights }].
    function groupDaysByMonth(dayGroups) {
      const months = [];
      for (const group of dayGroups) {
        const mk = monthKeyOf(group.dayKey);
        let month = months[months.length - 1];
        if (!month || month.monthKey !== mk) months.push(month = { monthKey: mk, label: monthTitle(mk), days: [], flights: [] });
        month.days.push(group);
        for (const f of group.flights) month.flights.push(f);
      }
      return months;
    }

    // Appends flights (newest first) to list as months, each a heading over its days, and each
    // day a heading over its rows (buildItem(f) builds one). Which are open is core's
    // flight-list state: getOpen() reads it and setOpen(state) stores a change. While filtered,
    // every month and day is open, the headings have no chevron and don't toggle, and what's
    // shown doesn't count as seen (the newest days open once the filter is cleared). A closed
    // month's days are built when it's first opened. onMapAll(group, chronoFlights) maps a
    // day's flights.
    function appendFlightMonths(list, flights, { filtered, getOpen, setOpen, buildItem, onMapAll }) {
      const dayGroups = groupFlightsByDay(flights);
      const months = groupDaysByMonth(dayGroups);
      if (!filtered) setOpen(withDaysShown(getOpen(), dayGroups.map(g => g.dayKey)));
      // While filtered, a heading is only a label.
      const staticHeading = (heading, chevron) => { chevron.remove(); heading.dataset.static = 'true'; };

      const buildDay = (group, into) => {
        const expanded = isDayOpen(getOpen(), group.dayKey, filtered);
        const chronoFlights = [...group.flights].reverse();
        const { heading, chevron } = buildFlightDayHeading(group, {
          expanded,
          onMapAll: () => onMapAll(group, chronoFlights),
        });
        const body = document.createElement('div');
        body.className = 'day-flights-body';
        if (!expanded) body.style.display = 'none';
        for (const f of group.flights) body.appendChild(buildItem(f));
        if (filtered) staticHeading(heading, chevron);
        else {
          heading.addEventListener('click', () => {
            const open = !isDayOpen(getOpen(), group.dayKey, false);
            setOpen(withDayOpen(getOpen(), group.dayKey, open));
            body.style.display = open ? '' : 'none';
            chevron.setAttribute('data-open', open ? 'true' : 'false');
          });
        }
        into.appendChild(heading);
        into.appendChild(body);
      };

      for (const month of months) {
        const expanded = isMonthOpen(getOpen(), month.monthKey, filtered);
        const { heading, chevron } = buildFlightMonthHeading(month, { expanded });
        const body = document.createElement('div');
        body.className = 'month-flights-body';
        let built = false;
        const show = (open) => {
          if (open && !built) { month.days.forEach(group => buildDay(group, body)); built = true; }
          body.style.display = open ? '' : 'none';
          chevron.setAttribute('data-open', open ? 'true' : 'false');
        };
        show(expanded);
        if (filtered) staticHeading(heading, chevron);
        else {
          heading.addEventListener('click', () => {
            const open = !isMonthOpen(getOpen(), month.monthKey, false);
            setOpen(withMonthOpen(getOpen(), month.monthKey, open));
            show(open);
          });
        }
        list.appendChild(heading);
        list.appendChild(body);
      }
    }
  `;
}

/**
 * Flight list sidebar: month- and day-grouped rendering with collapsible sections,
 * per-flight selection using embedded points from the store, and shared filter.
 */
export function dashboardScriptsFlightList(): string {
  return `
    // ── Flights list ──────────────────────────────────────────────────────────
    document.getElementById('edit-flights-btn').addEventListener('click', () => openFlightEditor());

    function renderFlightList(flights, isFiltered) {
      const list = document.getElementById('flight-list');
      const empty = document.getElementById('empty-msg');

      if (flights.length === 0) {
        empty.textContent = 'No flights recorded yet.';
        empty.style.display = '';
        list.querySelectorAll('.flight-month-heading, .month-flights-body').forEach(el => el.remove());
        return;
      }

      empty.style.display = 'none';
      list.querySelectorAll('.flight-month-heading, .month-flights-body').forEach(el => el.remove());

      appendFlightMonths(list, flights, {
        filtered: isFiltered,
        getOpen: () => listOpenState,
        setOpen: (state) => { listOpenState = state; },
        buildItem: (f) => {
          const el = buildFlightItem(f, {
            active: f.id === activeFlightId,
            hasAircraft: aircraftList.length > 0,
            hasPilots: pilotList.length > 0,
            onEdit: currentUser?.role === 'admin' ? openFlightForm : null,
          });
          el.addEventListener('click', () => {
            lastUserInteractionTime = Date.now();
            selectFlight(f, el);
            sidebar.classList.remove('open');
          });
          return el;
        },
        onMapAll: (group, chronoFlights) => {
          activeDayDate = group.dayKey;
          selectDayView(chronoFlights);
          sidebar.classList.remove('open');
        },
      });
    }

    // Keeps the page's URL on the selected flight (or '/'), so it can be copied or reloaded.
    // Settings' #settings/<page> and its history state stay as they are.
    function syncFlightUrl(flight) {
      const path = flight ? flightPath(flight) : '/';
      if (location.pathname !== path) history.replaceState(history.state, '', path + location.hash);
    }

    // Opens the flight the page's URL names as a click on its row does, its month and day expanded and
    // its row scrolled to. False when it isn't in the list (yet).
    async function openLinkedFlight(key, { fit = true } = {}) {
      const flight = findFlightByKey(allFlights, key);
      if (!flight) return false;
      lastUserInteractionTime = Date.now();
      const opened = withDayShown(listOpenState, dayKey(flight.start_time));
      if (opened !== listOpenState) {
        listOpenState = opened;
        applyFilter();
      }
      const el = document.querySelector('.flight-item[data-id="' + flight.id + '"]');
      await selectFlight(flight, el, fit);
      if (el) el.scrollIntoView({ block: 'center' });
      return true;
    }

    // Select a flight and draw its track using embedded points from the store.
    // Pass fitView=false to update the route without resetting the viewport.
    async function selectFlight(flight, el, fitView = true) {
      clearDayView();
      activeDayDate = null;
      const alreadySelected = activeFlightId === flight.id;
      activeFlightId = flight.id;
      syncFlightUrl(flight);
      if (alreadySelected) return;

      document.querySelectorAll('.flight-item').forEach(e => e.classList.remove('active'));
      if (el) el.classList.add('active');

      if (activeTrack) { activeTrack.remove(); activeTrack = null; }
      activeFlightInProgress = false;
      activeLatlngs = [];
      activePointData = [];
      activePointLabels = [];
      hoverTip.remove();
      if (hoverDot) { hoverDot.remove(); hoverDot = null; }
      pinnedTip = false;

      // Remove all plane markers while in single-flight view.
      for (const [tid, marker] of Object.entries(planeMarkers)) {
        marker.remove();
        delete planeMarkers[tid];
      }

      renderedMapSig = mapDataSig();
      if ((flight.points ?? []).length === 0) { renderGroundTrails(); ensureMapView(); return; }

      // This flight is in-progress if it is the most-recent for its tracker and the tracker is airborne.
      const latestForTracker = allFlights.find(f => f.tracker_id === flight.tracker_id);
      const isLatestForTracker = latestForTracker?.id === flight.id;
      const trackerLive = liveDataByTracker[flight.tracker_id] ?? null;
      const inProgress = isLatestForTracker && (trackerLive == null || isInFlight(trackerLive));

      const drawn = drawFlightTrack(map, flight, {
        inProgress,
        // Show the red end marker only for completed older flights; for the most-recent
        // flight the plane icon serves as the position indicator.
        showEndMarker: !inProgress && !isLatestForTracker,
        // Show this tracker's plane marker whenever viewing its most-recent flight,
        // regardless of whether it is currently airborne.
        plane: (isLatestForTracker && trackerLive?.lat)
          ? { lat: trackerLive.lat, lon: trackerLive.lon, course_deg: trackerLive.course_deg, color: _trackerColor(flight.tracker_id) }
          : null,
      });

      activeTrack = drawn.shape;
      if (drawn.planeMarker) planeMarkers[flight.tracker_id] = drawn.planeMarker;
      activeLatlngs = drawn.latlngs;
      activePointData = drawn.pointData;
      activePointLabels = drawn.labels;
      activeFlightInProgress = inProgress;
      // The latest flight's plane marker gets its tracker's ground trail; any other drops it.
      renderGroundTrails();

      if (fitView) fitMapTo([...drawn.latlngs, ...trailLatlngs]);
      ensureMapView();
    }

    function applyFilter() {
      filteredFlights = allFlights.filter(f => filterStore.matchesFlight(f, activeFilters));
      renderFlightList(filteredFlights, isFilterSet(activeFilters));
    }
  `;
}
