/**
 * A QR code of text (a sign-in or invite link, for another phone's camera or the app's
 * scanner), drawn with react-native-svg from toqr's modules. Dark on white in either theme,
 * with the 4-module quiet zone scanners expect, since a light-on-dark code doesn't scan everywhere.
 */
import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { toQR } from 'toqr';

const QUIET = 4;
// Fixed, not theme tokens: a code must be dark on light to scan, in either theme.
const QR_LIGHT = '#fff';
const QR_DARK = '#000';

export function QrCode({ text, size = 200 }: { text: string; size?: number }) {
  // toqr's modules are row-major, 1 for dark, in a square.
  const { n, d } = useMemo(() => {
    const modules = toQR(text);
    const n = Math.sqrt(modules.length);
    let d = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) if (modules[y * n + x]) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
    }
    return { n, d };
  }, [text]);
  const extent = n + 2 * QUIET;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${extent} ${extent}`} accessibilityLabel="QR code">
      <Rect width={extent} height={extent} fill={QR_LIGHT} />
      <Path d={d} fill={QR_DARK} />
    </Svg>
  );
}
