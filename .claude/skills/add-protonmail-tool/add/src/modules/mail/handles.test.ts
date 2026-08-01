import { describe, expect, it } from 'vitest';

import { formatHandle, parseHandle } from './handles.js';

describe('mail handles', () => {
  it('round-trips a simple handle', () => {
    expect(formatHandle('INBOX', 42)).toBe('INBOX:42');
    expect(parseHandle('INBOX:42')).toEqual({ folder: 'INBOX', uid: 42 });
  });

  it('splits on the last colon so folder names may contain one', () => {
    expect(parseHandle('Archive:2024:7')).toEqual({ folder: 'Archive:2024', uid: 7 });
  });

  it('handles IMAP hierarchy separators in folder names', () => {
    expect(parseHandle('Folders/Receipts:19')).toEqual({ folder: 'Folders/Receipts', uid: 19 });
  });

  it('rejects a handle with no colon', () => {
    expect(() => parseHandle('42')).toThrow(/expected <folder>:<uid>/);
  });

  it('rejects a non-numeric uid', () => {
    expect(() => parseHandle('INBOX:abc')).toThrow(/expected <folder>:<uid>/);
  });

  it('rejects an empty folder', () => {
    expect(() => parseHandle(':42')).toThrow(/expected <folder>:<uid>/);
  });
});
