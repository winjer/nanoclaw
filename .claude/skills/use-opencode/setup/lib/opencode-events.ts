export interface OpencodeEvent {
  type: string;
  sessionID?: string;
  part?: {
    type?: string;
    text?: string;
    tool?: string;
    state?: {
      status?: string;
      input?: Record<string, unknown>;
    };
  };
}

export function parseOpencodeEvent(line: string): OpencodeEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as OpencodeEvent;
  } catch {
    return null;
  }
}

export function extractOpencodeSessionId(event: OpencodeEvent): string | null {
  return typeof event.sessionID === 'string' ? event.sessionID : null;
}

export function extractOpencodeText(event: OpencodeEvent): string {
  if (event.type === 'text' && typeof event.part?.text === 'string') {
    return event.part.text;
  }
  return '';
}

export function formatOpencodeToolBreadcrumb(event: OpencodeEvent): string | null {
  if (event.type !== 'tool_use') return null;
  const tool = event.part?.tool;
  const input = event.part?.state?.input ?? {};
  const truncate = (v: string, n: number): string => (v.length > n ? v.slice(0, n) + '…' : v);
  if (tool === 'read') {
    const f = String(input.filePath ?? '');
    return `Reading ${shortenPath(f)}`;
  }
  if (tool === 'bash') {
    const cmd = String(input.command ?? '').replace(/\s+/g, ' ').trim();
    return `Running ${truncate(cmd, 60)}`;
  }
  if (tool === 'grep') return `Searching for "${truncate(String(input.pattern ?? ''), 40)}"`;
  if (tool === 'glob') return `Finding ${truncate(String(input.pattern ?? ''), 40)}`;
  return tool ? `Using ${tool}` : null;
}

function shortenPath(abs: string): string {
  const root = process.cwd();
  return abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : abs;
}
