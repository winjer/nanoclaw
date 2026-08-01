import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../env.js', () => ({
  readEnvFile: vi.fn(() => ({})),
}));

const ENV_KEYS = [
  'NANOCLAW_PROTON_BRIDGE_HOST',
  'NANOCLAW_PROTON_IMAP_PORT',
  'NANOCLAW_PROTON_SMTP_PORT',
  'NANOCLAW_PROTON_USER',
  'NANOCLAW_PROTON_PASSWORD',
  'NANOCLAW_PROTON_SELF_ADDRESS',
  'NANOCLAW_PROTON_BRIDGE_CERT',
] as const;

describe('mail config', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    vi.resetModules();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('reads a complete configuration and applies port defaults', async () => {
    process.env.NANOCLAW_PROTON_USER = 'doug@example.com';
    process.env.NANOCLAW_PROTON_PASSWORD = 'bridge-pass';
    process.env.NANOCLAW_PROTON_SELF_ADDRESS = 'doug@example.com';
    process.env.NANOCLAW_PROTON_BRIDGE_CERT = '/tmp/cert.pem';

    const { mailConfig } = await import('./config.js');
    const cfg = mailConfig();

    expect(cfg.host).toBe('127.0.0.1');
    expect(cfg.imapPort).toBe(1143);
    expect(cfg.smtpPort).toBe(1025);
    expect(cfg.user).toBe('doug@example.com');
    expect(cfg.password).toBe('bridge-pass');
  });

  it('throws a named error when the password is missing', async () => {
    process.env.NANOCLAW_PROTON_USER = 'doug@example.com';
    process.env.NANOCLAW_PROTON_SELF_ADDRESS = 'doug@example.com';
    process.env.NANOCLAW_PROTON_BRIDGE_CERT = '/tmp/cert.pem';

    const { mailConfig } = await import('./config.js');
    expect(() => mailConfig()).toThrow(/NANOCLAW_PROTON_PASSWORD/);
  });

  it('rejects a non-numeric port rather than silently defaulting', async () => {
    process.env.NANOCLAW_PROTON_USER = 'doug@example.com';
    process.env.NANOCLAW_PROTON_PASSWORD = 'bridge-pass';
    process.env.NANOCLAW_PROTON_SELF_ADDRESS = 'doug@example.com';
    process.env.NANOCLAW_PROTON_BRIDGE_CERT = '/tmp/cert.pem';
    process.env.NANOCLAW_PROTON_IMAP_PORT = 'not-a-port';

    const { mailConfig } = await import('./config.js');
    expect(() => mailConfig()).toThrow(/NANOCLAW_PROTON_IMAP_PORT/);
  });
});

describe('core env allowlist reach-in', () => {
  it('lists every Proton key in src/config.ts', async () => {
    const fs = await import('fs');
    const source = fs.readFileSync(new URL('../../config.ts', import.meta.url), 'utf-8');
    for (const key of ENV_KEYS) {
      expect(source, `${key} missing from the src/config.ts env allowlist`).toContain(`'${key}'`);
    }
  });
});
