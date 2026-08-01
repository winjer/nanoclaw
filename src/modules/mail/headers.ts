/**
 * RFC 5322 header parsing and noise filtering.
 *
 * Headers are kept as an ordered array of pairs, not an object: `Received`
 * legitimately repeats, and the chain's order is meaningful.
 */

/**
 * Cryptographic and provider-internal headers, omitted unless --raw. A single
 * DKIM signature block runs to ~2KB, which is real context cost on every
 * message of a sweep and never informs a filing decision.
 */
const NOISE = [/^dkim-signature$/, /^arc-.+$/, /^x-pm-.*$/];

export function parseRawHeaders(raw: string): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  // Continuation lines start with space or tab and belong to the previous header.
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    if (/^[ \t]/.test(line) && entries.length > 0) {
      entries[entries.length - 1][1] += ' ' + line.trim();
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    entries.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return entries;
}

export function filterHeaders(entries: Array<[string, string]>, raw = false): Array<[string, string]> {
  if (raw) return entries;
  return entries.filter(([name]) => !NOISE.some((p) => p.test(name.toLowerCase())));
}
