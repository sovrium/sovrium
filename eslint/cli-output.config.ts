/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Terminal stderr-sink ban.
 *
 * `sovrium/no-coloured-stderr-sink` enforces §9.1 of
 * [terminal-language.md](../docs/architecture/patterns/terminal-language.md):
 * every stderr sink writes through `process.stderr.write`, because Bun's
 * `console.error` — and therefore Effect's `Console.error`, which wraps it —
 * colours its output on a TTY, which T35 #3 bans. The rule's own docblock
 * carries the measurement.
 *
 * WHY THESE THREE GLOBS AND NOT `src/**`
 * --------------------------------------
 * The ban is a property of the code that TALKS TO A TERMINAL, not of a layer:
 *
 *   - `src/cli/**` is the command surface; every line it emits is read by an
 *     operator, on a TTY, and the terminal standard governs all of it.
 *   - `src/infrastructure/logging/**` is the vocabulary itself. Leaving it out
 *     would exempt the one module whose whole job is to get this right — and
 *     `cli-output.ts` passes `Console.log` as a sink argument today, so the
 *     rule's stdout carve-out is load-bearing precisely here.
 *
 * Everywhere else in `src/**`, `no-console` in `eslint/ecoconception.config.ts`
 * already bans raw `console.*` outright and routes diagnostics through the
 * Logger service, so this rule would have nothing left to say. Widening it
 * would not be wrong, only redundant — and it would start reporting the
 * browser-shipped islands' one sink (`islands/runtime/client-log.ts`), where
 * `console.*` is CORRECT and `ecoconception.config.ts` deliberately turns
 * `no-console` back off.
 *
 * NO `plugins` KEY. The `sovrium` plugin is attached exactly once, by
 * `eslint/sovrium-plugin.config.ts`. A second declaration is a hard
 * `Cannot redefine plugin "sovrium"` that lints ZERO files — see
 * `eslint/rules/plugin.ts`.
 *
 * NO SUPPRESSIONS FILE: the fix is a mechanical `Console.error` →
 * `printJournalError` substitution, not a judgement call per site.
 */

import type { Linter } from 'eslint'

export default [
  {
    files: [
      'src/cli/**/*.{ts,tsx}',
      'src/infrastructure/logging/**/*.{ts,tsx}',
      // The whole tooling tree. One glob: an enumeration of directories that has to
      // be extended by hand reports green over the directory nobody added.
      'scripts/**/*.ts',
    ],
    rules: {
      'sovrium/no-coloured-stderr-sink': 'error',
    },
  },
] satisfies Linter.Config[]
