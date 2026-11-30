/** The text fields' modifier sets, for the kinds of text the forms take. */
import { autocorrectionDisabled, textInputAutocapitalization } from '@expo/ui/swift-ui/modifiers';

/** A URL, key or token: typed exactly, without capitals or corrections. */
export const NO_CAPS = [textInputAutocapitalization('never'), autocorrectionDisabled()];

/** A name (a pilot, an aircraft, a place): capitalized words, without corrections. */
export const NAME_FIELD = [textInputAutocapitalization('words'), autocorrectionDisabled()];
