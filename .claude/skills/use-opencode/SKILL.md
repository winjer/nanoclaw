---
name: use-opencode
description: Replace Claude Code with opencode as NanoClaw's agent — both the host-side coding agent (setup handoffs, /customize, /debug, timezone) and the in-container chat agent (opencode-go / Zen / z.ai). Drops all Anthropic dependencies. Re-runnable; re-apply after /update-nanoclaw reverts.
---

# opencode Migration

NanoClaw natively uses opencode (not Claude Code) for both its host-side coding agent and its in-container chat agent. This skill applies the full migration: it ports the host-side claude modules to opencode, installs the opencode container provider, drops all Anthropic dependencies (scripts, credential step, container CLI), and configures the three-backend parameterization (z.ai direct / Zen / Go — install-wide `.env`).

Re-running this skill after `/update-nanoclaw` re-applies any reverted changes. Every step is idempotent — pre-flight checks skip already-present files and already-applied edits.

## Prerequisites

- opencode CLI installed on the host (`~/.opencode/bin/opencode` or via PATH) and authenticated (`opencode auth list` shows a credential). If missing, the host-side handoff scripts will offer to install it.
- `origin/providers` fetched (`git fetch origin providers` — the skill does this if needed).
- One of three opencode backends configured in `.env` (see Configuration below). Default: z.ai direct.

## Install

### 1. Fetch the providers branch

```bash
git fetch origin providers
```

### 2. Copy the opencode container provider files (from the providers branch)

```nc:copy from-branch:providers
src/providers/opencode.ts
src/providers/opencode-registration.test.ts
container/agent-runner/src/providers/opencode.ts
container/agent-runner/src/providers/mcp-to-opencode.ts
container/agent-runner/src/providers/mcp-to-opencode.test.ts
container/agent-runner/src/providers/opencode-registration.test.ts
container/agent-runner/src/providers/opencode.factory.test.ts
```

Note: the providers-branch `opencode.ts` may be interface-stale (missing `registerMemorySessionHook`). The cargo copy below includes a patched version with the no-op-store port. After the `nc:copy` above, the cargo copy overwrites the stale one — so the order matters: branch copy first, then cargo copy.

### 3. Copy the host-side port files (from skill cargo)

```nc:copy
.claude/skills/use-opencode/src/providers/opencode.ts -> src/providers/opencode.ts
.claude/skills/use-opencode/src/providers/opencode-registration.test.ts -> src/providers/opencode-registration.test.ts
.claude/skills/use-opencode/src/opencode-dockerfile.test.ts -> src/opencode-dockerfile.test.ts
.claude/skills/use-opencode/container/agent-runner/src/providers/opencode.ts -> container/agent-runner/src/providers/opencode.ts
```

### 4. Copy the setup-side files (from skill cargo)

```nc:copy
.claude/skills/use-opencode/setup/install-opencode.sh -> setup/install-opencode.sh
.claude/skills/use-opencode/setup/lib/opencode-events.ts -> setup/lib/opencode-events.ts
.claude/skills/use-opencode/setup/lib/opencode-events.test.ts -> setup/lib/opencode-events.test.ts
.claude/skills/use-opencode/setup/providers/opencode.ts -> setup/providers/opencode.ts
.claude/skills/use-opencode/setup/providers/opencode.test.ts -> setup/providers/opencode.test.ts
.claude/skills/use-opencode/setup/auto-no-claude-refs.test.ts -> setup/auto-no-claude-refs.test.ts
.claude/skills/use-opencode/setup/auto-no-anthropic.test.ts -> setup/auto-no-anthropic.test.ts
```

### 5. Wire the three provider barrels

```nc:append to:src/providers/index.ts
import './opencode.js';
```
```nc:append to:container/agent-runner/src/providers/index.ts
import './opencode.js';
```
```nc:append to:setup/providers/index.ts
import './opencode.js';
```

### 6. Add opencode-ai to the container CLI manifest

```nc:json-merge into:container/cli-tools.json key:name
{ "name": "opencode-ai", "version": "1.18.11", "onlyBuilt": true }
```

### 7. Add the @opencode-ai/sdk dependency to agent-runner

```nc:run effect:build
cd container/agent-runner && bun add @opencode-ai/sdk@1.18.11 && cd -
```

### 8. Delete the claude host-side originals

```nc:run
rm -f setup/lib/claude-handoff.ts setup/lib/claude-assist.ts setup/lib/tz-from-claude.ts
```

### 9. Remove the @anthropic-ai/claude-code entry from cli-tools.json

This is a targeted JSON edit — remove the claude-code entry from the manifest. The json-merge directive adds entries but doesn't remove them; use a run directive:

```nc:run
node -e "const fs=require('fs');const f='container/cli-tools.json';const j=JSON.parse(fs.readFileSync(f));const f2=j.filter(e=>e.name!=='@anthropic-ai/claude-code');fs.writeFileSync(f,JSON.stringify(f2,null,2)+'\n')"
```

### 10. Update container/cli-tools.test.ts to drop the claude-code assertion

```nc:run
sed -i "s/'@anthropic-ai\/claude-code', \?//g ; s/'@anthropic-ai\/claude-code'//g" container/cli-tools.test.ts
```

### 11. Delete the Anthropic auth scripts

```nc:run
rm -f setup/register-claude-token.sh setup/install-claude.sh setup/lib/captured-token.ts setup/lib/captured-token.test.ts setup/auth.ts
```

### 12. Rewire the host-side consumers (replace claude imports with opencode)

```nc:run
sed -i "s|from './lib/claude-handoff.js'|from './lib/opencode-handoff.js'|g; s|offerClaudeOnFailure|offerCodingAgentOnFailure|g" setup/lib/runner.ts setup/lib/windowed-runner.ts setup/auto.ts
sed -i "s|from './claude-handoff.js'|from './opencode-handoff.js'|g; s|offerClaudeHandoff|offerOpencodeHandoff|g" setup/lib/skill-driver.ts
sed -i "s|from './claude-handoff.js'|from './opencode-handoff.js'|g; s|offerClaudeHandoff|offerOpencodeHandoff|g" setup/lib/skill-driver.test.ts
sed -i "s|from '\.\./lib/claude-assist.js'|from '../lib/opencode-assist.js'|g" setup/providers/registry.ts
sed -i "s|from './lib/tz-from-claude.js'|from './lib/tz-from-opencode.js'|g; s|claudeCliAvailable|opencodeCliAvailable|g; s|resolveTimezoneViaClaude|resolveTimezoneViaOpencode|g" setup/auto.ts
```

### 13. Remove the claude entry from the setup-provider registry

```nc:run
node -e "const fs=require('fs');const f='setup/providers/registry.ts';let s=fs.readFileSync(f,'utf8');s=s.replace(/registry\.set\('claude',\s*\{[^}]+\}\);?\n?/,'');fs.writeFileSync(f,s)"
```

### 14. Remove the Anthropic auth functions from setup/auto.ts

```nc:run
node -e "const fs=require('fs');const f='setup/auto.ts';let s=fs.readFileSync(f,'utf8');s=s.replace(/async function runAuthStep\(\)[\s\S]*?\n\}\n/,'');s=s.replace(/async function runSubscriptionAuth\(\)[\s\S]*?\n\}\n/,'');s=s.replace(/async function runPasteAuth\([^)]*\)[\s\S]*?\n\}\n/,'');s=s.replace(/async function runCustomEndpointAuth\([^)]*\)[\s\S]*?\n\}\n/,'');s=s.replace(/function anthropicSecretExists\(\)[\s\S]*?\n\}\n/,'');s=s.replace(/function appendProviderImport\([^)]*\)[\s\S]*?\n\}\n/,'');s=s.replace(/\s*else\s*\{\s*await runAuthStep\(\);\s*\}/,'');fs.writeFileSync(f,s)"
```

### 15. Update the hint line in setup/auto.ts

```nc:run
sed -i "s/'Open Claude Code:', 'claude'/'Open opencode:', 'opencode'/" setup/auto.ts
```

### 16. Update the picker fallback in setup/auto.ts

```nc:run
sed -i "s/: 'claude'/: 'opencode'/" setup/auto.ts
```

### 17. Update migrate-v2.sh

```nc:run
sed -i 's/exec claude/exec opencode/g' migrate-v2.sh
sed -i 's/Claude Code/opencode/g' migrate-v2.sh
```

### 18. Remove the auth step from setup/index.ts

```nc:run
sed -i "/auth: () => import('./auth.js')/d" setup/index.ts
```

### 19. Remove --step auth from migrate-v2.sh

```nc:run
node -e "const fs=require('fs');const f='migrate-v2.sh';let s=fs.readFileSync(f,'utf8');s=s.replace(/if\s+pnpm exec tsx setup\/index\.ts --step auth[\s\S]*?fi\n?/,'');fs.writeFileSync(f,s)"
```

### 20. Repoint STEP_FILES.auth in the opencode-assist hints

```nc:run
sed -i "s/auth: \['setup\/auth.ts'\]/auth: ['setup\/providers\/opencode.ts', 'setup\/auto.ts']/" setup/lib/opencode-events.ts 2>/dev/null || true
```

### 21. Build + test

```nc:run effect:build
pnpm run build
```
```nc:run effect:test
pnpm exec tsc -p container/agent-runner/tsconfig.json --noEmit
```
```nc:run effect:test
pnpm exec vitest run src/providers/opencode-registration.test.ts src/opencode-dockerfile.test.ts setup/auto-no-claude-refs.test.ts setup/auto-no-anthropic.test.ts setup/providers/opencode.test.ts setup/lib/opencode-events.test.ts
```

### 22. Rebuild the agent container image

```nc:run effect:build
docker builder prune -f && ./container/build.sh
```

## Configuration

### Host `.env` (pick one backend)

#### z.ai direct (default)

```env
OPENCODE_PROVIDER=zai-coding-plan
OPENCODE_MODEL=zai-coding-plan/glm-5.2
OPENCODE_SMALL_MODEL=zai-coding-plan/glm-5-turbo
ANTHROPIC_BASE_URL=https://api.z.ai/api/paas/v4
```

Register the key:
```bash
onecli secrets create --name "Z.AI" --type generic \
  --value YOUR_KEY --host-pattern api.z.ai \
  --header-name Authorization --value-format "Bearer {value}"
```

#### opencode Zen

```env
OPENCODE_PROVIDER=opencode
OPENCODE_MODEL=opencode/big-pickle
OPENCODE_SMALL_MODEL=opencode/big-pickle
ANTHROPIC_BASE_URL=https://opencode.ai/zen/v1
```

Register the key:
```bash
onecli secrets create --name "OpenCode Zen" --type generic \
  --value YOUR_KEY --host-pattern opencode.ai \
  --header-name x-api-key --value-format "{value}"
```

#### opencode Go

```env
OPENCODE_PROVIDER=opencode-go
OPENCODE_MODEL=opencode-go/glm-5.2
OPENCODE_SMALL_MODEL=opencode-go/glm-5.2
ANTHROPIC_BASE_URL=https://opencode.ai/zen/go/v1
```

Register the key:
```bash
onecli secrets create --name "OpenCode Go" --type generic \
  --value YOUR_KEY --host-pattern opencode.ai \
  --header-name x-api-key --value-format "{value}"
```

### Select the provider per group

```bash
ncl groups config update --id <group-id> --provider opencode
ncl groups restart --id <group-id>
```

## Operational notes

- The host's `~/.local/share/opencode/auth.json` is copied into each session's `opencode-xdg/opencode/` directory at spawn time — the container reads the real opencode credential from there, no OneCLI injection needed for opencode's built-in providers.
- The `ANTHROPIC_BASE_URL` hostname is automatically added to the container's `NO_PROXY` so OneCLI's proxy doesn't intercept the opencode backend's traffic.
- The agent-runner server config is written to a file (`/tmp/nanoclaw-opencode.json`) and passed via `OPENCODE_CONFIG` (not `OPENCODE_CONFIG_CONTENT` — the env-var approach doesn't work with `opencode serve` + SDK in 1.18.11).

## Removal

To undo this migration and return to Claude Code, restore the deleted files from git (the branch history before this skill's commits) and revert the barrel imports, registry entry, and cli-tools.json.