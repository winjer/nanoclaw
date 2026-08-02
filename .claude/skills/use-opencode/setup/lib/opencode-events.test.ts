import { describe, it, expect } from 'vitest';
import {
  parseOpencodeEvent,
  formatOpencodeToolBreadcrumb,
  extractOpencodeSessionId,
  extractOpencodeText,
} from './opencode-events.js';

describe('parseOpencodeEvent', () => {
  it('returns null for empty / non-JSON lines', () => {
    expect(parseOpencodeEvent('')).toBeNull();
    expect(parseOpencodeEvent('not json')).toBeNull();
    expect(parseOpencodeEvent('  ')).toBeNull();
  });

  it('parses a text event', () => {
    const line = JSON.stringify({
      type: 'text',
      sessionID: 'ses_abc',
      part: { type: 'text', text: 'PONG' },
    });
    const ev = parseOpencodeEvent(line);
    expect(ev).not.toBeNull();
    expect(extractOpencodeText(ev!)).toBe('PONG');
    expect(extractOpencodeSessionId(ev!)).toBe('ses_abc');
  });

  it('parses a tool_use read event', () => {
    const line = JSON.stringify({
      type: 'tool_use',
      sessionID: 'ses_abc',
      part: {
        type: 'tool',
        tool: 'read',
        state: { status: 'completed', input: { filePath: '/home/doug/nanoclaw-v2/package.json' } },
      },
    });
    const ev = parseOpencodeEvent(line);
    expect(ev).not.toBeNull();
    expect(formatOpencodeToolBreadcrumb(ev!)).toBe('Reading package.json');
  });

  it('parses a tool_use bash event', () => {
    const line = JSON.stringify({
      type: 'tool_use',
      sessionID: 'ses_abc',
      part: {
        type: 'tool',
        tool: 'bash',
        state: { status: 'completed', input: { command: 'git status --short' } },
      },
    });
    const ev = parseOpencodeEvent(line);
    expect(formatOpencodeToolBreadcrumb(ev!)).toBe('Running git status --short');
  });

  it('parses a tool_use grep event', () => {
    const line = JSON.stringify({
      type: 'tool_use',
      sessionID: 'ses_abc',
      part: { type: 'tool', tool: 'grep', state: { status: 'completed', input: { pattern: 'TODO' } } },
    });
    const ev = parseOpencodeEvent(line);
    expect(formatOpencodeToolBreadcrumb(ev!)).toBe('Searching for "TODO"');
  });

  it('parses a step_start event and yields no breadcrumb', () => {
    const line = JSON.stringify({
      type: 'step_start',
      sessionID: 'ses_abc',
      part: { type: 'step-start' },
    });
    const ev = parseOpencodeEvent(line);
    expect(ev).not.toBeNull();
    expect(formatOpencodeToolBreadcrumb(ev!)).toBeNull();
    expect(extractOpencodeText(ev!)).toBe('');
  });
});
