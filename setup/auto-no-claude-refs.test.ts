import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const AUTO_TS = fs.readFileSync(path.join(process.cwd(), 'setup/auto.ts'), 'utf-8');

describe('setup host-side coding agent is opencode', () => {
  it('setup/auto.ts imports opencode-handoff, not claude-handoff', () => {
    expect(AUTO_TS).toMatch(/from\s+'\.\/lib\/opencode-handoff\.js'/);
    expect(AUTO_TS).not.toMatch(/from\s+'\.\/lib\/claude-handoff\.js'/);
  });

  it('setup/auto.ts imports tz-from-opencode, not tz-from-claude', () => {
    expect(AUTO_TS).toMatch(/from\s+'\.\/lib\/tz-from-opencode\.js'/);
    expect(AUTO_TS).not.toMatch(/from\s+'\.\/lib\/tz-from-claude\.js'/);
  });

  it('setup/auto.ts calls offerCodingAgentOnFailure, not offerClaudeOnFailure', () => {
    expect(AUTO_TS).toMatch(/offerCodingAgentOnFailure/);
    expect(AUTO_TS).not.toMatch(/offerClaudeOnFailure/);
  });

  it('hint line points at opencode', () => {
    expect(AUTO_TS).toMatch(/Open opencode:/);
    expect(AUTO_TS).not.toMatch(/Open Claude Code:/);
  });

  it('the three claude host-side originals are deleted', () => {
    for (const f of ['claude-handoff.ts', 'claude-assist.ts', 'tz-from-claude.ts']) {
      expect(fs.existsSync(path.join(process.cwd(), 'setup/lib', f))).toBe(false);
    }
  });

  it('no setup/ or src/ .ts file imports the deleted claude modules', () => {
    const out = execSync(
      "grep -rEn 'claude-handoff|claude-assist|tz-from-claude' setup/ src/ --include='*.ts' || true",
      { encoding: 'utf-8' },
    );
    // Comment-only mentions are fine; import lines are not. An import line
    // matches `from '...claude-...js'`. Filter to import lines and assert none.
    const importLines = out
      .split('\n')
      .filter((l) => /from\s+['"][^'"]*claude-(handoff|assist)['"]/.test(l) || /from\s+['"][^'"]*tz-from-claude['"]/.test(l));
    expect(importLines).toEqual([]);
  });
});