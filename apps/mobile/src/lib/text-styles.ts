/** The Settings rows' text styles: a title in the primary color, a detail in the secondary, footnote-sized. */
import { font, foregroundStyle } from '@expo/ui/swift-ui/modifiers';

export const PRIMARY = foregroundStyle({ type: 'hierarchical', style: 'primary' });
export const SECONDARY = foregroundStyle({ type: 'hierarchical', style: 'secondary' });
export const FOOTNOTE = font({ textStyle: 'footnote' });
