/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { nextSteps, type NextRun } from '@/cli/runtime/next-steps'
import { printDocument, type CliBlock } from '@/infrastructure/logging/cli-output'

/**
 * The `Next:` block every `init` ends on: the commands to copy, one per row.
 *
 * `run` is `dev` for a new project. A project holding imported data (`--from`,
 * `--from-bundle`) says `start`: `sovrium dev` runs on a fresh development
 * database, which would hide what was just imported.
 */
export const nextStepsBlock = (targetDir: string, run: NextRun): CliBlock => [
  {
    text: 'Next:',
    detail: nextSteps(targetDir, { cwd: process.cwd(), platform: process.platform, run }),
  },
]

/**
 * One document instead of a per-file narration.
 *
 * A data block is capped at ten rows; beyond that the count carries the
 * information and the list is noise.
 */
export const printInitSummary = (
  created: readonly string[],
  targetDir: string,
  templateName: string | undefined,
  run: NextRun = 'dev'
): void => {
  const listed = created.length <= 10 ? created : []
  const from = templateName ? ` from template ${templateName}` : ''

  printDocument([
    [
      {
        text:
          created.length === 0
            ? `Nothing to create in ${targetDir} — every file already exists.`
            : `Created ${created.length} file${created.length === 1 ? '' : 's'} in ${targetDir}${from}`,
        ...(listed.length > 0 ? { detail: listed } : {}),
      },
    ],
    nextStepsBlock(targetDir, run),
  ])
}
