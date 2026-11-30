/**
 * A button that copies text, showing "Copied" for a moment, in a form row next to the text
 * (the location sheet's coordinates and links, a sign-in or invite link). In a build without
 * the clipboard module it shares the text instead: the share sheet has Copy.
 */
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { Button, ShareLink } from '@expo/ui/swift-ui';
import { buttonStyle, labelStyle } from '@expo/ui/swift-ui/modifiers';
import { copyText } from './clipboard';

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  // Borderless, so a tap fires only this button when it shares a row with another.
  if (!copyText) return <ShareLink item={text} modifiers={[buttonStyle('borderless'), labelStyle('iconOnly')]} />;
  const copy = copyText;
  return (
    <Button label={copied ? 'Copied' : 'Copy'} systemImage={copied ? 'checkmark' : 'doc.on.doc'} modifiers={[buttonStyle('borderless')]}
      onPress={() => { copy(text).then(() => setCopied(true), () => Alert.alert('Couldn’t copy')); }} />
  );
}
