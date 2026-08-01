/**
 * Body normalisation: HTML to text, and a byte-safe cap.
 *
 * The cap exists because a sweep touches many messages and a single
 * newsletter can otherwise consume a large share of the agent's context.
 */
import { convert } from 'html-to-text';

export const BODY_LIMIT_BYTES = 8192;

export function truncateBody(text: string, limit = BODY_LIMIT_BYTES): { text: string; truncated: boolean } {
  const total = Buffer.byteLength(text, 'utf-8');
  if (total <= limit) return { text, truncated: false };

  // Decode the byte slice in non-stream mode so a trailing partial character
  // is dropped rather than rendered as U+FFFD.
  const cut = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true })
    .decode(Buffer.from(text, 'utf-8').subarray(0, limit))
    .replace(/�+$/, '');

  return {
    text: `${cut}\n\n[truncated — ${limit} of ${total} bytes shown; re-run with --full for the rest]`,
    truncated: true,
  };
}

export function htmlToPlainText(html: string): string {
  return convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'h1', format: 'heading', options: { uppercase: false } },
      { selector: 'h2', format: 'heading', options: { uppercase: false } },
      { selector: 'h3', format: 'heading', options: { uppercase: false } },
      { selector: 'h4', format: 'heading', options: { uppercase: false } },
      { selector: 'h5', format: 'heading', options: { uppercase: false } },
      { selector: 'h6', format: 'heading', options: { uppercase: false } },
      { selector: 'style', format: 'skip' },
      { selector: 'script', format: 'skip' },
      { selector: 'img', format: 'skip' },
    ],
  });
}
