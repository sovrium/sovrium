/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write each shipped skill's eval-suite `_tools.json` from the engine's served
 * tool list (`scripts/lib/skill-eval-tools.ts` says what it holds and why).
 *
 *   bun run build:skill-eval-tools
 *
 * Run it after a change to a config tool or an edit operation (name,
 * description, arguments), or after adding a mock to a suite: a suite that
 * mocks a Sovrium tool and saves no list gets one. `Skill Eval
 * Tools Drift` fails until the committed files match.
 */

import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { REPO_ROOT } from '../lib/drift/walk'
import { writeSkillToolLists } from '../lib/skill-eval-tools'

if (import.meta.main) {
  try {
    const written = writeSkillToolLists(REPO_ROOT)
    printLine(
      written.length === 0 ? 'Every eval tool list is current.' : `Wrote ${written.join(', ')}`
    )
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
