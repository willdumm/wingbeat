/** Settings' groups of pages: this device's, the user's account's, and the instance's. */

/** Who each group's pages' changes reach: the web sidebar's captions, the app's section footers. */
export const SETTINGS_SCOPE_CAPTIONS = {
  browser: 'Saved on this device only',
  account: 'Follows you to every device',
  instance: 'Shared by everyone here; admins make changes',
} as const;
