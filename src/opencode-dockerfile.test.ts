import fs from 'fs';
import path from 'path';

import { describe, it, expect } from 'vitest';

function repoRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'container', 'cli-tools.json'))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error('container/cli-tools.json not found walking up from ' + __dirname);
}

function manifest(): Array<{ name: string; version: string; onlyBuilt?: boolean }> {
  return JSON.parse(fs.readFileSync(path.join(repoRoot(), 'container', 'cli-tools.json'), 'utf-8'));
}

function packageJson(): { dependencies?: Record<string, string> } {
  return JSON.parse(
    fs.readFileSync(path.join(repoRoot(), 'container', 'agent-runner', 'package.json'), 'utf-8'),
  );
}

describe('container installs the OpenCode CLI via the cli-tools manifest', () => {
  it('cli-tools.json pins opencode-ai (not latest) with onlyBuilt', () => {
    const oc = manifest().find((t) => t.name === 'opencode-ai');
    expect(oc).toBeDefined();
    expect(oc!.version).not.toBe('latest');
    expect(/^\d+\.\d+\.\d+/.test(oc!.version)).toBe(true);
    expect(oc!.onlyBuilt).toBe(true);
  });

  it('the @opencode-ai/sdk dep version matches the opencode-ai CLI pin', () => {
    const cli = manifest().find((t) => t.name === 'opencode-ai')!.version;
    const sdk = packageJson().dependencies!['@opencode-ai/sdk'];
    expect(sdk).toBe(cli);
  });

  it('the Dockerfile no longer carries a standalone opencode-ai ARG or install block', () => {
    const text = fs.readFileSync(path.join(repoRoot(), 'container', 'Dockerfile'), 'utf-8');
    expect(text).not.toMatch(/^ARG\s+OPENCODE_VERSION/m);
    expect(text).not.toMatch(/pnpm install -g\s+"?opencode-ai@\$\{OPENCODE_VERSION\}"?/);
  });
});