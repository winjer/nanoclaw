# `ncl mail create-folder` — Design

**Goal:** Add a ninth `ncl mail` verb, `create-folder`, so the agent can create a mail folder before filing into it rather than only filing into folders that already exist.

**Context:** Extends the ProtonMail tool built in `docs/superpowers/plans/2026-08-01-protonmail-tool.md` (spec: `docs/superpowers/specs/2026-08-01-protonmail-tool-design.md`). Same architecture, same trust boundary — host-executed, no Bridge credential in the container.

## Behavior

- `ncl mail create-folder --path <folder>` creates a folder. `path` may contain the folder hierarchy separator (e.g. `Archive/Receipts`) to create nested folders in one call — `imapflow`'s `mailboxCreate` handles this natively.
- **Idempotent by construction, not by extra logic.** `imapflow`'s `mailboxCreate(path)` already returns `{ path, created: boolean }` rather than throwing when the folder exists — `created: false` means it was already there. `client.ts`'s wrapper passes this straight through; no try/catch needed to fake idempotency.
- Not destructive — no counterpart `delete-folder` verb, consistent with the existing "no delete verb" posture for messages.
- `access: 'open'`, same as the other seven verbs — folder creation carries no exfiltration or data-loss risk, so no approval gate is warranted.

## Components

| File | Change |
|---|---|
| `src/modules/mail/client.ts` | Add `createFolder(path: string): Promise<{ path: string; created: boolean }>`, following the existing `withClient` connect-act-logout pattern. |
| `src/modules/mail/client.test.ts` | Add a `describe('createFolder', ...)` block: one case where the mock returns `created: true`, one where it returns `created: false`, asserting the wrapper passes both through unchanged. |
| `src/modules/mail/index.ts` | Re-export `createFolder`. |
| `src/cli/resources/mail.ts` | Add the `create-folder` custom operation: one required `path` string arg, `access: 'open'`, handler calls `createFolder`. |
| `src/cli/resources/mail-registration.test.ts` | Add `'mail-create-folder'` to the `VERBS` array so the existing "registers all N verbs" and "keeps every verb open" tests cover it. |
| `container/agent-runner/src/mcp-tools/mail.instructions.md` | Add one line under "Verbs" documenting `ncl mail create-folder --path <folder>`, noting it's safe to call defensively (idempotent) and supports nested paths. |
| `.claude/skills/add-protonmail-tool/add/...` | Update the skill's copies of every file above to match, per the existing "skill copies match live tree" discipline (diff -r verification). |

No new dependencies, no new config, no new reach-ins beyond what's already wired (the `mail` resource and `GROUP_SCOPE_RESOURCES` entry already exist).

## Testing

Mocked `client.test.ts` case for both `created` outcomes (mirrors the existing `moveMessage`/`setFlag` mock style). No live-Bridge verification step is required as a formal task step — the existing `bridgeStatus`/`folders` live checks already prove the connection path works, and creating one throwaway test folder against a real personal mailbox isn't worth doing as a matter of course. (Left to a follow-up smoke test if the operator wants one — informational, not blocking.)
