import { describe, expect, it } from 'vitest';

import { filterHeaders, parseRawHeaders } from './headers.js';

const RAW = [
  'Return-Path: <sender@example.com>',
  'Received: from mx1.example.com (mx1.example.com [10.0.0.1])',
  '\tby mail.proton.me with ESMTPS id abc123',
  '\tfor <doug@example.com>; Fri, 01 Aug 2026 09:00:00 +0000',
  'Received: from localhost (localhost [127.0.0.1])',
  'DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed;',
  '\td=example.com; s=selector1; bh=abcdef;',
  'ARC-Seal: i=1; a=rsa-sha256; t=1754035200; cv=none;',
  'ARC-Message-Signature: i=1; a=rsa-sha256; c=relaxed/relaxed;',
  'X-Pm-Origin: internal',
  'List-Unsubscribe: <https://example.com/unsub?id=9>',
  'Subject: Your receipt',
  'From: Sender <sender@example.com>',
].join('\r\n');

describe('parseRawHeaders', () => {
  it('unfolds continuation lines into a single value', () => {
    const entries = parseRawHeaders(RAW);
    const received = entries.filter(([name]) => name === 'Received');
    expect(received).toHaveLength(2);
    expect(received[0][1]).toContain('mx1.example.com');
    expect(received[0][1]).toContain('ESMTPS id abc123');
    expect(received[0][1]).not.toContain('\n');
  });

  it('preserves repeated headers rather than collapsing them', () => {
    const names = parseRawHeaders(RAW).map(([n]) => n);
    expect(names.filter((n) => n === 'Received')).toHaveLength(2);
  });

  it('preserves header order', () => {
    expect(parseRawHeaders(RAW)[0][0]).toBe('Return-Path');
  });
});

describe('filterHeaders', () => {
  it('strips DKIM, ARC and X-Pm noise by default', () => {
    const names = filterHeaders(parseRawHeaders(RAW)).map(([n]) => n);
    expect(names).not.toContain('DKIM-Signature');
    expect(names).not.toContain('ARC-Seal');
    expect(names).not.toContain('ARC-Message-Signature');
    expect(names).not.toContain('X-Pm-Origin');
  });

  it('keeps the headers that drive filing decisions', () => {
    const names = filterHeaders(parseRawHeaders(RAW)).map(([n]) => n);
    expect(names).toContain('List-Unsubscribe');
    expect(names).toContain('Return-Path');
    expect(names).toContain('Subject');
    expect(names).toContain('From');
    expect(names.filter((n) => n === 'Received')).toHaveLength(2);
  });

  it('returns everything when raw is requested', () => {
    const names = filterHeaders(parseRawHeaders(RAW), true).map(([n]) => n);
    expect(names).toContain('DKIM-Signature');
    expect(names).toContain('ARC-Seal');
  });

  it('matches header names case-insensitively', () => {
    const names = filterHeaders([
      ['dkim-signature', 'v=1'],
      ['Subject', 'hi'],
    ]).map(([n]) => n);
    expect(names).toEqual(['Subject']);
  });
});
