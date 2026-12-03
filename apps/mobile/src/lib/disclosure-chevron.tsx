/**
 * The trailing chevron of a SwiftUI row that opens a page (Settings' rows, the alerts list, Get
 * Started). SwiftUI, so iOS only.
 */
import { Image } from '@expo/ui/swift-ui';
import { FOOTNOTE_SEMIBOLD, TERTIARY } from './text-styles';

/**
 * A row's trailing chevron for a button that opens a page, drawn as a `NavigationLink`'s:
 * footnote-sized and semibold (so it scales with Dynamic Type), in the tertiary label color.
 */
export function DisclosureChevron() {
  return (
    <Image systemName="chevron.forward" modifiers={[FOOTNOTE_SEMIBOLD, TERTIARY]} />
  );
}
