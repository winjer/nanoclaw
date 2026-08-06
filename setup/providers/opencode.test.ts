/**
 * TDD for the opencode setup provider. Three backends (z.ai direct / Zen / Go)
 * each map to a preset of env vars + OneCLI secret shape. Auth reads the
 * backend from NANOCLAW_OPENCODE_BACKEND (non-interactive) so the test never
 * blocks on a clack TTY select; clack is only invoked when the env is unset on
 * a real TTY. The API key comes from a mocked `p.password`.
 */
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ce = vi.hoisted(() => ({
  spawn: vi.fn(() => ({ status: 0, stderr: '', stdout: '' })),
  passwordAnswer: 'test-key',
}));

vi.mock('node:child_process', async (importActual) => {
  const actual = await importActual<typeof import('node:child_process')>();
  return { ...actual, spawnSync: ce.spawn };
});

vi.mock('@clack/prompts', async (importActual) => {
  const actual = await importActual<typeof import('@clack/prompts')>();
  return {
    ...actual,
    password: vi.fn(async () => ce.passwordAnswer) as typeof actual.password,
    // select is never reached in tests (env preset) but mocked for safety.
    select: vi.fn(async () => 'zai') as typeof actual.select,
  };
});

let originalCwd: string;
let tmp: string;

beforeAll(() => {
  originalCwd = process.cwd();
  tmp = mkdtempSync(join(tmpdir(), 'opencode-prov-'));
});
afterAll(() => {
  process.chdir(originalCwd);
});

beforeEach(() => {
  ce.spawn.mockClear();
  ce.passwordAnswer = 'test-key';
  // Fresh cwd per test so .env writes don't bleed.
  process.chdir(tmp);
  const envPath = join(tmp, '.env');
  if (existsSync(envPath)) rmSync(envPath);
  delete process.env.NANOCLAW_OPENCODE_BACKEND;
  // Reset module cache so registerSetupProvider runs against a fresh registry.
  vi.resetModules();
});

function readEnv(): string {
  const envPath = join(tmp, '.env');
  return existsSync(envPath) ? readFileSync(envPath, 'utf-8') : '';
}

function lastSpawnArgs(): string[] {
  const last = ce.spawn.mock.calls.at(-1);
  // spawnSync(cmd, args, opts) — return the args array.
  return (last ? (last[1] as string[]) : []) as string[];
}

async function importProvider() {
  const mod = await import('./opencode.js');
  return mod;
}

describe('opencode setup provider self-registration', () => {
  it('registers as "opencode" with runAuth + runInstallCheck', async () => {
    await importProvider();
    const { getSetupProvider } = await import('./registry.js');
    const entry = getSetupProvider('opencode');
    expect(entry).toBeDefined();
    expect(entry!.value).toBe('opencode');
    expect(entry!.label).toBe('OpenCode');
    expect(typeof entry!.runAuth).toBe('function');
    expect(typeof entry!.runInstallCheck).toBe('function');
  });
});

describe('opencode runAuth presets', () => {
  it('default (no env) is zai', async () => {
    await importProvider();
    const { getSetupProvider } = await import('./registry.js');
    const entry = getSetupProvider('opencode')!;
    await entry.runAuth!();
    const env = readEnv();
    expect(env).toContain('OPENCODE_PROVIDER=zai-coding-plan');
    expect(env).toContain('ANTHROPIC_BASE_URL=https://api.z.ai/api/paas/v4');
    expect(env).toContain('OPENCODE_USE_PROXY=1');
  });

  it('zai preset writes the four env lines and OneCLI authorization-bearer secret', async () => {
    process.env.NANOCLAW_OPENCODE_BACKEND = 'zai';
    await importProvider();
    const { getSetupProvider } = await import('./registry.js');
    await getSetupProvider('opencode')!.runAuth!();

    const env = readEnv();
    expect(env).toContain('OPENCODE_PROVIDER=zai-coding-plan');
    expect(env).toContain('OPENCODE_MODEL=zai-coding-plan/glm-5.2');
    expect(env).toContain('OPENCODE_SMALL_MODEL=zai-coding-plan/glm-5-turbo');
    expect(env).toContain('ANTHROPIC_BASE_URL=https://api.z.ai/api/paas/v4');
    expect(env).toContain('OPENCODE_USE_PROXY=1');

    const args = lastSpawnArgs();
    expect(args[0]).toBe('secrets');
    expect(args[1]).toBe('create');
    expect(args).toContain('--name');
    expect(args[args.indexOf('--name') + 1]).toBe('Z.AI');
    expect(args).toContain('--host-pattern');
    expect(args[args.indexOf('--host-pattern') + 1]).toBe('api.z.ai');
    expect(args).toContain('--header-name');
    expect(args[args.indexOf('--header-name') + 1]).toBe('Authorization');
    expect(args).toContain('--value-format');
    expect(args[args.indexOf('--value-format') + 1]).toBe('Bearer {value}');
    expect(args).toContain('--value');
    expect(args[args.indexOf('--value') + 1]).toBe('test-key');
  });

  it('zen preset writes opencode provider + zen base url + x-api-key secret', async () => {
    process.env.NANOCLAW_OPENCODE_BACKEND = 'zen';
    await importProvider();
    const { getSetupProvider } = await import('./registry.js');
    await getSetupProvider('opencode')!.runAuth!();

    const env = readEnv();
    expect(env).toContain('OPENCODE_PROVIDER=opencode');
    expect(env).toContain('OPENCODE_MODEL=opencode/big-pickle');
    expect(env).toContain('OPENCODE_SMALL_MODEL=opencode/big-pickle');
    expect(env).toContain('ANTHROPIC_BASE_URL=https://opencode.ai/zen/v1');
    expect(env).toContain('OPENCODE_USE_PROXY=1');

    const args = lastSpawnArgs();
    expect(args[args.indexOf('--name') + 1]).toBe('OpenCode Zen');
    expect(args[args.indexOf('--host-pattern') + 1]).toBe('opencode.ai');
    expect(args[args.indexOf('--header-name') + 1]).toBe('x-api-key');
    expect(args[args.indexOf('--value-format') + 1]).toBe('{value}');
  });

  it('go preset writes opencode-go provider + go base url + x-api-key secret', async () => {
    process.env.NANOCLAW_OPENCODE_BACKEND = 'go';
    await importProvider();
    const { getSetupProvider } = await import('./registry.js');
    await getSetupProvider('opencode')!.runAuth!();

    const env = readEnv();
    expect(env).toContain('OPENCODE_PROVIDER=opencode-go');
    expect(env).toContain('OPENCODE_MODEL=opencode-go/glm-5.2');
    expect(env).toContain('OPENCODE_SMALL_MODEL=opencode-go/glm-5.2');
    expect(env).toContain('ANTHROPIC_BASE_URL=https://opencode.ai/zen/go/v1');
    expect(env).toContain('OPENCODE_USE_PROXY=1');

    const args = lastSpawnArgs();
    expect(args[args.indexOf('--name') + 1]).toBe('OpenCode Go');
    expect(args[args.indexOf('--host-pattern') + 1]).toBe('opencode.ai');
    expect(args[args.indexOf('--header-name') + 1]).toBe('x-api-key');
    expect(args[args.indexOf('--value-format') + 1]).toBe('{value}');
  });

  it('throws when onecli secret creation fails', async () => {
    process.env.NANOCLAW_OPENCODE_BACKEND = 'zai';
    await importProvider();
    const { getSetupProvider } = await import('./registry.js');
    ce.spawn.mockReturnValueOnce({ status: 1, stderr: 'no vault', stdout: '' });
    await expect(getSetupProvider('opencode')!.runAuth!()).rejects.toThrow();
  });
});

describe('opencode runInstallCheck', () => {
  it('passes when /add-opencode artifacts exist', async () => {
    await importProvider();
    const { getSetupProvider } = await import('./registry.js');
    await expect(getSetupProvider('opencode')!.runInstallCheck!()).resolves.toBeUndefined();
  });
});