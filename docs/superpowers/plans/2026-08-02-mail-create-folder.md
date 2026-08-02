# `ncl mail create-folder` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a ninth `ncl mail` verb, `create-folder`, so the agent can create a mail folder (optionally nested) before filing into it.

**Architecture:** One new function in `src/modules/mail/client.ts` wrapping `imapflow`'s `mailboxCreate`, which is already idempotent at the library level (`created: false` on an existing folder, not a thrown error). One new CLI verb in `src/cli/resources/mail.ts`, following the exact pattern of the eight existing verbs. Documentation and the packaged skill copy updated to match.

**Tech Stack:** TypeScript (ESM, NodeNext), Node 22, pnpm, vitest, `imapflow` (already a dependency — no new packages).

**Spec:** `docs/superpowers/specs/2026-08-02-mail-create-folder-design.md`

## Global Constraints

- **Node 22** (`.nvmrc`), pnpm, ESM (`"type": "module"`) — all relative imports MUST carry the `.js` extension, even from `.ts` files.
- **Prettier:** `singleQuote: true`, `printWidth: 120`. A husky pre-commit hook runs `pnpm format:fix`; expect it to reformat on commit.
- **Test command:** `pnpm exec vitest run <path>`. Full suite: `pnpm test`.
- **Typecheck:** `pnpm run typecheck` (`tsc --noEmit`). Must be clean before every commit.
- **Branch:** `feat/protonmail-tool-spec` (current branch, already has the base ProtonMail tool merged in).
- **Commit message trailer:** end every commit body with `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`.
- **Known pre-existing, unrelated issue:** this repo has a broken `better-sqlite3` native binding (Node ABI mismatch) causing unrelated failures in `src/db/*.test.ts` when running the full suite. Not this plan's concern — ignore failures rooted in `src/db/`.

## File Structure

| File | Responsibility |
|---|---|
| `src/modules/mail/client.ts` | Add `createFolder`. Same file as the other six IMAP operations — this plan does not split it. |
| `src/modules/mail/client.test.ts` | Add a `createFolder` describe block, mocking `imap.mailboxCreate`. |
| `src/modules/mail/index.ts` | Re-export `createFolder`. |
| `src/cli/resources/mail.ts` | Add the `create-folder` custom operation. |
| `src/cli/resources/mail-registration.test.ts` | Add `'mail-create-folder'` to the `VERBS` array. |
| `container/agent-runner/src/mcp-tools/mail.instructions.md` | Document the new verb. |
| `.claude/skills/add-protonmail-tool/add/...` | Sync copies to match, per the existing skill's "copies match live tree" discipline. |

---

### Task 1: `createFolder` in the IMAP client

**Files:**
- Modify: `src/modules/mail/client.ts`
- Modify: `src/modules/mail/client.test.ts`

**Interfaces:**
- Consumes: `withClient` (already in `client.ts`), `imapflow`'s `mailboxCreate(path: string): Promise<{ path: string; mailboxId?: string; created: boolean }>` (already a project dependency, no new package).
- Produces: `createFolder(path: string): Promise<{ path: string; created: boolean }>` — consumed by Task 2.

- [ ] **Step 1: Write the failing tests**

Open `src/modules/mail/client.test.ts`. Add `mailboxCreate: vi.fn(),` to the `imap` mock object (alongside the existing `messageMove: vi.fn(),` line, around line 14), so the final mock object reads:

```typescript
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
```

Then add this `describe` block immediately after the existing `describe('moveMessage', ...)` block (which ends around line 182, just before the `describe('setFlag', ...)` block):

```typescript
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
});
```

- [ ] **Step 2: Run the tests to verify they fail**

```bash
cd /home/doug/nanoclaw-v2
pnpm exec vitest run src/modules/mail/client.test.ts
```

Expected: FAIL — `createFolder` is not exported by `./client.js` (a TypeScript/import error, since `createFolder` doesn't exist yet).

- [ ] **Step 3: Implement `createFolder`**

In `src/modules/mail/client.ts`, add this function after `moveMessage` (which ends around line 188) and before the `FLAGS` constant:

```typescript
export async function createFolder(path: string): Promise<{ path: string; created: boolean }> {
  return withClient(async (client) => {
    const res = await client.mailboxCreate(path);
    return { path: res.path, created: res.created };
  });
}
```

No lock, no parseHandle — folder creation isn't scoped to an existing mailbox the way message operations are. No try/catch for "already exists": `imapflow`'s `mailboxCreate` already returns `created: false` rather than throwing in that case (see `node_modules/imapflow/lib/imap-flow.js`, the `mailboxCreate` doc comment: *"If `true` then mailbox was created otherwise it already existed"*).

- [ ] **Step 4: Run the tests to verify they pass**

```bash
pnpm exec vitest run src/modules/mail/client.test.ts
```

Expected: PASS, 18 tests (15 existing + 3 new).

- [ ] **Step 5: Typecheck and commit**

```bash
pnpm run typecheck
git add src/modules/mail/client.ts src/modules/mail/client.test.ts
git commit -m "$(cat <<'EOF'
feat(mail): createFolder in the IMAP client

Thin wrapper over imapflow's mailboxCreate, which is already idempotent
at the library level (created:false on an existing folder rather than
throwing) — no extra logic needed to fake that behavior. Nested paths
(e.g. Archive/Receipts) pass straight through.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: The `create-folder` CLI verb, instructions, and skill sync

**Files:**
- Modify: `src/modules/mail/index.ts`
- Modify: `src/cli/resources/mail.ts`
- Modify: `src/cli/resources/mail-registration.test.ts`
- Modify: `container/agent-runner/src/mcp-tools/mail.instructions.md`
- Modify: `.claude/skills/add-protonmail-tool/add/src/modules/mail/client.ts`
- Modify: `.claude/skills/add-protonmail-tool/add/src/modules/mail/client.test.ts`
- Modify: `.claude/skills/add-protonmail-tool/add/src/cli/resources/mail.ts`
- Modify: `.claude/skills/add-protonmail-tool/add/src/cli/resources/mail-registration.test.ts`
- Modify: `.claude/skills/add-protonmail-tool/add/container/agent-runner/src/mcp-tools/mail.instructions.md`
- Modify: `.claude/skills/add-protonmail-tool/SKILL.md` (verb count in prose, if mentioned)

**Interfaces:**
- Consumes: `createFolder` from Task 1.
- Produces: `ncl mail create-folder --path <folder>`, a ninth registered command.

- [ ] **Step 1: Write the failing registration test update**

In `src/cli/resources/mail-registration.test.ts`, add `'mail-create-folder'` to the `VERBS` array (currently 8 entries, lines 19-28):

```typescript
const VERBS = [
  'mail-folders',
  'mail-search',
  'mail-headers',
  'mail-read',
  'mail-move',
  'mail-flag',
  'mail-send',
  'mail-status',
  'mail-create-folder',
];
```

Also update the test description on line 31 from "registers all eight verbs" to "registers all nine verbs" (cosmetic, but keep it accurate):

```typescript
  it('registers all nine verbs via the resource barrel', () => {
```

- [ ] **Step 2: Run the registration test to verify it fails**

```bash
pnpm exec vitest run src/cli/resources/mail-registration.test.ts
```

Expected: FAIL — `mail-create-folder not registered`.

- [ ] **Step 3: Add `createFolder` to the module barrel**

In `src/modules/mail/index.ts`, add `createFolder` to the re-export from `./client.js`:

```typescript
export { bridgeStatus, createFolder, fetchHeaders, listFolders, moveMessage, readMessage, searchMail, setFlag } from './client.js';
```

(Alphabetized to match the existing style — `createFolder` sorts between `bridgeStatus` and `fetchHeaders`.)

- [ ] **Step 4: Add the CLI verb**

In `src/cli/resources/mail.ts`:

Add `createFolder` to the import block from `../../modules/mail/index.js` (around line 12-23), alphabetized between `bridgeStatus` (not currently imported directly — check the actual import list) and `fetchHeaders`:

```typescript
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
```

Then add this custom operation to the `customOperations` object, after `status` (the last entry, around line 212) — order in the object doesn't affect registration, but keep it last to match the "documented in build order" pattern in this file:

```typescript
    'create-folder': {
      access: 'open',
      description:
        'Create a mail folder.\n\n' +
        'Idempotent — if the folder already exists, this succeeds and reports created:false rather than erroring. ' +
        'The path may contain a slash to create a nested folder (e.g. "Archive/Receipts") in one call.',
      args: [
        {
          name: 'path',
          type: 'string',
          description: 'Folder path to create, e.g. "Receipts" or "Archive/Receipts".',
          required: true,
        },
      ],
      examples: ['ncl mail create-folder --path Receipts', 'ncl mail create-folder --path Archive/Receipts'],
      handler: async (args) => createFolder(requireStr(args.path, '--path')),
      formatHuman: (data) => {
        const r = data as { path: string; created: boolean };
        return r.created ? `Created folder "${r.path}"` : `Folder "${r.path}" already existed`;
      },
    },
```

- [ ] **Step 5: Run the registration test to verify it passes**

```bash
pnpm exec vitest run src/cli/resources/mail-registration.test.ts
```

Expected: PASS, 6 tests.

- [ ] **Step 6: Run the guard conformance test**

```bash
pnpm exec vitest run src/guard/conformance.test.ts
```

Expected: PASS — the new verb picks up a guard-catalog entry automatically, same as the other eight.

- [ ] **Step 7: Exercise the verb from the host CLI against the real Bridge**

```bash
pnpm run build
pnpm ncl mail create-folder --path "ncl-plan-test"
pnpm ncl mail create-folder --path "ncl-plan-test"
pnpm ncl mail folders
```

Expected: first call reports "Created folder", second call reports "already existed" (idempotency working against the real server, not just the mock), and `folders` lists `ncl-plan-test` in the output. **Leave the test folder in place or delete it manually via the Bridge/webmail UI afterward if you don't want it — this plan does not add a delete-folder verb, consistent with the existing no-delete posture.**

If the running host service needs a restart to pick up the rebuilt code (as it did for the original ProtonMail tool's Task 6), restart it the same way:

```bash
systemctl --user restart nanoclaw-v2-c3784347 2>/dev/null || echo "restart the host however this install runs it"
```

- [ ] **Step 8: Update the agent instructions**

In `container/agent-runner/src/mcp-tools/mail.instructions.md`, add one line to the `## Verbs` list, after the `ncl mail status` line:

```markdown
- `ncl mail create-folder --path <folder>` — create a folder (nested paths like
  `Archive/Receipts` work in one call). Idempotent: safe to call before filing
  even if the folder might already exist.
```

- [ ] **Step 9: Run the instructions compose test**

```bash
pnpm exec vitest run src/mail-instructions-compose.test.ts
```

Expected: PASS — this test checks the fragment documents each of a fixed verb list; `create-folder` isn't in that fixed list, so this test doesn't need modification, but confirm it still passes since editing the file could have broken an existing check.

- [ ] **Step 10: Sync the packaged skill's file copies**

```bash
cp src/modules/mail/client.ts .claude/skills/add-protonmail-tool/add/src/modules/mail/client.ts
cp src/modules/mail/client.test.ts .claude/skills/add-protonmail-tool/add/src/modules/mail/client.test.ts
cp src/modules/mail/index.ts .claude/skills/add-protonmail-tool/add/src/modules/mail/index.ts
cp src/cli/resources/mail.ts .claude/skills/add-protonmail-tool/add/src/cli/resources/mail.ts
cp src/cli/resources/mail-registration.test.ts .claude/skills/add-protonmail-tool/add/src/cli/resources/mail-registration.test.ts
cp container/agent-runner/src/mcp-tools/mail.instructions.md \
   .claude/skills/add-protonmail-tool/add/container/agent-runner/src/mcp-tools/mail.instructions.md
```

- [ ] **Step 11: Verify the skill copies match the live tree**

```bash
SKILL=.claude/skills/add-protonmail-tool/add
diff -r src/modules/mail $SKILL/src/modules/mail
diff src/cli/resources/mail.ts $SKILL/src/cli/resources/mail.ts
diff src/cli/resources/mail-registration.test.ts $SKILL/src/cli/resources/mail-registration.test.ts
diff container/agent-runner/src/mcp-tools/mail.instructions.md \
     $SKILL/container/agent-runner/src/mcp-tools/mail.instructions.md
```

Expected: no output from any command.

- [ ] **Step 12: Run the full suite and typecheck**

```bash
pnpm run typecheck
pnpm test
```

Expected: clean except the known-unrelated `src/db/*.test.ts` failures (pre-existing `better-sqlite3` native-binding issue on this host — not caused by this change).

- [ ] **Step 13: Commit**

```bash
git add src/modules/mail/index.ts src/cli/resources/mail.ts src/cli/resources/mail-registration.test.ts \
        container/agent-runner/src/mcp-tools/mail.instructions.md \
        .claude/skills/add-protonmail-tool/
git commit -m "$(cat <<'EOF'
feat(cli): ncl mail create-folder verb

Ninth ncl mail verb. Idempotent (created:false rather than an error when
the folder already exists) and supports nested paths in one call. Skill
copies synced to match.

Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>
EOF
)"
```

---

## Verification Checklist

Run before declaring the work complete:

```bash
cd /home/doug/nanoclaw-v2
pnpm run typecheck
pnpm test
pnpm ncl mail create-folder --path "verify-final"
pnpm ncl mail folders
git log --oneline -6
```

- [ ] Typecheck clean
- [ ] Full suite green except known-unrelated `src/db/` failures
- [ ] `create-folder` works live against the real Bridge and shows up in `folders`
- [ ] Skill copies match the live tree (Step 11's diffs, re-run once more)
