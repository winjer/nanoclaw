/**
 * Setup-side opencode provider — the picker entry `bash nanoclaw.sh` invokes to
 * obtain a credential for the in-container opencode runtime (Task 1's payload).
 *
 * Three opencode backends ship as a fixed preset table; the env var
 * `NANOCLAW_OPENCODE_BACKEND` selects one non-interactively (tests, automation),
 * and a clack `select` is offered on a real TTY when it's unset. Each preset
 * writes the four `.env` lines the runtime reads and registers a OneCLI secret
 * with the matching `--host-pattern` / `--header-name` / `--value-format`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as p from '@clack/prompts';

import { registerSetupProvider } from './registry.js';

interface Preset {
  provider: string;
  model: string;
  smallModel: string;
  baseUrl: string;
  /** OneCLI secret name. */
  name: string;
  hostPattern: string;
  headerName: string;
  valueFormat: string;
}

const PRESETS: Record<'zai' | 'zen' | 'go', Preset> = {
  zai: {
    provider: 'zai-coding-plan',
    model: 'zai-coding-plan/glm-5.2',
    smallModel: 'zai-coding-plan/glm-5-turbo',
    baseUrl: 'https://api.z.ai/api/paas/v4',
    name: 'Z.AI',
    hostPattern: 'api.z.ai',
    headerName: 'Authorization',
    valueFormat: 'Bearer {value}',
  },
  zen: {
    provider: 'opencode',
    model: 'opencode/big-pickle',
    smallModel: 'opencode/big-pickle',
    baseUrl: 'https://opencode.ai/zen/v1',
    name: 'OpenCode Zen',
    hostPattern: 'opencode.ai',
    headerName: 'x-api-key',
    valueFormat: '{value}',
  },
  go: {
    provider: 'opencode-go',
    model: 'opencode-go/glm-5.2',
    smallModel: 'opencode-go/glm-5.2',
    baseUrl: 'https://opencode.ai/zen/go/v1',
    name: 'OpenCode Go',
    hostPattern: 'opencode.ai',
    headerName: 'x-api-key',
    valueFormat: '{value}',
  },
};

type BackendId = keyof typeof PRESETS;

function isBackendId(v: string): v is BackendId {
  return v === 'zai' || v === 'zen' || v === 'go';
}

async function pickBackend(): Promise<BackendId> {
  const env = process.env.NANOCLAW_OPENCODE_BACKEND?.trim().toLowerCase();
  if (env && isBackendId(env)) return env;
  // Interactive only when there's a real TTY — fall back to zai in headless runs.
  if (!process.stdin.isTTY) return 'zai';
  const answer = await p.select({
    message: 'Which opencode backend?',
    options: [
      { value: 'zai' as const, label: 'z.ai direct', hint: 'glm-5.2 — default' },
      { value: 'zen' as const, label: 'OpenCode Zen', hint: 'opencode.ai/zen' },
      { value: 'go' as const, label: 'OpenCode Go', hint: 'opencode.ai/zen/go' },
    ],
  });
  if (p.isCancel(answer)) throw new Error('opencode backend selection cancelled');
  return answer as BackendId;
}

function writeEnvLine(key: string, value: string): void {
  const envFile = join(process.cwd(), '.env');
  const content = existsSync(envFile) ? readFileSync(envFile, 'utf-8') : '';
  const re = new RegExp(`^${key}=.*$`, 'm');
  const next = re.test(content)
    ? content.replace(re, `${key}=${value}`)
    : content.trimEnd() + (content ? '\n' : '') + `${key}=${value}\n`;
  writeFileSync(envFile, next);
}

async function runAuth(): Promise<void> {
  const backend = await pickBackend();
  const preset = PRESETS[backend];

  const key = await p.password({
    message: `Paste your ${preset.name} API key`,
    clearOnError: true,
    validate: (v) => ((v ?? '').trim() ? undefined : 'Required'),
  });
  if (p.isCancel(key)) throw new Error('opencode auth cancelled');

  writeEnvLine('OPENCODE_PROVIDER', preset.provider);
  writeEnvLine('OPENCODE_MODEL', preset.model);
  writeEnvLine('OPENCODE_SMALL_MODEL', preset.smallModel);
  writeEnvLine('ANTHROPIC_BASE_URL', preset.baseUrl);
  writeEnvLine('OPENCODE_USE_PROXY', '1');

  const result = spawnSync(
    'onecli',
    [
      'secrets', 'create',
      '--name', preset.name,
      '--type', 'generic',
      '--value', String(key),
      '--host-pattern', preset.hostPattern,
      '--header-name', preset.headerName,
      '--value-format', preset.valueFormat,
    ],
    { encoding: 'utf-8' },
  );
  if (result.status !== 0) {
    throw new Error(
      `onecli secrets create failed for ${preset.name}: ${result.stderr ?? 'unknown error'}`,
    );
  }
}

async function runInstallCheck(): Promise<void> {
  // Resolve the repo root from this file's own location — cwd-invariant so the
  // check works even when the operator (or a test) ran from elsewhere.
  const here = dirname(fileURLToPath(import.meta.url));
  const root = dirname(dirname(here)); // setup/providers → setup → repo root
  const providerFile = join(root, 'src', 'providers', 'opencode.ts');
  const barrel = join(root, 'src', 'providers', 'index.ts');
  const cliTools = join(root, 'container', 'cli-tools.json');

  if (!existsSync(providerFile)) {
    throw new Error('/add-opencode not applied: src/providers/opencode.ts missing');
  }
  if (!existsSync(barrel) || !readFileSync(barrel, 'utf-8').includes("import './opencode.js';")) {
    throw new Error("/add-opencode not applied: src/providers/index.ts missing `import './opencode.js';`");
  }
  // opencode-ai installs via the cli-tools.json manifest (data-driven global
  // pnpm install), not a Dockerfile ARG — see install-cli-tools.sh.
  if (!existsSync(cliTools) || !readFileSync(cliTools, 'utf-8').includes('"opencode-ai"')) {
    throw new Error("/add-opencode not applied: container/cli-tools.json missing `opencode-ai`");
  }
}

registerSetupProvider({
  value: 'opencode',
  label: 'OpenCode',
  hint: 'z.ai / Zen / Go — open coding models',
  runAuth,
  runInstallCheck,
});