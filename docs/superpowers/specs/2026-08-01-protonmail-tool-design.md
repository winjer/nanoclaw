# ProtonMail access for NanoClaw — design

**Date:** 2026-08-01
**Status:** Approved, not yet implemented
**Install:** `rune` (single-user, personal)

## Goal

Give the agent read and filing access to a ProtonMail account: search and read
mail, inspect headers, move messages between folders, mark them read, and send
mail back to the account owner. A recurring scheduled task sweeps the inbox on a
timer.

The deliverable is **capability, not policy**. This design ships primitives. What
triage actually does — what gets filed where, what warrants a notification — lives
in the editable prompt of a scheduled task, so it can change conversationally over
time without touching code.

### Out of scope

- Email as a conversation channel. Mail is subject matter, not transport. The
  DeltaChat and Resend channel adapters are not involved.
- Attachment download. Deliberately deferred (see "Deferred").
- Deleting mail. Deliberately excluded (see "Trust boundary").
- Sending to anyone other than the account owner.

## Constraints

Three facts drove every decision below.

**Proton has no public mail API.** The only official machine access is Proton Mail
Bridge, a local daemon that terminates Proton's protocol and re-exposes the mailbox
as ordinary IMAP and SMTP. Bridge requires a paid plan; this account has one.

**OneCLI cannot broker Proton credentials.** NanoClaw v2's stated invariant is that
containers never receive raw credentials, with OneCLI as the sole credential path.
OneCLI has no Proton provider, and its gateway is an HTTPS-intercepting proxy — it
cannot proxy IMAP or SMTP. So the documented pattern (`add-gmail-tool`'s stub-file
approach) is unavailable.

**`ncl` is a host-executed CLI.** Agents send request frames over `data/ncl.sock`;
handlers run in the host process. This is the seam that resolves the previous
constraint: a credential can stay host-side while the agent still gets a real
capability.

## Architecture

```
Proton servers
      | Proton protocol, TLS
      v
proton-bridge container on rune            [new]
  IMAP 127.0.0.1:1143, SMTP 127.0.0.1:1025
  holds the Proton account credential
      | IMAP/SMTP over loopback, Bridge password
      v
nanoclaw host process
  src/modules/mail/          [new]  IMAP/SMTP client
  src/cli/resources/mail.ts  [new]  ncl verbs
  src/cli/socket-server.ts   exists
      | ncl frames over data/ncl.sock
      v
agent container (Boethius)
  runs: ncl mail search ...
  sees: no credential, no mail port
```

Bridge publishes **only to `127.0.0.1`**, so nothing else on the network can reach
it. `src/modules/mail/` owns the connection and is the only code that knows the
Bridge password. `src/cli/resources/mail.ts` is a thin `registerResource` layer
over it, matching the structure of `src/cli/resources/tasks.ts`.

The agent's entire view of the mailbox is the set of verbs defined below.

### Deviation from the OneCLI invariant

The Bridge password lives in NanoClaw's host config (`.env`, mode 600), not in
OneCLI. This departs from the letter of the v2.0.0 invariant, for the reasons in
"Constraints". It satisfies the invariant's *purpose* — no raw credential reaches
an agent container — by a different route: the credential stays in the host
process and the container receives verbs. Recorded here so a future reader finds
reasoning rather than an inconsistency.

### Bridge deployment risks

Two unknowns, both about Bridge rather than NanoClaw. Neither is expected to be
blocking, but both are unproven on this box:

1. **Headless operation.** Bridge assumes a desktop session with a keychain. On a
   headless host it needs `--noninteractive` mode plus a `pass`/GPG vault, and the
   initial login (account password, 2FA, mailbox password) must be performed
   interactively once by the operator. Implementation must prove Bridge survives a
   reboot still logged in *before* any NanoClaw code is written.
2. **Self-signed TLS.** Bridge presents a self-signed certificate on both IMAP and
   SMTP. The client pins Bridge's certificate rather than disabling verification.

## Command surface

Eight verbs, registered via `registerResource`.

| Command | Arguments | Returns |
|---|---|---|
| `ncl mail folders` | — | Folder list with message and unseen counts |
| `ncl mail search` | `--query --folder --unread --from --since --limit` | Message summaries: handle, from, subject, date, flags |
| `ncl mail headers <id>` | `--raw` | Header set for the message |
| `ncl mail read <id>` | `--full` | Headers, text body, attachment names |
| `ncl mail move <id>` | `--to <folder>` | New handle after the move |
| `ncl mail flag <id>` | `--seen \| --unseen \| --flagged \| --unflagged` | Updated flag state |
| `ncl mail send` | `--subject --body` | Send confirmation |
| `ncl mail status` | — | Bridge reachability, login state, folder counts |

Each returns structured data plus a `formatHuman` renderer, per the `CommandDef`
contract in `src/cli/registry.ts`.

### Design decisions within the surface

**`send` takes no recipient argument.** Not "validates that the recipient is the
owner" — the parameter does not exist, and the handler reads the destination
address from host config. A validation check invites bypass attempts; an absent
parameter has none. Widening this later is a deliberate change with its own
review.

**Search semantics.** `--query` maps to IMAP `TEXT` (headers and body); `--from`
maps to `FROM`; `--since` maps to `SINCE` and takes a date, not a timestamp, per
IMAP's granularity. Absent `--folder`, search runs against `INBOX` only, not all
folders — a sweep should not silently scan archives.

**Message handles are `folder:uid`.** IMAP UIDs are unique only within a folder,
and moving a message invalidates its UID, so `move` returns the new handle in its
response. Callers must not cache handles across a move. Handles are parsed by
splitting on the **last** colon, since IMAP folder names may themselves contain
one.

**`read` truncates by default** at 8KB with an explicit truncation marker, with
`--full` to override. HTML bodies are converted to text. Without this, a single
newsletter can consume a large share of the agent's context, and a sweep touches
many messages.

**`read` and `headers` never mutate.** Neither sets `\Seen`; only an explicit
`flag --seen` changes state. The agent can inspect the mailbox without leaving
footprints, and a misbehaving sweep leaves a legible trail.

**`headers` filters crypto noise by default** — omits `DKIM-Signature`, `ARC-*`,
and long `X-Pm-*` blobs — while preserving the headers that drive filing decisions:
`List-Unsubscribe`, `Return-Path`, `Reply-To`, `Delivered-To`, the `Received`
chain, `To`, `Cc`, `Precedence`, `Auto-Submitted`. `--raw` returns the unfiltered
set. This verb is the middle rung between `search` (summaries) and `read` (body):
most filing decisions need no body at all.

## Trust boundary

The Bridge password lives in exactly one place: NanoClaw's host config (`.env`,
mode 600). It is never passed to a container, never written to `container.json`,
and never appears in a tool argument.

Config keys, all added to the `src/config.ts` env allowlist:

| Key | Purpose |
|---|---|
| `NANOCLAW_PROTON_BRIDGE_HOST` | Default `127.0.0.1` |
| `NANOCLAW_PROTON_IMAP_PORT` | Default `1143` |
| `NANOCLAW_PROTON_SMTP_PORT` | Default `1025` |
| `NANOCLAW_PROTON_USER` | Bridge username (the Proton address) |
| `NANOCLAW_PROTON_PASSWORD` | Bridge-generated password — **not** the Proton account password |
| `NANOCLAW_PROTON_SELF_ADDRESS` | The only address `send` can reach |
| `NANOCLAW_PROTON_BRIDGE_CERT` | Path to Bridge's certificate PEM, pinned as the sole trusted root |

Three enforcement points, all host-side:

- **Guard catalog entries per verb** (`mail.search`, `mail.move`, `mail.send`, …),
  making each independently grantable and auditable. `registerResource` derives
  these automatically; the existing conformance test fails if any verb lacks one.
- **`'mail'` added to `GROUP_SCOPE_RESOURCES`**, without which a `cli_scope: 'group'`
  agent cannot reach the verbs at all.
- **Recipient hardcoded** in the `send` handler.

### Prompt injection

The inbox is untrusted input. Anyone can email this account, and a sweep feeds that
text to an agent holding tools. Instructions embedded in a message body are a live
risk, not a theoretical one. Containment is by capability, not by instructing the
model:

- **No destructive verb exists.** No delete, no expunge. The worst outcome of a
  successful injection is misfiled mail, which is recoverable, and Proton retains
  server-side trash regardless.
- **`send` has no recipient parameter**, so injected content cannot exfiltrate mail
  to an attacker-controlled address.
- **Read paths never mutate**, so a sweep that goes wrong is diagnosable after the
  fact.

The accepted cost: the agent cannot delete mail. This is deliberate.

## The sweep

The sweep is a NanoClaw scheduled task, not code:

```bash
ncl tasks create --group ag-1785265748252-y05x4i \
  --name "mail sweep" --recurrence "0 8,18 * * *" \
  --prompt "<current triage policy>"
```

**Cadence: twice daily at most.** This is a deliberate ceiling, not a starting
point. It keeps agent runs cheap, and it makes `--since`'s day granularity a
non-issue — with sweeps ~12 hours apart, a date-resolution filter is adequate and
the unread flag defines the queue precisely enough on its own.

Triage policy evolves via `ncl tasks update --prompt`; `ncl tasks pause` is the off
switch. No rules live in the skill.

**Agent group:** Boethius (`dm-with-doug`, `ag-1785265748252-y05x4i`). It already
mounts `/home/doug/vaults` and has WhatsApp attached, and the owner wants to
converse about triage rather than administer it from a second channel. The case for
an isolated mail-only agent — untrusted content reaching the main assistant's
memory — is answered by the capability containment above.

**Work queue definition:** unread mail. `search --unread` is the queue; the agent
marks messages seen as it handles them. No cursor state is stored.

The consequence is intentional: mail already read on a phone never reaches the
sweep. Since reading it constitutes handling it, `\Seen` reads as "needs no human",
which is the right queue definition for a personal assistant. Marking a message
unread re-queues it, which is a usable manual control.

## Packaging

One skill, `add-protonmail-tool`, per `docs/skills-model.md`: `SKILL.md` (idempotent
apply) plus `REMOVE.md`. Files ship in the skill's own folder rather than a registry
branch — this is neither a channel nor a provider, so nothing needs to track core
over time.

### Integration points

Three reach-ins, each one line, each with a guard test:

| Point | Edit | Guard test |
|---|---|---|
| `src/cli/resources/index.ts` | `import './mail.js';` | Imports the real barrel, asserts the registry contains `mail.*`. Red if the import is dropped, if the barrel fails to evaluate, or if `imapflow`/`nodemailer` are missing — so it implicitly covers the dependencies too. |
| `src/cli/registry.ts` | `'mail'` in `GROUP_SCOPE_RESOURCES` | Asserts a `cli_scope: 'group'` caller is not rejected for `mail` verbs. |
| `src/config.ts` | Proton keys in the env allowlist | Asserts the Bridge password resolves from `.env` under the shipped service, not only `process.env`. |

Pure adds, needing no reach-in: `src/modules/mail/`, `src/cli/resources/mail.ts`,
`mail.instructions.md`, and the npm dependencies. The instructions fragment is
auto-composed into the agent's CLAUDE.md as `module-mail.md` by
`src/claude-md-compose.ts`, which picks up any `<name>.instructions.md` in the
MCP-tools directory.

### Skill-owned tests

Beyond the required integration guards, three tests of the skill's own logic, run
against a fake IMAP server rather than Proton:

1. `send` exposes no recipient path — fails loudly if a `--to` argument is ever
   added. This guards the property asserted under "Trust boundary".
2. Header filtering strips crypto noise while preserving `List-Unsubscribe` and the
   other filing-relevant headers.
3. Body truncation fires at the threshold with its marker intact.

## Dependencies

- `imapflow` — IMAP client
- `mailparser` — MIME parsing for `read` (text part selection, attachment names)
- `nodemailer` — SMTP send
- An HTML-to-text converter for `read`

## Build order

Sequenced so the riskiest unknown is settled first:

1. Prove Bridge runs headless on rune and survives a reboot still logged in.
2. Build `src/modules/mail/` against Bridge, driven by a host script.
3. Add the `ncl mail` resource and its integration guards.
4. Add `mail.instructions.md`.
5. Package as `add-protonmail-tool` with `REMOVE.md`.
6. Create the sweep task.

Nothing after step 1 is worth writing until Bridge is proven on this box.

## Deferred

**Attachment download.** The obvious next request — receipts, invoices — but it
pulls in file writes to the group workspace and the existing `attachment-safety.ts`
path. Cleanly additive later.

**Maildir mirror for search.** An `mbsync` mirror would make search a ripgrep or
notmuch query, which beats IMAP search on both power and cost. Considered and set
aside: it puts the whole mailbox decrypted on disk and fully readable by the agent.
Worth revisiting if IMAP search proves too weak in practice.
