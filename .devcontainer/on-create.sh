#!/usr/bin/env bash
# Copyright (c) 2025-2026 ESSENTIAL SERVICES
#
# This source code is licensed under the Business Source License 1.1
# found in the LICENSE.md file in the root directory of this source tree.
#
# Runs once, when the dev container is created: Bun at the version package.json
# pins, the system libraries Chromium needs (the one step wanting root), then the
# same `bun run setup` as on any machine. It holds no secret and asks for none.

set -euo pipefail
cd "$(dirname "$0")/.."

pin="$(sed -n 's/.*"packageManager": "bun@\([^"]*\)".*/\1/p' package.json)"
curl -fsSL https://bun.sh/install | bash -s "bun-v${pin}"
export PATH="$HOME/.bun/bin:$PATH"

# Codespaces and `--depth` clones arrive shallow; the gates need where `main` was left.
if [ "$(git rev-parse --is-shallow-repository)" = true ]; then git fetch --unshallow; fi
if ! git rev-parse --verify --quiet refs/heads/main > /dev/null; then git fetch origin main:main; fi

bun install --frozen-lockfile
sudo env "PATH=$PATH" bunx playwright install-deps chromium
bun run setup
