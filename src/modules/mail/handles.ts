/**
 * Message handles: `folder:uid`.
 *
 * IMAP UIDs are unique only within a folder, so a handle must carry both.
 * Folder names may themselves contain a colon, so parsing splits on the LAST
 * one. Moving a message invalidates its UID — `mail move` returns the new
 * handle and callers must not cache one across a move.
 */
export interface MailHandle {
  folder: string;
  uid: number;
}

export function formatHandle(folder: string, uid: number): string {
  return `${folder}:${uid}`;
}

export function parseHandle(raw: string): MailHandle {
  const idx = raw.lastIndexOf(':');
  const folder = idx > 0 ? raw.slice(0, idx) : '';
  const uidText = idx > 0 ? raw.slice(idx + 1) : '';
  if (!folder || !/^\d+$/.test(uidText)) {
    throw new Error(`Invalid message handle "${raw}" — expected <folder>:<uid>, e.g. INBOX:42`);
  }
  return { folder, uid: Number(uidText) };
}
