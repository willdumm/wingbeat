/**
 * Units for speeds and altitudes, as every client shows them. Self-contained: the
 * dashboard embeds them in its page script with toString() (src/dashboard/scripts/helpers.ts).
 */

/** A count and its noun ("1 region", "3 regions"), in en-US numbers. */
export const plural = (n: number, one: string, many: string): string => n.toLocaleString('en-US') + ' ' + (n === 1 ? one : many);

export function toKnots(kmh: number): string {
  return (kmh * 0.539957).toFixed(1) + ' kt';
}

export function toFeet(m: number): string {
  return Math.round(m * 3.28084).toLocaleString() + ' ft';
}
