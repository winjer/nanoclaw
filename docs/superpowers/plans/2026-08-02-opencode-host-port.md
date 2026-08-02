# opencode Host-Side Port — Implementation Plan (Plan 1 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Claude Code with opencode as NanoClaw's host-side coding agent — the thing that runs `/customize`, `/debug`, setup-failure recovery, setup handoffs, and timezone resolution — without touching the container's Anthropic provider (that's Plan 2).

**Architecture:** Faithful port. The three claude host-side modules (`claude-assist.ts`, `claude-handoff.ts`, `tz-from-claude.ts`) each get an opencode twin that invokes `opencode run` with equivalent flags. The elaborate clack spinner UI is carried over unchanged; only the subprocess invocation and JSON-event parsing differ. A new `setup/install-opencode.sh` mirrors `install-claude.sh`. The Anthropic credential step (`register-claude-token.sh`) is deliberately untouched here — Plan 2 removes it when the container moves to z.ai.

**Tech Stack:** Node + tsx (host setup toolchain), `@clack/prompts` + `kleur` (existing setup UI), opencode CLI 1.18.x (`opencode run --format json` for events, `opencode run -i --auto` for interactive, `opencode auth list` for credential check).

**Spec:** `docs/superpowers/specs/2026-08-02-opencode-zai-host-migration-design.md` (Section B + Section E host-side docs).

## Global Constraints

- **No comments added to code** unless the surrounding file already comments equivalently (project rule: AGENTS.md "DO NOT ADD ANY COMMENTS unless asked").
- **opencode JSON event schema is fixed** (probed on opencode 1.18.11). One JSON object per line on stdout. Event kinds observed:
  - `{"type":"step_start","sessionID":"ses_...","part":{"type":"step-start",...}}`
  - `{"type":"text","sessionID":"ses_...","part":{"type":"text","text":"PONG",...}}`
  - `{"type":"tool_use","sessionID":"ses_...","part":{"type":"tool","tool":"read","state":{"status":"completed","input":{"filePath":"/abs/path"},...}}}`
  - `{"type":"step_finish","sessionID":"ses_...","part":{"type":"step-finish","reason":"stop","tokens":{...}}}`
  - `sessionID` is top-level on every event (format `ses_<…>`); there is no separate init event.
  - Tool names are lowercase (`read`, `bash`, `grep`, `glob`); read input field is `filePath`, bash input field is `command`.
- **opencode CLI flag mapping** (probed via `opencode run --help`):
  - `claude -p --output-format stream-json --verbose --permission-mode bypassPermissions` → `opencode run --format json --auto "<prompt>"`
  - `claude "<prompt>" --permission-mode auto` (interactive) → `opencode run -i --auto "<prompt>"`
  - `claude --resume <id>` / `--session-id <id>` → `opencode run --continue` / `--session <id>`
  - `claude -p --output-format text` → `opencode run "<prompt>"` (default formatting is text)
  - `claude auth status` → `opencode auth list` (exit 0 + a credential row means authed)
- **Never commit `node_modules/`, `data/`, `logs/`, or `.env`.** Commit only source + tests + docs.
- **Existing test/lint commands** (run from repo root): `pnpm test` (vitest), `pnpm run typecheck` (`tsc --noEmit`), `pnpm run lint` (eslint src/). The pre-commit hook runs typecheck; all code must typecheck clean before commit.
- **Faithful port discipline:** mirror the existing file structure and naming. Do not refactor beyond the goal. Where the originals duplicate a helper (`isClaudeInstalled`-style), the opencode twins duplicate it the same way.

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `setup/install-opencode.sh` | Create | Bash installer: curl opencode's native installer to `~/.opencode/bin`, idempotent, parallels `install-claude.sh`. |
| `setup/lib/opencode-events.ts` | Create | Pure functions: parse one JSON event line → an `OpencodeEvent`; format a tool-use event → a breadcrumb string. Tested in isolation. |
| `setup/lib/opencode-events.test.ts` | Create | vitest unit tests for the parser + breadcrumb formatter against fixture event lines. |
| `setup/lib/opencode-assist.ts` | Create | Port of `claude-assist.ts`. Non-interactive failure assist: spawn `opencode run --format json --auto`, feed events through the spinner, extract `REASON:`/`COMMAND:`. |
| `setup/lib/opencode-handoff.ts` | Create | Port of `claude-handoff.ts`. Interactive handoff: spawn `opencode run -i --auto "<ctx>"`, shared session across handoffs via `--session`. |
| `setup/lib/tz-from-opencode.ts` | Create | Port of `tz-from-claude.ts`. Headless timezone resolution via `opencode run`. |
| `setup/auto.ts` | Modify | Swap the three claude imports → opencode; change the hint line at ~666. |
| `setup/lib/runner.ts` | Modify | `offerClaudeOnFailure` import + all call sites → `offerCodingAgentOnFailure` from `./opencode-handoff.js`. |
| `setup/lib/windowed-runner.ts` | Modify | Same rewire as `runner.ts`. |
| `setup/lib/skill-driver.ts` | Modify | `offerClaudeHandoff` import + call sites → `offerOpencodeHandoff`; import path → `./opencode-handoff.js`. |
| `setup/lib/skill-driver.test.ts` | Modify | `vi.mock('./claude-handoff.js', …)` → `vi.mock('./opencode-handoff.js', …)`; mocked export `offerClaudeHandoff` → `offerOpencodeHandoff`; update the comment. |
| `setup/providers/registry.ts` | Modify | `import type { AssistContext }` path → `../lib/opencode-assist.js`. |
| `setup/lib/claude-handoff.ts` | **Delete** | Replaced by `opencode-handoff.ts`. |
| `setup/lib/claude-assist.ts` | **Delete** | Replaced by `opencode-assist.ts`. |
| `setup/lib/tz-from-claude.ts` | **Delete** | Replaced by `tz-from-opencode.ts`. |
| `migrate-v2.sh` | Modify | `exec` into opencode instead of claude; update "exit Claude Code" warnings. |
| `README.md`, `README_zh.md`, `README_ja.md`, `README_ko.md`, `CONTRIBUTING.md`, `docs/SPEC.md`, `docs/REQUIREMENTS.md`, `docs/build-and-runtime.md`, `docs/ollama.md`, `docs/SDK_DEEP_DIVE.md`, `docs/migration-dev.md`, `CHANGELOG.md` | Modify | Replace host-side "Claude Code" references with opencode. |
| `setup/auto-no-claude-refs.test.ts` | Create | Guard: `setup/auto.ts` does not import the deleted-in-Plan-2 claude modules and does not reference `install-claude.sh`. |

**Not touched in Plan 1** (explicitly deferred): `setup/register-claude-token.sh`, `setup/install-claude.sh`, `setup/lib/captured-token.ts` (still invoked directly by `register-claude-token.sh` via tsx — delete in Plan 2 with the script), the Anthropic credential step in `setup/auto.ts` (`runAuthStep`/`runSubscriptionAuth`), `container/cli-tools.json`, `.claude/settings*.json`. These are Plan 2's scope (drop-Anthropic).

---

### Task 1: opencode installer script

**Files:**
- Create: `setup/install-opencode.sh`

**Interfaces:**
- Produces: a bash script at `setup/install-opencode.sh` that exits 0 if `opencode` is on PATH (already installed), else installs via opencode's native installer and verifies. Mirrors `setup/install-claude.sh` line-for-line in shape.

- [ ] **Step 1: Read `setup/install-claude.sh` as the template**

Run: `sed -n '1,50p' setup/install-claude.sh`
Use its structure: `set -euo pipefail`, header comment, `command -v` early-return, curl-the-installer step, PATH fixup, verification, STATUS lines.

- [ ] **Step 2: Write `setup/install-opencode.sh`**

```bash
#!/usr/bin/env bash
# Install the opencode CLI on the host via the official native installer.
# Invoked from setup/lib/opencode-assist.ts (ensureOpencodeReady) when a
# handoff/assist is needed and `opencode` is missing. Parallels
# setup/install-claude.sh.
set -euo pipefail

echo "=== NANOCLAW SETUP: INSTALL_OPENCODE ==="

if command -v opencode >/dev/null 2>&1; then
  echo "STATUS: already-installed"
  echo "OPENCODE_VERSION: $(opencode --version 2>/dev/null || echo unknown)"
  echo "=== END ==="
  exit 0
fi

if ! command -v curl >/dev/null 2>&1; then
  echo "STATUS: failed"
  echo "ERROR: curl not available."
  echo "=== END ==="
  exit 1
fi

echo "STEP: opencode-native-install"
curl -fsSL https://opencode.ai/install | bash

# Native installer writes to ~/.opencode/bin and appends a PATH line to the
# user's rc file; that doesn't help this session, so put it on PATH now.
if [ -d "$HOME/.opencode/bin" ] && [[ ":$PATH:" != *":$HOME/.opencode/bin:"* ]]; then
  export PATH="$HOME/.opencode/bin:$PATH"
fi
hash -r 2>/dev/null || true

if ! command -v opencode >/dev/null 2>&1; then
  echo "STATUS: failed"
  echo "ERROR: opencode not found on PATH after install."
  echo "=== END ==="
  exit 1
fi

echo "STATUS: installed"
echo "OPENCODE_VERSION: $(opencode --version 2>/dev/null || echo unknown)"
echo "=== END ==="
```

- [ ] **Step 3: Make executable and verify it's already-installed on this machine**

Run: `chmod +x setup/install-opencode.sh && bash setup/install-opencode.sh`
Expected: prints `STATUS: already-installed` and `OPENCODE_VERSION: 1.18.11` (or current) and exits 0.

- [ ] **Step 4: Commit**

```bash
git add setup/install-opencode.sh
git commit -m "feat(setup): opencode native installer script"
```

---

### Task 2: opencode event-stream parser (pure, tested)

**Files:**
- Create: `setup/lib/opencode-events.ts`
- Test: `setup/lib/opencode-events.test.ts`

**Interfaces:**
- Produces:
  - `parseOpencodeEvent(line: string): OpencodeEvent | null` — returns a normalized event or null for unparseable lines.
  - `formatOpencodeToolBreadcrumb(event: OpencodeEvent): string | null` — returns `"Reading <relpath>"` / `"Running <cmd>"` / etc. for tool_use events, null otherwise.
  - `extractOpencodeSessionId(event: OpencodeEvent): string | null` — returns the `ses_…` id.
  - `extractOpencodeText(event: OpencodeEvent): string` — returns `part.text` for text events, `''` otherwise.
- Consumes: nothing (pure).

- [ ] **Step 1: Write the failing test**

`setup/lib/opencode-events.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import {
  parseOpencodeEvent,
  formatOpencodeToolBreadcrumb,
  extractOpencodeSessionId,
  extractOpencodeText,
} from './opencode-events.js';

describe('parseOpencodeEvent', () => {
  it('returns null for empty / non-JSON lines', () => {
    expect(parseOpencodeEvent('')).toBeNull();
    expect(parseOpencodeEvent('not json')).toBeNull();
    expect(parseOpencodeEvent('  ')).toBeNull();
  });

  it('parses a text event', () => {
    const line = JSON.stringify({
      type: 'text',
      sessionID: 'ses_abc',
      part: { type: 'text', text: 'PONG' },
    });
    const ev = parseOpencodeEvent(line);
    expect(ev).not.toBeNull();
    expect(extractOpencodeText(ev!)).toBe('PONG');
    expect(extractOpencodeSessionId(ev!)).toBe('ses_abc');
  });

  it('parses a tool_use read event', () => {
    const line = JSON.stringify({
      type: 'tool_use',
      sessionID: 'ses_abc',
      part: {
        type: 'tool',
        tool: 'read',
        state: { status: 'completed', input: { filePath: '/home/doug/nanoclaw-v2/package.json' } },
      },
    });
    const ev = parseOpencodeEvent(line);
    expect(ev).not.toBeNull();
    expect(formatOpencodeToolBreadcrumb(ev!)).toBe('Reading package.json');
  });

  it('parses a tool_use bash event', () => {
    const line = JSON.stringify({
      type: 'tool_use',
      sessionID: 'ses_abc',
      part: {
        type: 'tool',
        tool: 'bash',
        state: { status: 'completed', input: { command: 'git status --short' } },
      },
    });
    const ev = parseOpencodeEvent(line);
    expect(formatOpencodeToolBreadcrumb(ev!)).toBe('Running git status --short');
  });

  it('parses a tool_use grep event', () => {
    const line = JSON.stringify({
      type: 'tool_use',
      sessionID: 'ses_abc',
      part: { type: 'tool', tool: 'grep', state: { status: 'completed', input: { pattern: 'TODO' } } },
    });
    const ev = parseOpencodeEvent(line);
    expect(formatOpencodeToolBreadcrumb(ev!)).toBe('Searching for "TODO"');
  });

  it('parses a step_start event and yields no breadcrumb', () => {
    const line = JSON.stringify({
      type: 'step_start',
      sessionID: 'ses_abc',
      part: { type: 'step-start' },
    });
    const ev = parseOpencodeEvent(line);
    expect(ev).not.toBeNull();
    expect(formatOpencodeToolBreadcrumb(ev!)).toBeNull();
    expect(extractOpencodeText(ev!)).toBe('');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run setup/lib/opencode-events.test.ts`
Expected: FAIL — module `./opencode-events.js` not found.

- [ ] **Step 3: Write the parser**

`setup/lib/opencode-events.ts`:

```typescript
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm exec vitest run setup/lib/opencode-events.test.ts`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add setup/lib/opencode-events.ts setup/lib/opencode-events.test.ts
git commit -m "feat(setup): opencode JSON event-stream parser"
```

---

### Task 3: opencode-assist.ts (non-interactive failure recovery)

**Files:**
- Create: `setup/lib/opencode-assist.ts`
- Reference (port source): `setup/lib/claude-assist.ts`

**Interfaces:**
- Produces:
  - `offerOpencodeAssist(ctx: AssistContext, projectRoot?: string): Promise<boolean>` — drop-in replacement for `offerClaudeAssist`.
  - `ensureOpencodeReady(projectRoot: string): Promise<boolean>` — install + auth check; mirrors `ensureClaudeReady`.
  - `AssistContext` (re-exported from the same shape as claude-assist).
  - `STEP_FILES`, `BIG_PICTURE_FILES` (re-exported — identical content to claude-assist's; they reference skill paths, not the coding agent).
- Consumes: `parseOpencodeEvent`, `formatOpencodeToolBreadcrumb`, `extractOpencodeText`, `extractOpencodeSessionId` from Task 2.

- [ ] **Step 1: Read the port source end-to-end**

Run: `sed -n '1,526p' setup/lib/claude-assist.ts`
Note the structure: `AssistContext`/`STEP_FILES`/`BIG_PICTURE_FILES` (keep verbatim), `isClaudeInstalled`/`isClaudeAuthenticated`/`ensureClaudeReady` (port → opencode equivalents), `buildPrompt` (keep verbatim — it's coding-agent-agnostic), `queryClaudeUnderSpinner` (port invocation + event handling), `parseResponse` (keep verbatim), `runSuggested` (keep verbatim).

- [ ] **Step 2: Create `setup/lib/opencode-assist.ts` by duplicating `claude-assist.ts` and porting**

Start: `cp setup/lib/claude-assist.ts setup/lib/opencode-assist.ts`. Then apply these changes. **Kept byte-for-byte from the duplicate** (do not rewrite): the `AssistContext` interface, the full `STEP_FILES` and `BIG_PICTURE_FILES` constants, `buildPrompt`, `parseResponse`, `runSuggested`, and the entire spinner UI inside `queryClaudeUnderSpinner` (WINDOW_SIZE, SPINNER_FRAMES, `redraw`, `clearBlock`, the HIDE/SHOW-CURSOR block, the `finish()` closure, the Promise scaffolding, the stdin/stderr handlers). **Changed** (shown below): the imports, the three `is*/ensure*` helpers, the spawn args + the stdout event handler inside the Promise, the module-level session-id variable, the function name, and the user-facing log strings.

```typescript
import { execSync, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import * as p from '@clack/prompts';
import k from 'kleur';

import { ensureAnswer } from './runner.js';
import { brandBody, fitToWidth, fmtDuration, note } from './theme.js';
import {
  extractOpencodeSessionId,
  extractOpencodeText,
  formatOpencodeToolBreadcrumb,
  parseOpencodeEvent,
} from './opencode-events.js';

// (AssistContext, STEP_FILES, BIG_PICTURE_FILES — copied verbatim from
// claude-assist.ts; they reference skill paths, not the coding agent.)

function isOpencodeInstalled(): boolean {
  try {
    execSync('command -v opencode', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function isOpencodeAuthenticated(): boolean {
  try {
    // `opencode auth list` prints a `●` bullet next to each configured
    // credential. With zero credentials there is no bullet, so matching it
    // is the robust authed/not-authed signal.
    const out = execSync('opencode auth list', { stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000, encoding: 'utf-8' });
    return /●/.test(out);
  } catch {
    return false;
  }
}

export async function ensureOpencodeReady(projectRoot: string): Promise<boolean> {
  if (!isOpencodeInstalled()) {
    const install = ensureAnswer(
      await p.confirm({
        message: 'opencode CLI is needed to diagnose this. Install it now?',
        initialValue: true,
      }),
    );
    if (!install) return false;

    const code = spawnSync('bash', ['setup/install-opencode.sh'], {
      cwd: projectRoot,
      stdio: 'inherit',
    }).status;
    if (code !== 0 || !isOpencodeInstalled()) {
      p.log.error("Couldn't install the opencode CLI.");
      return false;
    }
    p.log.success('opencode CLI installed.');
  }

  if (!isOpencodeAuthenticated()) {
    p.log.warn(
      brandBody(
        "opencode isn't signed in. Run `opencode auth login` in another terminal, then re-run setup.",
      ),
    );
    return false;
  }

  return true;
}
```

- [ ] **Step 3: Port `queryClaudeUnderSpinner` → `queryOpencodeUnderSpinner`**

The spinner UI (WINDOW_SIZE, SPINNER_FRAMES, redraw/clearBlock, the cursor math) is carried over **unchanged** from `claude-assist.ts`. Only the spawn args and the event handler change. Replace the spawn + handler block:

```typescript
// Resume the same session across failures in one setup run.
const opencodeArgs = ['run', '--format', 'json', '--auto'];
if (opencodeSessionId) {
  opencodeArgs.push('--continue');
}
opencodeArgs.push(prompt);

const child = spawn('opencode', opencodeArgs, {
  cwd: projectRoot,
  stdio: ['pipe', 'pipe', 'pipe'],
});

child.stdout.on('data', (c: Buffer) => {
  lineBuf += c.toString('utf-8');
  let idx: number;
  while ((idx = lineBuf.indexOf('\n')) !== -1) {
    const line = lineBuf.slice(0, idx);
    lineBuf = lineBuf.slice(idx + 1);
    const event = parseOpencodeEvent(line);
    if (!event) continue;
    if (!opencodeSessionId) {
      const sid = extractOpencodeSessionId(event);
      if (sid) opencodeSessionId = sid;
    }
    const breadcrumb = formatOpencodeToolBreadcrumb(event);
    if (breadcrumb) {
      actions.push(breadcrumb);
      redraw();
    }
    finalText += extractOpencodeText(event);
  }
});
```

Replace `claudeSessionId` module-level variable → `opencodeSessionId`. Rename the function to `queryOpencodeUnderSpinner`. Update the spinner header label text from `"Asking Claude to diagnose…"` to `"Asking opencode to diagnose…"` and the success/error log strings similarly.

Replace `offerClaudeAssist` → `offerOpencodeAssist` (same body; it calls `ensureOpencodeReady` + `queryOpencodeUnderSpinner` + `parseResponse` + `runSuggested`).

Add `if (process.env.NANOCLAW_SKIP_OPENCODE_ASSIST === '1') return false;` at the top of `offerOpencodeAssist` (parallel to the existing `NANOCLAW_SKIP_CLAUDE_ASSIST`).

- [ ] **Step 4: Typecheck**

Run: `pnpm run typecheck`
Expected: clean.

- [ ] **Step 5: Guard test against the auth heuristic's real output**

Run: `opencode auth list`
Confirm the output contains a `●` bullet next to "Z.AI Coding Plan" — this is what `isOpencodeAuthenticated` matches. (If a future opencode version changes the bullet glyph, update the regex in `opencode-assist.ts`.)

- [ ] **Step 6: Commit**

```bash
git add setup/lib/opencode-assist.ts
git commit -m "feat(setup): opencode-assist non-interactive failure recovery"
```

---

### Task 4: opencode-handoff.ts (interactive handoff)

**Files:**
- Create: `setup/lib/opencode-handoff.ts`
- Reference (port source): `setup/lib/claude-handoff.ts`

**Interfaces:**
- Produces:
  - `offerOpencodeHandoff(ctx: HandoffContext): Promise<boolean>` — drop-in for `offerClaudeHandoff`.
  - `offerCodingAgentOnFailure(ctx: AssistContext, projectRoot?: string): Promise<boolean>` — drop-in for `offerClaudeOnFailure` (the dispatcher; delegates to `offerOpencodeAssist` under `NANOCLAW_SETUP_ASSIST_MODE` else interactive handoff).
  - `validateWithHelpEscape`, `isHelpEscape`, `HELP_ESCAPE_SENTINEL`, `HandoffContext` — copied verbatim from claude-handoff.
- Consumes: `offerOpencodeAssist`, `AssistContext`, `ensureOpencodeReady` from Task 3.

- [ ] **Step 1: Read the port source**

Run: `sed -n '1,320p' setup/lib/claude-handoff.ts`

- [ ] **Step 2: Create `setup/lib/opencode-handoff.ts` by duplicating `claude-handoff.ts` and porting**

Start: `cp setup/lib/claude-handoff.ts setup/lib/opencode-handoff.ts`. **Kept byte-for-byte**: `HandoffContext`, `HELP_ESCAPE_SENTINEL`, `validateWithHelpEscape`, `isHelpEscape`, `buildHandoffPrompt`, `buildFailurePrompt`. **Changed** (shown below): imports, `isClaudeUsable`→`isOpencodeUsable`, `spawnInteractiveClaude`→`spawnInteractiveOpencode` (spawn args + session-id strategy), `offerClaudeHandoff`→`offerOpencodeHandoff`, `offerClaudeOnFailure`→`offerCodingAgentOnFailure`, `offerFailureHandoff` body (delegates to `ensureOpencodeReady`/`offerOpencodeAssist`), and user-facing log/banner strings.

```typescript
import { execSync, spawn } from 'child_process';
import { randomUUID } from 'crypto';

import * as p from '@clack/prompts';
import k from 'kleur';

import { type AssistContext, ensureOpencodeReady, offerOpencodeAssist } from './opencode-assist.js';
import { ensureAnswer } from './runner.js';
import { brandBody, note } from './theme.js';

// ... (HandoffContext, HELP_ESCAPE_SENTINEL, validateWithHelpEscape,
//      isHelpEscape, buildHandoffPrompt, buildFailurePrompt — verbatim)

function isOpencodeUsable(): boolean {
  try {
    execSync('command -v opencode', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export async function offerOpencodeHandoff(ctx: HandoffContext): Promise<boolean> {
  if (!isOpencodeUsable()) {
    p.log.warn(
      brandBody("opencode isn't installed yet — can't hand you off here. Finish setup first, then retry."),
    );
    return false;
  }

  note(
    [
      "I'm handing you off to opencode in interactive mode.",
      'It has the context of where you are in setup.',
      '',
      k.dim("Type /exit (or press Ctrl-D) when you're ready to come back to setup."),
    ].join('\n'),
    'Handing off to opencode',
  );

  return spawnInteractiveOpencode(buildHandoffPrompt(ctx));
}

// opencode handoffs share one session across a single setup-driver process.
// --session pins our id on first spawn; --continue resumes it afterward.
// (opencode has no --session-id that takes a fresh UUID the way claude does,
//  so we generate one and pass --session <id> first, --continue thereafter.)
const handoffSessionId = `ses_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
let handoffSessionStarted = false;

function spawnInteractiveOpencode(prompt: string): Promise<boolean> {
  const sessionArgs = handoffSessionStarted ? ['--continue'] : ['--session', handoffSessionId];
  return new Promise<boolean>((resolve) => {
    const child = spawn(
      'opencode',
      ['run', '-i', '--auto', prompt, ...sessionArgs],
      { stdio: 'inherit' },
    );
    child.on('close', () => {
      handoffSessionStarted = true;
      p.log.success(brandBody("Back from opencode. Let's continue."));
      resolve(true);
    });
    child.on('error', () => {
      p.log.error("Couldn't launch opencode. Continuing without handoff.");
      resolve(false);
    });
  });
}

export async function offerCodingAgentOnFailure(
  ctx: AssistContext,
  projectRoot: string = process.cwd(),
): Promise<boolean> {
  if (process.env.NANOCLAW_SETUP_ASSIST_MODE === 'true' || process.env.NANOCLAW_SETUP_ASSIST_MODE === '1') {
    return offerOpencodeAssist(ctx, projectRoot);
  }
  return offerFailureHandoff(ctx, projectRoot);
}

async function offerFailureHandoff(
  ctx: AssistContext,
  projectRoot: string,
): Promise<boolean> {
  if (process.env.NANOCLAW_SKIP_OPENCODE_ASSIST === '1') return false;
  if (!(await ensureOpencodeReady(projectRoot))) return false;

  const want = ensureAnswer(
    await p.confirm({
      message: 'Want to debug this with opencode?',
      initialValue: true,
    }),
  );
  if (!want) return false;

  note(
    [
      'Launching opencode to help debug this failure.',
      'It has the context of what went wrong.',
      '',
      k.dim("Type /exit (or press Ctrl-D) when you're ready to come back to setup."),
    ].join('\n'),
    'Handing off to opencode',
  );

  return spawnInteractiveOpencode(buildFailurePrompt(ctx, projectRoot));
}
```

- [ ] **Step 3: Typecheck**

Run: `pnpm run typecheck`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add setup/lib/opencode-handoff.ts
git commit -m "feat(setup): opencode-handoff interactive handoff"
```

---

### Task 5: tz-from-opencode.ts (timezone fallback)

**Files:**
- Create: `setup/lib/tz-from-opencode.ts`
- Reference (port source): `setup/lib/tz-from-claude.ts`

**Interfaces:**
- Produces:
  - `opencodeCliAvailable(): boolean` — drop-in for `claudeCliAvailable`.
  - `resolveTimezoneViaOpencode(input: string): Promise<string | null>` — drop-in for `resolveTimezoneViaClaude`.
- Consumes: `isValidTimezone` from `src/timezone.js`, theme helpers.

- [ ] **Step 1: Create `setup/lib/tz-from-opencode.ts`**

Port of `tz-from-claude.ts`. `buildPrompt`, `extractTimezone`, the spinner block, and `claudeCliAvailable`'s body are all carried over with `claude` → `opencode`. The only functional change is the spawn inside `queryOpencode`:

```typescript
import { execSync, spawn } from 'child_process';

import * as p from '@clack/prompts';
import k from 'kleur';

import { isValidTimezone } from '../../src/timezone.js';
import { fitToWidth, fmtDuration } from './theme.js';

export function opencodeCliAvailable(): boolean {
  try {
    execSync('command -v opencode', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export async function resolveTimezoneViaOpencode(
  input: string,
): Promise<string | null> {
  if (!opencodeCliAvailable()) return null;

  const prompt = buildPrompt(input);

  const s = p.spinner();
  const start = Date.now();
  const label = 'Looking up that timezone…';
  s.start(fitToWidth(label, ' (99m 59s)'));
  const tick = setInterval(() => {
    const suffix = ` (${fmtDuration(Date.now() - start)})`;
    s.message(`${fitToWidth(label, suffix)}${k.dim(suffix)}`);
  }, 1000);

  const reply = await queryOpencode(prompt);

  clearInterval(tick);
  const suffix = ` (${fmtDuration(Date.now() - start)})`;

  const resolved = reply ? extractTimezone(reply) : null;
  if (resolved) {
    s.stop(`${fitToWidth(`Interpreted as ${resolved}.`, suffix)}${k.dim(suffix)}`);
    return resolved;
  }
  s.stop(
    `${fitToWidth("Couldn't interpret that as a timezone.", suffix)}${k.dim(suffix)}`,
    1,
  );
  return null;
}

// buildPrompt — copied verbatim from tz-from-claude.ts (it is zone-specific,
// not coding-agent-specific).

function queryOpencode(prompt: string): Promise<string | null> {
  return new Promise((resolve) => {
    // opencode's default formatting is text; no --output-format flag needed.
    const child = spawn('opencode', ['run', prompt], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let settled = false;
    const settle = (value: string | null): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    child.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf-8');
    });
    child.on('close', (code) => {
      settle(code === 0 && stdout.trim() ? stdout : null);
    });
    child.on('error', () => settle(null));

    child.stdin.end(prompt);
  });
}

// extractTimezone — copied verbatim from tz-from-claude.ts.
```

Copy `buildPrompt` and `extractTimezone` bodies verbatim from `tz-from-claude.ts:74-124`.

- [ ] **Step 2: Typecheck**

Run: `pnpm run typecheck`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add setup/lib/tz-from-opencode.ts
git commit -m "feat(setup): tz-from-opencode timezone fallback"
```

---

### Task 6: Wire opencode modules into all consumers + delete the claude originals

**Files:**
- Modify: `setup/auto.ts`, `setup/lib/runner.ts`, `setup/lib/windowed-runner.ts`, `setup/lib/skill-driver.ts`, `setup/lib/skill-driver.test.ts`, `setup/providers/registry.ts`
- Delete: `setup/lib/claude-handoff.ts`, `setup/lib/claude-assist.ts`, `setup/lib/tz-from-claude.ts`
- Test: `setup/auto-no-claude-refs.test.ts` (Task 9 creates the guard)

**Interfaces:**
- Consumes: `offerCodingAgentOnFailure`, `offerOpencodeHandoff`, `isHelpEscape`, `validateWithHelpEscape` from `opencode-handoff.js` (Task 4); `opencodeCliAvailable` + `resolveTimezoneViaOpencode` from `tz-from-opencode.js` (Task 5); `AssistContext` re-exported from `opencode-assist.js` (Task 3).

**Pre-check — there are SIX consumer files, not just `auto.ts`:** The pre-flight scan found `runner.ts`, `windowed-runner.ts`, `skill-driver.ts`, `skill-driver.test.ts`, and `providers/registry.ts` also import from the claude originals. All six must be rewired before the originals are deleted or typecheck breaks.

- [ ] **Step 1: Enumerate every claude-original import across setup/**

Run: `grep -rn "claude-handoff\|claude-assist\|tz-from-claude" setup/ src/ --include="*.ts"`
Expected hits in: `setup/auto.ts`, `setup/lib/runner.ts`, `setup/lib/windowed-runner.ts`, `setup/lib/skill-driver.ts`, `setup/lib/skill-driver.test.ts`, `setup/providers/registry.ts`. (Comment-only hits in `theme.ts`/`windowed-runner.ts`/`run-suggested.sh`/`register-claude-token.sh` are handled separately or are cosmetic.)

- [ ] **Step 2: Rewire `setup/auto.ts`**

- `import { offerClaudeOnFailure } from './lib/claude-handoff.js';` → `import { offerCodingAgentOnFailure } from './lib/opencode-handoff.js';`
- `import { claudeCliAvailable, resolveTimezoneViaClaude } from './lib/tz-from-claude.js';` → `import { opencodeCliAvailable, resolveTimezoneViaOpencode } from './lib/tz-from-opencode.js';`
- Every `offerClaudeOnFailure(...)` call → `offerCodingAgentOnFailure(...)`; every `resolveTimezoneViaClaude(...)` → `resolveTimezoneViaOpencode(...)`; every `claudeCliAvailable()` → `opencodeCliAvailable()`.
- Line ~666: `['Open Claude Code:', 'claude'],` → `['Open opencode:', 'opencode'],`.

- [ ] **Step 3: Rewire `setup/lib/runner.ts`**

Line 21: `import { offerClaudeOnFailure } from './claude-handoff.js';` → `import { offerCodingAgentOnFailure } from './opencode-handoff.js';`. Then rename every `offerClaudeOnFailure(...)` call site within the file → `offerCodingAgentOnFailure(...)`.

- [ ] **Step 4: Rewire `setup/lib/windowed-runner.ts`**

Line 21: `import { offerClaudeOnFailure } from './claude-handoff.js';` → `import { offerCodingAgentOnFailure } from './opencode-handoff.js';`. Rename every call site. (Line 8's comment "Models the UI on claude-assist.ts's" is cosmetic — leave it, or update to opencode-assist.ts; either is fine.)

- [ ] **Step 5: Rewire `setup/lib/skill-driver.ts`**

Line 36: `import { isHelpEscape, offerClaudeHandoff, validateWithHelpEscape } from './claude-handoff.js';` → `import { isHelpEscape, offerOpencodeHandoff, validateWithHelpEscape } from './opencode-handoff.js';`. Rename every `offerClaudeHandoff(...)` call site → `offerOpencodeHandoff(...)`.

- [ ] **Step 6: Rewire `setup/lib/skill-driver.test.ts`**

The mock at lines 23-26:
```typescript
vi.mock('./claude-handoff.js', async (importActual) => {
  const actual = await importActual<typeof import('./claude-handoff.js')>();
  return { ...actual, offerClaudeHandoff: ce.handoffSpy };
});
```
→
```typescript
vi.mock('./opencode-handoff.js', async (importActual) => {
  const actual = await importActual<typeof import('./opencode-handoff.js')>();
  return { ...actual, offerOpencodeHandoff: ce.handoffSpy };
});
```
Update the comments at lines 9-13 and 21-22 that say "claude-handoff mocks" / "interactive Claude handoff" / "never spawns Claude" → opencode equivalents.

- [ ] **Step 7: Rewire `setup/providers/registry.ts`**

Line 13: `import type { AssistContext } from '../lib/claude-assist.js';` → `import type { AssistContext } from '../lib/opencode-assist.js';` (Task 3 re-exports `AssistContext`).

- [ ] **Step 8: Delete the three claude originals**

```bash
git rm setup/lib/claude-handoff.ts setup/lib/claude-assist.ts setup/lib/tz-from-claude.ts
```

Leave `setup/lib/captured-token.ts` — it is still invoked directly by `setup/register-claude-token.sh` via `pnpm exec tsx` (Plan 2 deletes both).

- [ ] **Step 9: Typecheck + build + full test suite**

Run: `pnpm run typecheck`
Expected: clean — no remaining reference to the deleted modules. If typecheck reports an import of `claude-handoff`/`claude-assist`/`tz-from-claude`, grep found a consumer Step 1 missed; rewire it.

Run: `pnpm run build && pnpm test`
Expected: clean. (`skill-driver.test.ts` must still pass with the renamed mock.)

- [ ] **Step 10: Commit**

```bash
git add -A setup/
git commit -m "feat(setup): wire opencode into all consumers, delete claude host-side originals"
```

---

### Task 7: migrate-v2.sh exec target

**Files:**
- Modify: `migrate-v2.sh`

- [ ] **Step 1: Find the exec + warning sites**

Run: `grep -n "claude\|Claude Code" migrate-v2.sh`
Expected hits: the `exec claude` / `exec … claude` line, the "If you're in Claude Code, exit first" comment/banner (~lines 8, 24, 28).

- [ ] **Step 2: Replace**

- `exec claude` (or `exec … claude …`) → `exec opencode`. Preserve any arguments that follow (the `-p`/prompt form, if used — read the actual line first and keep the prompt argument, drop claude-specific flags like `--permission-mode` if present; opencode uses `--auto`).
- The "Claude Code" mentions in comments and the user-facing banner → "opencode".

Concrete: for line 8 `# If you're in Claude Code, exit first or open a separate terminal.` → `# If you're in opencode, exit first or open a separate terminal.`. Lines 24 and 28 similar. The exec line: read it first (`grep -n "exec" migrate-v2.sh`), then replace the binary and adjust flags.

- [ ] **Step 3: Verify the script still parses**

Run: `bash -n migrate-v2.sh`
Expected: no output (syntactically valid).

- [ ] **Step 4: Commit**

```bash
git add migrate-v2.sh
git commit -m "feat(migrate): exec into opencode instead of Claude Code"
```

---

### Task 8: Docs + READMEs text replacements (host-side references only)

**Files:**
- Modify: `README.md`, `README_zh.md`, `README_ja.md`, `README_ko.md`, `CONTRIBUTING.md`, `docs/SPEC.md`, `docs/REQUIREMENTS.md`, `docs/build-and-runtime.md`, `docs/ollama.md`, `docs/SDK_DEEP_DIVE.md`, `docs/migration-dev.md`, `CHANGELOG.md`

**Scope rule:** only replace "Claude Code" / "claude" references that refer to the **host-side coding agent** (setup handoffs, `/customize`, `/debug`, error recovery, "ask Claude Code"). Do **NOT** touch references to:
- The in-container `claude` provider (`@anthropic-ai/claude-code` CLI in the container image, `claude.ts` provider) — those are Plan 2's domain.
- The Claude Agent SDK as the in-container runtime.
- "Claude" as an Anthropic model name.

When unsure whether a given "Claude Code" reference is host-side vs container-side, read the surrounding sentence and skip it if it's about the container agent.

- [ ] **Step 1: Enumerate every host-side reference**

Run: `grep -rn "Claude Code\|claude code" README.md README_zh.md README_ja.md README_ko.md CONTRIBUTING.md docs/SPEC.md docs/REQUIREMENTS.md docs/build-and-runtime.md docs/ollama.md docs/SDK_DEEP_DIVE.md docs/migration-dev.md CHANGELOG.md`
For each hit, classify host-side vs container-side using the scope rule above.

- [ ] **Step 2: README.md — replace the host-side sentences**

Known host-side hits in `README.md` (from spec exploration):
- Line 35: "Claude Code is invoked automatically to diagnose and resume" → "opencode is invoked automatically to diagnose and resume"
- Line 48: "`exec`s into Claude Code to finish" → "`exec`s into opencode to finish"
- Line 62: "just ask Claude Code to walk you through it" → "just ask opencode to walk you through it"
- Line 66: "have Claude Code modify it to match your needs" → "have opencode modify it to match your needs"
- Line 70: "control hands off to Claude Code seamlessly" / "describe the problem in chat and Claude Code handles it" → opencode
- Line 106: "just tell Claude Code what you want" → "just tell opencode what you want"
- Line 134 (Requirements): "[Claude Code](https://claude.ai/download) for `/customize`, `/debug`, …" → "[opencode](https://opencode.ai) for `/customize`, `/debug`, …"

**Deliberately keep** (container-side): line 74 "NanoClaw natively uses Claude Code via Anthropic's official Claude Agent SDK" — this is the in-container provider description (Plan 2 rewrites it). Line 192/196 "Ask Claude Code" in the FAQ is host-side → change.

For each replacement, read the exact line first (`sed -n '<line>p' README.md`) then use the edit tool with enough surrounding context to be unique.

- [ ] **Step 3: README_zh / README_ja / README_ko — replace the translated equivalents**

The translated READMEs mirror README.md's sentence structure. Apply the same host-side replacements in each language ("Claude Code" → "opencode" verbatim; the translated prose around it stays). Use the same line-classification from Step 1.

- [ ] **Step 4: CONTRIBUTING.md**

Replace the host-side references: "[Claude Code skills](https://code.claude.com/docs/en/skills)" stays as the *format standard* citation (the skills format originated there and is harness-neutral) — but "the way you run `/setup` or `/update-nanoclaw` in Claude Code/Codex/OpenCode" should name opencode first. Read line 99 and adjust to lead with opencode.

- [ ] **Step 5: docs/SPEC.md, docs/REQUIREMENTS.md**

- `docs/REQUIREMENTS.md:159-160` "Setup and customization done via Claude Code" / "Users clone the repo and run Claude Code to configure" → opencode.
- `docs/SPEC.md:751-752` ("Claude Code process exited with code 1") — container-side error string; **skip** (Plan 2).
- `docs/SPEC.md:91` "[Claude Code skill]" citation — keep (format standard).
- `docs/SPEC.md:245,274` — `CLAUDE.md` / container image references; **skip** (Plan 2 / trunk convention).

- [ ] **Step 6: docs/build-and-runtime.md, docs/ollama.md, docs/SDK_DEEP_DIVE.md, docs/migration-dev.md**

These reference "Claude Code CLI" mostly as the in-container runtime (`@anthropic-ai/claude-code`). **Skip container-side mentions** (Plan 2). Only replace sentences that frame Claude Code as the host coding agent a user invokes — if any. Read each hit and apply the scope rule.

- [ ] **Step 7: CHANGELOG.md — add an entry**

Prepend a new entry under the topmost section:

```
- [BREAKING] Host-side coding agent switched from Claude Code to opencode. `setup/auto.ts` handoffs/assist/timezone now invoke `opencode`; `migrate-v2.sh` execs into opencode; `/customize`, `/debug`, and `/add-<channel>` skills are run in opencode. The in-container `claude` provider is unchanged (a separate change moves it to opencode + z.ai).
```

- [ ] **Step 8: Verify no host-side "Claude Code" references remain**

Run: `grep -rn "Claude Code" README.md CONTRIBUTING.md docs/REQUIREMENTS.md`
Expected: no hits (these three are fully host-side). For the other docs, remaining hits should all be container-side (verify by re-reading).

- [ ] **Step 9: Commit**

```bash
git add README.md README_zh.md README_ja.md README_ko.md CONTRIBUTING.md CHANGELOG.md docs/
git commit -m "docs: switch host-side Claude Code references to opencode"
```

---

### Task 9: Guard test + final verification

**Files:**
- Create: `setup/auto-no-claude-refs.test.ts`

**Interfaces:**
- Produces: a vitest guard asserting `setup/auto.ts` imports the opencode modules (not the claude ones) and references `install-opencode.sh` (not `install-claude.sh` for the host handoff path).

- [ ] **Step 1: Write the guard test**

`setup/auto-no-claude-refs.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const AUTO_TS = fs.readFileSync(path.join(process.cwd(), 'setup/auto.ts'), 'utf-8');

describe('setup host-side coding agent is opencode', () => {
  it('setup/auto.ts imports opencode-handoff, not claude-handoff', () => {
    expect(AUTO_TS).toMatch(/from\s+'\.\/lib\/opencode-handoff\.js'/);
    expect(AUTO_TS).not.toMatch(/from\s+'\.\/lib\/claude-handoff\.js'/);
  });

  it('setup/auto.ts imports tz-from-opencode, not tz-from-claude', () => {
    expect(AUTO_TS).toMatch(/from\s+'\.\/lib\/tz-from-opencode\.js'/);
    expect(AUTO_TS).not.toMatch(/from\s+'\.\/lib\/tz-from-claude\.js'/);
  });

  it('setup/auto.ts calls offerCodingAgentOnFailure, not offerClaudeOnFailure', () => {
    expect(AUTO_TS).toMatch(/offerCodingAgentOnFailure/);
    expect(AUTO_TS).not.toMatch(/offerClaudeOnFailure/);
  });

  it('hint line points at opencode', () => {
    expect(AUTO_TS).toMatch(/Open opencode:/);
    expect(AUTO_TS).not.toMatch(/Open Claude Code:/);
  });

  it('the three claude host-side originals are deleted', () => {
    for (const f of ['claude-handoff.ts', 'claude-assist.ts', 'tz-from-claude.ts']) {
      expect(fs.existsSync(path.join(process.cwd(), 'setup/lib', f))).toBe(false);
    }
  });

  it('no setup/ or src/ .ts file imports the deleted claude modules', () => {
    const out = execSync(
      "grep -rEn 'claude-handoff|claude-assist|tz-from-claude' setup/ src/ --include='*.ts' || true",
      { encoding: 'utf-8' },
    );
    // Comment-only mentions are fine; import lines are not. An import line
    // matches `from '...claude-...js'`. Filter to import lines and assert none.
    const importLines = out
      .split('\n')
      .filter((l) => /from\s+['"][^'"]*claude-(handoff|assist)['"]/.test(l) || /from\s+['"][^'"]*tz-from-claude['"]/.test(l));
    expect(importLines).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the guard**

Run: `pnpm exec vitest run setup/auto-no-claude-refs.test.ts`
Expected: PASS.

- [ ] **Step 3: Run the full test suite + typecheck + lint**

Run: `pnpm run typecheck && pnpm run lint && pnpm test`
Expected: all clean.

- [ ] **Step 4: Smoke-test the host handoff path on this machine**

Run: `opencode auth list`
Expected: shows the "Z.AI Coding Plan" credential row (proves `isOpencodeAuthenticated`'s heuristic matches real output).

Then, in a throwaway check that the assist path spawns correctly (does not need to succeed, just launch + emit JSON):
Run: `opencode run --format json --auto "reply with just the word READY" 2>&1 | head -2`
Expected: a `step_start` event then a `text` event with `READY`.

- [ ] **Step 5: Commit**

```bash
git add setup/auto-no-claude-refs.test.ts
git commit -m "test(setup): guard setup/auto.ts uses opencode host-side coding agent"
```

---

## End-of-Plan-1 state

After Plan 1:
- `bash nanoclaw.sh` setup-failure recovery, interactive handoffs, and timezone fallback all invoke `opencode` (not `claude`).
- `migrate-v2.sh` execs into opencode.
- `/customize`, `/debug`, and `/add-<channel>` skills are run under opencode (they already live in `.claude/skills/` which `.agents/skills/` symlinks to — no skill-dir change needed).
- READMEs and docs name opencode as the host coding agent.
- The in-container `claude` provider and the Anthropic credential step (`register-claude-token.sh`) are **untouched** — Plan 2 moves the container to opencode + z.ai and removes the Anthropic dependency entirely.

## Follow-up plans

- **Plan 2 — Container-side switch to opencode + z.ai (drop Anthropic).** Run `/add-opencode`, set `provider: opencode` on every group, configure `.env` for z.ai's direct API, register the z.ai key in OneCLI, delete `register-claude-token.sh` / `install-claude.sh` / `captured-token.ts`, remove `@anthropic-ai/claude-code` from `container/cli-tools.json`, replace the `setup/auto.ts` Anthropic-credential step with an opencode-aware step. Implementation probes 2 + 3 (z.ai raw API endpoint/model-id; in-container opencode provider config for z.ai-direct) are resolved at the top of Plan 2.
- **Plan 3 — `/use-opencode` skill packaging.** Snapshot Plans 1 + 2 into `.claude/skills/use-opencode/` cargo + `nc:` directive fences, with pre-flight checks. Re-run on a clean checkout to confirm idempotency.
