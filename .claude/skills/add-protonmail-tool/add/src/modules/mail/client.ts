/**
 * IMAP operations against Proton Mail Bridge.
 *
 * The only module that opens an IMAP connection. Every call connects, acts and
 * logs out: a twice-daily sweep does not justify a long-lived connection's
 * failure modes (idle timeouts, silent half-open sockets, reconnect logic).
 *
 * Read paths use BODY.PEEK semantics throughout — neither `searchMail`,
 * `fetchHeaders` nor `readMessage` sets \Seen. Only `setFlag` mutates flags.
 */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

import { htmlToPlainText, truncateBody } from './body.js';
import { mailConfig, tlsOptions } from './config.js';
import { formatHandle, parseHandle } from './handles.js';
import { filterHeaders, parseRawHeaders } from './headers.js';

export interface MailSummary {
  handle: string;
  from: string;
  subject: string;
  date: string;
  flags: string[];
}

export interface FolderInfo {
  path: string;
  messages: number;
  unseen: number;
}

async function withClient<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const cfg = mailConfig();
  const client = new ImapFlow({
    host: cfg.host,
    port: cfg.imapPort,
    // Bridge speaks plaintext-then-STARTTLS on 1143; imapflow upgrades
    // automatically when secure is false and the server advertises STARTTLS.
    secure: false,
    auth: { user: cfg.user, pass: cfg.password },
    tls: tlsOptions(cfg),
    logger: false,
    // imapflow's defaults (90s / 16s / 5min) leave nothing bounding a slow op
    // on a local Bridge connection — the container's ncl poll gives up at 30s
    // with no host-side signal that anything went wrong. Keep all three
    // comfortably under that so a stuck search/read fails fast with a real,
    // catchable error instead of running on unobserved after the caller's
    // timed out.
    connectionTimeout: 20_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.logout().catch(() => undefined);
  }
}

function formatAddress(list?: Array<{ name?: string; address?: string }>): string {
  const a = list?.[0];
  if (!a) return '';
  return a.name ? `${a.name} <${a.address ?? ''}>` : (a.address ?? '');
}

export async function listFolders(): Promise<FolderInfo[]> {
  return withClient(async (client) => {
    const boxes = await client.list();
    const out: FolderInfo[] = [];
    for (const box of boxes) {
      const s = await client.status(box.path, { messages: true, unseen: true });
      out.push({ path: box.path, messages: s.messages ?? 0, unseen: s.unseen ?? 0 });
    }
    return out;
  });
}

export async function searchMail(o: {
  query?: string;
  folder?: string;
  unread?: boolean;
  from?: string;
  since?: string;
  limit?: number;
}): Promise<MailSummary[]> {
  const folder = o.folder ?? 'INBOX';
  // Nullish coalescing lets `0` (and any negative value) through unbounded —
  // `uids.slice(-0)` is `slice(0)`, the entire folder. Treat anything that
  // isn't a meaningful positive count as "not specified".
  const limit = o.limit && o.limit > 0 ? o.limit : 20;

  return withClient(async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const criteria: Record<string, unknown> = {};
      if (o.unread) criteria.seen = false;
      if (o.query) criteria.text = o.query;
      if (o.from) criteria.from = o.from;
      if (o.since) {
        const d = new Date(o.since);
        if (Number.isNaN(d.getTime())) throw new Error(`--since must be a date, got "${o.since}"`);
        criteria.since = d;
      }
      // An empty criteria object means "everything in the folder".
      if (Object.keys(criteria).length === 0) criteria.all = true;

      const uids = await client.search(criteria, { uid: true });
      if (!uids || uids.length === 0) return [];

      // Highest UIDs are the most recent arrivals.
      const wanted = uids.slice(-limit);

      const out: MailSummary[] = [];
      for await (const msg of client.fetch(wanted, { uid: true, envelope: true, flags: true }, { uid: true })) {
        out.push({
          handle: formatHandle(folder, msg.uid),
          from: formatAddress(msg.envelope?.from),
          subject: msg.envelope?.subject ?? '',
          date: msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : '',
          flags: [...(msg.flags ?? [])],
        });
      }
      return out.reverse(); // newest first
    } finally {
      lock.release();
    }
  });
}

export async function fetchHeaders(handle: string, raw = false): Promise<Array<[string, string]>> {
  const { folder, uid } = parseHandle(handle);
  return withClient(async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const msg = await client.fetchOne(String(uid), { headers: true }, { uid: true });
      if (!msg || !msg.headers) throw new Error(`Message not found: ${handle}`);
      return filterHeaders(parseRawHeaders(msg.headers.toString()), raw);
    } finally {
      lock.release();
    }
  });
}

export async function readMessage(
  handle: string,
  full = false,
): Promise<{
  from: string;
  subject: string;
  date: string;
  text: string;
  truncated: boolean;
  attachments: string[];
}> {
  const { folder, uid } = parseHandle(handle);
  return withClient(async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg || !msg.source) throw new Error(`Message not found: ${handle}`);

      const parsed = await simpleParser(msg.source);
      // Prefer a real text/plain part; fall back to converting the HTML one.
      const bodyText = parsed.text ?? (parsed.html ? htmlToPlainText(parsed.html) : '');
      const capped = full ? { text: bodyText, truncated: false } : truncateBody(bodyText);

      return {
        from: parsed.from?.text ?? '',
        subject: parsed.subject ?? '',
        date: parsed.date ? parsed.date.toISOString() : '',
        text: capped.text,
        truncated: capped.truncated,
        attachments: (parsed.attachments ?? []).map((a) => a.filename ?? '(unnamed)'),
      };
    } finally {
      lock.release();
    }
  });
}

export async function moveMessage(
  handle: string,
  to: string,
  confirmDestructive: boolean = false,
): Promise<{ handle: string; folder: string }> {
  // Proton auto-purges both Trash and Spam after ~30 days, so a move there is
  // a delayed delete, not safe filing. This account's real folder names are
  // literally "Trash" and "Spam" — gate on those, case-insensitively, unless
  // the caller explicitly opts in.
  if (!confirmDestructive && /^(trash|spam)$/i.test(to)) {
    throw new Error(
      `Moving to "${to}" is a delayed delete (Proton purges Trash/Spam after ~30 days) — pass --confirm to do this`,
    );
  }

  const { folder, uid } = parseHandle(handle);
  return withClient(async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      const res = await client.messageMove(String(uid), to, { uid: true });
      // Servers may omit uidMap; the message has still moved, but its new UID
      // is unknown until the destination folder is searched again.
      const newUid = res ? res.uidMap?.get(uid) : undefined;
      return {
        handle: newUid === undefined ? `${to}:unknown` : formatHandle(to, newUid),
        folder: to,
      };
    } finally {
      lock.release();
    }
  });
}

export async function createFolder(path: string): Promise<{ path: string; created: boolean }> {
  return withClient(async (client) => {
    try {
      const res = await client.mailboxCreate(path);
      return { path: res.path, created: res.created };
    } catch (e) {
      // imapflow reports `created: false` gracefully only when the server sends
      // the RFC 5530 ALREADYEXISTS response code. Proton Bridge doesn't — it
      // replies with a plain `NO ... already exists` and no response code — so
      // imapflow throws instead. Detect that text ourselves so this stays
      // idempotent against the real server, not just spec-compliant ones.
      const { responseText, responseStatus } = e as { responseText?: unknown; responseStatus?: unknown };
      if (responseStatus === 'NO' && typeof responseText === 'string' && /already exists/i.test(responseText)) {
        // Unlike the success branch above (`res.path`, server-echoed), there
        // is no server response to read a canonical path from here — CREATE
        // failed, so this necessarily returns the caller's raw input instead.
        // Getting a server-confirmed path would need another round-trip
        // (e.g. a LIST), not worth it for what's already an idempotent no-op.
        return { path, created: false };
      }
      throw e;
    }
  });
}

const FLAGS: Record<string, { flag: string; add: boolean }> = {
  seen: { flag: '\\Seen', add: true },
  unseen: { flag: '\\Seen', add: false },
  flagged: { flag: '\\Flagged', add: true },
  unflagged: { flag: '\\Flagged', add: false },
};

export async function setFlag(
  handle: string,
  flag: 'seen' | 'unseen' | 'flagged' | 'unflagged',
): Promise<{ handle: string; flags: string[] }> {
  const spec = FLAGS[flag];
  if (!spec) throw new Error(`Unknown flag "${flag}" — expected seen, unseen, flagged or unflagged`);

  const { folder, uid } = parseHandle(handle);
  return withClient(async (client) => {
    const lock = await client.getMailboxLock(folder);
    try {
      if (spec.add) await client.messageFlagsAdd([uid], [spec.flag], { uid: true });
      else await client.messageFlagsRemove([uid], [spec.flag], { uid: true });

      const after = await client.fetchOne(String(uid), { flags: true }, { uid: true });
      return { handle, flags: [...(after ? (after.flags ?? []) : [])] };
    } finally {
      lock.release();
    }
  });
}

export async function bridgeStatus(): Promise<{
  reachable: boolean;
  folders: number;
  inboxTotal: number;
  inboxUnseen: number;
  error?: string;
}> {
  try {
    return await withClient(async (client) => {
      const boxes = await client.list();
      const inbox = await client.status('INBOX', { messages: true, unseen: true });
      return {
        reachable: true,
        folders: boxes.length,
        inboxTotal: inbox.messages ?? 0,
        inboxUnseen: inbox.unseen ?? 0,
      };
    });
  } catch (e) {
    // status is the debugging verb — it must report a broken Bridge, not throw.
    return {
      reachable: false,
      folders: 0,
      inboxTotal: 0,
      inboxUnseen: 0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
