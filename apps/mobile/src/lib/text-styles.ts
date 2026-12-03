/**
 * The app's shared text styles: a title in the primary color, a detail in the secondary, a
 * chevron in the tertiary, footnote-sized, and BODY for a symbol in a list row, which an
 * `Image` would otherwise draw at a fixed 24 pt rather than the row's text size (semibold for
 * a checkmark or a chevron).
 */
import { font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';

export const PRIMARY = foregroundStyle({ type: 'hierarchical', style: 'primary' });
export const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });
export const TERTIARY = foregroundStyle({ type: 'hierarchical', style: 'tertiary' });
export const FOOTNOTE = font({ textStyle: 'footnote' });
export const FOOTNOTE_SEMIBOLD = font({ textStyle: 'footnote', weight: 'semibold' });
export const BODY = font({ textStyle: 'body' });
export const BODY_SEMIBOLD = font({ textStyle: 'body', weight: 'semibold' });
