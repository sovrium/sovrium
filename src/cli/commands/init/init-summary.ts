/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sep } from 'node:path'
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

/** The one place `init` proposes the optional tools: nothing optional is installed. */
export const OPTIONAL_TOOLS_LINE =
  'Optional tools for your AI (a design critic, a copy editor and more): sovrium add --list'

/** The most rows a data block lists (terminal language T15). */
const MAX_ROWS = 10

/**
 * The top-level entries of what was created, each once, in creation order: a
 * file at the root as itself, anything deeper as its first folder (`public/`).
 */
export const topLevelEntries = (
  created: readonly string[],
  targetDir: string
): readonly string[] => {
  const root = targetDir.endsWith(sep) ? targetDir : `${targetDir}${sep}`
  const entries = created.map((path) => {
    const inside = path.startsWith(root) ? path.slice(root.length) : path
    const [first = inside, ...rest] = inside.split(sep).filter((part) => part !== '')
    return rest.length > 0 || inside.endsWith(sep) ? `${root}${first}${sep}` : `${root}${first}`
  })
  return [...new Set(entries)]
}

/**
 * The rows under the count, ten at most: every file while they fit, else the
 * top-level entries, the last row counting those it leaves out.
 */
export const summaryRows = (created: readonly string[], targetDir: string): readonly string[] => {
  if (created.length <= MAX_ROWS) return created
  const entries = topLevelEntries(created, targetDir)
  if (entries.length <= MAX_ROWS) return entries
  const named = entries.slice(0, MAX_ROWS - 1)
  return [...named, `and ${entries.length - named.length} more`]
}

/** One document instead of a per-file narration. */
export const printInitSummary = (
  created: readonly string[],
  targetDir: string,
  templateName: string | undefined,
  run: NextRun = 'dev'
): void => {
  const listed = summaryRows(created, targetDir)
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
    [{ text: OPTIONAL_TOOLS_LINE }],
    nextStepsBlock(targetDir, run),
  ])
}
