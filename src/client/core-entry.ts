/**
 * The browser entry of @wingbeat/core (built by scripts/build-core.mjs). It assigns the
 * core functions to the global names the pages' inline scripts already call, so a script
 * string's logic can move to core without its callers changing. Glue only: anything that
 * reads the page (window.APP_SETTINGS, the clock) is bound here, and core itself takes it
 * as a parameter.
 *
 * Pages load it through coreBundleScript() (src/shared/core-bundle.ts), before their own
 * script.
 */
import * as flightEdits from '@wingbeat/core/flight-edits';
import * as flightExport from '@wingbeat/core/flight-export';
import type { FlightExportOptions } from '@wingbeat/core/flight-export';
import type { FlightCorrection, FlightEditField } from '@wingbeat/core/flight-edits';
import * as time from '@wingbeat/core/time';
import * as duty from '@wingbeat/core/duty';
import type { ComputeDutyDataOptions, DefaultDuty, DutyData, DutyDay, DutyInputFlight, DutyInterval } from '@wingbeat/core/duty';
import * as dutyPdf from '@wingbeat/core/duty-pdf';
import * as corrections from '@wingbeat/core/corrections';
import type { FlightFormFields, FlightFormTarget, FlightFormValues, FlightSaveOptions } from '@wingbeat/core/corrections';
import * as editHistory from '@wingbeat/core/edit-history';
import type { EditHistoryRow } from '@wingbeat/core/api/edit-history';
import * as filters from '@wingbeat/core/filters';
import type { FilterState } from '@wingbeat/core/filters';
import * as flightLink from '@wingbeat/core/flight-link';
import * as flightList from '@wingbeat/core/flight-list';
import * as live from '@wingbeat/core/live';
import * as maintenance from '@wingbeat/core/maintenance';
import type { MaintenanceItem } from '@wingbeat/core/maintenance';
import * as alerts from '@wingbeat/core/alerts';
import type { AlertLists } from '@wingbeat/core/alerts';
import * as regions from '@wingbeat/core/regions';
import { SPEED_THRESHOLD_KMH } from '@wingbeat/core/regions';
import type { Regions } from '@wingbeat/core/regions';
import * as accounting from '@wingbeat/core/accounting';
import type { AccountingFlight } from '@wingbeat/core/accounting';
import * as streamgraph from '@wingbeat/core/streamgraph';
import * as elevation from '@wingbeat/core/elevation';
import * as mapStyle from '@wingbeat/core/map-style';
import * as mapFeatures from '@wingbeat/core/map-features';
import * as mapLayers from '@wingbeat/core/map-layers';
import * as regionEditor from '@wingbeat/core/region-editor';
import { aircraftLabel } from '@wingbeat/core/format';
import * as settingsAccount from '@wingbeat/core/settings/account';
import * as settingsAircraft from '@wingbeat/core/settings/aircraft';
import * as settingsDutyLimits from '@wingbeat/core/settings/duty-limits';
import * as settingsGeneral from '@wingbeat/core/settings/general';
import * as settingsGetStarted from '@wingbeat/core/settings/get-started';
import * as settingsMapContent from '@wingbeat/core/settings/map-content';
import * as settingsNotifications from '@wingbeat/core/settings/notifications';
import * as settingsPilots from '@wingbeat/core/settings/pilots';
import * as settingsTrackerImport from '@wingbeat/core/settings/tracker-import';
import * as settingsTrackers from '@wingbeat/core/settings/trackers';
import * as settingsUsers from '@wingbeat/core/settings/users';
import { apiErrorMessage, createApiClient } from '@wingbeat/core/api/client';
import * as dutyApi from '@wingbeat/core/api/duty';
import * as correctionsApi from '@wingbeat/core/api/corrections';
import { getEditHistory } from '@wingbeat/core/api/edit-history';
import { getBootstrap } from '@wingbeat/core/api/bootstrap';
import * as trackersApi from '@wingbeat/core/api/trackers';
import * as aircraftApi from '@wingbeat/core/api/aircraft';
import * as pilotsApi from '@wingbeat/core/api/pilots';
import * as meApi from '@wingbeat/core/api/me';
import * as usersApi from '@wingbeat/core/api/users';
import * as basemapsApi from '@wingbeat/core/api/basemaps';
import * as overlaysApi from '@wingbeat/core/api/overlays';
import * as settingsApi from '@wingbeat/core/api/settings';
import * as webhooksApi from '@wingbeat/core/api/webhooks';
import * as regionsApi from '@wingbeat/core/api/regions';
import * as namedPointsApi from '@wingbeat/core/api/named-points';
import { createFlightStore, FLIGHT_STORE_KEY } from '@wingbeat/core/flight-store';

declare const window: {
  APP_SETTINGS: { timezone: string; appName: string };
  addEventListener(type: 'storage', listener: (e: { key: string | null }) => void): void;
};
declare const localStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void };

// Read on every call: the settings modal can change the timezone without a reload.
const tz = () => window.APP_SETTINGS.timezone;
// The clock, in Unix seconds (tests set the page's Date.now()).
const now = () => Math.floor(Date.now() / 1000);

Object.assign(globalThis, {
  // ── time: in the operator's timezone ──
  tzLocalToEpoch: (dateKey: string, hhmm?: string) => time.tzLocalToEpoch(tz(), dateKey, hhmm),
  tzDayStartUnix: (y: number, m: number, d: number) => time.tzDayStartUnix(tz(), y, m, d),
  unixToTzDateStr: (unix: number) => time.unixToTzDateStr(tz(), unix),
  unixToTzMonthKey: (unix: number) => time.unixToTzMonthKey(tz(), unix),
  unixToTzTime: (unix: number) => time.unixToTzTime(tz(), unix),
  fmtTzTime: (unix: number) => time.fmtTzTime(tz(), unix),
  fmtTzPointTime: (unix: number) => time.fmtTzPointTime(tz(), unix),
  fmtTzDate: (unix: number) => time.fmtTzDate(tz(), unix),
  fmtTzDateTime: (unix: number) => time.fmtTzDateTime(tz(), unix),
  // ── time: date keys and durations ──
  tzAddDays: time.tzAddDays,
  tzDateKey: time.tzDateKey,
  tzAddMonths: time.tzAddMonths,
  tzDateLabel: time.tzDateLabel,
  tzLongDateLabel: time.tzLongDateLabel,
  tzShortDate: time.tzShortDate,
  fmtDuration: time.fmtDuration,
  // ── flight-edits: corrections applied to tracked flights, the flight form ──
  FLIGHT_EDIT_FIELD_NAMES: flightEdits.FLIGHT_EDIT_FIELD_NAMES,
  applyFlightEdits: flightEdits.applyFlightEdits,
  flightRemarks: flightEdits.flightRemarks,
  flightFieldEdited: flightEdits.flightFieldEdited,
  flightEntrySummary: (e: FlightCorrection) => flightEdits.flightEntrySummary(tz(), e),
  flightOriginalText: (field: FlightEditField, value: unknown) => flightEdits.flightOriginalText(tz(), field, value),
  flightFormTimes: (dateKey: string, dep: string, arr: string) => flightEdits.flightFormTimes(tz(), dateKey, dep, arr),
  // ── flight-export: Settings' flights export (CSV or JSON, no track points) ──
  flightExportFile: (flights: flightEdits.EffectiveFlight[], format: 'csv' | 'json', opts?: FlightExportOptions) =>
    flightExport.flightExportFile(tz(), now(), flights, format, opts),
  // ── duty: the §135.267 duty log's rows, warnings and totals ──
  DUTY_TOTALS_FOOTNOTE: duty.DUTY_TOTALS_FOOTNOTE,
  currentDutyMonth: () => duty.currentDutyMonth(tz(), now()),
  dutyPeriodLabel: duty.dutyPeriodLabel,
  dutyRangeLabel: duty.dutyRangeLabel,
  dutyDefaultOn: duty.dutyDefaultOn,
  dutyMethodOn: duty.dutyMethodOn,
  dutyDatedNewestFirst: duty.dutyDatedNewestFirst,
  dutyDatedWhen: duty.dutyDatedWhen,
  computeDutyData: (allFlights: DutyInputFlight[], pilotId: number, pilotName: string, year: number, month: number,
                    opts?: ComputeDutyDataOptions) =>
    duty.computeDutyData(tz(), now(), allFlights, pilotId, pilotName, year, month, opts),
  dutyDayText: (day: { rest: boolean; restDesignatedAt: number | null; duty: DutyInterval | null; defaultDuty: boolean }, year: number) =>
    duty.dutyDayText(tz(), day, year),
  dutySaveConfirmText: (records: DutyDay[], keys: string[], values: Parameters<typeof duty.dutySaveConfirmText>[3]) =>
    duty.dutySaveConfirmText(tz(), records, keys, values),
  dutyRemarksText: duty.dutyRemarksText,
  dutyDayKeys: duty.dutyDayKeys,
  dutyTimesError: duty.dutyTimesError,
  dutyDefaultHint: duty.dutyDefaultHint,
  DEFAULT_DUTY_ABOUT: duty.DEFAULT_DUTY_ABOUT,
  defaultDutyTimes: duty.defaultDutyTimes,
  defaultDutyFields: (entries: DefaultDuty[], editing: DefaultDuty | null) => duty.defaultDutyFields(tz(), now(), entries, editing),
  defaultDutyRequest: duty.defaultDutyRequest,
  defaultDutyReplaceQuestion: duty.defaultDutyReplaceQuestion,
  defaultDutyRemoveQuestion: duty.defaultDutyRemoveQuestion,
  defaultDutyLine: duty.defaultDutyLine,
  dutyRestHint: (record: Parameters<typeof duty.dutyRestHint>[1]) => duty.dutyRestHint(tz(), record),
  dutyExportPresets: duty.dutyExportPresets,
  dutyExportRangeError: duty.dutyExportRangeError,
  dutyExportEarliest: (flights: DutyInputFlight[], pilotId: number, shown: number, cur: number) =>
    duty.dutyExportEarliest(tz(), flights, pilotId, shown, cur),
  // ── duty-pdf: the duty log PDF's Typst source and file name ──
  dutyLogTypstSource: (input: DutyData | DutyData[]) => dutyPdf.dutyLogTypstSource(tz(), now(), input, window.APP_SETTINGS.appName),
  dutyLogPdfName: dutyPdf.dutyLogPdfName,
  // ── corrections: the flight editor's requests and the flight form's validation ──
  flightRef: corrections.flightRef,
  flightAssignmentRequest: corrections.flightAssignmentRequest,
  flightFlagsRequest: corrections.flightFlagsRequest,
  BULK_FLAGS: corrections.BULK_FLAGS,
  bulkFlagActions: corrections.bulkFlagActions,
  bulkRemoveQuestion: corrections.bulkRemoveQuestion,
  bulkAssignChoices: corrections.bulkAssignChoices,
  flightFormTimesOf: (fields: Pick<FlightFormFields, 'date' | 'dep' | 'arr'>) => corrections.flightFormTimesOf(tz(), fields),
  flightTimesChanged: corrections.flightTimesChanged,
  readFlightForm: (fields: FlightFormFields, target: FlightFormTarget) => corrections.readFlightForm(tz(), fields, target),
  flightSaveRequest: (v: FlightFormValues, target: FlightFormTarget, opts: FlightSaveOptions) =>
    corrections.flightSaveRequest(v, target, opts),
  // ── edit-history: the forms' "Last changed by …" and conflict text ──
  editConflictText: (conflict: { at: number; user_name?: string | null }) => editHistory.editConflictText(tz(), conflict),
  lastEditText: (h: EditHistoryRow, prev?: EditHistoryRow | null) => editHistory.lastEditText(tz(), h, prev),
  flightHistoryRef: editHistory.flightHistoryRef,
  dutyDayHistoryRef: editHistory.dutyDayHistoryRef,
  defaultDutyHistoryRef: editHistory.defaultDutyHistoryRef,
  DUTY_METHOD_HISTORY_REF: editHistory.DUTY_METHOD_HISTORY_REF,
  // ── filters: the flight filter's state and test (persisted by filters.ts) ──
  emptyFilterState: filters.emptyFilterState,
  normalizeFilterState: filters.normalizeFilterState,
  flightMatchesFilters: (flight: Parameters<typeof filters.matchesFlight>[1], state: FilterState) =>
    filters.matchesFlight(tz(), flight, state),
  isFilterSet: filters.isFilterSet,
  // ── flight-list: the flight list's months and which months and days it shows open ──
  NOTHING_OPEN: flightList.NOTHING_OPEN,
  monthKeyOf: flightList.monthKeyOf,
  monthTitle: flightList.monthTitle,
  monthSummary: flightList.monthSummary,
  withDaysShown: flightList.withDaysShown,
  withMonthOpen: flightList.withMonthOpen,
  withDayOpen: flightList.withDayOpen,
  withDayShown: flightList.withDayShown,
  isMonthOpen: flightList.isMonthOpen,
  isDayOpen: flightList.isDayOpen,
  // ── live: the status cards' and Live view's rules (the threshold is the server's) ──
  trackerLiveData: live.trackerLiveData,
  trackerColor: live.trackerColor,
  trackerLabel: live.trackerLabel,
  dayFlightNumbers: live.dayFlightNumbers,
  groupEndMarkers: live.groupEndMarkers,
  nearestPointIdx: live.nearestPointIdx,
  pickedPointDetails: (lat: number, lon: number, point: live.PickedPoint | null,
                       tracker: Parameters<typeof live.pickedPointDetails>[4], pilotName: string | null | undefined) =>
    live.pickedPointDetails(tz(), lat, lon, point, tracker, pilotName),
  locationDetails: (tracker: Parameters<typeof live.locationDetails>[1], d: Parameters<typeof live.locationDetails>[2], pilotName: string | null | undefined) =>
    live.locationDetails(now(), tracker, d, pilotName),
  isInFlight: (d: Parameters<typeof live.isInFlight>[1]) => live.isInFlight(SPEED_THRESHOLD_KMH, d),
  groundTrail: (d: Parameters<typeof live.groundTrail>[1]) => live.groundTrail(SPEED_THRESHOLD_KMH, d),
  isGpsFresh: (gpsTime: number) => live.isGpsFresh(now(), gpsTime),
  isFlightInProgress: (flight: Parameters<typeof live.isFlightInProgress>[1], flights: Parameters<typeof live.isFlightInProgress>[2],
                       liveByTracker: Parameters<typeof live.isFlightInProgress>[3]) =>
    live.isFlightInProgress(SPEED_THRESHOLD_KMH, flight, flights, liveByTracker),
  nextLivePoll: (liveByTracker: Parameters<typeof live.nextLivePoll>[2], lastKnownGarminTime: number | null) =>
    live.nextLivePoll(SPEED_THRESHOLD_KMH, now(), liveByTracker, lastKnownGarminTime),
  sameTrackedFlight: live.sameTrackedFlight,
  // ── flight-link: a flight's URL ──
  flightPath: flightLink.flightPath,
  parseFlightPath: flightLink.parseFlightPath,
  findFlightByKey: flightLink.findFlightByKey,
  // ── maintenance: estimated meters, each schedule item's status, and the aircraft page's meter forms ──
  _estimatedMeter: maintenance.estimatedMeter,
  meterReadingInput: maintenance.meterReadingInput,
  correctionFactorInput: maintenance.correctionFactorInput,
  meterReadingRequest: maintenance.meterReadingRequest,
  correctionFactorRequest: maintenance.correctionFactorRequest,
  correctionProposal: maintenance.correctionProposal,
  correctionProposalText: maintenance.correctionProposalText,
  CORRECTION_FACTOR_RANGE: maintenance.CORRECTION_FACTOR_RANGE,
  METER_NAMES: maintenance.METER_NAMES,
  meterHours: maintenance.meterHours,
  meterEstimateText: maintenance.meterEstimateText,
  maintenanceBadge: maintenance.maintenanceBadge,
  maintenanceStatusTone: maintenance.maintenanceStatusTone,
  maintenanceItemFields: (item?: MaintenanceItem) => maintenance.maintenanceItemFields(tz(), item),
  maintenanceItemProblem: maintenance.maintenanceItemProblem,
  maintenanceItem: (f: maintenance.MaintenanceItemFields, base: MaintenanceItem | { id: string }) => maintenance.maintenanceItem(tz(), f, base),
  maintenanceItemId: maintenance.maintenanceItemId,
  maintenanceItemRequest: maintenance.maintenanceItemRequest,
  maintenanceItemDeleteRequest: maintenance.maintenanceItemDeleteRequest,
  maintenanceItemDeleteQuestion: maintenance.maintenanceItemDeleteQuestion,
  _maintenanceStatus: (item: MaintenanceItem, estHobbs: number | null, estTach: number | null) =>
    maintenance.maintenanceStatus(tz(), now(), item, estHobbs, estTach),
  // ── alerts: the dashboard's alerts feed (its rows' HTML is in alerts.ts) ──
  computeAlertsFor: (lists: AlertLists) => alerts.computeAlerts(tz(), now(), lists),
  alertText: alerts.alertText,
  // ── regions: distances and a circle's ring (the analytics page holds REGIONS and passes
  // it to the …In functions) ──
  haversineKm: regions.haversineKm,
  circleRing: regions.circleRing,
  // ── accounting: the overall totals, the months and a total's region rows ──
  accountingOverallIn: accounting.accountingOverall,
  accountingMonthsIn: (r: Regions, flights: AccountingFlight[]) => accounting.accountingMonths(tz(), r, flights),
  accountingRegionRowsIn: accounting.accountingRegionRows,
  accountingHoursLabel: accounting.accountingHoursLabel,
  accountingMonthLabel: accounting.accountingMonthLabel,
  ACCOUNTING_NO_COMPLETED: accounting.ACCOUNTING_NO_COMPLETED,
  ACCOUNTING_NO_FLIGHTS: accounting.ACCOUNTING_NO_FLIGHTS,
  // ── streamgraph: the stream graph's model up to now (analytics' buckets), its colors and its geometry ──
  streamGraphIn: (r: Regions, flights: AccountingFlight[], opts: streamgraph.StreamOptions) =>
    streamgraph.streamGraph(tz(), r, flights, now(), opts),
  streamHomeBaseLabel: streamgraph.streamHomeBaseLabel,
  streamBandPaths: streamgraph.streamBandPaths,
  streamYTicks: streamgraph.streamYTicks,
  streamXTicks: streamgraph.streamXTicks,
  streamBucketAt: streamgraph.streamBucketAt,
  streamBucketValues: streamgraph.streamBucketValues,
  // ── elevation: DEM tile math, Terrarium decoding and the tint's color ramp ──
  demZoomFor: elevation.demZoomFor,
  latLngToTilePixel: elevation.latLngToTilePixel,
  decodeTerrarium: elevation.decodeTerrarium,
  elevationSetting: elevation.elevationSetting,
  // ── map-style, map-layers, map-features: the MapLibre maps' style, the layers over it and what they draw (maplibre.ts) ──
  availableBasemaps: mapStyle.availableBasemaps,
  chosenBasemap: mapStyle.chosenBasemap,
  isStyleSource: mapStyle.isStyleSource,
  mapStyle: mapStyle.mapStyle,
  parseMapColors: mapStyle.parseMapColors,
  mapColorOf: mapStyle.mapColorOf,
  withMapColor: mapStyle.withMapColor,
  mapColorPercent: mapStyle.mapColorPercent,
  isColorCorrected: mapStyle.isColorCorrected,
  defaultMapView: mapFeatures.defaultMapView,
  lngLatBounds: mapFeatures.lngLatBounds,
  lineFeature: mapFeatures.lineFeature,
  pointFeature: mapFeatures.pointFeature,
  flightTrackFeatures: mapFeatures.flightTrackFeatures,
  dayTrackFeatures: mapFeatures.dayTrackFeatures,
  groundTrailFeatures: mapFeatures.groundTrailFeatures,
  endpointHeatFeatures: mapFeatures.endpointHeatFeatures,
  routeHeatFeature: mapFeatures.routeHeatFeature,
  flightLineFeatures: mapFeatures.flightLineFeatures,
  regionBoundFeatures: mapFeatures.regionBoundFeatures,
  trackLayer: mapLayers.trackLayer,
  trailLayer: mapLayers.trailLayer,
  positionLayer: mapLayers.positionLayer,
  elevationReliefLayer: mapLayers.elevationReliefLayer,
  elevationReferenceLayer: mapLayers.elevationReferenceLayer,
  endpointHeatSource: mapLayers.endpointHeatSource,
  endpointHeatLayer: mapLayers.endpointHeatLayer,
  routeHeatLayer: mapLayers.routeHeatLayer,
  flightLinesLayer: mapLayers.flightLinesLayer,
  regionFillLayer: mapLayers.regionFillLayer,
  regionOutlineLayer: mapLayers.regionOutlineLayer,
  editorDotLayer: mapLayers.editorDotLayer,
  editorDraftLineLayer: mapLayers.editorDraftLineLayer,
  ELEVATION_DEM_SOURCE: mapLayers.ELEVATION_DEM_SOURCE,
  // ── settings (a module per page): the tracker history import's windows; the General page's timezones, Save
  //    and timezone-change warning; the Account page's device and email rows; the Pilots,
  //    Aircraft, Trackers, Users, Notifications and Map Content pages' ──
  trackerImportWindows: (from: string) => settingsTrackerImport.importWindows(tz(), now(), from),
  trackerImportDefaultFrom: () => settingsTrackerImport.importDefaultFrom(tz(), now()),
  trackerImportWarning: settingsTrackerImport.trackerImportWarning,
  runTrackerImport: settingsTrackerImport.runTrackerImport,
  TRACKER_IMPORT_ABOUT: settingsTrackerImport.TRACKER_IMPORT_ABOUT,
  timezoneChangeWarning: settingsGeneral.timezoneChangeWarning,
  generalSettingsRequest: settingsGeneral.generalSettingsRequest,
  generalSettingsProblem: settingsGeneral.generalSettingsProblem,
  beaconSettingsRequest: settingsGeneral.beaconSettingsRequest,
  mapViewPickerStart: settingsGeneral.mapViewPickerStart,
  mapViewFields: settingsGeneral.mapViewFields,
  mapViewReadout: settingsGeneral.mapViewReadout,
  timezoneChoices: settingsGeneral.timezoneChoices,
  userDetail: settingsUsers.userDetail,
  userEditable: settingsUsers.userEditable,
  userDeletable: settingsUsers.userDeletable,
  userDeleteQuestion: settingsUsers.userDeleteQuestion,
  userPilotChoices: settingsUsers.userPilotChoices,
  inviteDetail: (invite: Parameters<typeof settingsUsers.inviteDetail>[1]) => settingsUsers.inviteDetail(tz(), invite),
  invitePath: settingsUsers.invitePath,
  inviteRequest: settingsUsers.inviteRequest,
  inviteLinkTitle: settingsUsers.inviteLinkTitle,
  DUTY_METHOD_CHOICES: settingsDutyLimits.DUTY_METHOD_CHOICES,
  dutyMethodName: settingsDutyLimits.dutyMethodName,
  dutyMethodFields: (methods: Parameters<typeof settingsDutyLimits.dutyMethodFields>[2], editing: Parameters<typeof settingsDutyLimits.dutyMethodFields>[3]) =>
    settingsDutyLimits.dutyMethodFields(tz(), now(), methods, editing),
  dutyMethodRequest: settingsDutyLimits.dutyMethodRequest,
  dutyMethodReplaceQuestion: settingsDutyLimits.dutyMethodReplaceQuestion,
  dutyMethodRemoveQuestion: settingsDutyLimits.dutyMethodRemoveQuestion,
  DEVICE_LINK_TITLE: settingsAccount.DEVICE_LINK_TITLE,
  deviceLabel: settingsAccount.deviceLabel,
  deviceDetail: (session: { last_seen_at: number }) => settingsAccount.deviceDetail(tz(), session),
  deviceRenameRequest: settingsAccount.deviceRenameRequest,
  pendingEmailDetail: (pending: { expires_at: number }) => settingsAccount.pendingEmailDetail(tz(), pending),
  emailAddRequest: settingsAccount.emailAddRequest,
  pilotDetail: (pilot: { default_duties: DefaultDuty[] }) => settingsPilots.pilotDetail(tz(), now(), pilot),
  pilotNameRequest: settingsPilots.pilotNameRequest,
  aircraftLabel,
  aircraftNameInput: settingsAircraft.aircraftNameInput,
  beaconMinorInput: settingsAircraft.beaconMinorInput,
  aircraftAddRequest: settingsAircraft.aircraftAddRequest,
  trackerDetail: settingsTrackers.trackerDetail,
  trackerAssignable: settingsTrackers.trackerAssignable,
  trackerUpdateRequest: settingsTrackers.trackerUpdateRequest,
  trackerCreateRequest: settingsTrackers.trackerCreateRequest,
  trackerCreateQuestion: settingsTrackers.trackerCreateQuestion,
  trackerHasAccessCode: settingsTrackers.trackerHasAccessCode,
  NEW_TRACKER_TYPE: settingsTrackers.NEW_TRACKER_TYPE,
  trackerAssignmentsAdded: settingsTrackers.trackerAssignmentsAdded,
  trackerAfterUpdate: settingsTrackers.trackerAfterUpdate,
  applyAssignmentOffer: settingsTrackers.applyAssignmentOffer,
  trackerDeleteQuestion: settingsTrackers.trackerDeleteQuestion,
  gapAlertRequest: settingsNotifications.gapAlertRequest,
  pushoverTokenRequest: settingsNotifications.pushoverTokenRequest,
  webhookTitle: settingsNotifications.webhookTitle,
  webhookDetail: (hook: Parameters<typeof settingsNotifications.webhookDetail>[1]) => settingsNotifications.webhookDetail(tz(), hook),
  webhookCreateRequest: settingsNotifications.webhookCreateRequest,
  webhookToggleRequest: settingsNotifications.webhookToggleRequest,
  webhookDeleteQuestion: settingsNotifications.webhookDeleteQuestion,
  basemapKindName: settingsMapContent.basemapKindName,
  basemapUrlLabel: settingsMapContent.basemapUrlLabel,
  basemapRequest: settingsMapContent.basemapRequest,
  basemapMoveRequest: settingsMapContent.basemapMoveRequest,
  tileLayerFields: settingsMapContent.tileLayerFields,
  tileLayerDeleteQuestion: settingsMapContent.tileLayerDeleteQuestion,
  overlayDetail: settingsMapContent.overlayDetail,
  OVERLAY_BASEMAP_CHOICES: settingsMapContent.OVERLAY_BASEMAP_CHOICES,
  overlayBasemapChoice: settingsMapContent.overlayBasemapChoice,
  overlayBasemapDefaults: settingsMapContent.overlayBasemapDefaults,
  overlayRequest: settingsMapContent.overlayRequest,
  TILE_LOOKUP_NO_URL: settingsMapContent.TILE_LOOKUP_NO_URL,
  TILE_LOOKUP_BUSY: settingsMapContent.TILE_LOOKUP_BUSY,
  tileLookupResult: settingsMapContent.tileLookupResult,
  tileLookupError: settingsMapContent.tileLookupError,
  namedPointsList: settingsMapContent.namedPointsList,
  namedPointFields: settingsMapContent.namedPointFields,
  namedPointRequest: settingsMapContent.namedPointRequest,
  namedPointCreateRequest: settingsMapContent.namedPointCreateRequest,
  namedPointDeleteQuestion: settingsMapContent.namedPointDeleteQuestion,
  // The regions editor's model (shared vertices) and wording.
  RegionTopology: regionEditor.RegionTopology,
  REGION_DRAW_HINT: regionEditor.REGION_DRAW_HINT,
  REGION_SHARED_HINT: regionEditor.REGION_SHARED_HINT,
  REGION_NOT_EDITABLE: regionEditor.REGION_NOT_EDITABLE,
  REGION_MERGE_REACH: regionEditor.REGION_MERGE_REACH,
  REGION_SNAP_REACH: regionEditor.REGION_SNAP_REACH,
  regionDeleteQuestion: regionEditor.regionDeleteQuestion,
  setupSteps: settingsGetStarted.setupSteps,
  setupCounts: settingsGetStarted.setupCounts,
  setupDismissRequest: settingsGetStarted.setupDismissRequest,
  TRACKER_CREDENTIALS_CLEARED: settingsTrackers.TRACKER_CREDENTIALS_CLEARED,
  testFeedRequest: settingsTrackers.testFeedRequest,
  testFeedResult: (r: trackersApi.TestFeedResponse) => settingsTrackers.testFeedResult(tz(), r),
  testFeedError: settingsTrackers.testFeedError,
  TEST_FEED_NO_URL: settingsTrackers.TEST_FEED_NO_URL,
  TEST_FEED_CHECKING: settingsTrackers.TEST_FEED_CHECKING,
});

// ── flight-store: the page's one store, cached in localStorage ──
// The page's API client. Warn-only: a response that doesn't match its schema is logged and
// used anyway, until a release shows no mismatches (docs/mobile-app-plan.md, "The API
// contract"). Same-origin, so the session cookie goes with it.
const api = createApiClient({ mismatch: 'warn' });

Object.assign(globalThis, {
  apiErrorMessage,
  // The pages' lists: the dashboard's first load, and each list again after a settings change.
  fetchBootstrap: () => getBootstrap(api),
  fetchTrackers: () => trackersApi.getTrackers(api),
  fetchAircraft: () => aircraftApi.getAircraft(api),
  fetchPilots: () => pilotsApi.getPilots(api),
  fetchOverlays: () => overlaysApi.getOverlays(api),
  fetchBasemaps: () => basemapsApi.getBasemaps(api),
  // The signed-in user, their devices and their account (Settings; the dashboard's heartbeat).
  fetchMe: () => meApi.getMe(api),
  fetchSessions: () => meApi.getSessions(api),
  renameSession: (id: number, body: meApi.SessionRenameRequest) => meApi.renameSession(api, id, body),
  deleteSession: (id: number) => meApi.deleteSession(api, id),
  createDeviceLink: () => meApi.createDeviceLink(api),
  fetchMyEmails: () => meApi.getMyEmails(api),
  addMyEmail: (body: usersApi.EmailAddRequest) => meApi.addMyEmail(api, body),
  removeMyEmail: (emailId: number) => meApi.removeMyEmail(api, emailId),
  pingSession: () => meApi.pingSession(api),
  deleteMe: () => meApi.deleteMe(api),
  // Settings' writes and admin reads (the trackers, aircraft, pilots, users, overlays,
  // settings and webhooks route groups).
  createTracker: (body: trackersApi.TrackerCreateRequest) => trackersApi.createTracker(api, body),
  updateTracker: (id: number, body: trackersApi.TrackerUpdateRequest) => trackersApi.updateTracker(api, id, body),
  deleteTracker: (id: number) => trackersApi.deleteTracker(api, id),
  testTrackerFeed: (body: trackersApi.TestFeedRequest) => trackersApi.testTrackerFeed(api, body),
  importTrackerHistory: (id: number, d1: string, d2: string | null) => trackersApi.importTrackerHistory(api, id, d1, d2),
  geocodeTracker: (id: number) => trackersApi.geocodeTracker(api, id),
  fetchTrackerUnassigned: (id: number) => trackersApi.getTrackerUnassigned(api, id),
  applyTrackerAssignment: (id: number, body: trackersApi.ApplyAssignmentRequest) => trackersApi.applyTrackerAssignment(api, id, body),
  createAircraft: (body: aircraftApi.AircraftCreateRequest) => aircraftApi.createAircraft(api, body),
  updateAircraft: (tail: string, body: aircraftApi.AircraftUpdateRequest) => aircraftApi.updateAircraft(api, tail, body),
  createPilot: (body: pilotsApi.PilotCreateRequest) => pilotsApi.createPilot(api, body),
  updatePilot: (id: number, body: pilotsApi.PilotUpdateRequest) => pilotsApi.updatePilot(api, id, body),
  fetchUsers: () => usersApi.getUsers(api),
  updateUser: (id: number, body: usersApi.UserUpdateRequest) => usersApi.updateUser(api, id, body),
  deleteUser: (id: number) => usersApi.deleteUser(api, id),
  addUserEmail: (id: number, body: usersApi.EmailAddRequest) => usersApi.addUserEmail(api, id, body),
  removeUserEmail: (id: number, emailId: number) => usersApi.removeUserEmail(api, id, emailId),
  fetchInvites: () => usersApi.getInvites(api),
  createInvite: (body: usersApi.InviteRequest) => usersApi.createInvite(api, body),
  deleteInvite: (id: number) => usersApi.deleteInvite(api, id),
  createBasemap: (body: basemapsApi.BasemapRequest) => basemapsApi.createBasemap(api, body),
  updateBasemap: (id: number, body: basemapsApi.BasemapRequest) => basemapsApi.updateBasemap(api, id, body),
  reorderBasemaps: (body: basemapsApi.BasemapOrderRequest) => basemapsApi.reorderBasemaps(api, body),
  deleteBasemap: (id: number) => basemapsApi.deleteBasemap(api, id),
  createOverlay: (body: overlaysApi.OverlayRequest) => overlaysApi.createOverlay(api, body),
  updateOverlay: (id: number, body: overlaysApi.OverlayRequest) => overlaysApi.updateOverlay(api, id, body),
  deleteOverlay: (id: number) => overlaysApi.deleteOverlay(api, id),
  fetchTileMetadata: (url: string) => overlaysApi.getTileMetadata(api, url),
  fetchSettings: () => settingsApi.getSettings(api),
  patchSettings: (body: settingsApi.SettingsRequest) => settingsApi.patchSettings(api, body),
  fetchDutyRecordCounts: () => settingsApi.getDutyRecordCounts(api),
  fetchWebhooks: () => webhooksApi.getWebhooks(api),
  createWebhook: (body: webhooksApi.WebhookCreateRequest) => webhooksApi.createWebhook(api, body),
  updateWebhook: (id: number, body: webhooksApi.WebhookUpdateRequest) => webhooksApi.updateWebhook(api, id, body),
  deleteWebhook: (id: number) => webhooksApi.deleteWebhook(api, id),
  // The map's regions and named points: every page reads them, Settings' editors write them.
  fetchRegions: () => regionsApi.getRegions(api),
  createRegion: (body: regionsApi.RegionRequest) => regionsApi.createRegion(api, body),
  updateRegion: (id: number, body: regionsApi.RegionRequest) => regionsApi.updateRegion(api, id, body),
  deleteRegion: (id: number) => regionsApi.deleteRegion(api, id),
  importRegions: (body: regionsApi.FeatureCollectionImportRequest) => regionsApi.importRegions(api, body),
  fetchNamedPoints: () => namedPointsApi.getNamedPoints(api),
  createNamedPoint: (body: namedPointsApi.NamedPointCreateRequest) => namedPointsApi.createNamedPoint(api, body),
  updateNamedPoint: (id: number, body: namedPointsApi.NamedPointUpdateRequest) => namedPointsApi.updateNamedPoint(api, id, body),
  deleteNamedPoint: (id: number) => namedPointsApi.deleteNamedPoint(api, id),
  importNamedPoints: (body: regionsApi.FeatureCollectionImportRequest) => namedPointsApi.importNamedPoints(api, body),
  // The duty log's reads and writes (the duty route group).
  fetchDutyLog: (pilotId: number | string) => dutyApi.getDutyLog(api, pilotId),
  fetchDutyMethods: () => dutyApi.getDutyMethods(api),
  putDutyDays: (pilotId: number | string, body: dutyApi.DutyDaysRequest) => dutyApi.putDutyDays(api, pilotId, body),
  clearDutyDays: (pilotId: number | string, body: dutyApi.DutyDaysClearRequest) => dutyApi.clearDutyDays(api, pilotId, body),
  putDefaultDuty: (pilotId: number | string, body: dutyApi.DefaultDutyRequest) => dutyApi.putDefaultDuty(api, pilotId, body),
  deleteDefaultDuty: (pilotId: number | string, date: string, baseHistoryId?: number | null) =>
    dutyApi.deleteDefaultDuty(api, pilotId, date, baseHistoryId),
  putDutyMethod: (body: dutyApi.DutyMethodRequest) => dutyApi.putDutyMethod(api, body),
  deleteDutyMethod: (date: string, baseHistoryId?: number | null) => dutyApi.deleteDutyMethod(api, date, baseHistoryId),
  // The flight editor's writes (the corrections route group).
  saveFlightCorrection: (body: correctionsApi.CorrectionRequest) => correctionsApi.saveFlightCorrection(api, body),
  updateManualFlight: (id: number, body: correctionsApi.CorrectionRequest) => correctionsApi.updateManualFlight(api, id, body),
  deleteFlightCorrection: (id: number, baseHistoryId?: number | null) => correctionsApi.deleteFlightCorrection(api, id, baseHistoryId),
  setFlightFlags: (body: correctionsApi.BulkFlagsRequest) => correctionsApi.setFlightFlags(api, body),
  setFlightAssignment: (body: correctionsApi.AssignmentRequest) => correctionsApi.setFlightAssignment(api, body),
  // A record's edit history (the forms' "Last changed by …").
  fetchEditHistory: (entities: string | string[], key: string, limit?: number) => getEditHistory(api, entities, key, limit),
  flightStore: createFlightStore({
    // Read when used, not now: tests swap the page's localStorage.
    storage: {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
    },
    client: api,
    flightThresholdKmh: SPEED_THRESHOLD_KMH,
    // Another tab saved its copy.
    watchExternalChanges: (onChange) => window.addEventListener('storage', (e) => {
      if (e.key === FLIGHT_STORE_KEY) onChange();
    }),
  }),
});
