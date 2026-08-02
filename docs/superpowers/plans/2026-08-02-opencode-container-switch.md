# opencode Container-Side Switch + Anthropic Removal — Implementation Plan (Plan 2 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move NanoClaw's in-container chat agent from the `claude` provider to the `opencode` provider backed by one of three opencode backends (z.ai direct / opencode Zen / opencode Go — install-wide `.env` parameter), and drop the Anthropic dependency entirely: delete the credential step, the claude installer scripts, and `@anthropic-ai/claude-code` from the container image.

**Architecture:** Run the existing `/add-opencode` skill (container provider files + Dockerfile block + registration guards). Then add a `setup/providers/opencode.ts` setup-provider that registers a `runAuth` flow parameterized over the three backends — the setup picker calls it instead of the Anthropic `runAuthStep`. Remove the `claude` entry from the setup-provider registry, delete the Anthropic auth functions + scripts + the `captured-token` module, and strip `@anthropic-ai/claude-code` from `container/cli-tools.json`. READMEs/docs get the container-side Claude refs + bare-"Claude" prose that Plan 1 deliberately deferred.

**Tech Stack:** Node + tsx (host setup), opencode-ai CLI (container, pinned `1.4.17` per `/add-opencode`), OneCLI vault (credential injection), `container/cli-tools.json` + `container/Dockerfile` (image CLIs), vitest + bun:test (guards).

**Spec:** `docs/superpowers/specs/2026-08-02-opencode-zai-host-migration-design.md` (Sections C + D + E + F). This plan supersedes the spec's single-backend (D2) framing with the three-backend parameterization the operator approved during planning.

## Global Constraints

- **Three opencode backends, install-wide `.env`** (operator-approved). All three route through the same in-container `buildOpenCodeConfig` mechanism — only `.env` values + the OneCLI secret differ. The skill ships three presets; the operator picks one. Default: z.ai direct.
- **Backend presets (probed/verified, fixed):**

  | Backend | `OPENCODE_PROVIDER` | `OPENCODE_MODEL` (example) | `OPENCODE_SMALL_MODEL` | `ANTHROPIC_BASE_URL` | OneCLI `--host-pattern` / `--header-name` / `--value-format` |
  |---|---|---|---|---|---|
  | z.ai direct (default) | `zai-coding-plan` | `zai-coding-plan/glm-5.2` | `zai-coding-plan/glm-5-turbo` | `https://api.z.ai/api/paas/v4` | `api.z.ai` / `Authorization` / `Bearer {value}` |
  | opencode Zen | `opencode` | `opencode/big-pickle` | `opencode/big-pickle` | `https://opencode.ai/zen/v1` | `opencode.ai` / `x-api-key` / `{value}` |
  | opencode Go | `opencode-go` | `opencode-go/glm-5.2` | `opencode-go/glm-5.2` | `https://opencode.ai/zen/go/v1` | `opencode.ai` / `x-api-key` / `{value}` (same secret as Zen) |

  Zen + Go share the `opencode.ai` host-pattern + `x-api-key` header — a single OneCLI secret serves both if the operator subscribes to both.

- **The setup-provider registry is the integration seam.** `setup/providers/registry.ts` already defines `SetupProviderEntry { value, label, hint, runAuth?, runInstallCheck?, offerFailureAssist? }` and `registerSetupProvider()`. `setup/auto.ts:379-383` calls `providerEntry.runAuth()` if present, else falls back to `runAuthStep()`. Plan 2 adds an `opencode` entry with `runAuth` + `runInstallCheck`; the Anthropic fallback (`runAuthStep`/`runSubscriptionAuth`/`runPasteAuth`/`runCustomEndpointAuth`/`anthropicSecretExists`) is deleted; the `claude` registry entry is removed.
- **`/add-opencode` is invoked, not duplicated.** It copies `src/providers/opencode.ts` + `container/agent-runner/src/providers/opencode.ts` (+ `mcp-to-opencode.ts`, factory + registration tests), `bun add @opencode-ai/sdk@1.4.17`, adds the `ARG OPENCODE_VERSION` + `pnpm install -g opencode-ai` Dockerfile block, copies the Dockerfile install guard. Plan 2 adds the **setup-side** provider on top.
- **The in-container `claude.ts` provider source stays** in the tree (trunk default; harmless when no group selects `provider: claude`). But `@anthropic-ai/claude-code` is removed from the container image (no group will select claude; the CLI is dead weight). `container/cli-tools.test.ts:47`'s required-CLIs assertion drops it.
- **No comments added to code** unless the surrounding file already comments equivalently (AGENTS.md rule).
- **Existing commands:** `pnpm run typecheck`, `pnpm test` (vitest, now fully green after the Node-24 ABI fix), `pnpm run lint`, `./container/build.sh`, `ncl groups config update`, `ncl groups restart`. Pre-commit hook runs typecheck.
- **Never commit** `node_modules/`, `data/`, `logs/`, `.env`, `groups/`.
- **opencode-ai CLI pinning:** `1.4.17` per `/add-opencode` (the 1.14.x SDK is incompatible — different session API). Don't `bun update` blindly.
- **`captured-token.ts` + `captured-token.test.ts`** are deleted together — the .ts was only imported by the .test.ts and the (Plan-1-deleted) claude-assist.ts; `register-claude-token.sh` invoked it via `pnpm exec tsx`. All three go.

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `src/providers/opencode.ts` | Create via `/add-opencode` | Host-side container-config for opencode. |
| `container/agent-runner/src/providers/opencode.ts` | Create via `/add-opencode` | In-container opencode provider. |
| `container/agent-runner/src/providers/mcp-to-opencode.ts` | Create via `/add-opencode` | MCP server config translation. |
| `container/agent-runner/src/providers/opencode.factory.test.ts` | Create via `/add-opencode` | Factory unit test. |
| `src/providers/opencode-registration.test.ts` | Create via `/add-opencode` | Host barrel registration guard. |
| `container/agent-runner/src/providers/opencode-registration.test.ts` | Create via `/add-opencode` | Container barrel registration guard. |
| `src/opencode-dockerfile.test.ts` | Create via `/add-opencode` | Dockerfile install guard. |
| `src/providers/index.ts` | Modify (via `/add-opencode`) | Append `import './opencode.js';`. |
| `container/agent-runner/src/providers/index.ts` | Modify (via `/add-opencode`) | Append `import './opencode.js';`. |
| `container/agent-runner/package.json` | Modify (via `/add-opencode`) | `bun add @opencode-ai/sdk@1.4.17`. |
| `container/Dockerfile` | Modify (via `/add-opencode` + this plan) | Add `ARG OPENCODE_VERSION` + `opencode-ai` install block. |
| `setup/providers/opencode.ts` | **Create** | The setup-provider: `registerSetupProvider({ value:'opencode', runAuth: <three-backend flow>, runInstallCheck: <verify> })`. |
| `setup/providers/index.ts` | **Modify** | Append `import './opencode.js';`. |
| `setup/providers/registry.ts` | **Modify** | Remove the `claude` entry (lines 39-43) — opencode is now the only/default setup provider. Update the `claude`-mentions in the JSDoc. |
| `setup/providers/opencode.test.ts` | **Create** | Unit test: the setup-provider registers; `runAuth` writes the right `.env`+OneCLI shape for each preset (mocked). |
| `setup/auto.ts` | **Modify** | Delete `runAuthStep`/`runSubscriptionAuth`/`runPasteAuth`/`runCustomEndpointAuth`/`anthropicSecretExists` + the `runAuthStep()` fallback call (now every registry entry has runAuth). Update the stale `tz-from-claude` comment at ~1134. |
| `setup/register-claude-token.sh` | **Delete** | No Anthropic credential. |
| `setup/install-claude.sh` | **Delete** | Replaced by `install-opencode.sh` (Plan 1). |
| `setup/lib/captured-token.ts` | **Delete** | claude-CLI-specific OAuth extraction. |
| `setup/lib/captured-token.test.ts` | **Delete** | Tests the deleted module. |
| `container/cli-tools.json` | **Modify** | Remove the `@anthropic-ai/claude-code` entry. |
| `container/cli-tools.test.ts` | **Modify** | Drop `@anthropic-ai/claude-code` from the required-CLIs assertion (line ~47). |
| `README.md`, `README_zh.md`, `README_ja.md`, `README_ko.md`, `docs/SPEC.md`, `docs/build-and-runtime.md`, `docs/ollama.md`, `docs/SDK_DEEP_DIVE.md`, `docs/migration-dev.md`, `CONTRIBUTING.md` | **Modify** | Container-side Claude refs (the ones Plan 1 deferred) + bare-"Claude" host-agent prose. |
| `setup/auto-no-anthropic.test.ts` | **Create** | Guard: auto.ts has no `runAuthStep`/`register-claude-token`/`anthropicSecretExists`; the deleted scripts don't exist. |

---

### Task 1: Run `/add-opencode` (container provider install)

**Files:** all `Create via /add-opencode` rows above.
**Interfaces:** Produces the in-container `opencode` provider + host-side container-config + registration/Dockerfile guards. Consumes nothing from earlier tasks.

- [ ] **Step 1: Apply the `/add-opencode` skill**

Run the skill's install steps verbatim (from `.claude/skills/add-opencode/SKILL.md`): fetch `origin/providers`, `git show origin/providers:<each file>` into the standard paths, append the two barrel imports, `bun add @opencode-ai/sdk@1.4.17`, add the `ARG OPENCODE_VERSION=1.4.17` + `pnpm install -g "opencode-ai@${OPENCODE_VERSION}"` Dockerfile block, copy the registration + Dockerfile guards. This is the existing skill — follow its pre-flight checklist and idempotency.

- [ ] **Step 2: Run the four guards the skill mandates**

Run:
```
pnpm run build
pnpm exec tsc -p container/agent-runner/tsconfig.json --noEmit
pnpm exec vitest run src/providers/opencode-registration.test.ts
pnpm exec vitest run src/opencode-dockerfile.test.ts
cd container/agent-runner && bun test src/providers/opencode-registration.test.ts && cd -
```
All four must be clean before proceeding.

- [ ] **Step 3: Commit**

```bash
git add -A src/providers/ container/agent-runner/src/providers/ container/agent-runner/package.json container/Dockerfile src/opencode-dockerfile.test.ts
git commit -m "feat(providers): opencode container provider (via /add-opencode skill)"
```

---

### Task 2: setup/providers/opencode.ts (the setup provider + three-backend auth)

**Files:**
- Create: `setup/providers/opencode.ts`
- Test: `setup/providers/opencode.test.ts`
- Reference: `setup/providers/registry.ts` (the `SetupProviderEntry` interface + `registerSetupProvider`).

**Interfaces:**
- Produces: a self-registering setup-provider (`opencode`) with `runAuth()` and `runInstallCheck()`. Sides effects: writes `.env` lines (`OPENCODE_PROVIDER`/`OPENCODE_MODEL`/`OPENCODE_SMALL_MODEL`/`ANTHROPIC_BASE_URL`) and registers the matching OneCLI secret.
- Consumes: `registerSetupProvider` from `./registry.js`; `writeEnvLine`/`upsertEnvVar` from setup (re-use the existing `writeEnvLine` in auto.ts or extract to a shared helper — see Step 2).

- [ ] **Step 1: Write the failing test**

`setup/providers/opencode.test.ts` — mock `onecli` (`spawnSync`) and `writeEnvLine`; assert:
1. On import, `getSetupProvider('opencode')` returns an entry with `runAuth` + `runInstallCheck`.
2. `runAuth()` with preset `zai` writes `.env` lines `OPENCODE_PROVIDER=zai-coding-plan`, `OPENCODE_MODEL=zai-coding-plan/glm-5.2`, `OPENCODE_SMALL_MODEL=zai-coding-plan/glm-5-turbo`, `ANTHROPIC_BASE_URL=https://api.z.ai/api/paas/v4` and spawns `onecli secrets create --host-pattern api.z.ai --header-name Authorization --value-format "Bearer {value}"`.
3. `runAuth()` with preset `zen` writes `OPENCODE_PROVIDER=opencode`, `ANTHROPIC_BASE_URL=https://opencode.ai/zen/v1`, and the OneCLI secret uses `--header-name x-api-key --value-format "{value}"` against `opencode.ai`.
4. `runAuth()` with preset `go` writes `OPENCODE_PROVIDER=opencode-go`, `ANTHROPIC_BASE_URL=https://opencode.ai/zen/go/v1`, same `x-api-key` OneCLI shape as Zen.
5. The default preset (no env/arg) is `zai`.

Mock the preset selection (read `NANOCLAW_OPENCODE_BACKEND` env or a clack select — see Step 2) so the test doesn't block on a TTY.

Run: `pnpm exec vitest run setup/providers/opencode.test.ts` → FAIL (module not found).

- [ ] **Step 2: Write `setup/providers/opencode.ts`**

The `runAuth` flow:
1. If `NANOCLAW_OPENCODE_BACKEND` env is set (`zai`|`zen`|`go`), use it; else offer a clack `select` with the three presets (z.ai direct default). Record the pick.
2. Prompt for the API key (`p.password`).
3. `writeEnvLine` the four `.env` vars from the preset table (Global Constraints).
4. `spawnSync('onecli', ['secrets','create','--name', <name>, '--type','generic', '--value', <key>, '--host-pattern', <host>, '--header-name', <header>, '--value-format', <format>])`.
5. On non-zero exit, `throw` (let setup's `fail()` handle the message) — or return a result the caller checks. Match the existing `runQuietChild` pattern in auto.ts if accessible; otherwise keep it self-contained.

`runInstallCheck`: verify `/add-opencode`'s artifacts exist (`src/providers/opencode.ts`, the barrel import line, the Dockerfile `ARG OPENCODE_VERSION`). Re-use `/add-opencode`'s own guard tests' checks if factorable; otherwise a lightweight `fs.existsSync` + `readFileSync.includes(...)` probe.

`registerSetupProvider({ value: 'opencode', label: 'OpenCode', hint: 'z.ai / Zen / Go — open coding models', runAuth, runInstallCheck })` at module top level.

`writeEnvLine`: copy the function from `auto.ts:1109-1117` (or import it if you factor it to a shared `setup/lib/env.ts` — keep the change minimal: a local copy is fine, noting the duplication as a Minor for the final review).

- [ ] **Step 3: Run test → GREEN**

Run: `pnpm exec vitest run setup/providers/opencode.test.ts` → PASS.

- [ ] **Step 4: Typecheck + commit**

Run: `pnpm run typecheck` → clean.
```bash
git add setup/providers/opencode.ts setup/providers/opencode.test.ts
git commit -m "feat(setup): opencode setup-provider with three-backend auth"
```

---

### Task 3: Wire the setup-provider barrel + remove the claude entry

**Files:**
- Modify: `setup/providers/index.ts` (append `import './opencode.js';`)
- Modify: `setup/providers/registry.ts` (remove the `claude` entry; update JSDoc)
- Modify: `setup/providers/install.ts` if it references `claude` (read first)

**Interfaces:**
- Consumes: the `opencode` setup-provider from Task 2.
- Produces: `listSetupProviders()` returns `[opencode]` only (no claude).

- [ ] **Step 1: Append the barrel import**

`setup/providers/index.ts`: add `import './opencode.js';` (skip if present — `/add-opencode` may have appended the host *provider* import to `src/providers/index.ts`; this is the *setup-provider* barrel, a different file).

- [ ] **Step 2: Remove the `claude` entry from registry.ts**

Delete `registry.ts:39-43` (the `registry.set('claude', {...})` block). Update the JSDoc at lines 6-11 ("`claude` is the built-in default..." → "opencode is the default; the standard auth step is gone — every entry supplies runAuth"). Update the `listSetupProviders` JSDoc ("Claude (the default) first" → "Registration order; opencode is the only entry").

- [ ] **Step 3: Check install.ts + the registration-test**

Run: `grep -n "claude" setup/providers/install.ts setup/providers/*.test.ts 2>/dev/null` — fix any stale `claude` references. If there's an existing `setup/providers/registry.test.ts` or similar asserting `claude` is registered, update it to assert `opencode` instead.

- [ ] **Step 4: Typecheck + a focused check that opencode is now the only provider**

Run:
```
pnpm run typecheck
pnpm exec vitest run setup/providers/opencode.test.ts
```
Then a one-liner sanity check: `node -e "import('./setup/providers/registry.js').then(r => console.log(r.listSetupProviders().map(p=>p.value)))"` should print `[ 'opencode' ]`.

- [ ] **Step 5: Commit**

```bash
git add setup/providers/index.ts setup/providers/registry.ts setup/providers/install.ts 2>/dev/null
git commit -m "feat(setup): wire opencode setup-provider barrel, drop claude registry entry"
```

---

### Task 4: Delete the Anthropic auth path in setup/auto.ts

**Files:**
- Modify: `setup/auto.ts` — delete `runAuthStep`/`runSubscriptionAuth`/`runPasteAuth`/`runCustomEndpointAuth`/`anthropicSecretExists` + the fallback call; fix the stale `tz-from-claude` comment.

**Interfaces:**
- Consumes: the opencode setup-provider's `runAuth` (now always present via the registry).
- Produces: `auto.ts` has no Anthropic-credential code path.

- [ ] **Step 1: Enumerate the functions to delete**

Run: `grep -n "runAuthStep\|runSubscriptionAuth\|runPasteAuth\|runCustomEndpointAuth\|anthropicSecretExists\|register-claude-token\|install-claude\|appendProviderImport" setup/auto.ts`
Note every line. The functions span ~883-1107 + the `anthropicSecretExists` at ~1350. The fallback call is at ~383 (`await runAuthStep()`).

- [ ] **Step 2: Delete the fallback call**

`auto.ts:379-383` currently: `if (providerEntry?.runAuth) { await providerEntry.runAuth(); await providerEntry.runInstallCheck?.(); } else { await runAuthStep(); }`. Now that every registry entry has `runAuth`, simplify to: `await providerEntry!.runAuth(); await providerEntry.runInstallCheck?.();`. (Keep the `providerEntry` lookup; the picker only offers registered providers.)

- [ ] **Step 3: Delete the five Anthropic-auth functions**

Remove `runAuthStep` (883-956), `runSubscriptionAuth` (958-979), `runPasteAuth` (981-1040), `runCustomEndpointAuth` (1048-1107), `anthropicSecretExists` (~1350-1361). Keep `writeEnvLine` (1109-1117) if anything else uses it — otherwise it moves to the opencode setup-provider (Task 2 may have copied it). Check: `grep -n "writeEnvLine\|appendProviderImport" setup/auto.ts` — if `writeEnvLine` is now only used by the deleted functions, move it to `setup/lib/env.ts` or into the opencode provider; `appendProviderImport` (1119-1126) is only called by `runCustomEndpointAuth` → delete it too.

- [ ] **Step 4: Fix the stale `tz-from-claude` comment + any other stale refs**

`auto.ts:~1134` JSDoc: `a headless \`claude -p\` pass` → `a headless \`opencode run\` pass`. Scan for other `claude` mentions: `grep -n "claude\|Claude" setup/auto.ts` and fix prose (the "I can't call opencode" was already fixed in Plan 1; check for any remaining).

- [ ] **Step 5: Typecheck + test**

Run: `pnpm run typecheck` (must be clean — no dangling refs to the deleted functions). `pnpm exec vitest run setup/auto-no-claude-refs.test.ts` (the Plan-1 guard — it should still pass; it doesn't assert these functions exist).

- [ ] **Step 6: Commit**

```bash
git add setup/auto.ts
git commit -m "feat(setup): delete Anthropic auth path, opencode runAuth is the only flow"
```

---

### Task 5: Delete the claude installer scripts + captured-token module

**Files:**
- Delete: `setup/register-claude-token.sh`, `setup/install-claude.sh`, `setup/lib/captured-token.ts`, `setup/lib/captured-token.test.ts`

- [ ] **Step 1: Confirm no live consumers remain**

Run: `grep -rln "register-claude-token\|install-claude\|captured-token\|capturedToken\|extractClaudeOAuthToken" setup/ src/ scripts/ --include="*.ts" --include="*.sh"`
After Task 4, the only hits should be the four files themselves (and maybe a stale comment in `run-suggested.sh` / `install-opencode.sh`'s header). Verify no import of `captured-token.js` survives.

- [ ] **Step 2: Delete the four files**

```bash
git rm setup/register-claude-token.sh setup/install-claude.sh setup/lib/captured-token.ts setup/lib/captured-token.test.ts
```

- [ ] **Step 3: Fix any stale comment references**

`setup/install-opencode.sh`'s header comment (Plan 1) parallels `install-claude.sh` — it doesn't reference the deleted file, so no change. `setup/run-suggested.sh:2` comment "Run a command suggested by claude-assist" → "suggested by opencode-assist" (one-word). Check `setup/lib/theme.ts:116` + `windowed-runner.ts:8` + `channels/run-channel-skill.ts:171` comments — refresh to opencode where they reference the deleted modules.

- [ ] **Step 4: Typecheck + full test suite**

Run: `pnpm run typecheck && pnpm test` → both clean (the Node-24 ABI fix landed; the full suite is green now).

- [ ] **Step 5: Commit**

```bash
git add -A setup/
git commit -m "feat(setup): delete claude installer scripts + captured-token module"
```

---

### Task 6: Remove @anthropic-ai/claude-code from the container image

**Files:**
- Modify: `container/cli-tools.json` (remove the entry)
- Modify: `container/cli-tools.test.ts:~47` (drop from the assertion)

**Interfaces:**
- Produces: the container image no longer includes `@anthropic-ai/claude-code`. The (unused) in-container `claude.ts` provider is effectively bricked — no group selects it; fails safe.

- [ ] **Step 1: Edit `container/cli-tools.json`**

Remove the line `{ "name": "@anthropic-ai/claude-code", "version": "2.1.197", "onlyBuilt": true }`. Keep `vercel` and `agent-browser`.

- [ ] **Step 2: Edit `container/cli-tools.test.ts`**

Find the required-CLIs assertion (~line 47: `for (const required of ['vercel', 'agent-browser', '@anthropic-ai/claude-code'])`) and drop `'@anthropic-ai/claude-code'` from the array.

- [ ] **Step 3: Run the cli-tools test**

Run: `pnpm exec vitest run container/cli-tools.test.ts` → PASS.

- [ ] **Step 4: Commit**

```bash
git add container/cli-tools.json container/cli-tools.test.ts
git commit -m "feat(container): remove @anthropic-ai/claude-code from the image"
```

(Image rebuild happens in Task 9.)

---

### Task 7: Per-group provider switch + .env + OneCLI secret

**Files:** none (operator-config step via `ncl` + `.env` + `onecli`).

- [ ] **Step 1: Pick the backend + write `.env`**

Operator picks one of the three presets (default z.ai). Write the four `.env` lines from the Global Constraints preset table. (If Task 2's `runAuth` already wrote them during a setup re-run, this step is a no-op — verify with `grep OPENCODE .env`.)

- [ ] **Step 2: Register the OneCLI secret**

Operator runs the `onecli secrets create` for the chosen preset (Global Constraints table). Verify: `onecli secrets list` shows the secret against the right host-pattern.

- [ ] **Step 3: Switch every agent group to opencode**

```bash
for g in $(ncl groups list --json 2>/dev/null | jq -r '.data[].id' 2>/dev/null || ncl groups list | awk 'NR>1 {print $1}'); do
  ncl groups config update --id "$g" --provider opencode
done
```
(If `ncl groups list --json` isn't available, list manually and update each.)

- [ ] **Step 4: Rebuild the image + restart**

```bash
docker builder prune -f && ./container/build.sh   # clean rebuild — the buildkit cache retains stale COPY steps
for g in <each group id>; do ncl groups restart --id "$g"; done
```

- [ ] **Step 5: End-to-end smoke**

Send a test message to one group (e.g. `pnpm run chat hi` or a channel DM). The reply must come from the opencode backend (GLM / Zen / Go model), with no `Unknown provider: opencode` error and no UUID/session warnings in `logs/nanoclaw.log`.

- [ ] **Step 6: Commit any `.env` doc change (if the skill ships an `.env.example`)**

If the repo has a `.env.example`, update the `OPENCODE_*`/`ANTHROPIC_BASE_URL` lines. Otherwise no commit — this task is operator-config, mostly not committed.

---

### Task 8: Docs — container-side Claude refs + bare-"Claude" prose (Plan 1's deferred)

**Files:** `README.md`, `README_zh.md`, `README_ja.md`, `README_ko.md`, `docs/SPEC.md`, `docs/build-and-runtime.md`, `docs/ollama.md`, `docs/SDK_DEEP_DIVE.md`, `docs/migration-dev.md`, `CONTRIBUTING.md`, `CHANGELOG.md`.

**Scope:** the references Plan 1 deliberately skipped (container-side) + the bare-"Claude" host-agent prose.

- [ ] **Step 1: README.md container-side refs**

- Line 74: "NanoClaw natively uses Claude Code via Anthropic's official Claude Agent SDK..." → "NanoClaw runs agents via opencode (z.ai / Zen / Go) or the Claude Agent SDK; provider is per agent group." (Keep mention that Claude is *an option* if someone runs `/add-...` — actually for a drop-Anthropic install, frame opencode as the primary. Read the sentence and rewrite it to lead with opencode.)
- Line 134 (Requirements): "[Claude Code](https://claude.ai/download) for `/customize`..." → Plan 1 changed "Claude Code" → "opencode" here; verify and also remove the "Claude Code" requirement line if it's now redundant (opencode was already listed in Plan 1).
- Line 115: "Claude can safely modify it" → "opencode can safely modify it".
- Line 177: "tell Claude to add them" → "tell opencode to add them".
- Bare "Claude" prose residue from Plan 1 Task 8b ("ask Claude to read the logs", "Claude fixes it" in the FAQ) → opencode.

- [ ] **Step 2: Translated READMEs**

Apply the same host-agent + container-side rewrites in README_zh/ja/ko ("Claude Code" container sentences → opencode; bare "Claude" host-agent → opencode).

- [ ] **Step 3: docs/SPEC.md container-side**

- Line 751-752 ("Claude Code process exited with code 1") → "opencode process exited..." (or generalize to "the agent process").
- Line 245 (`CLAUDE.md`) — KEEP (literal filename, the memory convention).
- Line 274 (container image "includes Claude Code CLI") → "includes the opencode-ai CLI".
- Line 91 ([Claude Code skills] citation) — KEEP (format standard).

- [ ] **Step 4: docs/build-and-runtime.md, ollama.md, SDK_DEEP_DIVE.md, migration-dev.md**

These reference "Claude Code CLI" as the in-container runtime. Now that the container runs opencode:
- `build-and-runtime.md:22,42,76` — "global CLIs (claude-code, agent-browser, vercel)" → "(opencode-ai, agent-browser, vercel)"; the cli-tools.json description.
- `ollama.md` — the whole doc assumes the claude provider; add a note that for opencode-backed installs the model comes from `OPENCODE_MODEL`, or mark the doc as claude-provider-specific (read it and decide — minimal touch).
- `SDK_DEEP_DIVE.md` — the "spawns the Claude Code CLI as a child process" / "native Claude Code binary" → opencode-ai CLI.
- `migration-dev.md:91,138` — "Claude Code sessions" / "continuation:claude" → opencode session continuation.

- [ ] **Step 5: CONTRIBUTING.md**

- Line 31/112 ([Claude Code skills] citations) — KEEP (format standard).
- Refresh any container-side claude mentions.

- [ ] **Step 6: CHANGELOG.md — append the Plan 2 entry**

```
- [BREAKING] In-container agent provider switched from claude to opencode (z.ai direct / Zen / Go — install-wide `.env` preset). `@anthropic-ai/claude-code` removed from the container image. Anthropic credential step + `register-claude-token.sh` / `install-claude.sh` / `captured-token.ts` deleted. The `claude` setup-provider registry entry removed; opencode is the only/default setup provider.
```

- [ ] **Step 7: Verify**

Run: `grep -rn "Claude Code" README.md docs/SPEC.md docs/REQUIREMENTS.md` — remaining hits should be only the format-standard citations + the `CLAUDE.md` filename. `grep -rn "claude-code\|@anthropic-ai/claude-code" container/ docs/` — `container/cli-tools.json`/`cli-tools.test.ts` are already clean (Task 6); docs should be refreshed.

- [ ] **Step 8: Commit**

```bash
git add README.md README_zh.md README_ja.md README_ko.md docs/ CONTRIBUTING.md CHANGELOG.md
git commit -m "docs: drop container-side Claude refs, finish bare-Claude prose cleanup"
```

---

### Task 9: Guard test + final verification

**Files:**
- Create: `setup/auto-no-anthropic.test.ts`

- [ ] **Step 1: Write the guard**

`setup/auto-no-anthropic.test.ts`:
```typescript
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { getSetupProvider, listSetupProviders } from './providers/registry.js';

const AUTO_TS = fs.readFileSync(path.join(process.cwd(), 'setup/auto.ts'), 'utf-8');

describe('setup is Anthropic-free', () => {
  it('auto.ts has no Anthropic auth functions', () => {
    expect(AUTO_TS).not.toMatch(/runAuthStep|runSubscriptionAuth|runPasteAuth|runCustomEndpointAuth|anthropicSecretExists/);
  });
  it('auto.ts does not reference the deleted scripts', () => {
    expect(AUTO_TS).not.toMatch(/register-claude-token\.sh|install-claude\.sh/);
  });
  it('the claude scripts + captured-token are deleted', () => {
    for (const f of ['register-claude-token.sh', 'install-claude.sh', 'lib/captured-token.ts', 'lib/captured-token.test.ts']) {
      expect(fs.existsSync(path.join(process.cwd(), 'setup', f))).toBe(false);
    }
  });
  it('no setup/ or src/ .ts imports the deleted modules', () => {
    const out = execSync("grep -rEn \"from\\s+['\\\"][^'\\\"]*(captured-token|claude-handoff|claude-assist|tz-from-claude)['\\\"]\" setup/ src/ --include='*.ts' || true", { encoding: 'utf-8' });
    expect(out.trim()).toBe('');
  });
  it('claude is not a registered setup provider; opencode is', () => {
    expect(getSetupProvider('claude')).toBeUndefined();
    expect(getSetupProvider('opencode')).toBeDefined();
    expect(listSetupProviders().map(p => p.value)).toEqual(['opencode']);
  });
  it('cli-tools.json does not pin @anthropic-ai/claude-code', () => {
    const j = fs.readFileSync(path.join(process.cwd(), 'container/cli-tools.json'), 'utf-8');
    expect(j).not.toMatch(/@anthropic-ai\/claude-code/);
  });
});
```

- [ ] **Step 2: Run the guard + full suite + typecheck**

Run: `pnpm exec vitest run setup/auto-no-anthropic.test.ts` → PASS. `pnpm run typecheck` → clean. `pnpm test` → all green (1250+ tests).

- [ ] **Step 3: Container typecheck + opencode registration guard**

Run: `pnpm exec tsc -p container/agent-runner/tsconfig.json --noEmit` → clean. `cd container/agent-runner && bun test src/providers/opencode-registration.test.ts && cd -` → PASS.

- [ ] **Step 4: Commit**

```bash
git add setup/auto-no-anthropic.test.ts
git commit -m "test(setup): guard setup is Anthropic-free + opencode is the only setup provider"
```

---

## End-of-Plan-2 state

After Plan 2:
- In-container chat agent runs on opencode (z.ai / Zen / Go — install-wide `.env` preset) for every agent group.
- No Anthropic credential anywhere; `register-claude-token.sh` / `install-claude.sh` / `captured-token.ts` gone; the setup auth flow is the opencode setup-provider's `runAuth` (three-backend picker).
- Container image no longer includes `@anthropic-ai/claude-code`.
- READMEs/docs name opencode as the runtime (Claude Code references gone except the format-standard citation + the `CLAUDE.md` filename convention).
- The in-container `claude.ts` provider source stays (trunk default, harmless, bricked by the missing CLI).

### Task 10: Anthropic-credential migration-path cleanup (Plan-2 amendment)

**Files:**
- Delete: `setup/auth.ts` (Anthropic-specific `--step auth` credential step, invoked only by `migrate-v2.sh:489`)
- Modify: `migrate-v2.sh` (remove the `--step auth` invocation + its AUTH_LOG/AUTH_ERR handling), `setup/index.ts` (remove the `auth: () => import('./auth.js')` step registration), `setup/lib/opencode-assist.ts` (repoint `STEP_FILES.auth` to the opencode setup-provider), `setup/lib/windowed-runner.ts:14,212` (fix `offerOpencodeAssist` → `offerCodingAgentOnFailure` comment misnaming from Task 5)

**Context surfaced during Task 5 review:** `setup/auth.ts` is an Anthropic-credential step (`findAnthropicSecret` type filter, `createAnthropicSecret --host-pattern api.anthropic.com`) invoked only by `migrate-v2.sh:489` (the v1→v2 migration path; NOT the main `nanoclaw.sh` flow, which routes through `auto.ts` → the opencode `runAuth`). After Plan 2 drops Anthropic, this `--step auth` registration creates a useless Anthropic secret. The generic `setup/provider-auth.ts` (`--step provider-auth <provider>`) calls `entry.runAuth()` and is the right home for an opencode credential step (e.g. `--step provider-auth opencode` for a standalone re-auth); the main `bash nanoclaw.sh` flow's `runAuth` handles the credential at install time.

Also folds two Task-5 Minors: `STEP_FILES.auth: ['setup/auth.ts']` (now points at the to-be-deleted Anthropic file → repoint to the opencode setup-provider) and `windowed-runner.ts:14,212` comment `offerOpencodeAssist` (a function that doesn't exist — the real call is `offerCodingAgentOnFailure`).

- [ ] **Step 1: Confirm `setup/auth.ts` has no live consumer beyond migrate-v2.sh's `--step auth`**

Run: `grep -rn "setup/auth.ts\|--step auth\|'./auth.js'\|from './auth" setup/ migrate-v2.sh scripts/ src/ --include="*.ts" --include="*.sh"`. Expected: `migrate-v2.sh:489` (`--step auth`), `setup/index.ts:25` (`auth: () => import('./auth.js')`), `setup/lib/opencode-assist.ts:39` (`STEP_FILES.auth: ['setup/auth.ts']`). No other live consumer. If an import of `./auth.js` survives in non-deleted code, STOP and report.

- [ ] **Step 2: Delete `setup/auth.ts`**

```bash
git rm setup/auth.ts
```

- [ ] **Step 3: Remove the `auth` step registration from `setup/index.ts`**

Delete the `auth: () => import('./auth.js'),` line from the `STEPS` map (around line 25). Leave `provider-auth` (the generic step) and the other steps intact.

- [ ] **Step 4: Remove `--step auth` from `migrate-v2.sh`**

Find the block around line 489 (`if pnpm exec tsx setup/index.ts --step auth > "$AUTH_LOG" 2>"$AUTH_ERR"; then ...`) + its preceding `AUTH_LOG`/`AUTH_ERR` variable setup + the conditional handling that follows. Read the surrounding context first; the block likely pre-registers the Anthropic credential from a migrated `.env`'s `ANTHROPIC_API_KEY`/`CLAUDE_CODE_OAUTH_TOKEN`. With Anthropic gone, this block is dead — remove it cleanly (the variables + the `if … then … fi` + any fallback). Leave the surrounding migration flow intact. Verify with `bash -n migrate-v2.sh`.

- [ ] **Step 5: Repoint `STEP_FILES.auth` in `setup/lib/opencode-assist.ts`**

`STEP_FILES.auth: ['setup/auth.ts']` → `STEP_FILES.auth: ['setup/providers/opencode.ts', 'setup/auto.ts']` (the actual auth flow: the opencode setup-provider's `runAuth` + the dispatch site). This is what opencode-assist hands the agent on an `auth`-step failure.

- [ ] **Step 6: Fix the `windowed-runner.ts` comment misnaming**

`setup/lib/windowed-runner.ts:14` and `:212` — the Task-5 refresh renamed `offerClaudeAssist` → `offerOpencodeAssist`, but `offerOpencodeAssist` doesn't exist (the real call is `offerCodingAgentOnFailure`). Change both comments to `offerCodingAgentOnFailure`. (Read the lines first to confirm the exact comment text.)

- [ ] **Step 7: typecheck + test + verify no `--step auth` survives**

Run:
```
pnpm run typecheck
pnpm test
grep -rn "--step auth\b\|setup/auth.ts\|from './auth" setup/ migrate-v2.sh scripts/ src/ --include="*.ts" --include="*.sh" || echo "clean"
```
typecheck + full suite green; the grep returns clean (no `--step auth`, no `setup/auth.ts`, no `./auth.js` import). The `auth` key is gone from `setup/index.ts`'s STEPS; `--step auth` is gone from `migrate-v2.sh`; `STEP_FILES.auth` points at the opencode provider.

- [ ] **Step 8: Commit**

```bash
git add -A setup/ migrate-v2.sh
git commit -m "feat(setup): remove Anthropic-credential migration step (setup/auth.ts + migrate-v2 --step auth), repoint auth-step hints"
```

---

## Follow-up