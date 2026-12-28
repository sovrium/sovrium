/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a `psql` has the mode a dump is replayed in (`postgres-dump-replay.ts`).
 *
 * The list of its own commands says so, and its version number does not: a
 * packager may carry the mode back to an older one. The version still counts below
 * {@link FIRST_THAT_REPORTS}, which do not report every result, and what a replay
 * says it left rests on that. Both questions are answered without a connection and
 * before any settings file is read.
 */

import { askClientTool } from '@/infrastructure/process/client-tool'
import type { PsqlAbility } from '@/application/ports/services/backup-workspace'

/** A line of `psql --help=commands` that names a command, and the one that opens the mode. */
const COMMAND_LINE = /^\s*\\\w/m
const RESTRICT_LINE = /^\s*\\restrict\b/m

/** The number alone of `psql (PostgreSQL) 16.9 (Debian 16.9-1.pgdg130+1)`. */
const VERSION = /^psql \([^()\n]*\) (\d[\w.]{0,30})/

/** The first version whose `psql` prints the result of every statement of a line. */
const FIRST_THAT_REPORTS = 15

/** Ask the machine's `psql`, never one of `project`; `ask` stands in for it in a test. */
export const readPsqlAbility = async (
  project: string,
  signal: AbortSignal,
  ask: typeof askClientTool = askClientTool
): Promise<PsqlAbility> => {
  try {
    const commands = await ask({ argv: ['psql', '--help=commands'], project }, signal)
    if (commands === undefined || !COMMAND_LINE.test(commands)) return { kind: 'no-answer' }
    const version = VERSION.exec(
      (await ask({ argv: ['psql', '--version'], project }, signal)) ?? ''
    )?.[1]
    if (!RESTRICT_LINE.test(commands)) return { kind: 'too-old', version }
    // It has the mode, and nothing says whether it reports enough.
    if (version === undefined) return { kind: 'no-answer' }
    return Number.parseInt(version, 10) < FIRST_THAT_REPORTS
      ? { kind: 'too-old', version }
      : { kind: 'replays-sql-only' }
  } catch {
    // The folder it starts in could not be made or removed: nothing is known of it.
    return { kind: 'no-answer' }
  }
}
