/**
 * A settings section's rows from useLoaded once they've loaded; a spinner until then, or why
 * the load failed.
 */
import type { ReactNode } from 'react';
import { ProgressView } from '@expo/ui/swift-ui';
import { DetailRow } from './detail-row';
import type { Loaded } from './use-loaded';

export function LoadedRows<T>({ loaded, what, children }: {
  loaded: Pick<Loaded<T>, 'data' | 'failed'>;
  /** What failed to load, in "Couldn’t load …" ("your devices"). */
  what: string;
  children: (data: T) => ReactNode;
}) {
  if (loaded.data) return children(loaded.data);
  if (loaded.failed) return <DetailRow title={`Couldn’t load ${what}`} detail={loaded.failed} />;
  return <ProgressView />;
}
