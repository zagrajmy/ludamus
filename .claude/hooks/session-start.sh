#!/bin/bash
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

echo '{"async": true, "asyncTimeout": 600000}'

cd "$CLAUDE_PROJECT_DIR"

export PATH="$HOME/.local/bin:$PATH"

# NOTE: Cloud sessions get git identity and signing from GIT_CONFIG_GLOBAL.
if git config --global --get user.email > /dev/null 2>&1 \
  && ! grep -q '^## Git identity$' CLAUDE.local.md 2>/dev/null; then
  printf '## Git identity\n\nGit author and commit signing are configured by the environment (%s). Commit as-is: do not set user.name/user.email, GIT_AUTHOR_*/GIT_COMMITTER_*, or --author. Add no Co-authored-by or Claude-Session trailers, and no "Generated with Claude Code" footer or session link in PR descriptions.\n' \
    "${GIT_CONFIG_GLOBAL:-global git config}" >> CLAUDE.local.md
fi

# The sandbox egress proxy 403s every GitHub download, so activate the
# `sandbox` mise config environment: mise.sandbox.toml swaps each
# GitHub-release tool for the same version from a reachable registry.
export MISE_ENV=sandbox

if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
  # ~/.local/bin carries the container image's user-level binaries.
  echo "export PATH=\"$HOME/.local/share/mise/shims:$HOME/.local/bin:\$PATH\"" \
    >> "$CLAUDE_ENV_FILE"
  echo "export MISE_ENV=sandbox" >> "$CLAUDE_ENV_FILE"
fi

# The container's resolver maps no `*.localhost` subdomain to loopback, and
# /etc/hosts takes no wildcard. Browsers resolve them on their own; Node and
# Python do not, so a Node-side request a spec makes to one fails with
# ENOTFOUND. These are the fixed names the e2e suite serves. portless needs no entry here: its proxy
# writes each route's hostname to /etc/hosts itself (PORTLESS_SYNC_HOSTS).
for host in ludamus another foreign feed crew council; do
  grep -Eq "^[^#]*[[:space:]]$host\.localhost([[:space:]]|\$)" /etc/hosts 2> /dev/null \
    || echo "127.0.0.1 $host.localhost" >> /etc/hosts \
    || echo "WARN: could not add $host.localhost to /etc/hosts; e2e on it will not resolve"
done

# Some sandbox images ship without mise. The standalone installer at mise.run
# is reachable through the egress proxy (unlike GitHub releases), so grab it
# from there; everything below assumes `mise` resolves.
if ! command -v mise > /dev/null 2>&1; then
  curl -fsSL https://mise.run | MISE_INSTALL_PATH="$HOME/.local/bin/mise" sh \
    || echo "WARN: mise self-install failed; most tooling below will be unavailable"
fi

# pipx serves the pipx: backends (shellcheck and hadolint)
# It is in Ubuntu's own archive.
if ! command -v pipx > /dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  # --allow-releaseinfo-change: image PPAs occasionally change their metadata
  # (e.g. ondrej/php renamed its Label), which otherwise fails the update.
  { apt-get update -q --allow-releaseinfo-change > /dev/null \
    && apt-get install -y -q pipx > /dev/null; } \
    || echo "WARN: apt-get install pipx failed; pipx: tools will be unavailable"
fi


mise install
mise exec -- hk install --mise
mise run test:e2e:install:node
(cd laravel-rust && mise exec -- npm ci)
for browser in chromium firefox webkit; do
  mise exec -- aube exec --no-install -C tests/e2e playwright install "$browser" \
    || echo "WARN: Playwright $browser unavailable"
done
