import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { getSetupProvider, listSetupProviders } from './providers/registry.js';
import './providers/index.js';

const AUTO_TS = fs.readFileSync(path.join(process.cwd(), 'setup/auto.ts'), 'utf-8');

describe('setup is Anthropic-free', () => {
  it('auto.ts has no Anthropic auth functions', () => {
    expect(AUTO_TS).not.toMatch(/runAuthStep|runSubscriptionAuth|runPasteAuth|runCustomEndpointAuth|anthropicSecretExists/);
  });
  it('auto.ts does not reference the deleted scripts', () => {
    expect(AUTO_TS).not.toMatch(/register-claude-token\.sh|install-claude\.sh/);
  });
  it('the claude scripts + captured-token are deleted', () => {
    for (const f of ['register-claude-token.sh', 'install-claude.sh', 'lib/captured-token.ts', 'lib/captured-token.test.ts']) {
      expect(fs.existsSync(path.join(process.cwd(), 'setup', f))).toBe(false);
    }
  });
  it('setup/auth.ts is deleted (Task 10)', () => {
    expect(fs.existsSync(path.join(process.cwd(), 'setup/auth.ts'))).toBe(false);
  });
  it('setup/index.ts has no auth: step (Task 10)', () => {
    const idx = fs.readFileSync(path.join(process.cwd(), 'setup/index.ts'), 'utf-8');
    expect(idx).not.toMatch(/auth:\s*\(\)\s*=>\s*import\(['"]\.\/auth\.js['"]\)/);
  });
  it('migrate-v2.sh has no --step auth (Task 10)', () => {
    const sh = fs.readFileSync(path.join(process.cwd(), 'migrate-v2.sh'), 'utf-8');
    expect(sh).not.toMatch(/--step\s+auth\b/);
  });
  it('no setup/ or src/ .ts imports the deleted modules', () => {
    const out = execSync("grep -rEn \"from\\s+['\\\"][^'\\\"]*(captured-token|claude-handoff|claude-assist|tz-from-claude)['\\\"]\" setup/ src/ --include='*.ts' || true", { encoding: 'utf-8' });
    expect(out.trim()).toBe('');
  });
  it('claude is not a registered setup provider; opencode is', () => {
    expect(getSetupProvider('claude')).toBeUndefined();
    expect(getSetupProvider('opencode')).toBeDefined();
    expect(listSetupProviders().map(p => p.value)).toEqual(['opencode']);
  });
  it('cli-tools.json does not pin @anthropic-ai/claude-code', () => {
    const j = fs.readFileSync(path.join(process.cwd(), 'container/cli-tools.json'), 'utf-8');
    expect(j).not.toMatch(/@anthropic-ai\/claude-code/);
  });
});