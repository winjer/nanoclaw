---
name: add-protonmail-tool
description: Add ProtonMail access as nine `ncl mail` verbs (folders, search, headers, read, move, flag, send-to-self, status, create-folder) via Proton Mail Bridge. Host-executed — the Bridge credential never enters an agent container.
---

# Add ProtonMail Tool

Adds nine `ncl mail` verbs backed by Proton Mail Bridge. IMAP and SMTP work
happens in the host process; containers send request frames over the existing
`ncl` socket, so no credential and no mail port is exposed to an agent.

Design and rationale: `docs/superpowers/specs/2026-08-01-protonmail-tool-design.md`.
Bridge deployment: `docs/runbooks/proton-bridge.md`.

## Prerequisite: Proton Mail Bridge

This skill assumes Bridge is already running and logged in. Verify:

```bash
docker ps --filter name=proton-bridge --format '{{.Status}}'
openssl s_client -connect 127.0.0.1:1143 -starttls imap </dev/null 2>/dev/null | head -1
```

If Bridge is not running, follow `docs/runbooks/proton-bridge.md` first. Bridge
requires a **paid** Proton plan; free accounts have no IMAP access at all.

## Pre-flight (idempotent)

Skip to **Configure** if all of these hold:

- `src/modules/mail/client.ts` exists
- `src/cli/resources/mail.ts` exists
- `src/cli/resources/index.ts` contains `import './mail.js';`
- `src/cli/registry.ts` has `'mail'` in `GROUP_SCOPE_RESOURCES`
- `imapflow`, `mailparser`, `html-to-text` and `nodemailer` are in `package.json`

Otherwise continue. Every step below is safe to re-run.

## 1. Copy the files

```bash
SKILL=.claude/skills/add-protonmail-tool/add
mkdir -p src/modules/mail
cp $SKILL/src/modules/mail/*.ts src/modules/mail/
cp $SKILL/src/cli/resources/mail.ts src/cli/resources/mail.ts
cp $SKILL/src/cli/resources/mail-registration.test.ts src/cli/resources/mail-registration.test.ts
cp $SKILL/src/mail-instructions-compose.test.ts src/mail-instructions-compose.test.ts
cp $SKILL/container/agent-runner/src/mcp-tools/mail.instructions.md \
   container/agent-runner/src/mcp-tools/mail.instructions.md
```

## 2. Install dependencies (pinned)

```bash
pnpm install imapflow@1.0.191 mailparser@3.7.2 html-to-text@9.0.5 nodemailer@6.9.16
pnpm install -D @types/html-to-text@9.0.4 @types/mailparser@3.4.5 @types/nodemailer@6.4.17
```

## 3. Reach-in: register the resource

Append to `src/cli/resources/index.ts` (skip if present):

```typescript
import './mail.js';
```

## 4. Reach-in: allow the resource in group scope

In `src/cli/registry.ts`, add `'mail'` to `GROUP_SCOPE_RESOURCES`:

```typescript
export const GROUP_SCOPE_RESOURCES = new Set(['groups', 'sessions', 'destinations', 'members', 'tasks', 'mail']);
```

Without this, every mail verb is denied from inside a container with
"CLI access is scoped to this agent group."

## 5. Reach-in: extend the env allowlist

In `src/config.ts`, add the seven Proton keys to the `readEnvFile([...])` array:

```typescript
  'NANOCLAW_PROTON_BRIDGE_HOST',
  'NANOCLAW_PROTON_IMAP_PORT',
  'NANOCLAW_PROTON_SMTP_PORT',
  'NANOCLAW_PROTON_USER',
  'NANOCLAW_PROTON_PASSWORD',
  'NANOCLAW_PROTON_SELF_ADDRESS',
  'NANOCLAW_PROTON_BRIDGE_CERT',
```

## 6. Configure

Append to `.env` (never commit it):

```bash
NANOCLAW_PROTON_USER=<bridge username>
NANOCLAW_PROTON_PASSWORD=<bridge password from `info` in the Bridge CLI>
NANOCLAW_PROTON_SELF_ADDRESS=<your proton address>
NANOCLAW_PROTON_BRIDGE_CERT=/home/doug/.config/nanoclaw/proton-bridge-cert.pem
```

`NANOCLAW_PROTON_PASSWORD` is the **Bridge-generated** password, not the Proton
account password.

## 7. Build and validate

```bash
pnpm run build
pnpm exec vitest run src/modules/mail/ src/cli/resources/mail-registration.test.ts \
                     src/mail-instructions-compose.test.ts src/guard/conformance.test.ts
```

All must be clean. The integration guards are:

- `mail-registration.test.ts` — imports the real resource barrel and asserts the
  nine verbs registered and that `'mail'` is in `GROUP_SCOPE_RESOURCES`. Red if
  either reach-in is dropped, or if a dependency is missing (the import throws).
- `config.test.ts` — asserts the seven keys are in the `src/config.ts` allowlist.
- `mail-instructions-compose.test.ts` — asserts the fragment is where
  `claude-md-compose.ts` scans, so the agent actually learns the verbs.
- `guard/conformance.test.ts` — core test; every verb must carry a guard entry.

## 8. Smoke test

```bash
pnpm ncl mail status
pnpm ncl mail folders
pnpm ncl mail send --subject "ncl test" --body "hello"
pnpm ncl mail send --subject "nope" --body "x" --to someone@example.com
```

The last command MUST fail with `unknown flag --to`. If it succeeds, stop — the
send boundary is broken.

## 9. Schedule a sweep (optional)

```bash
ncl tasks create --group <agent-group-id> \
  --name "mail sweep" --recurrence "0 8,18 * * *" \
  --prompt "<your triage policy>"
```

Twice daily is the intended ceiling. The prompt is the policy — edit it with
`ncl tasks update` as your needs change.
