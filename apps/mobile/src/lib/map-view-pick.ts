/**
 * General's Set from Map hands the view it picked back to General's form, which is under it on
 * the Settings stack: the form listens while it's mounted, and the picker calls mapViewPicked.
 * A pick with General unmounted (no listener) is dropped.
 */
import type { MapView } from '@wingbeat/core/map-features';

let listener: ((view: MapView) => void) | null = null;

/** Listens for the picked view; returns the function that stops listening. */
export function onMapViewPicked(fn: (view: MapView) => void): () => void {
  listener = fn;
  return () => { if (listener === fn) listener = null; };
}

export const mapViewPicked = (view: MapView) => listener?.(view);
