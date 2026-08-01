# Remove ProtonMail Tool

Undoes `add-protonmail-tool`. Does not touch Proton Mail Bridge itself — stop
that separately with `cd ~/proton-bridge && docker compose down` if you want it
gone too.

## 1. Remove the reach-ins

- `src/cli/resources/index.ts` — delete the `import './mail.js';` line.
- `src/cli/registry.ts` — remove `'mail'` from `GROUP_SCOPE_RESOURCES`.
- `src/config.ts` — remove the seven `NANOCLAW_PROTON_*` keys from the
  `readEnvFile([...])` array.

## 2. Delete the files

```bash
rm -rf src/modules/mail
rm -f src/cli/resources/mail.ts src/cli/resources/mail-registration.test.ts
rm -f src/mail-instructions-compose.test.ts
rm -f container/agent-runner/src/mcp-tools/mail.instructions.md
```

## 3. Remove the dependencies

```bash
pnpm remove imapflow mailparser html-to-text nodemailer @types/html-to-text @types/mailparser @types/nodemailer
```

## 4. Remove the configuration

Delete the `NANOCLAW_PROTON_*` lines from `.env`.

Optionally remove the pinned certificate:

```bash
rm -f ~/.config/nanoclaw/proton-bridge-cert.pem
```

## 5. Cancel any sweep task

```bash
ncl tasks list --group <agent-group-id>
ncl tasks delete <task-id> --group <agent-group-id>
```

## 6. Verify

```bash
pnpm run build
pnpm test
pnpm ncl mail status   # must fail with an unknown-command error
```
