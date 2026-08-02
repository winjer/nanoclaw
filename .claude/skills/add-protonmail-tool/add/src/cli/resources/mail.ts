/**
 * `ncl mail` — ProtonMail access through Proton Bridge.
 *
 * Thin by design: argument declarations and human formatters only. All IMAP
 * and SMTP work lives in src/modules/mail/, which is also where the Bridge
 * credential stays — a container sends a request frame and the host executes,
 * so no credential and no mail port is ever exposed to an agent.
 *
 * No DB table backs this resource: `operations: {}` means registerResource
 * registers only the custom verbs and never queries `table`.
 */
import {
  bridgeStatus,
  createFolder,
  fetchHeaders,
  listFolders,
  moveMessage,
  readMessage,
  searchMail,
  sendToSelf,
  setFlag,
  type FolderInfo,
  type MailSummary,
} from '../../modules/mail/index.js';
import { registerResource } from '../crud.js';

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function requireStr(v: unknown, flag: string): string {
  const s = str(v);
  if (!s) throw new Error(`${flag} is required`);
  return s;
}

function formatFolders(data: unknown): string {
  const rows = data as FolderInfo[];
  if (rows.length === 0) return 'No folders.';
  const width = Math.max(...rows.map((r) => r.path.length));
  return rows.map((r) => `${r.path.padEnd(width)}  ${r.messages} messages, ${r.unseen} unseen`).join('\n');
}

// Subjects, senders and header values come from message content anyone can
// email in — attacker-controlled text that lands directly on the operator's
// terminal via `ncl mail search`/`headers`. Strip C0 control chars and DEL so
// a crafted header can't smuggle ANSI escapes into the terminal; normal
// printable text (and intentional newlines/tabs) passes through unchanged.
function stripControlChars(s: string): string {
  return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function formatSummaries(data: unknown): string {
  const rows = data as MailSummary[];
  if (rows.length === 0) return 'No matching messages.';
  return rows
    .map((m) => {
      const unread = m.flags.includes('\\Seen') ? ' ' : '*';
      return `${unread} ${m.handle}\n    ${m.date.slice(0, 16).replace('T', ' ')}  ${stripControlChars(m.from)}\n    ${stripControlChars(m.subject)}`;
    })
    .join('\n');
}

function formatHeaderPairs(data: unknown): string {
  return (data as Array<[string, string]>)
    .map(([name, value]) => `${name}: ${stripControlChars(value)}`)
    .join('\n');
}

registerResource({
  name: 'mail',
  plural: 'mail',
  // No DB table — IMAP-backed. `operations: {}` below means the generic CRUD
  // handlers that would query this are never registered.
  table: '',
  description:
    'ProtonMail access via Proton Bridge. Read, search and file mail; send only to the account owner. No delete verb exists.',
  idColumn: 'handle',
  columns: [
    {
      name: 'handle',
      type: 'string',
      description:
        'Message handle, "<folder>:<uid>" (e.g. INBOX:42). Invalidated by a move — use the handle move returns.',
    },
  ],
  operations: {},
  customOperations: {
    folders: {
      access: 'open',
      description:
        'List mail folders with message and unseen counts.\n\nUse this before filing, to see the real folder names.',
      args: [],
      examples: ['ncl mail folders'],
      handler: async () => listFolders(),
      formatHuman: formatFolders,
    },

    search: {
      access: 'open',
      description:
        'Search mail and return summaries (handle, sender, subject, date, flags).\n\n' +
        'Searches INBOX unless --folder says otherwise — it does not scan every folder. ' +
        'Does NOT mark anything read. Newest first.',
      args: [
        { name: 'query', type: 'string', description: 'Free text; matches headers and body (IMAP TEXT).' },
        { name: 'folder', type: 'string', description: 'Folder to search. Default INBOX.' },
        { name: 'unread', type: 'boolean', description: 'Only unread messages.' },
        { name: 'from', type: 'string', description: 'Match the sender address.' },
        {
          name: 'since',
          type: 'string',
          description: 'On or after this date (YYYY-MM-DD). IMAP resolves to whole days, not times.',
        },
        { name: 'limit', type: 'number', description: 'Maximum results. Default 20.', default: 20 },
      ],
      examples: [
        'ncl mail search --unread',
        'ncl mail search --from accountant@example.com --since 2026-07-01',
        'ncl mail search --query invoice --folder Archive --limit 5',
      ],
      handler: async (args) =>
        searchMail({
          query: str(args.query),
          folder: str(args.folder),
          unread: args.unread === true,
          from: str(args.from),
          since: str(args.since),
          limit: typeof args.limit === 'number' ? args.limit : 20,
        }),
      formatHuman: formatSummaries,
    },

    headers: {
      access: 'open',
      description:
        "Show a message's headers without fetching the body.\n\n" +
        'Often enough to decide where something files. Omits DKIM/ARC/X-Pm noise unless --raw. Does NOT mark it read.',
      args: [
        { name: 'id', type: 'string', description: 'Message handle, "<folder>:<uid>".', required: true },
        { name: 'raw', type: 'boolean', description: 'Include cryptographic and provider-internal headers.' },
      ],
      examples: ['ncl mail headers INBOX:42', 'ncl mail headers INBOX:42 --raw'],
      handler: async (args) => fetchHeaders(requireStr(args.id, '--id'), args.raw === true),
      formatHuman: formatHeaderPairs,
    },

    read: {
      access: 'open',
      description:
        'Read a message: sender, subject, date, text body and attachment names.\n\n' +
        'Body is capped at 8KB with a truncation marker; pass --full for everything. Does NOT mark it read — use `ncl mail flag --seen`.',
      args: [
        { name: 'id', type: 'string', description: 'Message handle, "<folder>:<uid>".', required: true },
        { name: 'full', type: 'boolean', description: 'Return the whole body, uncapped.' },
      ],
      examples: ['ncl mail read INBOX:42', 'ncl mail read INBOX:42 --full'],
      handler: async (args) => readMessage(requireStr(args.id, '--id'), args.full === true),
    },

    move: {
      access: 'open',
      description:
        'Move a message to another folder.\n\n' +
        'The move changes its UID, so the old handle stops working — use the handle in the response for anything further. ' +
        'Moving to Trash or Spam is a delayed delete — Proton purges both after ~30 days — so it requires --confirm.',
      args: [
        { name: 'id', type: 'string', description: 'Message handle, "<folder>:<uid>".', required: true },
        {
          name: 'to',
          type: 'string',
          description: 'Destination folder, exactly as `ncl mail folders` prints it.',
          required: true,
        },
        {
          name: 'confirm',
          type: 'boolean',
          description:
            'Required to move to Trash or Spam (case-insensitive). Both auto-purge after ~30 days, so this is a delayed delete, not safe filing.',
        },
      ],
      examples: ['ncl mail move INBOX:42 --to Receipts', 'ncl mail move INBOX:42 --to Trash --confirm'],
      handler: async (args) =>
        moveMessage(requireStr(args.id, '--id'), requireStr(args.to, '--to'), args.confirm === true),
    },

    flag: {
      access: 'open',
      description: 'Mark a message read/unread or starred/unstarred. The only verb that changes message state.',
      args: [
        { name: 'id', type: 'string', description: 'Message handle, "<folder>:<uid>".', required: true },
        {
          name: 'flag',
          type: 'string',
          description: 'Which change to make.',
          required: true,
          enum: ['seen', 'unseen', 'flagged', 'unflagged'],
        },
      ],
      examples: ['ncl mail flag INBOX:42 --flag seen', 'ncl mail flag INBOX:42 --flag flagged'],
      handler: async (args) =>
        setFlag(
          requireStr(args.id, '--id'),
          requireStr(args.flag, '--flag') as 'seen' | 'unseen' | 'flagged' | 'unflagged',
        ),
    },

    send: {
      access: 'open',
      description:
        'Send an email to the account owner.\n\n' +
        'There is no recipient argument — mail can only go to the configured owner address. This is a deliberate security boundary, not an omission.',
      args: [
        { name: 'subject', type: 'string', description: 'Subject line.', required: true },
        { name: 'body', type: 'string', description: 'Plain text body.', required: true },
      ],
      examples: ['ncl mail send --subject "Morning digest" --body "Three things need you today: ..."'],
      handler: async (args) => sendToSelf(requireStr(args.subject, '--subject'), requireStr(args.body, '--body')),
    },

    status: {
      access: 'open',
      description: 'Check that Proton Bridge is reachable and logged in. Use this first when a mail verb fails.',
      args: [],
      examples: ['ncl mail status'],
      handler: async () => bridgeStatus(),
      formatHuman: (data) => {
        const s = data as Awaited<ReturnType<typeof bridgeStatus>>;
        if (!s.reachable) return `Bridge UNREACHABLE: ${s.error ?? 'unknown error'}`;
        return `Bridge OK — ${s.folders} folders, INBOX ${s.inboxTotal} messages (${s.inboxUnseen} unseen)`;
      },
    },

    'create-folder': {
      access: 'open',
      description:
        'Create a mail folder.\n\n' +
        'Idempotent — if the folder already exists, this succeeds and reports created:false rather than erroring. ' +
        'The path may contain a slash to create a nested folder in one call. Proton Bridge rejects a bare ' +
        'top-level name — nest under an existing top-level folder (e.g. "Folders/Receipts"); run `ncl mail folders` ' +
        'to see the real prefix in use.',
      args: [
        {
          name: 'path',
          type: 'string',
          description: 'Folder path to create, e.g. "Folders/Receipts". A bare top-level name is rejected.',
          required: true,
        },
      ],
      examples: [
        'ncl mail create-folder --path Folders/Receipts',
        'ncl mail create-folder --path "Folders/Archive/2026"',
      ],
      handler: async (args) => createFolder(requireStr(args.path, '--path')),
      formatHuman: (data) => {
        const r = data as { path: string; created: boolean };
        return r.created ? `Created folder "${r.path}"` : `Folder "${r.path}" already existed`;
      },
    },
  },
});
