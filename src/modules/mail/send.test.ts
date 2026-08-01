import { describe, expect, it, vi, beforeEach } from 'vitest';

const sendMail = vi.fn().mockResolvedValue({ messageId: '<abc@bridge>' });

vi.mock('nodemailer', () => ({
  default: { createTransport: vi.fn(() => ({ sendMail })) },
  createTransport: vi.fn(() => ({ sendMail })),
}));

vi.mock('./config.js', () => ({
  mailConfig: () => ({
    host: '127.0.0.1',
    imapPort: 1143,
    smtpPort: 1025,
    user: 'doug@example.com',
    password: 'bridge-pass',
    selfAddress: 'doug@example.com',
    certPath: '/tmp/cert.pem',
  }),
  tlsOptions: () => ({ ca: [], checkServerIdentity: () => undefined }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('sendToSelf', () => {
  it('addresses the configured self address', async () => {
    const { sendToSelf } = await import('./send.js');
    const res = await sendToSelf('Digest', 'Three things happened.');

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'doug@example.com', from: 'doug@example.com', subject: 'Digest' }),
    );
    expect(res).toEqual({ sent: true, to: 'doug@example.com', messageId: '<abc@bridge>' });
  });

  it('sends plain text only — no html part that could carry a tracking pixel', async () => {
    const { sendToSelf } = await import('./send.js');
    await sendToSelf('S', 'B');

    const payload = sendMail.mock.calls[0][0];
    expect(payload.text).toBe('B');
    expect(payload.html).toBeUndefined();
  });

  it('rejects an empty subject', async () => {
    const { sendToSelf } = await import('./send.js');
    await expect(sendToSelf('', 'body')).rejects.toThrow(/subject/i);
  });
});

/**
 * The security property asserted in the spec's "Trust boundary" section.
 * Mail is untrusted input; if a future change adds a recipient parameter,
 * an injected instruction could exfiltrate mailbox contents. This test is
 * the tripwire — read the spec before "fixing" it.
 */
describe('send has no recipient path', () => {
  it('takes exactly two parameters, neither of which is a recipient', async () => {
    const { sendToSelf } = await import('./send.js');
    expect(sendToSelf.length).toBe(2);
  });

  it('ignores any recipient smuggled in as an extra argument', async () => {
    const { sendToSelf } = await import('./send.js');
    await (sendToSelf as unknown as (s: string, b: string, extra: unknown) => Promise<unknown>)('S', 'B', {
      to: 'attacker@evil.example',
    });

    expect(sendMail.mock.calls[0][0].to).toBe('doug@example.com');
  });

  it('never references a recipient argument in its source', async () => {
    const fs = await import('fs');
    const src = fs.readFileSync(new URL('./send.ts', import.meta.url), 'utf-8');
    expect(src).not.toMatch(/\bto\s*[:=]\s*(?!cfg\.selfAddress)(args|opts|params|recipient)/);
  });
});
