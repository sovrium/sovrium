/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * No project in the home directory by accident.
 *
 * A new terminal opens in the home directory, so `sovrium init` typed there
 * with no folder would scatter a project's files among the person's own. In
 * that one place `init` asks for a project name instead, and a script, which
 * cannot answer, is refused. A folder given on purpose, `.` included, is
 * always written: the guard reads only a missing folder, so `init --force` and
 * `--ci-workflow` inside an existing project behave as before.
 */

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { Effect } from 'effect'
import { askLine, isInteractive } from '@/cli/runtime/confirm-prompt'
import { refuseCommand } from '@/cli/runtime/run-command'

/** What `init` does about where to write: go on, ask for a name, or refuse. */
export type HomeGuardStep = 'proceed' | 'ask' | 'refuse'

/** The decision, on real paths: only a missing folder in the home directory is stopped. */
export const homeGuardStep = (options: {
  readonly givenDir: string | undefined
  readonly cwd: string
  readonly home: string
  readonly interactive: boolean
}): HomeGuardStep => {
  if (options.givenDir !== undefined || options.cwd !== options.home) return 'proceed'
  return options.interactive ? 'ask' : 'refuse'
}

/** The folder a person typed as a project name, or `undefined` for nothing at all. */
export const projectNameOf = (answer: string | undefined): string | undefined => {
  const name = answer?.trim()
  return name === undefined || name === '' ? undefined : name
}

const realPathOf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const refuseHomeDirectory = (): never =>
  refuseCommand({
    headline: 'Not creating a project in your home directory.',
    detail: ['With no folder named, init writes into the current folder, which is your home.'],
    guidance:
      'Name a folder for the project:\n' +
      '  sovrium init <name>\n' +
      'Or write into the current folder on purpose:\n' +
      '  sovrium init .',
  })

/**
 * The folder `init` writes to: `givenDir` as given, or, in the home directory
 * with none given, the name the person types. Refuses a script and an empty
 * answer, Ctrl-D or Ctrl-C, before anything is written.
 */
export const resolveInitFolder = async (
  givenDir: string | undefined
): Promise<string | undefined> => {
  const step = homeGuardStep({
    givenDir,
    cwd: realPathOf(process.cwd()),
    home: realPathOf(homedir()),
    interactive: isInteractive(),
  })
  if (step === 'proceed') return givenDir
  if (step === 'refuse') return refuseHomeDirectory()
  return projectNameOf(await Effect.runPromise(askLine('Project name:'))) ?? refuseHomeDirectory()
}
