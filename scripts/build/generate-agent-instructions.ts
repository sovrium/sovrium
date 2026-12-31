#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write the copies of the agent instructions that another tool than Claude Code
 * reads: `GEMINI.md`, `.github/copilot-instructions.md`, `.cursor/rules/`,
 * `docs/contributing/rules/` and `docs/contributing/playbooks/`.
 *
 * What is copied, from where and what differs: `scripts/lib/agent-instructions/`.
 * `Agent Instructions Drift` fails when a copy no longer matches its source.
 *
 * Invoked by:
 *   - `bun run build:agent-instructions`
 *   - `bun run build:agent-instructions --check` (no write)
 *
 * Exit codes: 0 written or in step, 1 a source is broken or a copy is stale (`--check`).
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { staleCopies } from '../lib/agent-instructions/compare'
import { FIX_COMMAND, renderAgentInstructions } from '../lib/agent-instructions/render'
import { REPO_ROOT } from '../lib/drift/walk'

const main = (argv: readonly string[]): number => {
  const rendered = renderAgentInstructions(REPO_ROOT)
  const stale = staleCopies(REPO_ROOT, rendered)
  if (argv.includes('--check')) {
    for (const copy of stale) printStderr(`${copy.path}: ${copy.reason}\n`)
    if (stale.length > 0) printStderr(`Regenerate: ${FIX_COMMAND}\n`)
    return stale.length === 0 ? 0 : 1
  }
  for (const copy of stale) {
    const path = join(REPO_ROOT, copy.path)
    const text = rendered.get(copy.path)
    if (text === undefined) {
      rmSync(path)
    } else {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text)
    }
  }
  console.log(`${rendered.size} generated file(s), ${stale.length} written or removed.`)
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
