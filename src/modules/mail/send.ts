/**
 * SMTP send via Proton Bridge.
 *
 * SECURITY: this function takes no recipient. Both `to` and `from` come from
 * host configuration. That is deliberate and load-bearing — the inbox is
 * untrusted input, and a sweep feeds message bodies to an agent holding this
 * tool. With no recipient parameter there is no code path an injected
 * instruction can steer, so mailbox contents cannot be mailed to an attacker.
 *
 * Do not add a `to` argument. See the spec's "Trust boundary" section and the
 * tripwire tests in send.test.ts.
 */
import nodemailer from 'nodemailer';

import { mailConfig, tlsOptions } from './config.js';

export async function sendToSelf(
  subject: string,
  body: string,
): Promise<{ sent: true; to: string; messageId: string }> {
  if (!subject.trim()) throw new Error('--subject is required and cannot be empty');

  const cfg = mailConfig();
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.smtpPort,
    // Bridge speaks plaintext-then-STARTTLS on 1025; requireTLS forces the
    // upgrade rather than silently sending in the clear if it is unadvertised.
    secure: false,
    requireTLS: true,
    auth: { user: cfg.user, pass: cfg.password },
    tls: tlsOptions(cfg),
  });

  const info = await transport.sendMail({
    from: cfg.selfAddress,
    to: cfg.selfAddress,
    subject,
    text: body,
  });

  return { sent: true, to: cfg.selfAddress, messageId: info.messageId };
}
