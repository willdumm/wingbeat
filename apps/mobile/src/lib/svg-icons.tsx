/**
 * Icons drawn with react-native-svg, for what's repeated in a long list: plain native views,
 * cheap to mount, unlike an SFIcon's SwiftUI Host (docs/mobile-design-principles.md, "Icons
 * in long lists"). Colors come from the caller's useTokens().
 */
import Svg, { Circle, Path } from 'react-native-svg';

/** A disclosure chevron, pointing right when closed and down when open. */
export function Chevron({ open, size, color }: { open: boolean; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 12 12" style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
      <Path d="M4.5 2.5 L8 6 L4.5 9.5" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

/** Select mode's check mark circle: filled with a check when checked, an outline when not. */
export function CheckCircle({ checked, color, check, outline }: { checked: boolean; color: string; check: string; outline: string }) {
  return (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      {checked ? (
        <>
          <Circle cx={11} cy={11} r={11} fill={color} />
          <Path d="M6.5 11.2 L9.6 14.2 L15.5 8" stroke={check} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      ) : <Circle cx={11} cy={11} r={10.25} stroke={outline} strokeWidth={1.5} fill="none" />}
    </Svg>
  );
}

/**
 * A warning's filled triangle with its exclamation mark cut out (an even-odd hole, so the
 * row's background shows through whatever it is). The row's label says "Warning" to VoiceOver.
 */
export function WarningTriangle({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 14 14" style={{ marginTop: 1 }}>
      <Path fill={color} fillRule="evenodd"
        d="M7 0.8 L13.6 12.6 H0.4 Z M6.25 4.6 H7.75 V8.7 H6.25 Z M6.25 9.8 H7.75 V11.3 H6.25 Z" />
    </Svg>
  );
}
