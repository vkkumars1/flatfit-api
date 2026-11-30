// Cleans user text before we save it.

/**
 * Removes HTML tags and control characters, then trims the text.
 * Stripping HTML stops stored XSS in bios, chats and listings.
 */
export function stripHtml(input: string): string {
  return String(input ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim();
}
