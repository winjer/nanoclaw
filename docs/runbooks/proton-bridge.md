# Proton Mail Bridge on rune

Proton Mail Bridge runs headless in Docker on `rune`, bound to loopback only,
exposing the mailbox as IMAP (`127.0.0.1:1143`) and SMTP (`127.0.0.1:1025`).
`src/modules/mail/` (in `nanoclaw-v2`) is the only NanoClaw code that connects
to it — see `docs/superpowers/specs/2026-08-01-protonmail-tool-design.md`.

Bridge requires a **paid** Proton plan. Free accounts have no IMAP/SMTP
access at all.

## Layout

Everything lives outside the NanoClaw repo, as host infrastructure:

```
~/proton-bridge/
  docker-compose.yml   # builds and runs the bridge service
  Dockerfile            # base image + libfido2 fix (see below)
  data/                 # bind-mounted to /root in the container — vault,
                         # keychain (pass/gpg), Bridge's own update cache
~/.config/nanoclaw/
  proton-bridge-cert.pem  # exported Bridge TLS cert, pinned by client.ts
```

## Why a custom image, not the plain upstream one

The plan that produced this runbook originally pinned
`shenxn/protonmail-bridge:3.21.2-1`. That tag does not exist on Docker Hub —
the newest real tag at deployment time was `3.19.0-1`. `docker-compose.yml`
uses that instead.

Two problems showed up getting a plain container of that image to work
headless, both fixed once and captured here so a future rebuild doesn't
have to rediscover them:

1. **The bundled Bridge self-updates.** On first run it silently downloaded
   version 3.25.0, which dynamically links `libfido2.so.1` — not present in
   the base image. Bridge then fails to launch at all
   (`libfido2.so.1: cannot open shared object file`). Fixed by building a
   thin custom image (`~/proton-bridge/Dockerfile`) that layers
   `libfido2-1` onto the pinned base, and pointing `docker-compose.yml` at
   `build: .` instead of `image:` directly. The image is tagged
   `nanoclaw-proton-bridge:3.19.0-1-libfido2`.

2. **No OS keychain in the container.** Bridge needs somewhere to store its
   vault key; a normal desktop has a keychain (macOS Keychain, GNOME
   Keyring via dbus/secret-service). This minimal container has neither.
   Without one, Bridge cannot even create a vault — every command fails
   with `could not create keychain: no keychain`, before login is even
   possible.

   The fix, agreed with the owner (this changes the security story enough
   that it needed a explicit decision, not a silent default): generate a
   **passphrase-less GPG key** inside the container and initialize `pass`
   with it, so Bridge has a keychain backend that can unlock unattended on
   boot. **Tradeoff:** the vault key's protection reduces to the file
   permissions on `~/proton-bridge/data` (the bind mount) rather than
   OS-keychain-grade secrecy. Anyone with read access to that directory on
   the host can decrypt the vault. This was accepted because Bridge only
   holds its own session/vault data — the Bridge-generated IMAP/SMTP
   password and mailbox session — not the Proton account password itself,
   which is used once at login and not stored. To be clear about what that
   actually protects: the mailbox session grants full mailbox access
   regardless of which specific credential unlocks it, so an attacker with
   read access to `~/proton-bridge/data` gets full mailbox access, not some
   limited or scoped-down credential — the mitigation here is entirely the
   file permissions on that directory, not the fact that it's a Bridge
   credential rather than the account password.

   Setup (already done on `rune`; only needed again if `~/proton-bridge/data`
   is ever wiped):

   ```bash
   docker exec proton-bridge sh -c '
   cat > /tmp/gpg-gen.conf <<EOF
   %no-protection
   Key-Type: RSA
   Key-Length: 3072
   Name-Real: NanoClaw Proton Bridge
   Name-Email: nanoclaw-bridge@localhost
   Expire-Date: 0
   %commit
   EOF
   gpg --batch --gen-key /tmp/gpg-gen.conf
   rm -f /tmp/gpg-gen.conf
   '
   FPR=$(docker exec proton-bridge sh -c "gpg --list-keys --with-colons | grep ^fpr | head -1" | cut -d: -f10)
   docker exec proton-bridge sh -c "pass init $FPR"
   docker restart proton-bridge
   ```

## The compose file

```yaml
services:
  bridge:
    build: .
    image: nanoclaw-proton-bridge:3.19.0-1-libfido2
    container_name: proton-bridge
    restart: unless-stopped
    ports:
      - "127.0.0.1:1143:143"
      - "127.0.0.1:1025:25"
    volumes:
      - ./data:/root
```

```dockerfile
FROM shenxn/protonmail-bridge:3.19.0-1

RUN apt-get update -qq \
    && apt-get install -y -qq --no-install-recommends libfido2-1 \
    && rm -rf /var/lib/apt/lists/*
```

`restart: unless-stopped` restarts the *container* on failure or host
reboot. It does not by itself prove the *account* survives that restart
still logged in — that is what the reboot test below actually verifies.

## One-time login procedure

The image's `entrypoint.sh` only special-cases the literal argument `init`.
Any other override — including `protonmail-bridge --cli`, the obvious thing
to try — still falls into its default branch, which feeds the process
through a named pipe (`faketty`) instead of a real terminal. A plain
`docker exec -it proton-bridge protonmail-bridge --cli` or
`docker run -it ... protonmail-bridge --cli` will show the banner but never
respond to input, because the actual process's stdin is that pipe, not your
terminal — this cost real time to diagnose the first time.

**Working invocation** — bypass `entrypoint.sh` entirely by overriding
`ENTRYPOINT`, pointed at the same persisted data directory:

```bash
cd ~/proton-bridge && docker compose stop   # release the vault lock first

docker run -it --rm --name proton-bridge-login \
  --entrypoint protonmail-bridge \
  -v ~/proton-bridge/data:/root \
  nanoclaw-proton-bridge:3.19.0-1-libfido2 --cli
```

At the prompt:

```
>>> login
   (enter account address, password, 2FA code, mailbox password when prompted)
>>> info
   (record: IMAP/SMTP username and the Bridge-generated password)
>>> exit
```

The **Bridge password** from `info` is a Bridge-generated string, not the
Proton account password — that's the value stored as
`NANOCLAW_PROTON_PASSWORD` in `.env` (see
`docs/superpowers/plans/2026-08-01-protonmail-tool.md` Task 2).

Both the login container and the main compose service share
`~/proton-bridge/data` and Bridge takes an exclusive lock on it — **stop the
login container before restarting the main service**, or the main service
fails to launch with `Failed to create lock file; another instance is
running`.

```bash
docker stop proton-bridge-login   # if still running (it's --rm, so this also removes it)
cd ~/proton-bridge && docker compose up -d
```

## Certificate export

Bridge issues its own self-signed TLS certificate per vault. `client.ts`
(Task 4 of the plan) pins this certificate as the sole trusted root rather
than disabling verification — see the plan's "Spec deltas" section for why
a fingerprint check doesn't work here.

```bash
mkdir -p ~/.config/nanoclaw
openssl s_client -connect 127.0.0.1:1143 -starttls imap -showcerts </dev/null 2>/dev/null \
  | openssl x509 -outform PEM > ~/.config/nanoclaw/proton-bridge-cert.pem
chmod 600 ~/.config/nanoclaw/proton-bridge-cert.pem
openssl x509 -in ~/.config/nanoclaw/proton-bridge-cert.pem -noout -subject -dates
```

**Recorded expiry (this deployment):** subject `CN=127.0.0.1`, valid
`2026-08-01` to `2046-07-27`. A 20-year cert generated with the vault — it
will outlive this deployment, but if the vault is ever recreated (e.g.
`~/proton-bridge/data` wiped and re-initialized), the certificate changes
too and must be re-exported.

## Verification script

Confirms both that Bridge accepts the credentials and that the exported
certificate actually validates the connection — the same posture
`client.ts` uses (`ca: [cert]`, `checkServerIdentity` skipped since Bridge's
cert isn't issued for a real hostname).

```bash
python3 - <<'EOF'
import imaplib, ssl, getpass
ctx = ssl.create_default_context(cafile='/home/doug/.config/nanoclaw/proton-bridge-cert.pem')
ctx.check_hostname = False
m = imaplib.IMAP4('127.0.0.1', 1143)
m.starttls(ctx)
m.login(input('bridge user: '), getpass.getpass('bridge pass: '))
print('folders:', len(m.list()[1]))
print('inbox:', m.select('INBOX')[1])
m.logout()
EOF
```

Expected: a folder count greater than zero and an INBOX message count.

**Verified 2026-08-01:** 12 folders, INBOX message count nonzero both before
and after a full `sudo reboot` of `rune`, with no re-login required either
time — the container came back up (`restart: unless-stopped`), auto-unlocked
the vault via the `pass`/GPG keychain, and resumed syncing unattended. This
is the property the whole design depends on.

## Troubleshooting

- **Every `ncl mail` verb fails with a TLS error** → the Bridge certificate
  rotated (most likely because the vault was recreated). Re-run the
  certificate export above and confirm `NANOCLAW_PROTON_BRIDGE_CERT` in
  `.env` still points at the right file.

- **`Failed to create lock file; another instance is running`** → something
  else is holding the vault lock in `~/proton-bridge/data` — most likely a
  leftover interactive login container. `docker ps -a --filter
  name=proton-bridge` and stop anything besides the main `proton-bridge`
  service, then `docker restart proton-bridge`.

- **`libfido2.so.1: cannot open shared object file`** → Bridge self-updated
  again to a version needing a newer/different shared lib than the
  Dockerfile installs. Check what version failed
  (`docker logs proton-bridge`), find the missing `.so`, add it to the
  Dockerfile's `apt-get install` line, `docker compose build`, `docker
  compose up -d`.

- **Interactive login shows the banner but never responds to `login`** →
  you're stuck behind the `faketty` pipe (see "One-time login procedure"
  above). Use the `--entrypoint protonmail-bridge` invocation, not a bare
  `docker exec -it ... --cli` or `docker run ... protonmail-bridge --cli`.

- **`could not create keychain: no keychain`** → the GPG key / `pass` store
  in `~/proton-bridge/data` is missing or was wiped. Re-run the one-time
  keychain setup in the "No OS keychain in the container" section above.
