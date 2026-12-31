/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One flag reader for the CLI.
 *
 * `sovrium/no-raw-argv-read` keeps every CLI command on the flag schema
 * (`defineFlags` / `parseFlags` in `src/cli/runtime/flag-schema.ts`) instead of
 * a raw `argv.includes(…)` / `argv.indexOf(…)` read. The rule's own docblock
 * says what it sees.
 *
 * SCOPE. `src/cli/**` minus `src/cli/runtime/**`: the runtime is where the
 * flag schema itself searches the vector, so it is the one tree that must.
 *
 * NO `plugins` KEY — the `sovrium` plugin is attached once, by
 * `eslint/sovrium-plugin.config.ts` (see `eslint/rules/plugin.ts`).
 */

import type { Linter } from 'eslint'

/** One CLI file still admitted to search the raw vector, and why. */
export interface RawArgvAllowance {
  /** A glob, so a verb regrouped into `commands/<verb>/` keeps its row. */
  readonly glob: string
  /** Dated, naming what would let the site drain. */
  readonly reason: string
}

/**
 * The sites `sovrium/no-raw-argv-read` still admits. The list only shrinks:
 * `eslint/cli-flags.config.test.ts` fails a row whose glob matches no file, or
 * whose files no longer hold a raw read.
 */
export const RAW_ARGV_ALLOWANCES: readonly RawArgvAllowance[] = [
  {
    glob: 'src/cli/commands/**/render.ts',
    reason:
      '2026-10-30: `assetPathOf` finds the first POSITIONAL by skipping the indices of value flags; the flag schema has no positional reader yet',
  },
]

export default [
  {
    files: ['src/cli/**/*.ts'],
    ignores: [
      '**/*.test.ts',
      'src/cli/runtime/**',
      ...RAW_ARGV_ALLOWANCES.map((allowance) => allowance.glob),
    ],
    rules: {
      'sovrium/no-raw-argv-read': 'error',
    },
  },
] satisfies Linter.Config[]
