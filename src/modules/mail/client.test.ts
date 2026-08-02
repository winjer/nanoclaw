import { describe, expect, it, vi, beforeEach } from 'vitest';

const mailboxLock = { release: vi.fn() };

const imap = {
  connect: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
  getMailboxLock: vi.fn().mockResolvedValue(mailboxLock),
  list: vi.fn(),
  status: vi.fn(),
  search: vi.fn(),
  fetch: vi.fn(),
  fetchOne: vi.fn(),
  messageMove: vi.fn(),
  mailboxCreate: vi.fn(),
  messageFlagsAdd: vi.fn().mockResolvedValue(true),
  messageFlagsRemove: vi.fn().mockResolvedValue(true),
};

// `ImapFlow` is used as a constructor (`new ImapFlow(...)`); vitest 4's mock
// functions are only constructable when their implementation is a `function`
// expression, not an arrow function — arrow functions can never be `new`'d.
vi.mock('imapflow', () => ({
  ImapFlow: vi.fn(function ImapFlow() {
    return imap;
  }),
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

async function* messages(items: unknown[]) {
  for (const i of items) yield i;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('listFolders', () => {
  it('reports message and unseen counts per folder', async () => {
    imap.list.mockResolvedValue([{ path: 'INBOX' }, { path: 'Receipts' }]);
    imap.status.mockImplementation(async (path: string) =>
      path === 'INBOX' ? { messages: 10, unseen: 3 } : { messages: 4, unseen: 0 },
    );

    const { listFolders } = await import('./client.js');
    expect(await listFolders()).toEqual([
      { path: 'INBOX', messages: 10, unseen: 3 },
      { path: 'Receipts', messages: 4, unseen: 0 },
    ]);
  });
});

describe('searchMail', () => {
  it('maps --unread to seen:false and --query to a TEXT search', async () => {
    imap.search.mockResolvedValue([]);
    imap.fetch.mockReturnValue(messages([]));

    const { searchMail } = await import('./client.js');
    await searchMail({ unread: true, query: 'invoice' });

    expect(imap.search).toHaveBeenCalledWith(expect.objectContaining({ seen: false, text: 'invoice' }), { uid: true });
  });

  it('maps --from and --since', async () => {
    imap.search.mockResolvedValue([]);
    imap.fetch.mockReturnValue(messages([]));

    const { searchMail } = await import('./client.js');
    await searchMail({ from: 'bank@example.com', since: '2026-07-01' });

    const criteria = imap.search.mock.calls[0][0];
    expect(criteria.from).toBe('bank@example.com');
    expect(criteria.since).toEqual(new Date('2026-07-01'));
  });

  it('defaults to INBOX when no folder is given', async () => {
    imap.search.mockResolvedValue([]);
    imap.fetch.mockReturnValue(messages([]));

    const { searchMail } = await import('./client.js');
    await searchMail({});

    expect(imap.getMailboxLock).toHaveBeenCalledWith('INBOX');
  });

  it('keeps the most recent messages when over the limit', async () => {
    imap.search.mockResolvedValue([1, 2, 3, 4, 5]);
    imap.fetch.mockReturnValue(messages([]));

    const { searchMail } = await import('./client.js');
    await searchMail({ limit: 2 });

    expect(imap.fetch).toHaveBeenCalledWith([4, 5], expect.anything(), { uid: true });
  });

  it('treats limit 0 as unspecified and defaults to 20, not the whole folder', async () => {
    const uids = Array.from({ length: 25 }, (_, i) => i + 1); // 1..25
    imap.search.mockResolvedValue(uids);
    imap.fetch.mockReturnValue(messages([]));

    const { searchMail } = await import('./client.js');
    await searchMail({ limit: 0 });

    // `uids.slice(-0)` is `slice(0)` (the whole array) if limit 0 isn't
    // special-cased — assert it fetched the default-20 tail instead.
    expect(imap.fetch).toHaveBeenCalledWith(uids.slice(-20), expect.anything(), { uid: true });
  });

  it('treats a negative limit as unspecified and defaults to 20', async () => {
    const uids = Array.from({ length: 25 }, (_, i) => i + 1);
    imap.search.mockResolvedValue(uids);
    imap.fetch.mockReturnValue(messages([]));

    const { searchMail } = await import('./client.js');
    await searchMail({ limit: -5 });

    expect(imap.fetch).toHaveBeenCalledWith(uids.slice(-20), expect.anything(), { uid: true });
  });

  it('builds handles scoped to the searched folder', async () => {
    imap.search.mockResolvedValue([7]);
    imap.fetch.mockReturnValue(
      messages([
        {
          uid: 7,
          flags: new Set(['\\Seen']),
          envelope: {
            subject: 'Your receipt',
            date: new Date('2026-07-30T10:00:00Z'),
            from: [{ name: 'Shop', address: 'shop@example.com' }],
          },
        },
      ]),
    );

    const { searchMail } = await import('./client.js');
    const [msg] = await searchMail({ folder: 'Receipts' });

    expect(msg.handle).toBe('Receipts:7');
    expect(msg.from).toBe('Shop <shop@example.com>');
    expect(msg.subject).toBe('Your receipt');
    expect(msg.flags).toEqual(['\\Seen']);
  });

  it('never sets \\Seen while searching', async () => {
    imap.search.mockResolvedValue([1]);
    imap.fetch.mockReturnValue(messages([]));

    const { searchMail } = await import('./client.js');
    await searchMail({});

    expect(imap.messageFlagsAdd).not.toHaveBeenCalled();
  });
});

describe('fetchHeaders', () => {
  it('filters noise by default and keeps it with raw', async () => {
    const raw = 'Subject: Hi\r\nDKIM-Signature: v=1; a=rsa\r\nList-Unsubscribe: <https://x/u>';
    imap.fetchOne.mockResolvedValue({ headers: Buffer.from(raw) });

    const { fetchHeaders } = await import('./client.js');

    const filtered = (await fetchHeaders('INBOX:5')).map(([n]) => n);
    expect(filtered).toContain('List-Unsubscribe');
    expect(filtered).not.toContain('DKIM-Signature');

    const all = (await fetchHeaders('INBOX:5', true)).map(([n]) => n);
    expect(all).toContain('DKIM-Signature');
  });

  it('does not set \\Seen', async () => {
    imap.fetchOne.mockResolvedValue({ headers: Buffer.from('Subject: Hi') });

    const { fetchHeaders } = await import('./client.js');
    await fetchHeaders('INBOX:5');

    expect(imap.messageFlagsAdd).not.toHaveBeenCalled();
  });
});

describe('readMessage', () => {
  it('never mutates flags — read paths use BODY.PEEK semantics only', async () => {
    const raw =
      'From: Shop <shop@example.com>\r\n' +
      'Subject: Your receipt\r\n' +
      'Date: Thu, 30 Jul 2026 10:00:00 +0000\r\n' +
      'Content-Type: text/plain\r\n' +
      '\r\n' +
      'Hello world\r\n';
    imap.fetchOne.mockResolvedValue({ source: Buffer.from(raw) });

    const { readMessage } = await import('./client.js');
    const result = await readMessage('INBOX:7');

    expect(result.subject).toBe('Your receipt');
    expect(imap.messageFlagsAdd).not.toHaveBeenCalled();
    expect(imap.messageFlagsRemove).not.toHaveBeenCalled();
  });
});

describe('moveMessage', () => {
  it('returns the rewritten handle from the uid map', async () => {
    imap.messageMove.mockResolvedValue({ uidMap: new Map([[7, 21]]) });

    const { moveMessage } = await import('./client.js');
    expect(await moveMessage('INBOX:7', 'Receipts')).toEqual({ handle: 'Receipts:21', folder: 'Receipts' });
  });

  it('falls back to the folder alone when the server returns no uid map', async () => {
    imap.messageMove.mockResolvedValue({});

    const { moveMessage } = await import('./client.js');
    expect((await moveMessage('INBOX:7', 'Receipts')).handle).toBe('Receipts:unknown');
  });

  it('does not require confirmation for a move to any ordinary folder', async () => {
    imap.messageMove.mockResolvedValue({ uidMap: new Map([[7, 21]]) });

    const { moveMessage } = await import('./client.js');
    await expect(moveMessage('INBOX:7', 'Archive')).resolves.toEqual({ handle: 'Archive:21', folder: 'Archive' });
    expect(imap.messageMove).toHaveBeenCalled();
  });

  it('rejects a move to Trash without confirmDestructive', async () => {
    const { moveMessage } = await import('./client.js');
    await expect(moveMessage('INBOX:7', 'Trash')).rejects.toThrow(/delayed delete/i);
    expect(imap.messageMove).not.toHaveBeenCalled();
  });

  it('rejects a move to Spam without confirmDestructive', async () => {
    const { moveMessage } = await import('./client.js');
    await expect(moveMessage('INBOX:7', 'Spam')).rejects.toThrow(/delayed delete/i);
    expect(imap.messageMove).not.toHaveBeenCalled();
  });

  it('gates on Trash/Spam case-insensitively', async () => {
    const { moveMessage } = await import('./client.js');
    await expect(moveMessage('INBOX:7', 'trash')).rejects.toThrow(/delayed delete/i);
    await expect(moveMessage('INBOX:7', 'SPAM')).rejects.toThrow(/delayed delete/i);
    expect(imap.messageMove).not.toHaveBeenCalled();
  });

  it('allows a move to Trash or Spam when confirmDestructive is true', async () => {
    imap.messageMove.mockResolvedValue({ uidMap: new Map([[7, 21]]) });

    const { moveMessage } = await import('./client.js');
    expect(await moveMessage('INBOX:7', 'Trash', true)).toEqual({ handle: 'Trash:21', folder: 'Trash' });
    expect(await moveMessage('INBOX:7', 'Spam', true)).toEqual({ handle: 'Spam:21', folder: 'Spam' });
  });
});

describe('createFolder', () => {
  it('reports created:true for a new folder', async () => {
    imap.mailboxCreate.mockResolvedValue({ path: 'Receipts', created: true });

    const { createFolder } = await import('./client.js');
    expect(await createFolder('Receipts')).toEqual({ path: 'Receipts', created: true });
  });

  it('reports created:false when the folder already existed, without throwing', async () => {
    imap.mailboxCreate.mockResolvedValue({ path: 'Receipts', created: false });

    const { createFolder } = await import('./client.js');
    expect(await createFolder('Receipts')).toEqual({ path: 'Receipts', created: false });
  });

  it('passes nested paths straight through to mailboxCreate', async () => {
    imap.mailboxCreate.mockResolvedValue({ path: 'Archive/Receipts', created: true });

    const { createFolder } = await import('./client.js');
    await createFolder('Archive/Receipts');

    expect(imap.mailboxCreate).toHaveBeenCalledWith('Archive/Receipts');
  });

  it('reports created:false when Proton Bridge throws a non-RFC5530 "already exists" error', async () => {
    // imapflow only translates CREATE failures into `created: false` when the
    // server sends the RFC 5530 ALREADYEXISTS response code. Proton Bridge
    // replies with a plain `NO ... already exists` and no response code, so
    // imapflow throws — confirmed against the real Bridge (see task-2-report).
    const err = Object.assign(new Error('Command failed'), {
      response: '6 NO a mailbox with that name already exists',
      responseStatus: 'NO',
      responseText: 'a mailbox with that name already exists',
    });
    imap.mailboxCreate.mockRejectedValue(err);

    const { createFolder } = await import('./client.js');
    expect(await createFolder('Folders/Receipts')).toEqual({ path: 'Folders/Receipts', created: false });
  });

  it('rethrows other CREATE failures unchanged', async () => {
    const err = Object.assign(new Error('Command failed'), {
      response: '6 NO invalid mailbox name ["bogus"]: operation not allowed',
      responseStatus: 'NO',
      responseText: 'invalid mailbox name ["bogus"]: operation not allowed',
    });
    imap.mailboxCreate.mockRejectedValue(err);

    const { createFolder } = await import('./client.js');
    await expect(createFolder('bogus')).rejects.toThrow('Command failed');
  });

  it('rethrows an "already exists" message that is not paired with a NO response status', async () => {
    // Defensive guard: only treat "already exists" text as the idempotent case
    // when it rode in on a NO response, not any error that happens to mention
    // that phrase.
    const err = Object.assign(new Error('Command failed'), {
      responseStatus: 'BAD',
      responseText: 'already exists',
    });
    imap.mailboxCreate.mockRejectedValue(err);

    const { createFolder } = await import('./client.js');
    await expect(createFolder('Folders/Receipts')).rejects.toThrow('Command failed');
  });
});

describe('setFlag', () => {
  it('adds \\Seen for seen and removes it for unseen', async () => {
    const { setFlag } = await import('./client.js');

    await setFlag('INBOX:3', 'seen');
    expect(imap.messageFlagsAdd).toHaveBeenCalledWith([3], ['\\Seen'], { uid: true });

    await setFlag('INBOX:3', 'unseen');
    expect(imap.messageFlagsRemove).toHaveBeenCalledWith([3], ['\\Seen'], { uid: true });
  });

  it('adds and removes \\Flagged', async () => {
    const { setFlag } = await import('./client.js');

    await setFlag('INBOX:3', 'flagged');
    expect(imap.messageFlagsAdd).toHaveBeenCalledWith([3], ['\\Flagged'], { uid: true });

    await setFlag('INBOX:3', 'unflagged');
    expect(imap.messageFlagsRemove).toHaveBeenCalledWith([3], ['\\Flagged'], { uid: true });
  });

  it('rejects an unknown flag verb', async () => {
    const { setFlag } = await import('./client.js');
    await expect(setFlag('INBOX:3', 'bogus' as 'seen')).rejects.toThrow(/unknown flag/i);
  });
});

describe('bridgeStatus', () => {
  it('reports unreachable with the error instead of throwing', async () => {
    imap.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const { bridgeStatus } = await import('./client.js');
    const s = await bridgeStatus();

    expect(s.reachable).toBe(false);
    expect(s.error).toContain('ECONNREFUSED');
  });
});
