# Migrate NanoClaw to opencode + z.ai coding plan — Design

**Goal:** Make this NanoClaw install opencode-native end to end. Replace Claude Code as the host-side coding agent with opencode (backed by a z.ai coding plan), switch the in-container chat agent to the opencode provider pointed at z.ai's direct API, and drop the Anthropic dependency entirely.

**Context:** Today NanoClaw assumes Claude Code in two independent senses: (a) the host-side coding agent for `/customize`, `/debug`, setup error recovery, `/add-<channel>` skills, and `migrate-v2.sh` handoff; (b) the default in-container chat agent (`claude` provider via `@anthropic-ai/claude-agent-sdk` + the `@anthropic-ai/claude-code` CLI baked into the container image). The in-container side is already swappable per group via `/add-opencode`. The host side is hardcoded to the `claude` CLI in `setup/`, `migrate-v2.sh`, and the READMEs. This spec moves both surfaces to opencode and removes Anthropic credentials from the install.

**Packaging:** A new `/use-opencode` skill (distinct from `/add-opencode`, which is container-only). It orchestrates the full migration and is re-runnable so `/update-nanoclaw` upstream pulls that revert the changes can be recovered by re-applying it. Each step is guarded by a pre-flight existence check, mirroring `/add-opencode`'s idempotency pattern.

## Decisions (locked during brainstorming)

| Decision | Choice |
|---|---|
| Scope | Both surfaces — host-side coding agent **and** in-container chat agent; drop Anthropic entirely |
| Packaging | Reusable skill (`/use-opencode`), re-runnable after `/update-nanoclaw` |
| Install/auth responsibility | Full port — install opencode if missing, run `opencode auth login` if no credential |
| Host-side port approach | Faithful port (Approach 1): preserve interactive handoff + non-interactive assist with the live spinner that parses tool-use events |
| Container z.ai credential | Same coding plan; OneCLI-inject the z.ai API key into the container (no raw key in `.env`) |

## Skill high-level flow

1. **Pre-flight** — verify `opencode` on PATH and `opencode auth list` shows a credential. If missing: run `setup/install-opencode.sh` (curl opencode's native installer → `~/.opencode/bin`). If no credential: run `opencode auth login` interactively. All steps skippable if already satisfied.
2. **Host-side port** — apply Section B changes.
3. **Container-side switch** — run `/add-opencode`, set `provider: opencode` on every agent group, configure `.env` for z.ai, register the z.ai credential in OneCLI (Sections C+D).
4. **Anthropic removal** — delete `register-claude-token.sh`, `install-claude.sh`, drop the Anthropic credential step from `setup/auto.ts`, remove `@anthropic-ai/claude-code` from `container/cli-tools.json`.
5. **Docs pass** — Section E text replacements.
6. **Rebuild + restart** — `./container/build.sh`, restart all groups.

## Section B — Host-side code changes

Faithful port. Each claude touchpoint → opencode equivalent.

| Current (claude) | New (opencode) | Notes |
|---|---|---|
| `setup/install-claude.sh` (curl `claude.ai/install.sh`) | `setup/install-opencode.sh` (curl opencode's installer → `~/.opencode/bin`) | Same shape as `install-docker.sh` / `install-node.sh`. |
| `setup/register-claude-token.sh` (`claude setup-token` → OneCLI Anthropic secret) | **Deleted** | No Anthropic credential to obtain. |
| `setup/lib/claude-handoff.ts` → `claude "<ctx>" --permission-mode auto --session-id/--resume <uuid>` | `setup/lib/opencode-handoff.ts` → `opencode run -i "<ctx>" --auto -s/--continue <id>` | `-i` = interactive split-footer; `--auto` ≈ `--permission-mode auto`. Single shared session via pinned `-s <id>`, same as today. |
| `setup/lib/claude-assist.ts` → `claude -p --output-format stream-json --verbose --permission-mode bypassPermissions` (parses events for spinner + final text) | `setup/lib/opencode-assist.ts` → `opencode run --format json --auto "<prompt>"` | **Main implementation risk:** opencode's event schema differs from claude's stream-json. `handleStreamEvent` / `formatToolUse` rewritten against the actual opencode schema (Implementation Probe 1). Spinner UI itself unchanged. |
| `setup/lib/tz-from-claude.ts` (`claude -p` zone resolve) | `setup/lib/tz-from-opencode.ts` (`opencode run "<zone prompt>"`) | Trivial one-shot text parse. |
| `claudeCliAvailable` / `isClaudeAuthenticated` (`command -v claude`, `claude auth status`) | `opencodeCliAvailable` / `isOpencodeAuthenticated` (`command -v opencode`, `opencode auth list`) | `auth list` exit code / output parse for a credential row. |
| `setup/auto.ts:666` `['Open Claude Code:', 'claude']` | `['Open opencode:', 'opencode']` | One-line. |
| `setup/auto.ts` provider registration (`appendProviderImport('./claude.js')`) + the auth step that calls `register-claude-token.sh` | Register the opencode provider; replace the Anthropic-credential step with an opencode install+auth step (`install-opencode.sh` + `opencode auth login`) | Single biggest setup-flow edit. |
| `migrate-v2.sh` `exec`s into Claude Code | `exec`s into opencode | One-line; "exit Claude Code" warnings → "exit opencode". |

**Skill cargo:** `/use-opencode` ships the new files (`opencode-handoff.ts`, `opencode-assist.ts`, `tz-from-opencode.ts`, `install-opencode.sh`) and applies the edits to `setup/auto.ts` / `migrate-v2.sh` via targeted `nc:` directive fences (the existing `scripts/skill-apply.ts` engine), so re-runs are deterministic.

**Unchanged:** the clack spinner UI, the `AssistContext` / `HandoffContext` shapes, `run-suggested.sh`, the `REASON:` / `COMMAND:` parse contract, the `offerClaudeOnFailure` dispatch (renamed `offerCodingAgentOnFailure`).

## Section C — Container-side switch

1. **Run `/add-opencode`** — copies `src/providers/opencode.ts` + `container/agent-runner/src/providers/opencode.ts` + `mcp-to-opencode.ts`, wires barrel imports, `bun add @opencode-ai/sdk@1.4.17`, adds the `ARG OPENCODE_VERSION` + `pnpm install -g opencode-ai` Dockerfile block, copies the registration + Dockerfile guards. Idempotent; `/use-opencode` invokes it rather than duplicating it.
2. **Set provider per group** — `ncl groups config update --provider opencode` for every existing agent group.
3. **Remove claude-code from the image** — delete the `@anthropic-ai/claude-code` entry from `container/cli-tools.json`. This is the one container-image change `/add-opencode` doesn't make (it is additive). Shrinks the image meaningfully (claude-code is the largest global CLI). Requires `./container/build.sh`.
4. **Restart** all groups.

The `claude.ts` provider files remain in the tree (trunk default; harmless when no group selects `provider: claude`), but nothing references them after step 2. Note: removing `@anthropic-ai/claude-code` from the image effectively **bricks** the `claude` provider (it spawns that CLI) — this fails safe, since no group will select `provider: claude` post-migration. The files stay only so upstream `/update-nanoclaw` pulls merge cleanly.

## Section D — z.ai coding plan credential pipeline (direct z.ai API)

**Constraint:** NanoClaw's security model is *no secrets in the container* — OneCLI injects at request time via `HTTPS_PROXY` + header rewriting. The z.ai credential lives in OneCLI and is injected; it does **not** sit in `.env` or the container environment.

**Provider reality (probed):** opencode has no generic `zai` provider. The coding plan surfaces as `zai-coding-plan` with models `glm-4.7`, `glm-5-turbo`, `glm-5.2`, `glm-5.2-highspeed`; the credential is opencode-managed (type `api`). Because `zai-coding-plan` is opencode-managed it will not accept a OneCLI-proxy `baseURL` override, so the in-container opencode must be configured against z.ai's **raw** API endpoint as a custom/OpenAI-compatible provider routed through OneCLI's proxy.

**Container `.env` (target shape — exact values verified by Probe 2):**
- `OPENCODE_PROVIDER` = custom z.ai provider id (opencode config), **not** `zai-coding-plan`
- `OPENCODE_MODEL` = z.ai raw-API model id (likely `glm-5.2`; verified)
- `OPENCODE_SMALL_MODEL` = smaller GLM model for light tasks
- `ANTHROPIC_BASE_URL` = z.ai raw API base (likely `https://api.z.ai/api/paas/v4`; verified) — passed as the upstream `baseURL` so requests route through OneCLI's proxy

**OneCLI secret:**
```
onecli secrets create --name "Z.AI" --type generic \
  --value <z.ai-api-key> --host-pattern <z.ai-host> \
  --header-name Authorization --value-format "Bearer {value}"
```

**Implementation Probe 3:** how exactly to express a non-`zai-coding-plan` provider in the in-container opencode config whose `baseURL` follows `ANTHROPIC_BASE_URL` (custom provider block in an opencode config file vs the `OPENCODE_PROVIDER` mechanism in `container/agent-runner/src/providers/opencode.ts`).

## Section E — Docs, removals, and config cleanup

**Text replacements** (Claude Code → opencode, `claude` CLI → `opencode`):
- READMEs: `README.md`, `README_zh.md`, `README_ja.md`, `README_ko.md` (+ any others present)
- `CONTRIBUTING.md`, `docs/SPEC.md`, `docs/REQUIREMENTS.md`, `docs/build-and-runtime.md`, `docs/ollama.md`, `docs/SDK_DEEP_DIVE.md`, `docs/migration-dev.md`, `CHANGELOG.md` (entry noting the host-side switch)
- `migrate-v2.sh` — `exec` into opencode; "exit Claude Code" warnings → "exit opencode"
- `setup/auto.ts:666` hint line; all "Claude Code is invoked / hands off" prose

**Removals:**
- `setup/register-claude-token.sh` — deleted
- `setup/install-claude.sh` — deleted (replaced by `setup/install-opencode.sh`)
- `setup/lib/captured-token.ts` + its OAuth-extraction logic — deleted (claude-CLI-specific)
- `@anthropic-ai/claude-code` entry in `container/cli-tools.json` — removed
- Anthropic credential step in `setup/auto.ts` — replaced by the opencode install+auth step
- OneCLI "Anthropic" secret + `api.anthropic.com` host-pattern registration — not created (z.ai secret replaces it)

**Config cleanup:**
- `.claude/settings.json` + `.claude/settings.local.json` — Claude-Code-specific (permissions/sandbox). Deleted; opencode is the host coding agent and isn't driven by these. opencode already runs fine without a project `opencode.json` (the superpowers plugin lives in the global `~/.config/opencode/opencode.jsonc`).
- `.claude/skills/` **stays as the skills storage dir** (still symlinked into `.agents/skills/`, which is how opencode discovers them — proven by the current session). Skills are harness-neutral markdown; renaming the dir would churn every doc/SKILL.md path reference for no behavioral gain. Minor decision: materialize under `.agents/skills/` instead if desired.

## Section F — Verification, implementation probes, naming

**Guards/tests the skill ships or updates:**
- New `setup/opencode-handoff.test.ts` / `opencode-assist.test.ts` — unit tests for the event parser + `REASON`/`COMMAND` extraction against fixture opencode JSON (mirrors how `setup/lib/agent-ping.test.ts` fixtures claude banners).
- `container/cli-tools.test.ts:47` — drop `@anthropic-ai/claude-code` from the required-CLIs assertion.
- The existing `/add-opencode` registration + Dockerfile guards carry over unchanged.
- New guard: assert `setup/auto.ts` no longer references `register-claude-token.sh` / `install-claude.sh` (so an upstream revert goes red).

**Implementation-time probes (bounded unknowns):**
1. **opencode JSON event schema** — run `opencode run --format json "<msg>"` once, capture event shapes, rewrite `handleStreamEvent` / `formatToolUse` against them (tool-use event name + input field paths; text-block field; any init/session-id event).
2. **z.ai raw API** — confirm endpoint base (likely `https://api.z.ai/api/paas/v4`), the model-id form the raw API expects, and that auth is `Authorization: Bearer`.
3. **In-container opencode provider config for z.ai-direct** — how to express a non-`zai-coding-plan` provider whose `baseURL` follows `ANTHROPIC_BASE_URL` through OneCLI's proxy (custom provider in an opencode config file vs the `OPENCODE_PROVIDER` mechanism).

**Naming:** `/use-opencode` for the orchestrating skill (distinct from `/add-opencode`, which is container-only). Alternate candidate names: `/use-opencode-host`, `/migrate-to-opencode`.

## Out of scope

- Touching the in-container `claude.ts` provider source (left as trunk default; unused once groups switch).
- A host-side coding-agent abstraction/registry (Approach 3) — YAGNI for a personal fork; revisit if a second host-side provider is actually needed.
- Renaming `.claude/skills/` → `.agents/skills/` (minor decision deferred; no behavioral impact today).
- Migrating conversation history across the provider switch — handled separately by `/migrate-memory` per NanoClaw convention.

## Implementation sequencing

The `/use-opencode` skill packages changes that must exist before the skill can capture them. So the implementation plan sequences in two passes:

1. **Make it work** — apply Sections B–E as direct edits to the tree (new setup libs, edited `auto.ts`/`migrate-v2.sh`, deleted files, container config, OneCLI secret, docs). Verify each piece against the live install.
2. **Make it a skill** — snapshot the working files into `/use-opencode` cargo, encode the text edits as `nc:` directive fences, add the pre-flight checks and guards. Re-run on a clean checkout to confirm idempotency.

The three implementation probes are resolved during pass 1, not deferred to pass 2.
