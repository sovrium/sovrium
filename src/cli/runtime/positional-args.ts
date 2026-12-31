/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The words of a command line that belong to no flag: the command, its config,
 * its arguments. The dispatcher reads them here, and `flag-schema.ts` asks the
 * same file which word is the value of a flag whose value is optional, so one
 * word is never read as both.
 */

import { FLAG_VALUE_OPTIONS } from './flag-vocabulary'

const CONFIG_EXTENSIONS = [
  '.json',
  '.yaml',
  '.yml',
  '.ts',
  '.mts',
  '.JSON',
  '.YAML',
  '.YML',
  '.TS',
  '.MTS',
]

/**
 * Check if argument is a config file path (JSON, YAML, YML, or TypeScript)
 */
export const isConfigFile = (arg: string | undefined): boolean =>
  arg !== undefined && (CONFIG_EXTENSIONS.some((ext) => arg.endsWith(ext)) || arg.includes('/'))

/** The flags whose value may be left out, each with the values it takes. */
const OPTIONAL_VALUE_FLAGS: ReadonlyMap<string, readonly string[]> = new Map([
  // `sovrium design-system --pages --prototype[=app]`.
  ['--prototype', ['app']],
])

/**
 * The value the word after a flag whose value is optional gives it, the flag
 * standing bare at `index`; `undefined` when that word is not the flag's.
 *
 * A value the flag takes always is. Another flag or a config path never is:
 * `--prototype app.yaml` is the flag alone, then the config. Any other word is
 * read as the value once the command is known, so the verb refuses it by name
 * as it does after an equals sign, instead of it passing for an argument.
 */
export const optionalValueAt = (argv: readonly string[], index: number): string | undefined => {
  const takes = OPTIONAL_VALUE_FLAGS.get(argv[index] ?? '')
  const next = argv[index + 1]
  if (takes === undefined || next === undefined) return undefined
  if (takes.includes(next)) return next
  if (next.startsWith('-') || isConfigFile(next)) return undefined
  return extractNonFlagArgs(argv.slice(0, index)).length > 0 ? next : undefined
}

/** Whether the word at `index` is the value of the flag before it. */
const isFlagValue = (argv: readonly string[], index: number): boolean =>
  index > 0 &&
  (FLAG_VALUE_OPTIONS.includes(argv[index - 1] as (typeof FLAG_VALUE_OPTIONS)[number]) ||
    optionalValueAt(argv, index - 1) !== undefined)

/**
 * Filter argv to only positional (non-flag) arguments
 */
export const extractNonFlagArgs = (argv: readonly string[]): readonly string[] =>
  argv.filter((arg, index) => !arg.startsWith('-') && !isFlagValue(argv, index))
