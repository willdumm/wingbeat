/**
 * The presence module (ios/PresenceEngine.swift): passive matching's data-collection test
 * (docs/mobile-app-plan.md, Decision 5, "Iteration 1"). It monitors the fleet's beacons with
 * CLMonitor, records location around them, and queues every event on disk; the app uploads the
 * queue (src/lib/presence.ts). iOS 17 and later only: `presence` is null on Android and in a
 * build without the module, and isSupported() is false below iOS 17.
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo';
import type { PresenceEvent } from '@wingbeat/core/api/presence';

/** A beacon the module monitors for: the aircraft's minor, and its tail for the log. */
export interface PresenceBeaconConfig {
  minor: number;
  tail: string;
}

/** What configure() stores: the account its events go to and the fleet's beacons. */
export interface PresenceConfig {
  accountId: string;
  host: string;
  uuid: string;
  major: number;
  beacons: PresenceBeaconConfig[];
}

/** The last upload attempt (lib/presence-upload.ts). */
export interface PresenceUploadInfo {
  t: number;
  stored?: number;
  sent?: number;
  /** Events the server refused as invalid, dropped so the rest could go. */
  rejected?: number;
  /** Their IDs, and the server's reason for the last of them. */
  rejectedIds?: string[];
  rejectedError?: string;
  error?: string;
}

/** Location permission (PresenceEngine.authorizationName). */
export type PresenceAuthorization = 'not_determined' | 'when_in_use' | 'always' | 'denied' | 'restricted' | 'unknown';
/** Bluetooth's state (PresenceEngine.bluetoothName). */
export type PresenceBluetooth = 'on' | 'off' | 'unauthorized' | 'unsupported' | 'resetting' | 'unknown' | 'not_checked';

export interface PresenceStatus extends Partial<PresenceConfig> {
  supported: boolean;
  enabled?: boolean;
  authorization?: PresenceAuthorization;
  precise?: boolean;
  /** not_checked before it's switched on */
  bluetooth?: PresenceBluetooth;
  backgroundRefresh?: boolean;
  locationActive?: boolean;
  queueSize?: number;
  /** Events lost: not storable as JSON, or pushed out of a full queue. */
  dropped?: number;
  /** Writes of the queue file that failed (its events stay queued in memory for the next one). */
  writeFailures?: number;
  conditions?: { identifier: string; minor?: number; state: string }[];
  lastUpload?: PresenceUploadInfo;
}

/** An event as recorded: the shape POST /api/presence/events takes. */
export type RecordedPresenceEvent = PresenceEvent & { id: string; t: number };

interface PresenceModule {
  isSupported(): boolean;
  getStatus(): Promise<PresenceStatus>;
  configure(config: PresenceConfig): Promise<void>;
  setEnabled(on: boolean): Promise<void>;
  requestAlwaysAuthorization(): Promise<PresenceAuthorization | 'unsupported'>;
  peekQueue(limit: number): Promise<RecordedPresenceEvent[]>;
  removeFromQueue(ids: string[]): Promise<number>;
  recentEvents(limit: number): Promise<RecordedPresenceEvent[]>;
  noteUpload(info: PresenceUploadInfo): Promise<void>;
  addListener(event: 'onChange', listener: () => void): EventSubscription;
}

const native = requireOptionalNativeModule<PresenceModule>('WingbeatPresence');

/** The module, where this phone can run it (a build with it, on iOS 17 or later); else null. */
export const presence: PresenceModule | null = native && native.isSupported() ? native : null;
