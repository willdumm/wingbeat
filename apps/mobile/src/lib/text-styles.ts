/**
 * The app's shared text styles: a title in the primary color, a detail in the secondary,
 * footnote-sized, and BODY for a symbol in a list row, which an `Image` would otherwise draw
 * at a fixed 24 pt rather than the row's text size.
 */
import { font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';

export const PRIMARY = foregroundStyle({ type: 'hierarchical', style: 'primary' });
export const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });
export const FOOTNOTE = font({ textStyle: 'footnote' });
export const BODY = font({ textStyle: 'body' });
