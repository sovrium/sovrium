/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { openedName } from '@/domain/kernel/identity/opened-name'

/**
 * Which file of a project somebody else prepared is an environment file.
 *
 * A `.env` in the folder a server starts in sets that server's own settings, so
 * it belongs to whoever runs the server. `sovrium init --template <owner>/<repo>`,
 * `sovrium init --from-bundle` and `sovrium restore` write every other file of
 * their source and leave these out, by this one rule.
 *
 * A name is judged as the disk it lands on would open it, whatever disk that
 * is (`openedName`), and the short name Windows gives such a file (`ENV~1`) is
 * read as the file it stands for.
 */

const ENVIRONMENT_FILE = '.env'

/** The names that hold variables to fill in: nothing reads them, so they are written. */
const EXAMPLES: ReadonlySet<string> = new Set(['.env.example', '.env.sample', '.env.template'])

/** The short name Windows also opens a `.env` or a `.env.<something>` by. */
const WINDOWS_SHORT_NAME = /^env~\d+(?:\.|$)/

/**
 * Whether `name`, one name without a folder, is an environment file: `.env`, or
 * any name that starts with `.env.` other than an example.
 */
export const isEnvironmentFileName = (name: string): boolean => {
  const opened = openedName(name)
  return (
    opened === ENVIRONMENT_FILE ||
    (opened.startsWith(`${ENVIRONMENT_FILE}.`) && !EXAMPLES.has(opened)) ||
    WINDOWS_SHORT_NAME.test(opened)
  )
}

/**
 * Whether `path`, relative to a project, is an environment file or lies in a
 * folder named like one, since such a folder takes the name the server's own
 * file needs. A backslash separates folders too, as it does on Windows.
 */
export const isEnvironmentFilePath = (path: string): boolean =>
  path.split(/[/\\]/).some(isEnvironmentFileName)
