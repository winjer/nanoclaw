#!/usr/bin/env bash
# Install the opencode CLI on the host via the official native installer.
# Invoked from setup/lib/opencode-assist.ts (ensureOpencodeReady) when a
# handoff/assist is needed and `opencode` is missing. Parallels
# setup/install-docker.sh / setup/install-node.sh.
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
