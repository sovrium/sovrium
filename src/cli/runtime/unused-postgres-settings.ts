/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { printStderr } from '@/infrastructure/logging/cli-output'
import { unusedPostgresSettings } from '@/infrastructure/process/started-program'

/** The line naming the settings that would choose another server; `undefined` without one. */
export const unusedPostgresSettingsLine = (
  command: 'backup' | 'restore',
  env: Readonly<Record<string, string | undefined>>
): string | undefined => {
  const names = unusedPostgresSettings(env)
  const last = names.at(-1)
  if (last === undefined) return undefined
  const listed = names.length === 1 ? last : `${names.slice(0, -1).join(', ')} and ${last}`
  return `${listed} ${names.length === 1 ? 'is' : 'are'} not used: sovrium ${command} works on the server DATABASE_URL names.`
}

/** Say it once, on the error output; the command goes on. */
export const warnUnusedPostgresSettings = (command: 'backup' | 'restore'): void => {
  const line = unusedPostgresSettingsLine(command, process.env)
  if (line !== undefined) printStderr(line)
}
