/**
 * Proton Mail Bridge connection settings.
 *
 * The Bridge password lives here and nowhere else in the process. It is never
 * written to a container config, passed as a tool argument, or logged.
 *
 * Read lazily (not at module load) so a NanoClaw install without ProtonMail
 * configured still boots — the error surfaces when a mail verb is actually
 * called, naming the missing key.
 */
import fs from 'fs';

import { readEnvFile } from '../../env.js';

export interface MailConfig {
  host: string;
  imapPort: number;
  smtpPort: number;
  user: string;
  password: string;
  selfAddress: string;
  certPath: string;
}

const KEYS = [
  'NANOCLAW_PROTON_BRIDGE_HOST',
  'NANOCLAW_PROTON_IMAP_PORT',
  'NANOCLAW_PROTON_SMTP_PORT',
  'NANOCLAW_PROTON_USER',
  'NANOCLAW_PROTON_PASSWORD',
  'NANOCLAW_PROTON_SELF_ADDRESS',
  'NANOCLAW_PROTON_BRIDGE_CERT',
];

function read(key: string): string | undefined {
  const fromEnv = process.env[key];
  if (fromEnv) return fromEnv;
  return readEnvFile(KEYS)[key];
}

function required(key: string): string {
  const v = read(key);
  if (!v) {
    throw new Error(`${key} is not set. ProtonMail access is not configured — see docs/runbooks/proton-bridge.md`);
  }
  return v;
}

function port(key: string, fallback: number): number {
  const raw = read(key);
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${key} must be a positive integer, got "${raw}"`);
  }
  return n;
}

export function mailConfig(): MailConfig {
  return {
    host: read('NANOCLAW_PROTON_BRIDGE_HOST') || '127.0.0.1',
    imapPort: port('NANOCLAW_PROTON_IMAP_PORT', 1143),
    smtpPort: port('NANOCLAW_PROTON_SMTP_PORT', 1025),
    user: required('NANOCLAW_PROTON_USER'),
    password: required('NANOCLAW_PROTON_PASSWORD'),
    selfAddress: required('NANOCLAW_PROTON_SELF_ADDRESS'),
    certPath: required('NANOCLAW_PROTON_BRIDGE_CERT'),
  };
}

/**
 * TLS options pinning Bridge's self-signed certificate as the sole trusted
 * root for this connection.
 *
 * `checkServerIdentity` returning undefined skips the hostname check: Bridge's
 * certificate is not issued for "127.0.0.1", and over loopback the CA pin is
 * the meaningful assertion. This is NOT `rejectUnauthorized: false` — chain
 * verification still runs, against exactly one certificate.
 */
export function tlsOptions(cfg: MailConfig): { ca: Buffer[]; checkServerIdentity: () => undefined } {
  return {
    ca: [fs.readFileSync(cfg.certPath)],
    checkServerIdentity: () => undefined,
  };
}
