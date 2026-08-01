import { describe, expect, it } from 'vitest';

import { BODY_LIMIT_BYTES, htmlToPlainText, truncateBody } from './body.js';

describe('truncateBody', () => {
  it('leaves a short body untouched', () => {
    const r = truncateBody('hello');
    expect(r.text).toBe('hello');
    expect(r.truncated).toBe(false);
  });

  it('truncates past the limit and marks it', () => {
    const r = truncateBody('x'.repeat(BODY_LIMIT_BYTES + 500));
    expect(r.truncated).toBe(true);
    expect(r.text).toContain('[truncated');
    expect(r.text).toContain('--full');
  });

  it('reports the real byte counts in the marker', () => {
    const r = truncateBody('x'.repeat(10_000), 100);
    expect(r.text).toContain('100 of 10000 bytes');
  });

  it('does not split a multi-byte character', () => {
    // 'é' is 2 bytes; a 101-byte cut lands mid-character.
    const r = truncateBody('é'.repeat(200), 101);
    expect(r.text).not.toContain('�');
  });

  it('respects an explicit limit over the default', () => {
    expect(truncateBody('x'.repeat(50), 10).truncated).toBe(true);
    expect(truncateBody('x'.repeat(50), 500).truncated).toBe(false);
  });
});

describe('htmlToPlainText', () => {
  it('extracts readable text from markup', () => {
    const out = htmlToPlainText('<html><body><h1>Receipt</h1><p>Total: 12.00</p></body></html>');
    expect(out).toContain('Receipt');
    expect(out).toContain('Total: 12.00');
    expect(out).not.toContain('<p>');
  });

  it('drops style and script content', () => {
    const out = htmlToPlainText('<style>.a{color:red}</style><script>alert(1)</script><p>Body</p>');
    expect(out).toContain('Body');
    expect(out).not.toContain('color:red');
    expect(out).not.toContain('alert');
  });

  it('keeps link targets, which often matter for filing', () => {
    const out = htmlToPlainText('<a href="https://example.com/invoice/9">View invoice</a>');
    expect(out).toContain('example.com/invoice/9');
  });
});
