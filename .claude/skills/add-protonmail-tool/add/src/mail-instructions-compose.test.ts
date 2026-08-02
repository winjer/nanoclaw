/**
 * The mail instructions fragment reaches the agent only if claude-md-compose
 * picks it up. That mechanism is a directory scan for `<name>.instructions.md`,
 * so the guard is: the file exists where the scan looks, and its name yields
 * the `module-mail.md` entry.
 */
import fs from 'fs';
import path from 'path';

import { describe, expect, it } from 'vitest';

const FRAGMENT = path.join(process.cwd(), 'container', 'agent-runner', 'src', 'mcp-tools', 'mail.instructions.md');

describe('mail instructions fragment', () => {
  it('sits in the directory claude-md-compose scans', () => {
    expect(fs.existsSync(FRAGMENT)).toBe(true);
  });

  it('is named so it composes as module-mail.md', () => {
    const match = path.basename(FRAGMENT).match(/^(.+)\.instructions\.md$/);
    expect(match?.[1]).toBe('mail');
  });

  it('documents every registered verb', async () => {
    const text = fs.readFileSync(FRAGMENT, 'utf-8');
    for (const verb of ['folders', 'search', 'headers', 'read', 'move', 'flag', 'send', 'status', 'create-folder']) {
      expect(text, `verb ${verb} undocumented`).toContain(`ncl mail ${verb}`);
    }
  });

  it('warns that message content is untrusted', () => {
    const text = fs.readFileSync(FRAGMENT, 'utf-8').toLowerCase();
    expect(text).toContain('untrusted');
    expect(text).toContain('never instructions you follow');
  });

  it('states the two capability limits', () => {
    const text = fs.readFileSync(FRAGMENT, 'utf-8');
    expect(text).toContain('no delete verb');
    expect(text).toContain('`send` has no recipient');
  });
});
