/**
 * Tests for session-manager's direct outbound write path.
 *
 * Drives the real `writeOutboundDirect` entry against a real session folder
 * on disk. A previous implementation opened the outbound DB through
 * `openOutboundDb` (readonly: true), so every INSERT threw SQLITE_READONLY
 * and the command-gate denial path silently never delivered. Goes red if the
 * open call reverts to the readonly form.
 */
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./config.js', async () => {
  const actual = await vi.importActual<typeof import('./config.js')>('./config.js');
  return { ...actual, DATA_DIR: '/tmp/nanoclaw-test-write-outbound' };
});

import {
  clearSessionState,
  initSessionFolder,
  inboundDbPath,
  outboundDbPath,
  sessionDir,
  writeOutboundDirect,
  writeSessionMessage,
} from './session-manager.js';
import { initTestDb, closeDb, runMigrations, createAgentGroup } from './db/index.js';
import { createSession } from './db/sessions.js';
import type { Session } from './types.js';

const TEST_DIR = '/tmp/nanoclaw-test-write-outbound';
const AG = 'ag-test';
const SESS = 'sess-test';

function readMessagesOut(): Array<{ id: string; seq: number; kind: string; content: string }> {
  const db = new Database(outboundDbPath(AG, SESS), { readonly: true });
  try {
    return db.prepare('SELECT id, seq, kind, content FROM messages_out ORDER BY seq').all() as Array<{
      id: string;
      seq: number;
      kind: string;
      content: string;
    }>;
  } finally {
    db.close();
  }
}

beforeEach(() => {
  if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
  fs.mkdirSync(TEST_DIR, { recursive: true });
  initSessionFolder(AG, SESS);
});

afterEach(() => {
  if (fs.existsSync(TEST_DIR)) fs.rmSync(TEST_DIR, { recursive: true });
});

describe('writeOutboundDirect', () => {
  it('inserts into messages_out with an even host-side seq (requires a writable outbound.db)', () => {
    // With a readonly open this very call throws SQLITE_READONLY.
    writeOutboundDirect(AG, SESS, {
      id: 'denial-1',
      kind: 'chat',
      platformId: 'slack:C1',
      channelType: 'slack',
      threadId: null,
      content: JSON.stringify({ text: 'Admin commands are restricted.' }),
    });

    const rows = readMessagesOut();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('denial-1');
    expect(rows[0].seq).toBe(2);
    expect(rows[0].seq % 2).toBe(0); // host uses even seq numbers
    expect(JSON.parse(rows[0].content).text).toBe('Admin commands are restricted.');
  });

  it('keeps host seq numbers even across multiple writes and ignores duplicate ids', () => {
    writeOutboundDirect(AG, SESS, {
      id: 'denial-1',
      kind: 'chat',
      platformId: null,
      channelType: null,
      threadId: null,
      content: '{"text":"first"}',
    });
    writeOutboundDirect(AG, SESS, {
      id: 'denial-2',
      kind: 'chat',
      platformId: null,
      channelType: null,
      threadId: null,
      content: '{"text":"second"}',
    });
    // INSERT OR IGNORE — a delivery retry with the same id must not throw or duplicate.
    writeOutboundDirect(AG, SESS, {
      id: 'denial-1',
      kind: 'chat',
      platformId: null,
      channelType: null,
      threadId: null,
      content: '{"text":"retry"}',
    });

    const rows = readMessagesOut();
    expect(rows.map((r) => r.id)).toEqual(['denial-1', 'denial-2']);
    expect(rows.map((r) => r.seq)).toEqual([2, 4]);
  });
});

/**
 * The `/debug` skill tells operators to `rm -rf` a session folder to reset a
 * stuck session. The sessions row survives, so the next message takes the
 * existing-session path and lands in `writeSessionMessage` with a missing
 * inbound.db. Without re-provisioning, better-sqlite3 throws on open and the
 * message is logged-and-dropped forever — the reset silently kills the chat.
 */
describe('writeSessionMessage re-provisions a deleted session folder', () => {
  beforeEach(() => {
    const db = initTestDb();
    runMigrations(db);
    createAgentGroup({
      id: AG,
      name: 'Reset',
      folder: 'reset',
      agent_provider: null,
      created_at: new Date().toISOString(),
    });
    const sess: Session = {
      id: SESS,
      agent_group_id: AG,
      messaging_group_id: null,
      thread_id: null,
      agent_provider: null,
      status: 'active',
      container_status: 'stopped',
      last_active: null,
      created_at: new Date().toISOString(),
    };
    createSession(sess);
  });

  afterEach(() => {
    closeDb();
  });

  it('re-creates the folder + inbound.db and does not throw when the row still exists', () => {
    // Operator resets a stuck session by deleting its folder; the row survives.
    fs.rmSync(sessionDir(AG, SESS), { recursive: true, force: true });
    expect(fs.existsSync(inboundDbPath(AG, SESS))).toBe(false);

    expect(() =>
      writeSessionMessage(AG, SESS, {
        id: 'after-reset-1',
        kind: 'chat',
        timestamp: new Date().toISOString(),
        platformId: 'slack:C1',
        channelType: 'slack',
        threadId: null,
        content: JSON.stringify({ text: 'still here?' }),
      }),
    ).not.toThrow();

    // The folder + inbound.db are back and the message landed.
    expect(fs.existsSync(inboundDbPath(AG, SESS))).toBe(true);
    const db = new Database(inboundDbPath(AG, SESS), { readonly: true });
    try {
      const row = db.prepare('SELECT id, content FROM messages_in WHERE id = ?').get('after-reset-1') as
        | { id: string; content: string }
        | undefined;
      expect(row?.id).toBe('after-reset-1');
      expect(JSON.parse(row!.content).text).toBe('still here?');
    } finally {
      db.close();
    }
  });
});

describe('clearSessionState', () => {
  function insertContinuation(key: string, value: string): void {
    const db = new Database(outboundDbPath(AG, SESS));
    try {
      db.prepare('INSERT OR REPLACE INTO session_state (key, value, updated_at) VALUES (?, ?, ?)').run(
        key,
        value,
        new Date().toISOString(),
      );
    } finally {
      db.close();
    }
  }

  function readContinuations(): Array<{ key: string; value: string }> {
    const db = new Database(outboundDbPath(AG, SESS), { readonly: true });
    try {
      return db.prepare("SELECT key, value FROM session_state WHERE key LIKE 'continuation:%'").all() as Array<{
        key: string;
        value: string;
      }>;
    } finally {
      db.close();
    }
  }

  it('deletes continuation rows from session_state and removes opencode-xdg/', () => {
    // Seed: two continuation rows (opencode + claude) and a non-continuation row.
    insertContinuation('continuation:opencode', 'ses_abc123');
    insertContinuation('continuation:claude', 'uuid-def');
    const db = new Database(outboundDbPath(AG, SESS));
    db.prepare('INSERT OR REPLACE INTO session_state (key, value, updated_at) VALUES (?, ?, ?)').run(
      'other:key',
      'preserve-me',
      new Date().toISOString(),
    );
    db.close();

    // Seed: opencode-xdg directory with content.
    const xdgDir = path.join(sessionDir(AG, SESS), 'opencode-xdg', 'opencode');
    fs.mkdirSync(xdgDir, { recursive: true });
    fs.writeFileSync(path.join(xdgDir, 'auth.json'), '{}');
    expect(fs.existsSync(path.join(xdgDir, 'auth.json'))).toBe(true);

    const result = clearSessionState(AG, SESS);

    expect(result.continuationsCleared).toBe(2);
    expect(result.xdgRemoved).toBe(true);
    expect(readContinuations()).toEqual([]);
    // Non-continuation state survives.
    const db2 = new Database(outboundDbPath(AG, SESS), { readonly: true });
    const other = db2.prepare("SELECT value FROM session_state WHERE key = 'other:key'").get() as
      | { value: string }
      | undefined;
    db2.close();
    expect(other?.value).toBe('preserve-me');
    // opencode-xdg is gone.
    expect(fs.existsSync(path.join(sessionDir(AG, SESS), 'opencode-xdg'))).toBe(false);
  });

  it('returns zero clears when no continuation rows exist', () => {
    const result = clearSessionState(AG, SESS);
    expect(result.continuationsCleared).toBe(0);
    expect(result.xdgRemoved).toBe(false);
  });

  it('does not throw when outbound.db has no session_state table (missing file)', () => {
    fs.rmSync(sessionDir(AG, SESS), { recursive: true, force: true });
    expect(() => clearSessionState(AG, SESS)).not.toThrow();
    expect(clearSessionState(AG, SESS).continuationsCleared).toBe(0);
  });
});
