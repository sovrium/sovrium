/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The first flag on a command line that no command takes, asked before any verb
 * runs. The flags the CLI does take are listed in `flag-vocabulary.ts`, and the
 * name a refusal prints is `flag-name.ts`'s.
 */

import { KNOWN_BOOLEAN_FLAGS, KNOWN_VALUE_FLAGS } from './flag-vocabulary'

/** Strip `=value` from `--flag=value` so the bare flag name can be matched. */
const stripEqValue = (arg: string): string =>
  arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg

/**
 * Find the first argv token that looks like a flag (`--foo` or `-x`) but is
 * not in the known-flag allow-list. Returns the offending token, or `undefined`
 * if every flag in `argv` is recognized.
 *
 * A token in the position immediately after a `KNOWN_VALUE_FLAGS` flag is
 * treated as that flag's value and skipped — that captures `--output /tmp/x`
 * (where `/tmp/x` is the value) without rejecting `/tmp/x` as a positional.
 */
export const findUnknownFlag = (argv: readonly string[]): string | undefined => {
  const offenders = argv.filter((arg, i) => {
    if (!arg.startsWith('-')) return false
    const flag = stripEqValue(arg)
    if (KNOWN_BOOLEAN_FLAGS.has(flag) || KNOWN_VALUE_FLAGS.has(flag)) return false
    // If the previous token is a known value-flag and this token does NOT
    // start with `--` or look like a flag-name itself, it's a value not a flag.
    const prev = i > 0 ? argv[i - 1] : undefined
    if (prev !== undefined && KNOWN_VALUE_FLAGS.has(stripEqValue(prev)) && !prev.includes('=')) {
      return false
    }
    return true
  })
  return offenders[0]
}
