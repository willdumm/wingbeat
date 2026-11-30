/**
 * The settings route group's request schema (api/settings.ts has the responses and the
 * client calls), which the Worker validates its write with (src/index.ts). In its own module
 * so the browser bundle, which only needs its type, doesn't ship it.
 */
import * as z from 'zod/mini';

/**
 * PATCH /api/settings: settings by key, each a string or a number. Every key is kept (not
 * stripped), since the handler refuses one it doesn't know, and checks each value.
 */
export const SettingsRequest = z.record(z.string(), z.union([z.string(), z.number()]));

export type SettingsRequest = z.input<typeof SettingsRequest>;

/** The longest instance name PATCH /api/settings takes (app_name, trimmed; at least 1 character). */
export const APP_NAME_MAX_LENGTH = 60;

/** The numeric settings' ranges, inclusive, as PATCH /api/settings checks them. */
export const SETTING_NUMBER_RANGES: Record<string, [number, number]> = {
  map_default_lat: [-90, 90],
  map_default_lng: [-180, 180],
  map_default_zoom: [0, 22],
  gap_alert_minutes: [0, 1_000_000],
  gap_alert_stop_minutes: [0, 1_000_000],
};
